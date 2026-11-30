import { query,transaction,audit } from "./database";
import { publishSocial,ProviderError } from "./social";
import { deliverMail } from "./mail";
import { logger } from "../lib/logger";
import {dispatchNewsletter} from "./newsletter-campaigns";
import {deleteStoredImage} from "./media";
import {queueMediaDeletion,discardUnusedUploads} from "./media-access";

export async function tick(options:{jobId?:string,publisher?:typeof publishSocial,now?:Date}={}){
  if(!options.jobId){
  await query("DELETE FROM throttle WHERE reset_at<now()-interval '1 day'");
  await transaction(async c=>{
    await discardUnusedUploads(null,c);
    const expired=await query("DELETE FROM media WHERE id IN(SELECT id FROM media WHERE status IN('pending','rejected') AND created_at<now()-interval '1 day' LIMIT 20 FOR UPDATE SKIP LOCKED) RETURNING id,storage_key",[],c);
    for(const image of expired)await queueMediaDeletion(image.storage_key,`expired:${image.id}`,c);
  });
  await query("UPDATE content SET status='published',version=version+1,updated_at=now() WHERE kind='article' AND status='scheduled' AND data->>'scheduledAt'<>'' AND (data->>'scheduledAt')::timestamptz<=now()");
  // A worker lost during an external request may already have published. Never blindly retry it.
  // Dispatch is database-only and atomically commits its cursor/children, so it
  // can safely resume. Actual SMTP/provider requests cannot.
  await query("UPDATE jobs SET status='queued',updated_at=now() WHERE type IN('newsletter-dispatch','media-delete') AND status='publishing' AND locked_at<now()-interval '5 minutes'");
  await query("UPDATE jobs SET status='needs_review',last_error='Worker interrupted. Check provider before retrying.',updated_at=now() WHERE type NOT IN('newsletter-dispatch','media-delete') AND status='publishing' AND locked_at<now()-interval '5 minutes'");
  await query("UPDATE content SET status='needs_review',version=version+1,updated_at=now() WHERE kind='social' AND status='publishing' AND id IN(SELECT record_id FROM jobs WHERE status='needs_review')");
  }
  const job=await transaction(async c=>{
    const [row]=await query("SELECT * FROM jobs WHERE status='queued' AND run_at<=$2 AND ($1::text IS NULL OR id=$1) ORDER BY run_at FOR UPDATE SKIP LOCKED LIMIT 1",[options.jobId||null,options.now||new Date()],c);
    if(!row)return null;
    await query("UPDATE jobs SET status='publishing',attempts=attempts+1,locked_at=now(),updated_at=now() WHERE id=$1",[row.id],c);
    if(row.type==="social"){
      const snapshot=row.payload?.approvedRecord;
      const changed=snapshot?.id===row.record_id&&snapshot.kind==="social"&&Number.isFinite(Date.parse(snapshot.created_at))&&Number.isInteger(row.payload.queuedVersion)?await query("UPDATE content SET status='publishing',version=version+1,updated_at=now() WHERE id=$1 AND status='queued' AND version=$2 RETURNING id",[row.record_id,row.payload.queuedVersion],c):[];
      if(!changed.length){
        await query("UPDATE jobs SET status='needs_review',last_error='Approved snapshot or queued revision is missing or changed. Cancel and create a new approved draft.',updated_at=now() WHERE id=$1",[row.id],c);
        await query("UPDATE content SET status='needs_review',version=version+1,updated_at=now() WHERE id=$1 AND status='queued'",[row.record_id],c);
        return null;
      }
    }
    return {...row,attempts:row.attempts+1};
  });
  if(!job)return false;
  try{
    if(job.type==="media-delete"){
      try{await deleteStoredImage(job.payload.storageKey);await query("UPDATE jobs SET status='completed',payload='{}',last_error=NULL,updated_at=now() WHERE id=$1",[job.id]);}
      catch{await query("UPDATE jobs SET status=$2,last_error='Stored image cleanup failed; retry is safe.',run_at=now()+interval '1 minute',updated_at=now() WHERE id=$1",[job.id,job.attempts<4?"queued":"failed"]);}
      return true;
    }
    if(job.type==="newsletter-dispatch"){await dispatchNewsletter(job);return true;}
    let providerId:string;
    if(job.type==="mail"){
      if(job.payload.newsletterSubscriberId){
        const [eligible]=await query("SELECT n.id FROM newsletter n JOIN newsletter_campaigns c ON c.id=$2 WHERE n.id=$1 AND n.email=$3 AND n.consent=true AND n.confirmed=true AND c.status='delivering'",[job.payload.newsletterSubscriberId,job.payload.newsletterCampaignId,job.payload.to]);
        if(!eligible){await query("UPDATE jobs SET status='cancelled',payload='{}',last_error='Subscription consent or campaign changed; no message sent.',updated_at=now() WHERE id=$1",[job.id]);return true;}
      }
      if(job.payload.notificationUserId){
        const [eligible]=await query('SELECT u.id FROM "user" u JOIN membership m ON m.user_id=u.id WHERE u.id=$1 AND u.email=$2 AND u."emailVerified"=true AND m.status=$3 AND coalesce((m.preferences->>\'email\')::boolean,false)=true AND coalesce((m.preferences->>$4)::boolean,true)=true',[job.payload.notificationUserId,job.payload.to,"active",job.payload.notificationType]);
        if(!eligible){await query("UPDATE jobs SET status='cancelled',payload='{}',last_error='Notification preference or account changed; no message sent.',updated_at=now() WHERE id=$1",[job.id]);return true;}
      }
      providerId=await deliverMail(job.payload);
    }
    else providerId=await(options.publisher||publishSocial)(job.payload.approvedRecord,job.id);
    if(typeof providerId!=="string"||!providerId.trim())throw new ProviderError("Provider returned no confirmed identifier. Check the provider before retrying.",false,true);
    await transaction(async c=>{
      await query("UPDATE jobs SET status=$2,provider_id=$3,updated_at=now() WHERE id=$1",[job.id,job.type==="mail"?"sent":"published",providerId],c);
      if(job.type==="mail")await query("UPDATE jobs SET payload='{}' WHERE id=$1",[job.id],c);
      if(job.type==="social")await query("UPDATE content SET status='published',data=data||$2,version=version+1,updated_at=now() WHERE id=$1",[job.record_id,JSON.stringify({providerId})],c);
      await audit(null,`${job.type}.provider_confirmed`,job.record_id||job.id,{providerId},c);
    });
  }catch(error:any){
    const preAcceptance=error.code==="EDNS"||error.code==="ECONNREFUSED"||error.syscall==="connect"||error.responseCode>=400&&error.responseCode<500;
    const mailRetry=job.type==="mail"&&preAcceptance&&job.attempts<4;
    const retry=(error instanceof ProviderError&&error.retryable&&job.attempts<4)||mailRetry;
    const mailAmbiguous=job.type==="mail"&&!preAcceptance&&["ESOCKET","ECONNECTION","ETIMEDOUT"].includes(error.code);
    const ambiguous=error instanceof ProviderError&&error.ambiguous||mailAmbiguous;
    const authorizationRequired=[401,403].includes(error.status)||error.code==="EAUTH";
    const setupRequired=error.status===503&&!(error instanceof ProviderError);
    const state=retry?"queued":ambiguous?"needs_review":authorizationRequired?"authorization_required":setupRequired?"needs_setup":"failed";
    const message=mailAmbiguous?"Mail acceptance is uncertain. Check the provider before any retry.":error instanceof ProviderError||error.status?String(error.message).slice(0,300):"Background work failed. Check provider configuration; no success was recorded.";
    await transaction(async client=>{
      await query("SELECT id FROM jobs WHERE id=$1 FOR UPDATE",[job.id],client);
      await query("UPDATE jobs SET status=$2,last_error=$3,run_at=now()+interval '5 minutes',updated_at=now() WHERE id=$1",[job.id,state,message],client);
      if(job.type==="social"){
        const changed=await query("UPDATE content SET status=$2,data=data||$3,version=version+1,updated_at=now() WHERE id=$1 RETURNING version",[job.record_id,state,JSON.stringify({lastError:message})],client);
        if(changed[0])await query("UPDATE jobs SET payload=jsonb_set(payload,'{queuedVersion}',to_jsonb($2::int)) WHERE id=$1",[job.id,changed[0].version],client);
      }
    });
    logger.warn({jobId:job.id,type:job.type,state},"Background job did not complete");
  }
  return true;
}
let running=false;
export function startWorker(){
  const run=async()=>{if(running)return;running=true;try{for(let count=0;count<5;count++){if(!await tick())break;}}catch{logger.error("Background worker tick failed");}finally{running=false;}};
  void run();const interval=setInterval(()=>void run(),5000);interval.unref();return interval;
}
if(process.argv[1]?.endsWith("/worker.ts")){startWorker();setInterval(()=>{},60000);logger.info("Durable job worker started");}
