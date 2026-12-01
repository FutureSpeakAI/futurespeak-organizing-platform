import {createHash} from "node:crypto";
import {query,uid} from "./database";
import {integrations,origin} from "./config";

export function providerFingerprint(name:string){
  const prefixes=name==="Email"?["SMTP"]:name==="Media storage"?["MEDIA","S3"]:[name.split(" ")[0].toUpperCase()];
  const keys=Object.keys(process.env).filter(k=>prefixes.some(p=>k.startsWith(p+"_"))||name==="Email"&&k==="MAIL_FROM").sort();
  return createHash("sha256").update(JSON.stringify(keys.map(k=>[k,process.env[k]]))).digest("hex");
}
export async function providerObservation(name:string,status:"verified"|"failing",providerId?:string){
  const integration=integrations().find(p=>p.name.toLowerCase()===name?.toLowerCase());
  if(!integration||integration.status==="needs_setup")return;
  name=integration.name;
  if(name==="Email"){
    try{if(["localhost","127.0.0.1","[::1]","::1"].includes(new URL(process.env.SMTP_URL||"").hostname))return;}catch{return;}
  }
  await query("INSERT INTO operation_evidence(id,operation,status,summary,evidence) VALUES($1,'provider',$2,$3,$4)",[uid(),status,`${name}: ${status==="verified"?"positive provider acceptance observed":"provider request failed; recovery required"}`,JSON.stringify({name,source:"provider",configurationFingerprint:providerFingerprint(name),...(providerId?{providerId}:{}),scope:name.endsWith(" sign-in")?"One state-checked OAuth account exchange/link; recovery, cancellation and other identities require separate checks.":"One delivery response, not blanket verification of every provider workflow."})]);
}
export async function providerStates(){
  const observations=await query("SELECT status,evidence,observed_at FROM operation_evidence WHERE operation='provider' ORDER BY observed_at DESC LIMIT 300");
  return integrations().map(p=>{
    const observed=observations.find(o=>o.evidence.name===p.name&&o.evidence.source==="provider"&&o.evidence.configurationFingerprint===providerFingerprint(p.name));
    return {...p,status:p.status==="needs_setup"?"unconfigured":observed?.status||"configured_unverified",
      ...(observed?{observedAt:new Date(observed.observed_at).toISOString(),verificationScope:observed.evidence.scope}:{}),
      callback:p.name.endsWith(" sign-in")?`${origin}/api/auth/callback/${p.name.split(" ")[0]}`:undefined};
  });
}
export async function operationalHealth(){
  const jobs=await query("SELECT type,status,count(*)::int AS count,min(run_at) AS oldest FROM jobs GROUP BY type,status ORDER BY type,status");
  const evidence=await query("SELECT id,operation,status,summary,evidence,observed_at FROM operation_evidence ORDER BY observed_at DESC LIMIT 30");
  const migrations=await query("SELECT id,applied_at FROM platform_migrations ORDER BY id");
  return {
    observedAt:new Date().toISOString(),jobs,evidence,migrations,
    backups:evidence.find(e=>e.operation==="backup")||{status:"unverified",summary:"No backup evidence recorded for this installation. A test environment restore does not prove this database is backed up."},
    restore:evidence.find(e=>e.operation==="restore")||{status:"unverified",summary:"No restore verification recorded for this installation."},
    update:{status:"unverified",currentRevision:/^[a-f0-9]{40}$/.test(process.env.SOURCE_COMMIT||"")?process.env.SOURCE_COMMIT:null,detail:"Compare the installed revision with the public release notes. No update service or automatic upgrade is assumed."},
    providers:await providerStates(),
    recovery:"Interrupted external deliveries require provider reconciliation before retry. A queued job or saved credential is not evidence of successful delivery."
  };
}
