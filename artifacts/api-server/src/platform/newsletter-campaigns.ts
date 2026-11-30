import {z} from "zod";
import {query,transaction,assert,uid,audit} from "./database";
import {privileged,type Actor} from "./auth";
import {clean} from "./content";
import {newToken,queueMail} from "./mail";
import {origin} from "./config";

const draft=z.object({subject:z.string().trim().min(3).max(180),body:z.string().trim().min(10).max(40000),version:z.number().int().min(1).optional()});
export async function newsletterCampaignAction(action:string,id:string,value:any,who:Actor){
  privileged(who,"owner","administrator","editor");
  if(action==="newsletter-campaigns"){
    const page=Math.max(1,Number(value.page)||1);const term=String(value.q||"").slice(0,100);
    const filters=["draft","review","approved","queued","delivering","completed","cancelled"];const status=filters.includes(value.status)?value.status:"";
    const rows=await query(`SELECT c.*,
      (SELECT status FROM jobs WHERE type='newsletter-dispatch' AND record_id=c.id) AS dispatch_status,
      (SELECT last_error FROM jobs WHERE type='newsletter-dispatch' AND record_id=c.id) AS dispatch_error,
      count(d.job_id)::int AS recipients,
      count(*) FILTER(WHERE j.status='sent')::int AS accepted,
      count(*) FILTER(WHERE j.status='queued' OR j.status='publishing')::int AS pending,
      count(*) FILTER(WHERE j.status='failed')::int AS failed,
      count(*) FILTER(WHERE j.status='needs_review')::int AS uncertain,
      count(*) FILTER(WHERE j.status='cancelled')::int AS cancelled
      FROM newsletter_campaigns c LEFT JOIN newsletter_deliveries d ON d.campaign_id=c.id LEFT JOIN jobs j ON j.id=d.job_id
      WHERE($1='' OR c.subject ILIKE '%'||$1||'%') AND($2='' OR c.status=$2)
      GROUP BY c.id ORDER BY c.created_at DESC LIMIT 20 OFFSET $3`,[term,status,(page-1)*20]);
    const [{total}]=await query("SELECT count(*)::int AS total FROM newsletter_campaigns WHERE($1='' OR subject ILIKE '%'||$1||'%') AND($2='' OR status=$2)",[term,status]);
    const [{eligible}]=await query("SELECT count(*)::int AS eligible FROM newsletter WHERE consent=true AND confirmed=true");
    return {ok:true,data:{campaigns:rows.map(row=>({...row,deliveryStatus:row.status==="queued"&&row.dispatch_status==="failed"?"failed":row.status==="delivering"&&row.pending===0?(row.uncertain?"needs_review":row.failed?"partial_failure":"completed"):row.status})),total,pages:Math.max(1,Math.ceil(total/20)),eligible,
      mail:!process.env.SMTP_URL||!process.env.MAIL_FROM?"needs_setup":process.env.ALLOW_EXTERNAL_DELIVERY!=="true"?"delivery_disabled":"configured_unverified"}};
  }
  if(action==="newsletter-campaign-save"){
    const input=draft.parse(value);const data=draft.parse({...input,subject:clean(input.subject).replace(/[\r\n]+/g," "),body:clean(input.body)});
    if(!id){
      id=uid();await query("INSERT INTO newsletter_campaigns(id,subject,body,created_by) VALUES($1,$2,$3,$4)",[id,clean(data.subject),clean(data.body),who.id]);
    }else{
      assert(data.version,400,"Reload the current revision before saving.");
      const rows=await query("UPDATE newsletter_campaigns SET subject=$2,body=$3,status='draft',version=version+1,approved_by=NULL,approved_at=NULL,updated_at=now() WHERE id=$1 AND version=$4 AND status IN('draft','review','approved') RETURNING id",[id,clean(data.subject),clean(data.body),data.version]);
      assert(rows.length,409,"This issue changed or was queued. Reload before editing; your unsaved text has not been overwritten.");
    }
    await audit(who.id,action,id);return {ok:true,message:"Newsletter draft saved. Nothing was sent.",data:{id}};
  }
  return transaction(async client=>{
    const [campaign]=await query("SELECT * FROM newsletter_campaigns WHERE id=$1 FOR UPDATE",[id],client);assert(campaign,404,"Newsletter issue not found.");
    if(action==="newsletter-campaign-review"){
      assert(campaign.status==="draft",409,"Only a saved draft can enter review.");
      await query("UPDATE newsletter_campaigns SET status='review',version=version+1,updated_at=now() WHERE id=$1",[id],client);
    }else if(action==="newsletter-campaign-approve"){
      assert(campaign.status==="review",409,"Save and submit the issue for review first.");
      await query("UPDATE newsletter_campaigns SET status='approved',approved_by=$2,approved_at=now(),version=version+1,updated_at=now() WHERE id=$1",[id,who.id],client);
    }else if(action==="newsletter-campaign-queue"){
      if(["queued","delivering","completed"].includes(campaign.status))return {ok:true,message:"This issue was already queued. No duplicate delivery was created."};
      assert(campaign.status==="approved",409,"An explicit approval is required before queuing.");
      assert(process.env.SMTP_URL&&process.env.MAIL_FROM,503,"SMTP and sender setup are required. Nothing was queued or sent.");
      assert(process.env.ALLOW_EXTERNAL_DELIVERY==="true",503,"Delivery is disabled. The approved draft was retained; nothing was queued or sent.");
      const scheduled=value.scheduledAt?z.string().datetime().parse(value.scheduledAt):new Date().toISOString();
      await query("UPDATE newsletter_campaigns SET status='queued',scheduled_at=$2,updated_at=now() WHERE id=$1",[id,scheduled],client);
      await query("INSERT INTO jobs(id,type,record_id,payload,run_at) VALUES($1,'newsletter-dispatch',$2,'{}',$3) ON CONFLICT(type,record_id) DO NOTHING",[uid(),id,scheduled],client);
    }else if(action==="newsletter-campaign-cancel"){
      assert(value.confirmation==="CANCEL ISSUE",400,"Type CANCEL ISSUE to stop unsent deliveries.");
      await query("UPDATE newsletter_campaigns SET status='cancelled',updated_at=now() WHERE id=$1",[id],client);
      await query("UPDATE jobs SET status='cancelled',payload='{}',updated_at=now() WHERE status='queued' AND(type='newsletter-dispatch' AND record_id=$1 OR id IN(SELECT job_id FROM newsletter_deliveries WHERE campaign_id=$1))",[id],client);
    }else if(action==="newsletter-campaign-retry"){
      assert(["delivering","queued"].includes(campaign.status),409,"Only failed work for an active issue may be retried.");
      const retried=await query("UPDATE jobs SET status='queued',run_at=now(),updated_at=now() WHERE status='failed' AND(type='newsletter-dispatch' AND record_id=$1 OR id IN(SELECT job_id FROM newsletter_deliveries WHERE campaign_id=$1)) RETURNING id",[id],client);
      assert(retried.length,409,"No safely failed deliveries are available. Uncertain acceptance requires human provider review, not automatic retry.");
    }else assert(false,400,"Unknown newsletter operation.");
    await audit(who.id,action,id,{},client);
    return {ok:true,message:action==="newsletter-campaign-queue"?"Issue queued, not sent. Eligibility is checked again for every recipient.":action==="newsletter-campaign-cancel"?"Unsent deliveries cancelled. Already accepted or in-flight mail cannot be recalled.":action==="newsletter-campaign-retry"?"Failed deliveries queued for retry; uncertain deliveries were not retried.":"Newsletter workflow saved. No message was sent."};
  });
}
/** Expand once, atomically. Every child has a stable identity; retries cannot duplicate it. */
export async function dispatchNewsletter(job:any){
  return transaction(async client=>{
    const [campaign]=await query("SELECT * FROM newsletter_campaigns WHERE id=$1 FOR UPDATE",[job.record_id],client);
    if(!campaign||campaign.status!=="queued"){
      await query("UPDATE jobs SET status='cancelled',updated_at=now() WHERE id=$1",[job.id],client);return;
    }
    assert(process.env.SMTP_URL&&process.env.MAIL_FROM&&process.env.ALLOW_EXTERNAL_DELIVERY==="true",503,"Newsletter delivery is not enabled.");
    const subscribers=await query("SELECT id,email FROM newsletter WHERE consent=true AND confirmed=true ORDER BY id",[],client);
    for(const subscriber of subscribers){
      const token=newToken();
      await query("INSERT INTO newsletter_unsubscribe_tokens(token_hash,subscriber_id) VALUES($1,$2)",[token.tokenHash,subscriber.id],client);
      const jobId=await queueMail(subscriber.email,campaign.subject,`${campaign.body}\n\nYou explicitly subscribed to this newsletter.\nUnsubscribe: ${origin}/unsubscribe?token=${token.token}`,"newsletter-issue",`newsletter:${campaign.id}:${subscriber.id}`,client,{newsletterSubscriberId:subscriber.id,newsletterCampaignId:campaign.id});
      await query("INSERT INTO newsletter_deliveries(campaign_id,subscriber_id,job_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",[campaign.id,subscriber.id,jobId],client);
    }
    await query("UPDATE newsletter_campaigns SET status=$2,updated_at=now() WHERE id=$1",[campaign.id,subscribers.length?"delivering":"completed"],client);
    await query("UPDATE jobs SET status='completed',last_error=$2,updated_at=now() WHERE id=$1",[job.id,subscribers.length?null:"No eligible confirmed subscribers; no email was queued."],client);
    await audit(null,"newsletter.dispatched",campaign.id,{eligibleRecipients:subscribers.length},client);
  });
}
