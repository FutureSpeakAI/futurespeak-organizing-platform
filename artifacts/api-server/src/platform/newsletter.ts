import {z} from "zod";
import {query,assert,uid,transaction,throttle} from "./database";
import {hash,newToken,queueMail} from "./mail";
import {origin} from "./config";
export async function newsletterAction(action:string,value:any,ip:string){
  if(action==="newsletter"){
    const email=z.string().email().max(254).parse(value.email).toLowerCase();assert(value.optIn===true,400,"Explicit opt-in is required.");
    const message=!process.env.SMTP_URL?"Request recorded. Email delivery is not configured; no email was sent. Subscription status is not disclosed here.":process.env.ALLOW_EXTERNAL_DELIVERY==="true"?"Request received. A confirmation may be queued if needed; delivery and subscription status are not disclosed here.":"Request recorded. Only local email previews are enabled; no email was sent. Subscription status is not disclosed here.";
    await throttle(`newsletter:${ip}`,5,3600);
    await transaction(async client=>{
      // Serialize repeated requests for the same address; do not invalidate a
      // confirmation link or enqueue duplicate mail when someone double-clicks.
      await query("SELECT pg_advisory_xact_lock(hashtext($1))",[`newsletter:${email}`],client);
      const [existing]=await query("SELECT * FROM newsletter WHERE email=$1 FOR UPDATE",[email],client);
      if(existing?.consent&&(!process.env.SMTP_URL||existing.confirmed||existing.confirmation_requested_at&&Date.now()-new Date(existing.confirmation_requested_at).getTime()<600000))return;
      if(process.env.SMTP_URL)await throttle(`newsletter-address:${hash(email)}`,2,3600,client);
      const confirmation=newToken(),unsubscribe=newToken();const id=existing?.id||uid();
      if(existing?.token_hash)await query("INSERT INTO newsletter_unsubscribe_tokens(token_hash,subscriber_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[existing.token_hash,id],client);
      await query("INSERT INTO newsletter(id,email,consent,confirmed,token_hash,confirmation_requested_at) VALUES($1,$2,true,false,$3,$4) ON CONFLICT(email) DO UPDATE SET consent=true,confirmed=false,confirmed_at=NULL,unsubscribed_at=NULL,token_hash=excluded.token_hash,confirmation_requested_at=excluded.confirmation_requested_at",[id,email,confirmation.tokenHash,process.env.SMTP_URL?new Date():null],client);
      await query("INSERT INTO newsletter_unsubscribe_tokens(token_hash,subscriber_id) VALUES($1,$2) ON CONFLICT DO NOTHING",[unsubscribe.tokenHash,id],client);
      if(!existing?.consent)await query("INSERT INTO consent_history(id,subject_id,purpose,granted) VALUES($1,$2,'newsletter',true)",[uid(),id],client);
      if(process.env.SMTP_URL)await queueMail(email,"Confirm newsletter signup",`Confirm your signup: ${origin}/newsletter/confirm?token=${confirmation.token}\nUnsubscribe: ${origin}/unsubscribe?token=${unsubscribe.token}`,"newsletter",`newsletter:${id}:${confirmation.tokenHash}`,client);
    });
    return {ok:true,message};
  }
  assert(typeof value.token==="string"&&value.token.length>20,400,"A valid subscription link is required.");
  return transaction(async client=>{
    if(action==="newsletter-confirm"){
      const [subscriber]=await query("SELECT * FROM newsletter WHERE token_hash=$1 AND consent=true FOR UPDATE",[hash(value.token)],client);
      assert(subscriber,404,"This confirmation link is invalid or unsubscribed.");
      if(!subscriber.confirmed){
        await query("UPDATE newsletter SET confirmed=true,confirmed_at=now() WHERE id=$1",[subscriber.id],client);
        await query("INSERT INTO consent_history(id,subject_id,purpose,granted) VALUES($1,$2,'newsletter-confirmed',true)",[uid(),subscriber.id],client);
      }
      return {ok:true,message:"Newsletter signup confirmed. Delivery depends on the configured sending provider."};
    }
    assert(action==="unsubscribe",404,"Unknown newsletter operation.");
    const [subscriber]=await query("SELECT n.* FROM newsletter n WHERE n.token_hash=$1 OR EXISTS(SELECT 1 FROM newsletter_unsubscribe_tokens t WHERE t.subscriber_id=n.id AND t.token_hash=$1) FOR UPDATE",[hash(value.token)],client);
    assert(subscriber,404,"This subscription link is invalid.");
    if(subscriber.consent){
      await query("UPDATE newsletter SET consent=false,confirmed=false,unsubscribed_at=now() WHERE id=$1",[subscriber.id],client);
      await query("INSERT INTO consent_history(id,subject_id,purpose,granted) VALUES($1,$2,'newsletter',false)",[uid(),subscriber.id],client);
    }
    return {ok:true,message:"You are unsubscribed."};
  });
}
