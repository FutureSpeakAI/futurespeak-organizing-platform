import { Router, type IRouter } from "express";
import {providerStates} from "./operations";
import { CreateRecordBody, UpdateRecordBody, PerformActionBody, ListRecordsResponse, GetRecordResponse,GetSiteResponse } from "@workspace/api-zod";
import { actor, requireActor, hasRole,privileged } from "./auth";
import { query, assert } from "./database";
import { defaults, privateConfig, origin, integrations, providerNames,ownerSetupEnabled } from "./config";
import { readable, record, serialize, saveRecord, manager, moderator, editor, scoped, kinds,visibilitySql } from "./content";
import { perform } from "./actions";
import { supportAvailability } from "./payments";
import {issueHub} from "./issues";
import {moduleDefaults} from "./modules";

export const platformRouter: IRouter=Router();
export async function site() {
  const [row]=await query("SELECT data,owner_activated FROM installation WHERE id=1");
  const settings={...defaults,...privateConfig(),...row.data};
  const modules={...moduleDefaults,...row.data.modules};
  return {...settings,modules,...supportAvailability(settings),...(modules.support===false?{supportAvailable:false,supportMode:"disabled",supportMessage:"Contributions are not open on this installation."}:{}),canonicalUrl:row.data.canonicalUrl||privateConfig().canonicalUrl||origin,
    providers:providerNames(),integrations:[],setupRequired:!row.owner_activated,setupEnabled:ownerSetupEnabled()};
}
platformRouter.get("/site",async(_req,res)=>{res.json(GetSiteResponse.parse(await site()));});
platformRouter.get("/issues/:id/hub",async(req,res)=>{res.json(await issueHub(String(req.params.id),await actor(req)));});
platformRouter.get("/session",async(req,res)=>{
  const who=await actor(req); res.set("Cache-Control","no-store");
  res.json(who?{authenticated:true,...who}: {authenticated:false,roles:[]});
});
platformRouter.get("/records",async(req,res)=>{
  const who=await actor(req); const kind=String(req.query.kind||"article"); const view=String(req.query.view||"latest");
  const q=String(req.query.q||"").slice(0,200); const page=Math.max(1,Math.min(10000,Math.trunc(Number(req.query.page)||1))); const parent=String(req.query.parent||"");
  if(kind==="person") {
    assert(who && (manager(who)||moderator(who)),403,"People management is restricted.");
    privileged(who,"owner","administrator","moderator");
    const [{total}]=await query('SELECT count(*)::int AS total FROM "user" u JOIN membership m ON m.user_id=u.id WHERE u.name ILIKE $1',[`%${q}%`]);
    const rows=await query('SELECT u.id,u.name,u."emailVerified",m.roles,m.status,m.profile FROM "user" u JOIN membership m ON m.user_id=u.id WHERE u.name ILIKE $1 ORDER BY u.name,u.id LIMIT 20 OFFSET $2',[`%${q}%`,(page-1)*20]);
    const items=await Promise.all(rows.map(async r=>({id:r.id,kind:"person",title:r.name,body:"",status:r.status,category:"",authorName:r.name,data:{roles:r.roles,emailVerified:r.emailVerified,achievements:await query("SELECT a.id,r.title AS name,a.revoked FROM achievements a JOIN content r ON r.id=a.rule_id WHERE a.user_id=$1",[r.id])},version:1,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),demonstration:false})));
    res.json({items,total,page,pages:Math.max(1,Math.ceil(total/20))}); return;
  }
  assert(kinds.includes(kind as any),404,"Unknown content type.");
  if(view==="admin") assert(who && (manager(who)||["article","issue","issue-update"].includes(kind)&&editor(who)||["topic","comment","report","appeal"].includes(kind)&&moderator(who)||["initiative","event","task","issue","issue-update"].includes(kind)&&hasRole(who,"organizer")),403,"This work queue is restricted.");
  if(view==="admin")privileged(who,"owner","administrator","editor","moderator","organizer");
  const values:any[]=[kind,`%${q}%`]; let where=(kind==="topic"&&view!=="admin"?"c.kind IN('topic','article') AND $1='topic'":"c.kind=$1")+" AND (c.title ILIKE $2 OR c.body ILIKE $2)";
  if(parent){values.push(parent);where+=` AND c.parent=$${values.length}`;}
  if(req.query.issueId){values.push(String(req.query.issueId));where+=` AND c.data->>'issueId'=$${values.length}`;}
  if(view==="mine"){requireActor(who);values.push(who.id);where+=` AND c.author_id=$${values.length}`;}
  const statuses=String(req.query.status||"").split(",").filter(Boolean).slice(0,12);
  if(statuses.length){values.push(statuses);where+=` AND c.status=ANY($${values.length}::text[])`;}
  if(req.query.category){values.push(String(req.query.category).slice(0,100));where+=` AND c.category=$${values.length}`;}
  if(view==="unanswered") where+=" AND NOT EXISTS(SELECT 1 FROM content r WHERE r.parent=c.id AND r.kind='comment' AND r.status='published')";
  where+=` AND ${visibilitySql(who,values,!["admin","mine"].includes(view))}`;
  if(view==="admin"&&["initiative","event","task","issue","issue-update"].includes(kind)&&!manager(who)&&!editor(who)){values.push(who!.id);where+=` AND(c.author_id=$${values.length} OR coalesce(c.data->'organizers','[]'::jsonb) ? $${values.length} OR(c.kind='issue-update' AND EXISTS(SELECT 1 FROM content issue WHERE issue.id=c.parent AND coalesce(issue.data->'organizers','[]'::jsonb) ? $${values.length})))`;}
  if(who&&view!=="admin"){values.push(who.id);where+=` AND NOT EXISTS(SELECT 1 FROM interactions i WHERE i.user_id=$${values.length} AND i.type IN('mute','block') AND(i.record_id=c.id OR i.record_id=c.author_id))`;}
  const joins='FROM content c LEFT JOIN "user" u ON u.id=c.author_id LEFT JOIN content p ON p.id=c.parent';
  const [{total}]=await query(`SELECT count(*)::int AS total ${joins} WHERE ${where}`,values);
  const rows=await query(`SELECT c.*,p.status AS parent_status,p.kind AS parent_kind,p.author_id AS parent_author_id,p.data AS parent_data,coalesce(u.name,c.author_name) AS public_name ${joins} WHERE ${where} ORDER BY ${["topic","comment"].includes(kind)?"CASE WHEN c.data->>'pinned'='true' THEN 0 ELSE 1 END,":""}${view==="active"?"c.updated_at":"c.created_at"} DESC,c.id DESC LIMIT 20 OFFSET ${(page-1)*20}`,values);
  res.json(ListRecordsResponse.parse({items:await Promise.all(rows.filter(r=>readable(who,r)).map(r=>serialize(r,who))),total,page,pages:Math.max(1,Math.ceil(total/20))}));
});
platformRouter.get("/records/:kind/:id",async(req,res)=>{
  const who=await actor(req); const id=String(req.params.id);
  if(req.params.kind==="person") {
    const [p]=await query('SELECT u.id,u.name,m.profile FROM "user" u JOIN membership m ON m.user_id=u.id WHERE u.id=$1',[id]); assert(p,404,"Profile not found.");
    const achievements=p.profile.publicAchievements===true&&p.profile.achievementVisibilityConsentAt?await query("SELECT a.id,r.title AS name,e.event,e.evidence FROM achievements a JOIN content r ON r.id=a.rule_id JOIN achievement_events e ON e.id=a.event_id WHERE a.user_id=$1 AND NOT a.revoked",[id]):[];
    const history=p.profile.publicHistory?await query("SELECT c.id,c.kind,c.title,c.parent,c.created_at FROM content c LEFT JOIN content p ON p.id=c.parent WHERE c.author_id=$1 AND c.status='published' AND c.kind IN('article','topic','comment') AND(c.kind<>'comment' OR p.status IN('published','locked','cancelled')) LIMIT 50",[id]):[];
    res.json({id,kind:"person",title:p.name,body:p.profile.publicBio?p.profile.bio||"":"",status:"published",authorName:p.name,version:1,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),demonstration:false,data:{avatar:p.profile.publicAvatar?p.profile.avatar||"":"",locality:p.profile.publicLocality?p.profile.locality:"",achievements,history}});return;
  }
  const row=await record(id); assert((row.kind===req.params.kind||req.params.kind==="topic"&&["article","issue"].includes(row.kind)) && readable(who,row),404,"This item is unavailable or private.");
  res.json(GetRecordResponse.parse(await serialize(row,who)));
});
platformRouter.post("/records/:kind",async(req,res)=>{const who=await actor(req);const input=CreateRecordBody.parse(req.body);res.status(201).json(await saveRecord(who,String(req.params.kind),input,req.ip||"unknown"));});
platformRouter.patch("/records/:kind/:id",async(req,res)=>{const who=await actor(req);const input=UpdateRecordBody.parse(req.body);const row=await record(String(req.params.id));assert(row.kind===req.params.kind,404,"Content not found.");res.json(await saveRecord(who,String(req.params.kind),input,req.ip||"unknown",row.id));});
platformRouter.post("/action",async(req,res)=>{res.json(await perform(await actor(req),PerformActionBody.parse(req.body),req));});
platformRouter.get("/workspace",async(req,res)=>{
  const who=await actor(req);requireActor(who);res.set("Cache-Control","no-store");
  const saved=await query("SELECT c.*,p.status AS parent_status,p.kind AS parent_kind,p.author_id AS parent_author_id,(SELECT data->'modules' FROM installation WHERE id=1) AS installation_modules FROM content c JOIN interactions i ON i.record_id=c.id LEFT JOIN content p ON p.id=c.parent WHERE i.user_id=$1 AND i.type='bookmark'",[who.id]);
  const followedValues:any[]=[who.id];const followedVisibility=visibilitySql(who,followedValues,true);
  const followed=await query(`SELECT c.*,p.status AS parent_status,p.kind AS parent_kind,p.author_id AS parent_author_id FROM content c JOIN interactions i ON i.record_id=c.id LEFT JOIN content p ON p.id=c.parent WHERE i.user_id=$1 AND i.type='follow' AND ${followedVisibility} ORDER BY c.updated_at DESC`,followedValues);
  const drafts=await query('SELECT draft_key AS key,record_id AS "recordId",kind,body,title,version,updated_at AS "updatedAt" FROM member_drafts WHERE user_id=$1 ORDER BY updated_at DESC',[who.id]);
  const commitments=await query("SELECT co.id,co.record_id AS \"recordId\",co.kind,co.status,co.attendance,co.consent,c.title,c.data FROM commitments co JOIN content c ON c.id=co.record_id WHERE co.user_id=$1 ORDER BY co.created_at DESC",[who.id]);
  for(const commitment of commitments)if(commitment.kind==="event"&&commitment.data.venueVisibility==="participants"&&commitment.status!=="going"){
    const event=await record(commitment.recordId);
    if(!(event.author_id===who.id||who.mfaVerified&&scoped(who,event)))commitment.data={...commitment.data,venue:"",onlineUrl:"",locationRestricted:true};
  }
  const achievements=await query("SELECT a.id,r.title AS name,e.event,e.evidence,a.revoked,a.created_at FROM achievements a JOIN content r ON r.id=a.rule_id JOIN achievement_events e ON e.id=a.event_id WHERE a.user_id=$1",[who.id]);
  const interactions=await query('SELECT record_id AS "recordId",type FROM interactions WHERE user_id=$1',[who.id]);
  const supportPayments=await query('SELECT id,amount,currency,status,subscription_status AS "subscriptionStatus",receipt_url AS "receiptUrl",recurring,created_at AS "createdAt" FROM payments WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100',[who.id]);
  const supportTransactions=await query('SELECT t.id,t.amount,t.currency,t.status,t.refunded_amount AS "refundedAmount",t.refund_status AS "refundStatus",t.receipt_url AS "receiptUrl",t.created_at AS "createdAt" FROM payment_transactions t JOIN payments p ON p.id=t.payment_id WHERE p.user_id=$1 ORDER BY t.created_at DESC LIMIT 100',[who.id]);
  const candidates=await query(`SELECT n.id AS notification_id,n.type,n.created_at AS "createdAt",n.read_at AS "readAt",
    c.*,p.status AS parent_status,p.kind AS parent_kind,p.author_id AS parent_author_id,p.data AS parent_data,p.title AS parent_title,
    (SELECT data->'modules' FROM installation WHERE id=1) AS installation_modules
    FROM notifications n JOIN content c ON c.id=n.record_id LEFT JOIN content p ON p.id=c.parent
    WHERE n.user_id=$1 AND NOT EXISTS(SELECT 1 FROM interactions i WHERE i.user_id=$1
      AND((i.type='mute' AND i.record_id IN(c.id,c.parent)) OR(i.type='block' AND i.record_id=c.author_id)))
    ORDER BY n.created_at DESC LIMIT 100`,[who.id]);
  const notifications=candidates.filter(r=>readable(who,r)).map(r=>({id:r.notification_id,type:r.type,createdAt:r.createdAt,readAt:r.readAt,recordId:r.kind==="comment"?r.parent:r.id,title:r.kind==="comment"?r.parent_title||"New reply in a followed conversation":r.title,kind:r.kind==="comment"?r.parent_kind:r.kind,parent:r.parent,data:{eventId:r.data.eventId,initiativeId:r.data.initiativeId,issueId:r.data.issueId}}));
  const ownershipOffers=await query('SELECT o.id,o.created_at AS "createdAt",o.expires_at AS "expiresAt",u.name AS "fromName",CASE WHEN o.to_user=$1 THEN \'incoming\' ELSE \'sent\' END AS direction FROM ownership_offers o JOIN "user" u ON u.id=o.from_user WHERE (o.to_user=$1 OR o.from_user=$1) AND o.status=$2 AND o.expires_at>now()',[who.id,"pending"]);
  const counts:Record<string,number>={};
  if(who.mfaVerified&&who.roles.some(r=>r!=="member")) {
    const grouped=await query("SELECT kind,status,count(*)::int AS total FROM content GROUP BY kind,status");
    for(const r of grouped) if(manager(who)||r.kind==="article"&&editor(who)||["report","appeal","comment","topic"].includes(r.kind)&&moderator(who)) counts[`${r.kind}:${r.status}`]=r.total;
  }
  const unreadValues:any[]=[who.id];const unreadVisibility=visibilitySql(who,unreadValues);
  const [{unread}]=await query(`SELECT count(*)::int AS unread FROM notifications n JOIN content c ON c.id=n.record_id LEFT JOIN content p ON p.id=c.parent WHERE n.user_id=$1 AND n.read_at IS NULL AND ${unreadVisibility} AND NOT EXISTS(SELECT 1 FROM interactions i WHERE i.user_id=$1 AND((i.type='mute' AND i.record_id IN(c.id,c.parent)) OR(i.type='block' AND i.record_id=c.author_id)))`,unreadValues);
  res.json({saved:await Promise.all(saved.filter(r=>readable(who,r)).map(r=>serialize(r,who))),followed:await Promise.all(followed.map(r=>serialize(r,who))),drafts,unreadCount:unread,commitments,achievements,supportPayments,supportTransactions,notifications,ownershipOffers,preferences:who.preferences,interactions,counts,integrations:who.mfaVerified&&manager(who)?await providerStates():[]});
});
