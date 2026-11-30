import sanitizeHtml from "sanitize-html";
import {decodeHTML} from "entities";
import { z } from "zod";
import {syncMediaReferences} from "./media-access";
import {lockOrganizingParents} from "./organizing-locks";
import { query, assert, uid, transaction, audit, throttle } from "./database";
import { hasRole, privileged, requireActor, type Actor } from "./auth";
import type { PoolClient } from "pg";
import {notify} from "./notifications";

export const kinds = ["article","topic","comment","initiative","event","task","report","appeal","ad","social","inquiry","achievement-rule"] as const;
export const editor = (a: Actor | null) => hasRole(a,"owner","administrator","editor");
export const moderator = (a: Actor | null) => hasRole(a,"owner","administrator","moderator");
export const manager = (a: Actor | null) => hasRole(a,"owner","administrator");
export const clean = (s: string) => decodeHTML(sanitizeHtml(s,{allowedTags:[],allowedAttributes:{}})).trim();
export const safeUrl = (s: string, optional = true) => {
  if (!s && optional) return "";
  try { const url = new URL(s); assert(["https:","http:"].includes(url.protocol) && !url.username && !url.password,400,"Use an http or https URL."); return url.toString(); }
  catch { assert(false,400,"Use a valid http or https URL."); }
};
const string = z.string().max(2000).optional();
const strings = z.array(z.string().max(2000)).max(30).optional();
const date = z.string().datetime({offset:true}).optional().or(z.literal(""));
const schemas: Record<string,z.ZodType<any>> = {
  article:z.object({excerpt:string,byline:string,tags:strings,sourceLinks:strings,contentType:z.enum(["editorial","opinion","member"]).optional(),image:string,imageAlt:string,scheduledAt:date,correction:string}),
  topic:z.object({tags:strings,pinned:z.boolean().optional(),locked:z.boolean().optional()}),
  comment:z.object({replyTo:string,sourceLinks:strings}),
  initiative:z.object({objective:string,organizers:strings,resources:strings,relatedArticles:strings,status:string}),
  event:z.object({startsAt:date,endsAt:date,timezone:string,venue:string,onlineUrl:string,venueVisibility:z.enum(["public","participants"]).optional(),accessibility:string,capacity:z.coerce.number().int().min(1).max(100000).optional(),initiativeId:string,organizers:strings}),
  task:z.object({initiativeId:string,eventId:string,organizers:strings,dueAt:date}),
  report:z.object({targetId:z.string().min(1),reason:z.string().min(3).max(2000)}),
  appeal:z.object({reason:z.string().min(3).max(2000)}),
  ad:z.object({image:string,imageAlt:string,url:string,startsAt:date,endsAt:date,placement:z.enum(["home","article","community","events"]).optional(),topics:strings}),
  social:z.object({platform:z.enum(["Bluesky","Mastodon","Facebook","Instagram","LinkedIn","X"]),scheduleAt:date,caption:string,image:string,imageAlt:string,articleId:string,recordId:string}),
  inquiry:z.object({name:string,email:z.string().email(),message:z.string().min(3).max(5000)}),
  "achievement-rule":z.object({event:z.enum(["onboarding","helpful-answer","accepted-source","volunteer-confirmed"])}),
};
export function normalized(input: any, kind: string) {
  assert(kinds.includes(kind as any),404,"Unknown content type.");
  const parsed = schemas[kind].safeParse(input.data || {});
  assert(parsed.success,400,parsed.success ? "" : parsed.error.issues.map(i=>`${i.path.join(".")}: ${i.message}`).join("; "));
  const data = parsed.data;
  for (const key of ["image","onlineUrl","url"]) if (data[key] && !String(data[key]).startsWith("/api/media/")) data[key] = safeUrl(data[key]);
  for (const key of ["sourceLinks","resources"]) if(data[key]) data[key] = data[key].map((s:string)=>safeUrl(s,false));
  if (data.timezone) try { new Intl.DateTimeFormat("en",{timeZone:data.timezone}).format(); } catch { assert(false,400,"Choose a valid IANA timezone."); }
  if (kind==="event" && input.status==="published") {
    assert(data.startsAt && data.timezone && (data.venue || data.onlineUrl),400,"Published events need a date, timezone and venue or online URL.");
    if (data.endsAt) assert(new Date(data.endsAt)>new Date(data.startsAt),400,"The end time must follow the start time.");
  }
  if (kind==="ad" && input.status==="approved") assert(data.image && data.imageAlt && data.url && data.startsAt && data.endsAt && new Date(data.endsAt)>new Date(data.startsAt),400,"Approved ads require accessible creative, destination, and a valid date range.");
  if (kind==="article" && input.status==="scheduled") assert(data.scheduledAt && new Date(data.scheduledAt)>new Date(),400,"Choose a future publication date.");
  return { title:clean(input.title || ""), body:clean(input.body || ""), status:input.status, category:clean(input.category||""),parent:input.parent||null,data };
}
export function scoped(who: Actor | null, row: any) {
  return manager(who) || !!who && hasRole(who,"organizer") && (row.author_id===who.id || (Array.isArray(row.data.organizers) && row.data.organizers.includes(who.id)));
}
export function readable(who: Actor | null, row: any) {
  const strong=!!who?.twoFactorEnabled&&!!who?.mfaVerified;
  if(row.kind==="comment"&&!["published","locked","cancelled"].includes(row.parent_status)&&!(who&&(row.parent_author_id===who.id||strong&&(row.parent_kind==="article"&&editor(who)||row.parent_kind==="topic"&&moderator(who)))))return false;
  if (row.kind==="report" || row.kind==="appeal") return strong&&moderator(who) || !!who && (row.author_id===who.id||row.kind==="report"&&row.data.subjectId===who.id);
  if (["social","ad","inquiry"].includes(row.kind)) return strong&&manager(who) || row.kind==="ad" && activeAd(row);
  if (row.kind==="achievement-rule") return row.status==="enabled" || strong&&manager(who);
  if (["published","cancelled","locked"].includes(row.status)) return true;
  return !!who && (row.author_id===who.id || strong&&(editor(who) && row.kind==="article" || moderator(who) && ["comment","topic"].includes(row.kind) || ["event","initiative","task"].includes(row.kind) && scoped(who,row)));
}
/** SQL equivalent for accurate, authorized pagination without a hidden result cap. */
export function visibilitySql(who:Actor|null,values:any[],publicOnly=false){
  values.push(who?.id||"");const user=`$${values.length}`;
  const strong=!!who?.twoFactorEnabled&&!!who?.mfaVerified;
  const flag=(condition:boolean)=>condition?"TRUE":"FALSE";
  const manage=flag(strong&&manager(who));const edit=flag(strong&&editor(who));const mod=flag(strong&&moderator(who));
  const own=`c.author_id=${user}`;
  const scope=`(${manage} OR ${own} OR coalesce(c.data->'organizers','[]'::jsonb) ? ${user})`;
  const status="c.status IN('published','locked','cancelled')";
  const ad="c.status='approved' AND nullif(c.data->>'startsAt','')::timestamptz<=now() AND nullif(c.data->>'endsAt','')::timestamptz>now()";
  const generic=publicOnly?status:`(${status} OR ${own} OR (${edit} AND c.kind='article') OR (${mod} AND c.kind IN('topic','comment')) OR (${flag(strong)} AND c.kind IN('initiative','event','task') AND ${scope}))`;
  const parent=publicOnly?"p.status IN('published','locked','cancelled')":`(p.status IN('published','locked','cancelled') OR p.author_id=${user} OR (${edit} AND p.kind='article') OR (${mod} AND p.kind='topic'))`;
  const visibility=`CASE
    WHEN c.kind IN('report','appeal') THEN (${mod} OR ${own} OR (c.kind='report' AND c.data->>'subjectId'=${user}))
    WHEN c.kind IN('social','inquiry') THEN ${publicOnly?"FALSE":manage}
    WHEN c.kind='ad' THEN (${publicOnly?"FALSE":manage} OR (${ad}))
    WHEN c.kind='achievement-rule' THEN (c.status='enabled' OR ${publicOnly?"FALSE":manage})
    ELSE (${generic}) END`;
  return `(${visibility}) AND(c.kind<>'comment' OR (${parent}))`;
}
export function activeAd(row: any) { return row.status==="approved" && new Date(row.data.startsAt)<=new Date() && new Date(row.data.endsAt)>new Date(); }
export async function record(id: string, client?: PoolClient) {
  const [row] = await query("SELECT c.*,p.status AS parent_status,p.kind AS parent_kind,p.author_id AS parent_author_id,coalesce(u.name,c.author_name) AS public_name FROM content c LEFT JOIN \"user\" u ON u.id=c.author_id LEFT JOIN content p ON p.id=c.parent WHERE c.id=$1",[id],client);
  assert(row,404,"This item was not found."); return row;
}
export async function serialize(row: any, who: Actor | null = null, client?: PoolClient) {
  const [counts] = await query(`SELECT (SELECT count(*)::int FROM content WHERE parent=$1 AND kind='comment' AND status IN('published','locked')) AS replies,
   (SELECT count(*)::int FROM interactions WHERE record_id=$1 AND type='helpful') AS helpful`,[row.id],client);
  let data = {...row.data};
  if (row.kind==="event") {
    const [counts] = await query("SELECT count(*) FILTER(WHERE status='going')::int AS going,count(*) FILTER(WHERE status='waitlisted')::int AS waitlisted FROM commitments WHERE record_id=$1",[row.id],client);
    data={...data,...counts};
    if(data.venueVisibility==="participants"&&!(who&&(row.author_id===who.id||who.mfaVerified&&scoped(who,row)))){
      const participant=who?await query("SELECT id FROM commitments WHERE record_id=$1 AND user_id=$2 AND status='going'",[row.id,who.id],client):[];
      if(!participant.length)data={...data,venue:"",onlineUrl:"",locationRestricted:true};
    }
  }
  return { id:row.id,kind:row.kind,title:row.title,body:row.body,status:row.status,category:row.category,parent:row.parent||undefined,
    authorId:row.author_id||undefined,authorName:row.public_name||row.author_name,version:row.version,data,
    demonstration:row.demonstration,createdAt:new Date(row.created_at).toISOString(),updatedAt:new Date(row.updated_at).toISOString(),replyCount:counts.replies,reactions:counts.helpful };
}
export function writePermission(who: Actor | null, kind: string, input: any, existing?: any) {
  requireActor(who);
  assert(who.status==="active"||kind==="appeal",403,"Your account is restricted. You may review notices and submit an appeal.");
  const own = !existing || existing.author_id===who.id;
  if (kind==="article") {
    if (editor(who)) privileged(who,"owner","administrator","editor");
    else assert(own && ["draft","submitted"].includes(input.status) && (!existing || ["draft","submitted"].includes(existing.status)),403,"Contributors can edit their own drafts and submissions only.");
    assert(["draft","submitted","review","scheduled","published","unpublished"].includes(input.status),400,"Invalid editorial status.");
  } else if (["event","initiative","task"].includes(kind)) {
    privileged(who,"owner","administrator","organizer");
    if(existing) assert(scoped(who,existing),403,"You can only manage organizing records assigned to you.");
    assert(["draft","published","cancelled"].includes(input.status),400,"Invalid organizing status.");
  } else if(["ad","social","achievement-rule","inquiry"].includes(kind)) {
    privileged(who,"owner","administrator");
    const statuses:Record<string,string[]> = {ad:["draft","pending","approved","rejected"],social:["draft","approved"],"achievement-rule":["enabled","disabled"],inquiry:["open","closed"]};
    assert(statuses[kind].includes(input.status),400,"Invalid workflow status.");
    if (kind==="social" && existing) assert(!["queued","publishing","needs_review","published"].includes(existing.status),409,"Queued, uncertain, publishing or published posts are frozen. Review the job or create a new draft.");
  } else if(["topic","comment"].includes(kind)) {
    assert(own || moderator(who),403,"You can edit only your own contributions.");
    if(existing && !own) privileged(who,"owner","administrator","moderator");
    assert(input.status==="published",403,"Use the moderation workflow to change visibility.");
    assert(!existing || existing.status==="published",403,"This content is locked or hidden; appeal or contact moderation.");
  } else if(kind==="report") {
    assert(!existing,403,"Reports cannot be overwritten."); assert(input.status==="open",400,"Reports must begin open.");
  } else if(kind==="appeal") {
    assert(!existing && input.status==="open",400,"Appeals must begin open.");
  }
}
export async function saveRecord(who: Actor | null, kind: string, input: any, ip: string, id?: string) {
  requireActor(who);
  assert(!input.website,400,"Unable to accept this submission.");
  const before = id ? await record(id) : undefined;
  assert(!before||before.kind===kind,404,"Content not found.");
  writePermission(who,kind,input,before);
  assert(!before||input.version===before.version,409,"This content changed. Reload the current revision before reapplying your edits.");
  const val=normalized(input,kind);
  if(["article","topic"].includes(kind)){
    for(const flag of ["pinned","locked"]){
      const requested=input.data?.[flag];
      assert(requested===undefined||requested===!!before?.data?.[flag],403,"Use the reasoned discussion moderation controls to change locks or pins.");
      if(before?.data?.[flag]!==undefined)val.data[flag]=before.data[flag];
      else delete val.data[flag];
    }
  }
  if(kind==="article"&&!editor(who))val.data.contentType="member";
  if(kind==="social"&&val.data.recordId){const target=await record(val.data.recordId);assert(target.kind==="article"&&readable(null,target),400,"Social previews may reference only a public article.");}
  if(kind==="report"){const target=await record(val.data.targetId);assert(readable(who,target)&&["article","topic","comment","event","initiative"].includes(target.kind),404,"Reportable content was not found.");val.data.targetKind=target.kind;}
  if(["article","topic","initiative","event","task","ad","social","achievement-rule"].includes(kind)) assert(val.title.length>=3,400,"Enter a title of at least three characters.");
  if(["topic","comment","report","appeal"].includes(kind)) {
    assert(val.body.length>=3 || kind==="report",400,"Please add at least three characters.");
    await throttle(`post-ip:${ip}`,25,300); await throttle(`post-user:${who.id}`,12,300);
    const probation = Date.now()-new Date(who.createdAt).getTime()<86400000;
    if(probation) { await throttle(`probation:${who.id}`,4,600); assert((val.body.match(/https?:\/\//g)||[]).length<=1,400,"New members may include one link per contribution."); }
    const duplicate=await query("SELECT id FROM content WHERE author_id=$1 AND body=$2 AND kind=$3 AND created_at>now()-interval '1 day' AND id<>$4",[who.id,val.body,kind,id||""]);
    assert(!duplicate.length,409,"You already submitted this contribution.");
  }
  if(kind==="comment") {
    if(before){
      if(input.parent===undefined)val.parent=before.parent;
      assert(val.parent===before.parent,400,"A posted reply cannot be moved between conversations.");
      assert(input.data?.replyTo===undefined||input.data.replyTo===(before.data.replyTo||undefined),400,"A posted reply's threading cannot be changed. You can still edit its text.");
      if(before.data.replyTo)val.data.replyTo=before.data.replyTo;else delete val.data.replyTo;
    }
    assert(val.parent,400,"A comment needs a conversation."); const root=await record(val.parent);
    assert(root.status!=="locked"&&!root.data.locked,423,"This discussion is locked. New replies and edits are not currently accepted.");
    assert(["article","topic","initiative"].includes(root.kind) && root.status==="published",403,"This conversation is not open.");
    if(val.data.replyTo) { const reply=await record(val.data.replyTo); assert(reply.parent===root.id && reply.kind==="comment",400,"Reply must belong to this conversation.");assert(reply.id!==id&&reply.status==="published"&&readable(who,reply),404,"This reply target is no longer available."); if(reply.data.replyTo){const ancestor=await record(reply.data.replyTo); assert(ancestor.id!==id&&ancestor.parent===root.id&&!ancestor.data.replyTo,400,"Reply nesting is limited to two levels and cannot contain cycles.");} }
  }
  if(kind==="report") { const target=await record(val.data.targetId); assert(readable(who,target),404,"Content not found."); }
  if(kind==="appeal") {
    assert(val.parent,400,"Choose a moderation notice or account restriction.");
    if(val.parent==="account")assert(who.status!=="active",400,"There is no active account restriction to appeal.");
    else { const target=await record(val.parent);assert(target.author_id===who.id||target.kind==="report"&&target.data.subjectId===who.id,403,"You can appeal only a decision affecting your own account or contribution."); }
  }
  return transaction(async client=>{
    const recordId=id||uid();
    if(["event","task"].includes(kind))await lockOrganizingParents(client,before?.data,val.data);
    if(!before&&!["comment","topic","report","appeal"].includes(kind)){
      await query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",[`${who.id}:${kind}:${val.title}:${val.body}`],client);
      const [duplicate]=await query("SELECT * FROM content WHERE author_id=$1 AND kind=$2 AND title=$3 AND body=$4 AND data=$5 AND status=$6 AND created_at>now()-interval '1 minute' LIMIT 1",[who.id,kind,val.title,val.body,JSON.stringify(val.data),val.status],client);
      if(duplicate)return serialize(duplicate,who,client);
    }
    if(before) {
      await query("SELECT id FROM content WHERE id=$1 FOR UPDATE",[recordId],client);
      const current=await record(recordId,client);writePermission(who,kind,input,current);
      assert(input.version===current.version,409,"Another person changed this item. Reload and compare before saving.");
      await query("INSERT INTO revisions(id,record_id,version,snapshot,actor) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING",[uid(),recordId,current.version,JSON.stringify(current),who.id],client);
      const changed=await query("UPDATE content SET title=$2,body=$3,status=$4,category=$5,parent=$6,data=$7,version=version+1,updated_at=now() WHERE id=$1 AND version=$8 RETURNING id",[recordId,val.title,val.body,val.status,val.category,val.parent,JSON.stringify(val.data),input.version],client);
      assert(changed.length,409,"This item changed. Reload before saving.");
    } else await query("INSERT INTO content(id,kind,title,body,status,category,parent,author_id,author_name,data) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",[recordId,kind,val.title,val.body,val.status,val.category,val.parent,who.id,who.name,JSON.stringify(val.data)],client);
    await syncMediaReferences(who,recordId,val.body,val.data,readable,client);
    if(kind==="comment"&&!before){
      const root=await record(val.parent,client);
      const followers=await query("SELECT user_id FROM interactions WHERE type='follow' AND record_id=$1",[root.id],client);
      const recipients=new Set<string>([root.author_id,...followers.map(f=>f.user_id)].filter(Boolean));
      if(val.data.replyTo){const reply=await record(val.data.replyTo,client);if(reply.author_id)recipients.add(reply.author_id);}
      recipients.delete(who.id);
      for(const recipient of recipients){
        const suppressed=await query("SELECT 1 FROM interactions WHERE user_id=$1 AND ((type='mute' AND record_id=$2) OR (type='block' AND record_id=$3))",[recipient,root.id,who.id],client);
        if(!suppressed.length)await notify([recipient],"replies",root.id,`comment:${recordId}`,client);
      }
      await query("UPDATE content SET updated_at=now() WHERE id=$1",[root.id],client);
    }
    if(kind==="event"&&val.status==="cancelled"){
      const participants=await query("SELECT user_id FROM commitments WHERE record_id=$1 AND status IN('going','waitlisted')",[recordId],client);
      await notify(participants.map(p=>p.user_id),"events",recordId,`event-cancelled:${recordId}:${before?.version||1}`,client);
      await query("UPDATE commitments SET status='event_cancelled',updated_at=now() WHERE record_id=$1 AND status IN('going','waitlisted')",[recordId],client);
      await query("UPDATE commitments SET status='cancelled',updated_at=now() WHERE record_id IN(SELECT id FROM content WHERE kind='task' AND data->>'eventId'=$1) AND status IN('assigned','claimed','submitted')",[recordId],client);
      await query("UPDATE content SET status='cancelled',version=version+1,updated_at=now() WHERE kind='task' AND data->>'eventId'=$1 AND status='published'",[recordId],client);
    }
    await audit(who.id,before?"content.update":"content.create",recordId,{kind,status:val.status},client);
    return serialize(await record(recordId,client),who,client);
  });
}
