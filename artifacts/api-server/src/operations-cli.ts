/** Trusted local operator command. No HTTP activation, remote shell or default credentials. */
import {execFile as execute} from "node:child_process";
import {promisify} from "node:util";
import {mkdir,writeFile,readFile,stat,cp,access} from "node:fs/promises";
import {resolve,join} from "node:path";
import {createHash,randomUUID} from "node:crypto";
import {pool,query,assert,uid} from "./platform/database";
import {privateDirectory} from "./platform/config";
import {backupMediaBytes,restoreMediaBytes} from "./platform/media";
import {logger} from "./lib/logger";
import {symmetricEncrypt} from "better-auth/crypto";

const exec=promisify(execute);
const digest=(b:Buffer)=>createHash("sha256").update(b).digest("hex");
const [command,input]=process.argv.slice(2);
let phase="preflight";
process.umask(0o077);
let connection:URL;try{connection=new URL(process.env.DATABASE_URL!);}catch{throw Error("Set a valid PostgreSQL DATABASE_URL before running the operator command. No connection details were printed.");}
const toolEnv={...process.env,PGHOST:connection.searchParams.get("host")||connection.hostname,PGPORT:connection.port||"5432",PGUSER:decodeURIComponent(connection.username),PGPASSWORD:decodeURIComponent(connection.password),PGDATABASE:decodeURIComponent(connection.pathname.slice(1)),...(connection.searchParams.get("sslmode")?{PGSSLMODE:connection.searchParams.get("sslmode")!}:{})};
const run=async(tool:string,args:string[])=>{await exec(tool,args,{env:toolEnv,maxBuffer:1024*1024});};
const evidence=async(operation:string,status:string,summary:string,data:object)=>query("INSERT INTO operation_evidence(id,operation,status,summary,evidence) VALUES($1,$2,$3,$4,$5)",[uid(),operation,status,summary,JSON.stringify(data)]);
async function backup(){
  assert(process.env.BACKUP_DIR,400,"Set a private persistent BACKUP_DIR before creating an export.");
  const id=randomUUID(),directory=resolve(process.env.BACKUP_DIR!,id);
  await mkdir(join(directory,"media"),{recursive:true,mode:0o700});
  const client=await pool.connect();
  const manifest:any={format:"futurespeak-private-backup-1",id,createdAt:new Date().toISOString(),media:[],runtimeFiles:[],tables:{},containsPrivateData:true,containsAuthenticationData:true,environmentSecretsIncluded:false};
  try{
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const snapshot=(await client.query("SELECT pg_export_snapshot() AS id")).rows[0].id;
    await run(process.env.PG_DUMP_BIN||"pg_dump",["--format=custom","--no-owner","--no-privileges",`--snapshot=${snapshot}`,`--file=${join(directory,"database.dump")}`]);
    const media=await query("SELECT id,storage_key,content_type FROM media WHERE status='ready' ORDER BY id",[],client);
    for(const row of media){
      assert(/^[a-zA-Z0-9-]+$/.test(row.id),400,"A media identifier cannot be exported safely.");
      const data=await backupMediaBytes(row);const file=`${row.id}.bin`;
      await writeFile(join(directory,"media",file),data,{mode:0o600,flag:"wx"});
      manifest.media.push({...row,file,sha256:digest(data),bytes:data.length});
    }
    const tables=await query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename",[],client);
    for(const {tablename} of tables){assert(/^[a-zA-Z0-9_]+$/.test(tablename),400,"Unsupported table name.");manifest.tables[tablename]=Number((await client.query(`SELECT count(*) AS n FROM "${tablename}"`)).rows[0].n);}
    await client.query("COMMIT");
    for(const file of ["installation.json","brand.svg","brand.png","brand.webp","brand.jpg"]){
      const path=resolve(privateDirectory,file);
      try{await access(path);}catch{continue;}
      const data=await readFile(path);await mkdir(join(directory,"runtime"),{mode:0o700,recursive:true});await writeFile(join(directory,"runtime",file),data,{mode:0o600});manifest.runtimeFiles.push({file,sha256:digest(data)});
    }
    const dump=await readFile(join(directory,"database.dump"));manifest.database={sha256:digest(dump),bytes:dump.length};
    await writeFile(join(directory,"manifest.json"),JSON.stringify(manifest,null,2),{mode:0o600,flag:"wx"});
    await evidence(command==="export"?"export":"backup","verified","Consistent database snapshot and all ready media copied; checksums recorded.",{backupId:id,media:manifest.media.length,tables:manifest.tables,bytes:dump.length,scope:"Backup creation, not restore verification."});
    logger.info({backupId:id,media:manifest.media.length},"Private backup completed. Protect it and retain the authentication encryption secret separately.");
  }catch(error){await client.query("ROLLBACK").catch(()=>{});await evidence("backup","failed","Backup did not complete; partial files must not be used.",{backupId:id}).catch(()=>{});throw error;}
  finally{client.release();}
}
async function restore(){
  assert(input&&process.env.RESTORE_CONFIRMATION==="RESTORE INTO EMPTY DATABASE",400,"Supply a trusted backup directory and explicit RESTORE_CONFIRMATION=RESTORE INTO EMPTY DATABASE.");
  assert(process.env.APP_URL,400,"Set the restored installation's explicit APP_URL before restoring.");
  phase="read-backup-manifest";
  const directory=resolve(input!),manifest=JSON.parse(await readFile(join(directory,"manifest.json"),"utf8"));
  assert(manifest.format==="futurespeak-private-backup-1",400,"Unsupported backup format.");
  const tables=await query("SELECT tablename FROM pg_tables WHERE schemaname='public'");
  assert(tables.length===0,409,"Restore refuses to overwrite a populated database. Use a separate empty database and empty media storage.");
  const dump=await readFile(join(directory,"database.dump"));assert(digest(dump)===manifest.database.sha256,400,"Database checksum mismatch.");
  for(const item of manifest.media){assert(/^[a-zA-Z0-9-]+\.bin$/.test(item.file),400,"Unsafe backup media name.");const b=await readFile(join(directory,"media",item.file));assert(digest(b)===item.sha256&&b.length===item.bytes,400,"Media checksum mismatch.");}
  for(const item of manifest.runtimeFiles){assert(["installation.json","brand.svg","brand.png","brand.webp","brand.jpg"].includes(item.file),400,"Unexpected runtime configuration file.");assert(digest(await readFile(join(directory,"runtime",item.file)))===item.sha256,400,"Runtime checksum mismatch.");}
  for(const item of manifest.runtimeFiles){let existing=false;try{await access(join(privateDirectory,item.file));existing=true;}catch{}assert(!existing,409,"Restore needs a separate empty private configuration directory.");}
  phase="restore-postgresql";
  await run(process.env.PG_RESTORE_BIN||"pg_restore",["--no-owner","--no-privileges","--exit-on-error","--dbname",toolEnv.PGDATABASE,join(directory,"database.dump")]);
  // Remove reusable login/session proof, and quarantine pending deliveries before a worker starts.
  await query('DELETE FROM mfa_sessions');await query('DELETE FROM "session"');await query('DELETE FROM verification');
  const revokedCodes=await symmetricEncrypt({key:process.env.BETTER_AUTH_SECRET||process.env.SESSION_SECRET!,data:"[]"});
  await query('UPDATE "twoFactor" SET "backupCodes"=$1',[revokedCodes]);
  // Snapshot consent may predate a withdrawal. Preserve history/participation,
  // but never turn a restored old permission into a new external contact.
  await query("UPDATE membership SET preferences=jsonb_set(coalesce(preferences,'{}'::jsonb),'{email}','false'::jsonb,true)");
  const retainedUnsubscribes=await query("INSERT INTO newsletter_unsubscribe_tokens(token_hash,subscriber_id) SELECT token_hash,id FROM newsletter ON CONFLICT DO NOTHING RETURNING 1");
  await query("UPDATE newsletter SET confirmed=false,confirmed_at=NULL,confirmation_requested_at=NULL,token_hash='restored-reconfirmation-required'");
  await query("UPDATE commitments SET consent=false");
  await query("UPDATE jobs SET status='needs_review',locked_at=NULL,last_error='Restored work is quarantined. Reconcile provider evidence before explicitly resuming.',updated_at=now() WHERE type IN('mail','social','newsletter-dispatch','notification-digest') AND status NOT IN('sent','published','completed','cancelled')");
  await query("UPDATE content SET status='needs_review',version=version+1 WHERE kind='social' AND status IN('queued','publishing')");
  await query("UPDATE installation SET data=jsonb_set(data,'{canonicalUrl}',to_jsonb($1::text)) WHERE id=1",[new URL(process.env.APP_URL!).origin]);
  phase="restore-media-and-private-files";
  for(const item of manifest.media)await restoreMediaBytes(item,await readFile(join(directory,"media",item.file)));
  if(manifest.runtimeFiles.length){await mkdir(privateDirectory,{recursive:true,mode:0o700});for(const item of manifest.runtimeFiles)await cp(join(directory,"runtime",item.file),join(privateDirectory,item.file),{force:false,errorOnExist:true});}
  const mismatches:string[]=[];
  for(const [table,count] of Object.entries(manifest.tables)){if(["session","mfa_sessions","verification"].includes(table))continue;assert(/^[a-zA-Z0-9_]+$/.test(table),400,"Unsupported table name.");const [row]=await query(`SELECT count(*)::int AS n FROM "${table}"`);const expected=Number(count)+(table==="newsletter_unsubscribe_tokens"?retainedUnsubscribes.length:0);if(row.n!==expected)mismatches.push(table);}
  if(mismatches.length)logger.error({tables:mismatches},"Restored table counts differed from the snapshot and documented security transformations. Keep the target isolated.");
  assert(!mismatches.length,500,"Restored row-count verification failed. Keep workers stopped and investigate the isolated target.");
  await evidence("restore","verified","Database counts/media checksums verified. Authentication artifacts revoked, external jobs quarantined and active contact permissions suspended pending fresh consent.",{backupId:manifest.id,media:manifest.media.length,tables:manifest.tables});
  logger.info({backupId:manifest.id,media:manifest.media.length},"Isolated restore verified. Run migrations before starting web; review quarantined jobs before starting delivery.");
}
try{
  if(command==="backup"||command==="export")await backup();
  else if(command==="restore")await restore();
  else throw Error("Use backup, export, or restore.");
}catch(error:any){logger.error({phase,errorName:error.name,status:error.status,code:typeof error.code==="string"&&/^[A-Z0-9_]{2,32}$/.test(error.code)?error.code:undefined},"Operator action failed. No success was recorded. Check the named phase, prerequisites, target isolation and private bundle permissions; credentials are never printed.");process.exitCode=1;}
finally{await pool.end();}
