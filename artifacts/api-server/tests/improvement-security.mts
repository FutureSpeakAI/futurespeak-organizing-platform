/** Isolated fixture regressions; no external provider delivery or permanent owner activation. */
import assert from "node:assert/strict";
import {randomUUID,randomBytes,createHmac} from "node:crypto";
import {writeFile,mkdir} from "node:fs/promises";
import {query,pool,uid} from "../src/platform/database";
import {tick} from "../src/platform/worker";
import {notificationRecipient} from "../src/platform/notification-eligibility";
import {origin,root} from "../src/platform/config";
import {resolve} from "node:path";

if(process.env.NODE_ENV==="production")throw Error("Run this fixture client only in test mode against an isolated test server.");
const base=process.env.TEST_BASE_URL||"http://127.0.0.1:8080";
const run=randomUUID(),users:string[]=[],records:string[]=[],checks:any[]=[];
const network=`198.51.100.${Number.parseInt(run.slice(0,2),16)%250+1}`;
type Client={id:string,cookie:string,password:string};
async function api(path:string,method="GET",data?:any,client?:Client){
  const response=await fetch(base+"/api"+path,{method,headers:{Origin:origin,"X-Forwarded-For":network,...(data?{"Content-Type":"application/json"}:{}),...(client?{Cookie:client.cookie}:{})},body:data?JSON.stringify(data):undefined,redirect:"manual"});
  if(client){const cookies=new Map(client.cookie.split("; ").filter(Boolean).map(c=>[c.split("=")[0],c]));for(const raw of response.headers.getSetCookie()){const c=raw.split(";")[0];cookies.set(c.split("=")[0],c);}client.cookie=[...cookies.values()].join("; ");}
  assert.match(response.headers.get("content-type")||"",/json/,`${method} ${path} returned non-JSON HTTP ${response.status}`);
  return {status:response.status,body:await response.json(),headers:response.headers};
}
function totp(secret:string){
  const chars="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";let bits="";for(const c of secret)bits+=chars.indexOf(c).toString(2).padStart(5,"0");
  const key=Buffer.from((bits.match(/.{8}/g)||[]).map(b=>parseInt(b,2))),counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));
  const h=createHmac("sha1",key).update(counter).digest();return((h.readUInt32BE(h[h.length-1]&15)&0x7fffffff)%1000000).toString().padStart(6,"0");
}
async function account(label:string){
  const password=randomBytes(24).toString("base64url"),r=await api("/auth/sign-up/email","POST",{name:`Demonstration regression ${label}`,email:`improvement-${run}-${label}@example.invalid`,password});
  assert.equal(r.status,200);const c={id:r.body.user.id,cookie:r.headers.getSetCookie().map(v=>v.split(";")[0]).join("; "),password};users.push(c.id);
  await api("/session","GET",undefined,c);
  const enabled=await api("/auth/two-factor/enable","POST",{password},c);assert.equal(enabled.status,200);
  const secret=new URL(enabled.body.totpURI).searchParams.get("secret")!;
  const verified=await api("/auth/two-factor/verify-totp","POST",{code:totp(secret)},c);assert.equal(verified.status,200);
  assert.equal((await api("/session","GET",undefined,c)).body.mfaVerified,true);
  return c;
}
async function create(who:Client,kind:string,data:any){const r=await api(`/records/${kind}`,"POST",data,who);assert.equal(r.status,201,JSON.stringify(r.body));records.push(r.body.id);return r.body;}
async function update(who:Client,record:any,changes:any){return api(`/records/${record.kind}/${record.id}`,"PATCH",{...record,...changes,data:{...record.data,...changes.data}},who);}
async function action(who:Client,name:string,id:string,value:any={}){return api("/action","POST",{action:name,id,value},who);}
async function check(name:string,fn:()=>Promise<void>){await fn();checks.push({name,status:"passed"});console.log("PASS "+name);}
async function waiting(count:number){
  for(let n=0;n<100;n++){const [r]=await query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE pid<>pg_backend_pid() AND wait_event_type='Lock' AND query LIKE '%content WHERE id=$1 FOR UPDATE%'");if(r.n>=count)return;await new Promise(r=>setTimeout(r,20));}
  throw Error("Actual parent-row interleaving was not established.");
}
let owner:Client,member:Client;
try{
  owner=await account("operator");member=await account("member");
  await query("UPDATE membership SET roles=ARRAY['owner','member'] WHERE user_id=$1",[owner.id]);
  let issue:any,article:any,updateRecord:any;
  await check("Native-MFA member cannot see unpublished issue children; current assigned organizer can; demotion is immediate",async()=>{
    article=await create(owner,"article",{title:"Demonstration regression reporting",body:"Fictional software fixture, not reporting.",status:"published",data:{articleType:"editorial"}});
    issue=await create(owner,"issue",{title:"Demonstration regression issue",body:"Fictional software fixture.",status:"published",data:{discussionId:article.id,organizers:[member.id]}});
    updateRecord=await create(owner,"issue-update",{title:"Demonstration fixture update",body:"No real activity or outcome is claimed.",status:"published",data:{issueId:issue.id,occurredAt:new Date().toISOString(),updateType:"update"}});
    const hidden=await update(owner,issue,{status:"unpublished"});assert.equal(hidden.status,200);issue=hidden.body;
    assert.equal((await api(`/records/issue-update/${updateRecord.id}`,"GET",undefined,member)).status,404);
    await query("UPDATE membership SET roles=ARRAY['organizer','member'] WHERE user_id=$1",[member.id]);
    assert.equal((await api(`/records/issue-update/${updateRecord.id}`,"GET",undefined,member)).status,200);
    await query("UPDATE membership SET roles=ARRAY['member'] WHERE user_id=$1",[member.id]);
    assert.equal((await api(`/records/issue-update/${updateRecord.id}`,"GET",undefined,member)).status,404);
    assert.equal((await api(`/records/issue-update/${updateRecord.id}`,"GET",undefined,owner)).status,200);
  });
  await check("Stale private-draft save and discard cannot remove another tab's newer text",async()=>{
    const key=`comment:${article.id}`;
    const first=await action(member,"save-draft",key,{kind:"comment",recordId:article.id,body:"First private draft"});assert.equal(first.status,200);
    const second=await action(member,"save-draft",key,{kind:"comment",recordId:article.id,body:"Newer private draft",version:first.body.data.version});assert.equal(second.status,200);
    assert.equal((await action(member,"delete-draft",key,{version:first.body.data.version})).status,409);
    assert.equal((await action(member,"save-draft",key,{kind:"comment",recordId:article.id,body:"Stale text",version:first.body.data.version})).status,409);
    const ws=await api("/workspace","GET",undefined,member);assert.equal(ws.body.drafts.find((d:any)=>d.key===key).body,"Newer private draft");
    assert.equal((await action(member,"delete-draft",key,{version:second.body.data.version})).status,200);
    const recreated=await action(member,"save-draft",key,{kind:"comment",recordId:article.id,body:"New generation after discard"});assert.equal(recreated.status,200);
    assert.notEqual(recreated.body.data.version,first.body.data.version);
    assert.equal((await action(member,"delete-draft",key,{version:first.body.data.version})).status,409);
    assert.equal((await action(member,"save-draft",key,{kind:"comment",recordId:article.id,body:"Stale previous generation",version:first.body.data.version})).status,409);
    assert.equal((await action(member,"delete-draft",key,{version:recreated.body.data.version})).status,200);
  });
  await check("Current notification eligibility respects mute, block, unpublication and read state before digest or mail dispatch",async()=>{
    await query('UPDATE "user" SET "emailVerified"=true WHERE id=$1',[member.id]);
    assert.equal((await action(member,"preferences",undefined,{email:true,cadence:"immediate",replies:true})).status,200);
    assert.equal((await action(member,"follow",article.id,{enabled:true})).status,200);
    const reply=await create(owner,"comment",{title:"",body:`Isolated notification suppression ${run}`,status:"published",parent:article.id,data:{}});
    const [notice]=await query("SELECT id FROM notifications WHERE user_id=$1 AND record_id=$2",[member.id,reply.id]);assert.ok(notice);
    const [user]=await query('SELECT email FROM "user" WHERE id=$1',[member.id]);
    const eligible=()=>notificationRecipient(member.id,"immediate","replies",user.email,notice.id);
    assert.ok(await eligible());
    await action(member,"mute",article.id,{enabled:true});assert.equal(await eligible(),null);
    await action(member,"mute",article.id,{enabled:false});assert.ok(await eligible());
    await action(member,"block",owner.id,{enabled:true});assert.equal(await eligible(),null);
    const mailId=uid();await query("INSERT INTO jobs(id,type,record_id,payload,run_at) VALUES($1,'mail',$2,$3,now()+interval '3 hours')",[mailId,reply.id,JSON.stringify({to:user.email,notificationUserId:member.id,notificationId:notice.id,notificationType:"replies",notificationCadence:"immediate"})]);
    try{await tick({jobId:mailId,now:new Date(Date.now()+4*3600000)});assert.equal((await query("SELECT status FROM jobs WHERE id=$1",[mailId]))[0].status,"cancelled");}finally{await query("DELETE FROM jobs WHERE id=$1",[mailId]);}
    await action(member,"block",owner.id,{enabled:false});
    let changed=await update(owner,article,{status:"draft"});assert.equal(changed.status,200);assert.equal(await eligible(),null);
    changed=await update(owner,changed.body,{status:"published"});assert.equal(changed.status,200);
    await action(member,"read-notification",notice.id,{});assert.equal(await eligible(),null);
    assert.equal(await notificationRecipient(member.id,"immediate","digest",user.email),null);
  });
  await check("Disabled delivery is a local setup state, not provider failure evidence",async()=>{
    const keys=["ALLOW_EXTERNAL_DELIVERY","SMTP_URL","MAIL_FROM"];const previous=new Map(keys.map(k=>[k,process.env[k]]));
    Object.assign(process.env,{ALLOW_EXTERNAL_DELIVERY:"false",SMTP_URL:"smtp://mail.example.invalid:587",MAIL_FROM:"fixture@example.invalid"});
    const id=uid();const [{total:before}]=await query("SELECT count(*)::int AS total FROM operation_evidence WHERE operation='provider' AND status='failing'");
    await query("INSERT INTO jobs(id,type,record_id,payload,run_at) VALUES($1,'mail',$2,$3,now()+interval '3 hours')",[id,article.id,JSON.stringify({to:"never-send@example.invalid",subject:"Local preflight fixture",text:"Do not send"})]);
    try{await tick({jobId:id,now:new Date(Date.now()+4*3600000)});assert.equal((await query("SELECT status FROM jobs WHERE id=$1",[id]))[0].status,"needs_setup");const [{total:after}]=await query("SELECT count(*)::int AS total FROM operation_evidence WHERE operation='provider' AND status='failing'");assert.equal(after,before);}
    finally{await query("DELETE FROM jobs WHERE id=$1",[id]);for(const[key,value]of previous){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
  });
  for(const first of ["comment","retarget"]){
    await check(`Actual canonical-root race: ${first} holds the first wait position`,async()=>{
      const a=await create(owner,"article",{title:`Demonstration race ${first}`,body:`Isolated concurrency article fixture ${first}.`,status:"published",data:{articleType:"editorial"}});
      const b=await create(owner,"topic",{title:"Demonstration alternate conversation",body:`Isolated concurrency topic fixture ${first}.`,status:"published",data:{}});
      const root=await create(owner,"issue",{title:"Demonstration canonical race",body:`Isolated concurrency issue fixture ${first}.`,status:"published",data:{discussionId:a.id}});
      const blocker=await pool.connect();await blocker.query("BEGIN");await blocker.query("SELECT id FROM content WHERE id=$1 FOR UPDATE",[a.id]);
      const comment=async()=>{const r=await api("/records/comment","POST",{title:"",body:`Demonstration race reply ${first}`,status:"published",parent:a.id,data:{}},member);if(r.status===201)records.push(r.body.id);return r;};
      const retarget=()=>update(owner,root,{data:{discussionId:b.id}});
      let commentResult:any,retargetResult:any;
      try{
        const one=first==="comment"?comment():retarget();await waiting(1);
        const two=first==="comment"?retarget():comment();await waiting(2);
        await blocker.query("COMMIT");
        const values=await Promise.allSettled([one,two]);
        if(first==="comment"){assert.equal((values[0] as PromiseFulfilledResult<any>).value.status,201);retargetResult=(values[1] as PromiseFulfilledResult<any>).value;assert.equal(retargetResult.status,409);}
        else {retargetResult=(values[0] as PromiseFulfilledResult<any>).value;assert.equal(retargetResult.status,200);commentResult=(values[1] as PromiseFulfilledResult<any>).value;assert.equal(commentResult.status,409);}
        const [savedRoot]=await query("SELECT data->>'discussionId' AS root FROM content WHERE id=$1",[root.id]);assert.equal(savedRoot.root,first==="comment"?a.id:b.id);
      }finally{await blocker.query("ROLLBACK").catch(()=>{});blocker.release();}
    });
  }
  await check("Provider acceptance plus injected database finalization failure is quarantined, never retryable, and finalized locally once",async()=>{
    const social=await create(owner,"social",{title:"Demonstration delivery fixture",body:"",status:"approved",data:{platform:"Bluesky",caption:"No external message is sent."}});
    const [row]=await query("UPDATE content SET status='queued' WHERE id=$1 RETURNING *",[social.id]);
    const job=randomUUID(),fn=`failure_${run.replaceAll("-","")}`;
    await query("INSERT INTO jobs(id,type,record_id,payload,run_at) VALUES($1,'social',$2,$3,now()+interval '2 hours')",[job,social.id,JSON.stringify({approvedRecord:row,queuedVersion:row.version})]);
    await query(`CREATE FUNCTION ${fn}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.id='${job}' AND NEW.status='published' THEN RAISE EXCEPTION 'Isolated finalization fixture' USING ERRCODE='40001'; END IF; RETURN NEW; END $$`);
    await query(`CREATE TRIGGER ${fn} BEFORE UPDATE ON jobs FOR EACH ROW EXECUTE FUNCTION ${fn}()`);
    let calls=0;
    try{await tick({jobId:job,now:new Date(Date.now()+3*3600000),publisher:async()=>{calls++;return "fixture-positive-provider-id";}});}
    finally{await query(`DROP TRIGGER ${fn} ON jobs`);await query(`DROP FUNCTION ${fn}()`);}
    const [result]=await query("SELECT status,provider_id FROM jobs WHERE id=$1",[job]);assert.equal(result.status,"needs_review");assert.equal(result.provider_id,"fixture-positive-provider-id");
    assert.equal((await action(owner,"review-job",job,{decision:"retry",confirmedNotPublished:true})).status,409);
    assert.equal((await action(owner,"retry-job",job)).status,409);
    assert.equal((await action(owner,"reconcile-job",job)).status,200);
    assert.equal(await tick({jobId:job,publisher:async()=>{calls++;return "must-not-run";}}),false);assert.equal(calls,1);
  });
}catch(error:any){checks.push({name:"failure",status:"failed",detail:error.message});process.exitCode=1;console.error(error.stack||error.message);}
finally{
  if(records.length)await query("DELETE FROM jobs WHERE record_id=ANY($1::text[])",[records]).catch(()=>{});
  if(records.length)await query("DELETE FROM content WHERE id=ANY($1::text[])",[records]).catch(()=>{});
  if(users.length)await query('DELETE FROM "user" WHERE id=ANY($1::text[])',[users]).catch(()=>{});
  const directory=resolve(root,"generated-artifacts/gauntlet");await mkdir(directory,{recursive:true});await writeFile(resolve(directory,"improvement-security-results.json"),JSON.stringify({checks,completedAt:new Date().toISOString(),providerEvidence:"Injected acceptance fixture; no actual provider contacted."},null,2));await pool.end();
}
