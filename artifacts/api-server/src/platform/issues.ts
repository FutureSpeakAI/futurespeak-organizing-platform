import {z} from "zod";
import {query,transaction,assert,uid,audit} from "./database";
import {record,readable,serialize,visibilitySql,scoped} from "./content";
import {privileged,type Actor} from "./auth";
import {moduleEnabled} from "./modules";

export async function issueHub(id:string,who:Actor|null){
  const issue=await record(id);
  assert(issue.kind==="issue"&&readable(who,issue)&&moduleEnabled("issue",issue.installation_modules),404,"Issue unavailable.");
  const values:any[]=[id];
  const visible=visibilitySql(who,values,true);
  const rows=await query(`SELECT c.*,p.status AS parent_status,p.kind AS parent_kind,p.author_id AS parent_author_id
    FROM content c LEFT JOIN content p ON p.id=c.parent
    WHERE (c.data->>'issueId'=$1 OR(c.kind='issue-update' AND c.parent=$1)) AND ${visible}
    ORDER BY coalesce(nullif(c.data->>'occurredAt','')::timestamptz,c.updated_at) DESC,c.id`,values);
  const discussion=issue.data.discussionId?await record(issue.data.discussionId).catch(()=>null):issue;
  return {issue:await serialize(issue,who),...(discussion&&readable(who,discussion)&&moduleEnabled("comment",issue.installation_modules)?{discussion:await serialize(discussion,who)}:{}),
    related:await Promise.all(rows.filter(r=>r.kind!=="issue-update").map(r=>serialize(r,who))),
    updates:await Promise.all(rows.filter(r=>r.kind==="issue-update").map(r=>serialize(r,who)))};
}

export async function memberDraft(who:Actor,action:string,key:string,value:any){
  assert(key.length>0&&key.length<=200,400,"Choose a valid draft identifier.");
  if(action==="delete-draft"){
    await transaction(async c=>{
      const [old]=await query("SELECT version FROM member_drafts WHERE user_id=$1 AND draft_key=$2 FOR UPDATE",[who.id,key],c);
      if(!old)return;
      assert(value.version===old.version,409,"This draft changed in another window. Reload before discarding it.");
      await query("DELETE FROM member_drafts WHERE user_id=$1 AND draft_key=$2 AND version=$3",[who.id,key,value.version],c);
    });
    return {ok:true,message:"Private draft removed."};
  }
  const data=z.object({kind:z.enum(["comment","article"]),recordId:z.string().max(200).optional(),body:z.string().max(80000),title:z.string().max(300).optional(),version:z.number().int().positive().optional()}).parse(value);
  if(data.recordId){const target=await record(data.recordId);assert(readable(who,target),404,"Draft destination unavailable.");
    if(data.kind==="comment")assert(["article","topic","initiative","issue"].includes(target.kind)&&!(target.kind==="issue"&&target.data.discussionId),400,"Use the canonical discussion for this draft.");
    else assert(target.kind==="article"&&target.author_id===who.id,403,"Article drafts must be your own.");
  }else assert(data.kind==="article",400,"A comment draft needs a discussion.");
  const row=await transaction(async c=>{
    await query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${who.id}:draft:${key}`],c);
    const [old]=await query("SELECT * FROM member_drafts WHERE user_id=$1 AND draft_key=$2 FOR UPDATE",[who.id,key],c);
    if(old){assert(data.version===old.version,409,"This draft changed in another window. Reload it before saving.");
      assert((data.recordId||null)===old.record_id&&data.kind===old.kind,409,"A draft cannot be moved to a different destination.");
      const [updated]=await query("UPDATE member_drafts SET body=$3,title=$4,version=nextval('member_draft_versions'),updated_at=now() WHERE user_id=$1 AND draft_key=$2 RETURNING *",[who.id,key,data.body,data.title||""],c);return updated;
    }
    assert(!data.version,409,"This draft was removed. Reload before recreating it.");
    const [created]=await query("INSERT INTO member_drafts(user_id,draft_key,record_id,kind,body,title) VALUES($1,$2,$3,$4,$5,$6) RETURNING *",[who.id,key,data.recordId||null,data.kind,data.body,data.title||""],c);return created;
  });
  return {ok:true,message:"Private draft saved.",data:{key:row.draft_key,recordId:row.record_id,kind:row.kind,body:row.body,title:row.title,version:row.version,updatedAt:new Date(row.updated_at).toISOString()}};
}

export async function eventFollowup(who:Actor,action:string,eventId:string,value:any){
  privileged(who,"owner","administrator","organizer");
  const event=await record(eventId);assert(event.kind==="event"&&scoped(who,event),404,"Assigned event unavailable.");
  if(action==="prepare-event-followup"){
    const input=z.object({subject:z.string().trim().min(3).max(200),body:z.string().trim().min(10).max(20000)}).parse(value);
    await query("INSERT INTO organizer_followups(id,event_id,issue_id,created_by,subject,body) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(event_id,created_by,subject,body) DO NOTHING",[uid(),eventId,event.data.issueId||null,who.id,input.subject,input.body]);
    await audit(who.id,action,eventId,{delivery:"not_queued"});
  }
  if(action==="cancel-event-followup"){
    const rows=await query("UPDATE organizer_followups SET status='cancelled',updated_at=now() WHERE id=$1 AND event_id=$2 RETURNING id",[value.followupId,eventId]);assert(rows.length,404,"Follow-up draft not found.");
  }
  // Evaluate consent now, not from a stale recipient snapshot. Nothing here queues mail.
  const recipients=await query(`SELECT u.id,u.name,u.email,co.attendance FROM commitments co JOIN "user" u ON u.id=co.user_id JOIN membership m ON m.user_id=u.id
    WHERE co.record_id=$1 AND co.status='going' AND co.consent=true AND u."emailVerified"=true AND m.status='active' ORDER BY u.name`,[eventId]);
  const drafts=await query("SELECT id,subject,body,status,created_at,updated_at FROM organizer_followups WHERE event_id=$1 ORDER BY updated_at DESC",[eventId]);
  return {ok:true,message:"Private follow-up drafts only. No messages were queued or sent; eligible contacts are rechecked against current consent.",data:{drafts,recipients,eligibleRecipients:recipients.length,delivery:"not_queued"}};
}
