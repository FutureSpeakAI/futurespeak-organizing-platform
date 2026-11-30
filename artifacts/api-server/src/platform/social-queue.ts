import {query,transaction,assert,uid,audit} from "./database";
import {privileged,type Actor} from "./auth";
import {record} from "./content";
import type {SocialPublicationSnapshot} from "./social";
import {socialConfigured} from "./config";
/** Configuration is injectable only by internal callers for isolated tests.
 * HTTP clients cannot select an adapter or bypass installation configuration. */
export async function queueSocial(who:Actor|null,id:string,retry=false,configured=(platform:string)=>socialConfigured(platform)&&process.env.ALLOW_EXTERNAL_DELIVERY==="true"){
  privileged(who,"owner","administrator");
  return transaction(async client=>{
    await query("SELECT id FROM content WHERE id=$1 FOR UPDATE",[id],client);
    const row=await record(id,client);assert(row.kind==="social",400,"Choose a social draft.");
    assert(retry?["failed","authorization_required","needs_setup"].includes(row.status):row.status==="approved",409,"Approve the draft first, or retry a safely failed post after setup. Ambiguous outcomes require manual review.");
    if(!configured(String(row.data.platform))){
      await query("UPDATE content SET status='needs_setup',version=version+1,updated_at=now() WHERE id=$1",[id],client);
      return {ok:false,message:"Publishing requires provider credentials, approval and external-delivery permission. Nothing was sent."};
    }
    const [previous]=retry?await query("SELECT payload FROM jobs WHERE type='social' AND record_id=$1",[id],client):[];
    const publicationTime=previous?.payload?.approvedRecord?.created_at||row.data.scheduleAt||new Date().toISOString();
    assert(Number.isFinite(Date.parse(publicationTime)),409,"This old publishing attempt lacks a valid timestamp. Cancel it and create a new approved draft.");
    const approvedRecord:SocialPublicationSnapshot={id:row.id,kind:"social",title:row.title,body:row.body,data:row.data,created_at:new Date(publicationTime).toISOString()};
    const payload={platform:row.data.platform,queuedVersion:row.version+1,approvedRecord};
    const jobs=await query("INSERT INTO jobs(id,type,record_id,payload,run_at) VALUES($1,'social',$2,$3,$4) ON CONFLICT(type,record_id) DO UPDATE SET status='queued',payload=$3,run_at=$4,last_error=NULL,locked_at=NULL WHERE jobs.status IN('failed','cancelled','authorization_required','needs_setup') RETURNING id",[uid(),id,JSON.stringify(payload),row.data.scheduleAt||new Date().toISOString()],client);
    assert(jobs.length,409,"An existing publishing attempt must be reviewed before another can be queued.");
    await query("UPDATE content SET status='queued',version=version+1,updated_at=now() WHERE id=$1",[id],client);
    await audit(who.id,retry?"retry-social":"queue-social",id,{},client);
    return {ok:true,message:"Approved post queued with an immutable caption and media snapshot. It is not published yet."};
  });
}
