import { test,after,beforeEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID,randomBytes,createHmac } from "node:crypto";
import { query,pool,uid } from "../src/platform/database";
import { award,auth,actor } from "../src/platform/auth";
import { reconcile } from "../src/platform/payments";
import {paymentOperation} from "../src/platform/payment-operations";
import { publishSocial,ProviderError } from "../src/platform/social";
import Stripe from "stripe";
import sharp from "sharp";
import {unlink,stat} from "node:fs/promises";
import {resolve} from "node:path";
import {root} from "../src/platform/config";

const base=process.env.TEST_BASE_URL||"http://127.0.0.1:8080";
if(process.env.NODE_ENV==="production")throw Error("Do not run privileged fixture tests in a production environment. Use a disposable test database and server.");
const origin=process.env.APP_URL||(process.env.REPLIT_DEV_DOMAIN?`https://${process.env.REPLIT_DEV_DOMAIN}`:"http://localhost:3000");
const userIds:string[]=[];const recordIds:string[]=[];const paymentIds:string[]=[];const eventIds:string[]=[];
const mediaIds:string[]=[];
const run=randomUUID().slice(0,8);
let writeTimes:number[]=[];
// Pace entire test cases, never an in-flight race. Do not weaken production
// throttles or clear real visitors' counters to make a large suite pass.
beforeEach(async()=>{
  writeTimes=writeTimes.filter(t=>Date.now()-t<60000);
  if(writeTimes.length>=110){
    await new Promise(r=>setTimeout(r,Math.max(0,60050-(Date.now()-writeTimes.at(-1)!))));
    writeTimes=[];
  }
});
// Isolated test-network address: never clear real visitors' spam counters.
const testIP=`198.51.100.${parseInt(run.slice(0,2),16)%250+1}`;
type Client={id:string,cookie:string,name:string,email:string,password:string};
async function request(path:string,method="GET",data?:any,client?:Client){
  if(!["GET","HEAD","OPTIONS"].includes(method))writeTimes.push(Date.now());
  const res=await fetch(`${base}/api${path}`,{method,headers:{Origin:origin,"X-Forwarded-For":testIP,...(data?{"Content-Type":"application/json"}:{}),...(client?{Cookie:client.cookie}:{})},body:data?JSON.stringify(data):undefined,redirect:"manual"});
  let body:any;try{body=await res.json();}catch{body={};}
  return {res,body};
}
async function account(label:string,attempt=0):Promise<Client>{
  const name=`Gauntlet ${label}`;const email=`gauntlet-${run}-${label.toLowerCase()}@example.invalid`;const password=randomBytes(24).toString("base64url");
  const {res,body}=await request("/auth/sign-up/email","POST",{name,email,password});
  if(res.status===429&&attempt<2){await new Promise(r=>setTimeout(r,12000));return account(label,attempt+1);}
  assert.equal(res.status,200,`Account creation failed: ${JSON.stringify(body)}`);
  const id=body.user.id;userIds.push(id);
  const cookie=res.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ");
  assert.ok(cookie,"Sign-up must issue a real session cookie.");
  const client={id,cookie,name,email,password};await request("/session","GET",undefined,client);return client;
}
async function fixtureRole(client:Client,role:string,mfa=true){
  await query('UPDATE "user" SET "twoFactorEnabled"=$2 WHERE id=$1',[client.id,mfa]);
  await query("UPDATE membership SET roles=$2 WHERE user_id=$1",[client.id,role==="member"?["member"]:[role,"member"]]);
  if(mfa)await query('INSERT INTO mfa_sessions(session_id) SELECT id FROM "session" WHERE "userId"=$1 ON CONFLICT DO NOTHING',[client.id]);
  else await query('DELETE FROM mfa_sessions WHERE session_id IN(SELECT id FROM "session" WHERE "userId"=$1)',[client.id]);
}
async function create(kind:string,data:any,client:Client){
  const result=await request(`/records/${kind}`,"POST",data,client);
  assert.equal(result.res.status,201,JSON.stringify(result.body));recordIds.push(result.body.id);return result.body;
}
const articleInput=(title:string)=>({title,body:"Isolated gauntlet article. This is test data, not reporting.",status:"published",data:{contentType:"editorial"}});
let member:Client,other:Client,owner:Client,moderator:Client,organizer:Client,article:any;

test("01 isolated accounts are real, persistent and never first-registrant owners",async()=>{
  member=await account("Member");other=await account("Other");owner=await account("Owner");moderator=await account("Moderator");organizer=await account("Organizer");
  const {body}=await request("/session","GET",undefined,member);assert.deepEqual(body.roles,["member"]);assert.equal(body.authenticated,true);
  await fixtureRole(owner,"owner");await fixtureRole(moderator,"moderator");await fixtureRole(organizer,"organizer");
});
test("02 published article, comment, reload and shared conversation persist",async()=>{
  article=await create("article",articleInput(`Gauntlet article ${run}`),owner);
  const publicArticle=await request(`/records/article/${article.id}`);assert.equal(publicArticle.body.title,article.title);
  const comment=await create("comment",{title:"",body:`Persisted discussion evidence ${run}`,status:"published",parent:article.id,data:{}},member);
  const refreshed=await request(`/records?kind=comment&parent=${article.id}`);
  assert.ok(refreshed.body.items.some((r:any)=>r.id===comment.id&&r.body===comment.body));
  const secondSession=await request(`/records/article/${article.id}`,"GET",undefined,other);assert.equal(secondSession.body.replyCount,1);
  const forum=await request("/records?kind=topic");assert.ok(forum.body.items.some((r:any)=>r.id===article.id));
  assert.equal((await request(`/records/topic/${article.id}`)).body.id,article.id);
});
test("03 anonymous and ordinary members cannot publish or read private queues",async()=>{
  assert.equal((await request("/records/article","POST",articleInput("Unauthorized publication"))).res.status,401);
  assert.equal((await request("/records/article","POST",articleInput("Unauthorized publication"),member)).res.status,403);
  assert.equal((await request("/records?kind=article&view=admin","GET",undefined,member)).res.status,403);
  assert.equal((await request("/action","POST",{action:"payments"},moderator)).res.status,403);
  assert.equal((await request("/action","POST",{action:"jobs"},moderator)).res.status,403);
  assert.equal((await request("/action","POST",{action:"settings",value:{name:"Forbidden"}},member)).res.status,403);
});
test("04 profile identity/privacy, settings and export never expose another account",async()=>{
  const value={name:"Gauntlet Pseudonym",bio:"A useful test introduction.",locality:"Private locality",publicLocality:false,publicAchievements:false,publicHistory:false};
  assert.equal((await request("/action","POST",{action:"profile",value},member)).res.status,200);
  const profile=await request(`/records/person/${member.id}`);assert.equal(profile.res.status,200);const serialized=JSON.stringify(profile.body);assert.ok(!serialized.includes("@example.invalid"));assert.ok(!serialized.includes("Private locality"));assert.equal(profile.body.title,"Gauntlet Pseudonym");
  const exp=await request("/action","POST",{action:"export-account",value:{userId:other.id}},member);assert.equal(exp.body.data.profile.name,"Gauntlet Pseudonym");
  assert.ok(!JSON.stringify(exp.body.data).includes(other.id));
});
test("05 bookmarks/follows/mutes/reactions persist with duplicate protection",async()=>{
  for(const action of ["bookmark","follow","mute"])assert.equal((await request("/action","POST",{action,id:article.id,value:{enabled:true}},member)).res.status,200);
  const w=await request("/workspace","GET",undefined,member);assert.ok(w.body.saved.some((r:any)=>r.id===article.id));
  assert.equal(w.body.interactions.filter((i:any)=>i.recordId===article.id).length,3);
  await request("/action","POST",{action:"bookmark",id:article.id,value:{enabled:true}},member);
  assert.equal((await query("SELECT count(*)::int n FROM interactions WHERE user_id=$1 AND record_id=$2 AND type='bookmark'",[member.id,article.id]))[0].n,1);
  await request("/action","POST",{action:"mute",id:article.id,value:{enabled:false}},member);
});
test("06 capacity, concurrent RSVP, waitlist promotion, roster scope and confirmed attendance",async()=>{
  const ev=await create("event",{title:`Gauntlet event ${run}`,body:"Isolated event fixture",status:"published",data:{startsAt:new Date(Date.now()+86400000).toISOString(),timezone:"UTC",venue:"Test only",capacity:1,organizers:[organizer.id]}},owner);
  const results=await Promise.all([member,other].map(c=>request("/action","POST",{action:"rsvp",id:ev.id,value:{consent:false}},c)));
  assert.deepEqual(results.map(r=>r.body.data.status).sort(),["going","waitlisted"]);
  assert.equal((await request("/action","POST",{action:"roster",id:ev.id},member)).res.status,403);
  const roster=await request("/action","POST",{action:"roster",id:ev.id},organizer);assert.equal(roster.res.status,200);assert.ok(roster.body.data.participants.every((p:any)=>p.email===null&&!p.attendance));
  const going=roster.body.data.participants.find((p:any)=>p.status==="going");const client=going.userId===member.id?member:other;
  await request("/action","POST",{action:"cancel-rsvp",id:ev.id},client);
  const rows=await query("SELECT status FROM commitments WHERE record_id=$1 ORDER BY status",[ev.id]);assert.deepEqual(rows.map(r=>r.status),["cancelled","going"]);
  const unscoped=await create("event",{title:"Unscoped private event",body:"Test",status:"published",data:{startsAt:new Date(Date.now()+86400000).toISOString(),timezone:"UTC",venue:"Fixture",capacity:2}},owner);
  assert.equal((await request("/action","POST",{action:"roster",id:unscoped.id},organizer)).res.status,403);
});
test("07 volunteer confirmation earns duplicate-safe real achievement",async()=>{
  const task=await create("task",{title:`Gauntlet task ${run}`,body:"Test contribution",status:"published",data:{organizers:[organizer.id]}},owner);
  await request("/action","POST",{action:"claim-task",id:task.id,value:{consent:true}},member);
  await request("/action","POST",{action:"complete-task",id:task.id},member);
  assert.equal((await request("/action","POST",{action:"confirm-task",id:task.id,value:{userId:member.id}},organizer)).res.status,200);
  await award(member.id,"volunteer-confirmed",task.id,organizer.id);await award(member.id,"volunteer-confirmed",task.id,organizer.id);
  const awards=await query("SELECT a.id FROM achievements a JOIN content r ON r.id=a.rule_id WHERE a.user_id=$1 AND r.data->>'event'='volunteer-confirmed'",[member.id]);assert.equal(awards.length,1);
});
test("08 optimistic editorial revisions reject stale saves and preserve prior version",async()=>{
  const update={...article,title:`Revised ${run}`,data:article.data};
  const changed=await request(`/records/article/${article.id}`,"PATCH",update,owner);assert.equal(changed.res.status,200);
  const stale=await request(`/records/article/${article.id}`,"PATCH",update,owner);assert.equal(stale.res.status,409);
  assert.equal((await query("SELECT count(*)::int n FROM revisions WHERE record_id=$1",[article.id]))[0].n,1);
});
test("09 role demotion affects existing sessions and privileged writes require MFA",async()=>{
  await fixtureRole(organizer,"member");assert.equal((await request("/records/event","POST",{title:"Denied",body:"Denied",status:"draft",data:{}},organizer)).res.status,403);
  await fixtureRole(organizer,"organizer",false);assert.equal((await request("/records/task","POST",{title:"MFA required",body:"Test",status:"published",data:{}},organizer)).res.status,403);
});
test("10 unsafe markup is removed and uploads reject executable types",async()=>{
  const topic=await create("topic",{title:`Markup test ${run}`,body:"Safe text <script>alert(document.cookie)</script><img src=x onerror=alert(1)>",status:"published",data:{}},other);
  assert.ok(!topic.body.includes("<script"));assert.ok(!topic.body.includes("onerror"));assert.ok(!topic.body.includes("alert"));
  const upload=await request("/action","POST",{action:"upload-url",value:{name:"evil.svg",size:100,contentType:"image/svg+xml",alt:"Test"}},member);assert.ok([400,503].includes(upload.res.status));
});
test("11 coordinated reports do not hide legitimate content; moderator decisions are reasoned",async()=>{
  const r=await create("report",{title:"Report",body:"Review this test contribution",status:"open",data:{targetId:article.id,reason:"Please review this content"}},other);
  assert.equal((await request(`/records/article/${article.id}`)).body.status,"published");
  assert.equal((await request(`/records/report/${r.id}`,"GET",undefined,member)).res.status,404);
  assert.equal((await request("/action","POST",{action:"moderate",id:r.id,value:{status:"resolved",reason:"Reviewed and found no violation."}},moderator)).res.status,200);
});
test("12 forged signatures fail, valid signed events reconcile idempotently",async()=>{
  const stripe=new Stripe("sk_test_isolated_fixture_not_a_real_credential");const secret="whsec_isolated_fixture_not_a_real_credential";
  const paymentId=uid();const checkoutId=`cs_test_${run}`;paymentIds.push(paymentId);
  await query("INSERT INTO payments(id,user_id,checkout_id,amount,status) VALUES($1,$2,$3,500,'pending')",[paymentId,member.id,checkoutId]);
  const evt:any={id:`evt_test_${run}`,object:"event",type:"checkout.session.completed",created:Math.floor(Date.now()/1000),data:{object:{id:checkoutId,payment_status:"paid",customer:"cus_fixture",subscription:null}}};eventIds.push(evt.id);
  const payload=JSON.stringify(evt);const signature=Stripe.webhooks.generateTestHeaderString({payload,secret});
  assert.throws(()=>stripe.webhooks.constructEvent(payload,signature,"different-fixture-secret"));
  const valid=stripe.webhooks.constructEvent(payload,signature,secret);await reconcile(valid);await reconcile(valid);
  assert.equal((await query("SELECT status FROM payments WHERE id=$1",[paymentId]))[0].status,"paid");
  assert.equal((await query("SELECT count(*)::int n FROM payment_events WHERE id=$1",[evt.id]))[0].n,1);
  const forged=await request("/stripe/webhook","POST",{id:"forged",type:evt.type});assert.ok([400,503].includes(forged.res.status));
});
test("13 social adapters never claim success without a returned provider ID",async()=>{
  const oldAllow=process.env.ALLOW_EXTERNAL_DELIVERY;const oldToken=process.env.MASTODON_TOKEN;const oldUrl=process.env.MASTODON_URL;
  try{
    process.env.ALLOW_EXTERNAL_DELIVERY="true";process.env.MASTODON_TOKEN="isolated-fixture-token";process.env.MASTODON_URL="https://example.invalid";
    const row={data:{platform:"Mastodon",caption:"Fixture only"},created_at:new Date().toISOString()};
    const fake=(async()=>new Response(JSON.stringify({}),{status:200,headers:{"Content-Type":"application/json"}})) as typeof fetch;
    await assert.rejects(()=>publishSocial(row,"fixture",fake),ProviderError);
    const unavailable=(async()=>new Response("{}",{status:503,headers:{"Content-Type":"application/json"}})) as typeof fetch;
    await assert.rejects(()=>publishSocial(row,"fixture",unavailable),(error:any)=>error instanceof ProviderError&&error.ambiguous&&!error.retryable);
    const positive=(async()=>new Response(JSON.stringify({id:"fixture-provider-id"}),{status:200,headers:{"Content-Type":"application/json"}})) as typeof fetch;
    assert.equal(await publishSocial(row,"fixture",positive),"fixture-provider-id");
  }finally{if(oldAllow===undefined)delete process.env.ALLOW_EXTERNAL_DELIVERY;else process.env.ALLOW_EXTERNAL_DELIVERY=oldAllow;if(oldToken===undefined)delete process.env.MASTODON_TOKEN;else process.env.MASTODON_TOKEN=oldToken;if(oldUrl===undefined)delete process.env.MASTODON_URL;else process.env.MASTODON_URL=oldUrl;}
});
test("14 signup destination data stays private and server rejects cross-origin writes",async()=>{
  const res=await fetch(`${base}/api/action`,{method:"POST",headers:{"Content-Type":"application/json",Origin:"https://attacker.invalid",Cookie:member.cookie},body:JSON.stringify({action:"profile",value:{name:"Hijacked"}})});
  assert.equal(res.status,403);
});
test("15 spam throttles reject rapid duplicate contributions",async()=>{
  const payload={title:`Rate test ${run}`,body:`A distinct test contribution ${run}`,status:"published",data:{}};
  const topic=await create("topic",payload,member);
  const repeat=await request("/records/topic","POST",payload,member);assert.ok([409,429].includes(repeat.res.status));
  await query("INSERT INTO throttle(key,count,reset_at) VALUES($1,100,now()+interval '1 hour') ON CONFLICT(key) DO UPDATE SET count=100,reset_at=now()+interval '1 hour'",[`post-user:${member.id}`]);
  assert.equal((await request(" /records/topic".trim(),"POST",{...payload,body:"Another rate-limited contribution"},member)).res.status,429);
});
export function totp(secret:string){
  const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";let bits="";
  for(const char of secret.toUpperCase().replace(/=+$/,""))bits+=alphabet.indexOf(char).toString(2).padStart(5,"0");
  const key=Buffer.from((bits.match(/.{8}/g)||[]).map(b=>parseInt(b,2)));const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));
  const digest=createHmac("sha1",key).update(counter).digest();const offset=digest[digest.length-1]&15;return ((digest.readUInt32BE(offset)&0x7fffffff)%1000000).toString().padStart(6,"0");
}
function cookies(client:Client,res:Response){
  const map=new Map(client.cookie.split("; ").filter(Boolean).map(c=>[c.split("=")[0],c]));
  for(const cookie of res.headers.getSetCookie()){const pair=cookie.split(";")[0];map.set(pair.split("=")[0],pair);}
  client.cookie=[...map.values()].join("; ");
}
test("16 real TOTP enrollment marks only the verified session; older sessions cannot act as staff",async()=>{
  const enrolled=await account("Mfa");const second=await request("/auth/sign-in/email","POST",{email:enrolled.email,password:enrolled.password});assert.equal(second.res.status,200);
  const stale={...enrolled,cookie:second.res.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ")};
  const start=await request("/auth/two-factor/enable","POST",{password:enrolled.password},enrolled);assert.equal(start.res.status,200,JSON.stringify(start.body));cookies(enrolled,start.res);
  const secret=new URL(start.body.totpURI).searchParams.get("secret")!;assert.ok(secret);
  const verified=await request("/auth/two-factor/verify-totp","POST",{code:totp(secret)},enrolled);assert.equal(verified.res.status,200,JSON.stringify(verified.body));cookies(enrolled,verified.res);
  await query("UPDATE membership SET roles=ARRAY['administrator','member'] WHERE user_id=$1",[enrolled.id]);
  assert.equal((await request("/action","POST",{action:"payments"},enrolled)).res.status,200);
  assert.equal((await request("/action","POST",{action:"payments"},stale)).res.status,403);
  assert.equal((await request("/records?kind=article&view=admin","GET",undefined,stale)).res.status,403);
  assert.equal((await request("/records?kind=person&view=admin","GET",undefined,stale)).res.status,403);
});
test("17 restricted members can read a notice and appeal, but cannot post; restoration works",async()=>{
  const restriction=await request("/action","POST",{action:"restrict",id:other.id,value:{status:"banned",reason:"Isolated gauntlet restriction"}},moderator);assert.equal(restriction.res.status,200);
  const notices=await request("/records?kind=report","GET",undefined,other);assert.ok(notices.body.items.some((r:any)=>r.data.subjectId===other.id));
  assert.equal((await request("/records/topic","POST",{title:"Blocked post",body:"No posting while banned",status:"published",data:{}},other)).res.status,403);
  const appeal=await create("appeal",{title:"Appeal",body:"Please reconsider this isolated restriction.",status:"open",parent:"account",data:{reason:"Please reconsider this isolated restriction."}},other);
  assert.equal((await request("/action","POST",{action:"moderate",id:appeal.id,value:{status:"restored",reason:"Reviewed isolated fixture and restored access."}},moderator)).res.status,200);
  assert.equal((await query("SELECT status FROM membership WHERE user_id=$1",[other.id]))[0].status,"active");
});
test("18 delayed payment completion cannot regress refund or cancellation state",async()=>{
  const id=uid();const checkoutId=`cs_order_${run}`;paymentIds.push(id);await query("INSERT INTO payments(id,user_id,checkout_id,amount,status) VALUES($1,$2,$3,500,'refunded')",[id,member.id,checkoutId]);
  const evt:any={id:`evt_order_${run}`,type:"checkout.session.completed",data:{object:{id:checkoutId,payment_status:"paid"}}};eventIds.push(evt.id);await reconcile(evt);
  assert.equal((await query("SELECT status FROM payments WHERE id=$1",[id]))[0].status,"refunded");
});
test("19 optional profile fields remain private by default and all offered preferences persist",async()=>{
  const profile=await request(`/records/person/${member.id}`);assert.equal(profile.body.body,"");assert.equal(profile.body.data.avatar,"");
  const result=await request("/action","POST",{action:"preferences",value:{tasks:false,mentions:false,replies:true,events:true}},member);assert.equal(result.res.status,200);
  const ws=await request("/workspace","GET",undefined,member);assert.equal(ws.body.preferences.tasks,false);assert.equal(ws.body.preferences.mentions,false);
  assert.equal((await request("/action","POST",{action:"preferences",value:{inventedPreference:true}},member)).res.status,400);
});
test("20 unpublished parent conversations are private across direct requests, lists, saves and notifications",async()=>{
  const rootArticle=await create("article",articleInput(`Parent visibility ${run}`),owner);
  await request("/action","POST",{action:"follow",id:rootArticle.id,value:{enabled:true}},member);
  const comment=await create("comment",{title:"",body:`Private parent regression ${run}`,parent:rootArticle.id,status:"published",data:{}},owner);
  await request("/action","POST",{action:"bookmark",id:comment.id,value:{enabled:true}},member);
  let ws=await request("/workspace","GET",undefined,member);const notification=ws.body.notifications.find((n:any)=>n.recordId===rootArticle.id);assert.ok(notification);
  assert.equal((await request("/action","POST",{action:"read-notification",id:notification.id},other)).res.status,404);
  assert.equal((await request("/action","POST",{action:"read-notification",id:notification.id},member)).res.status,200);
  assert.equal((await request(`/records/article/${rootArticle.id}`,"PATCH",{...rootArticle,status:"unpublished"},owner)).res.status,200);
  assert.equal((await request(`/records/comment/${comment.id}`)).res.status,404);
  assert.equal((await request("/records?kind=comment&q="+encodeURIComponent(comment.body))).body.total,0);
  ws=await request("/workspace","GET",undefined,member);assert.ok(!ws.body.saved.some((r:any)=>r.id===comment.id));assert.ok(!ws.body.notifications.some((n:any)=>n.recordId===rootArticle.id));
});
test("21 event location privacy, optional contact consent, scoped assignment and cancellation lifecycle",async()=>{
  await fixtureRole(organizer,"organizer",true);
  const event=await create("event",{title:`Private venue ${run}`,body:"Demonstration private venue.",status:"published",data:{startsAt:new Date(Date.now()+86400000).toISOString(),timezone:"UTC",venue:"Isolated private location",venueVisibility:"participants",capacity:3,organizers:[organizer.id]}},organizer);
  assert.equal((await request(`/records/event/${event.id}`)).body.data.venue,"");
  assert.ok(!(await(await fetch(`${base}/api/events/${event.id}/calendar`)).text()).includes("Isolated private location"));
  await request("/action","POST",{action:"rsvp",id:event.id,value:{consent:false}},member);
  assert.equal((await request(`/records/event/${event.id}`,"GET",undefined,member)).body.data.venue,"Isolated private location");
  await request("/action","POST",{action:"rsvp",id:event.id,value:{consent:true}},other);
  const task=await create("task",{title:`Assigned task ${run}`,body:"Demonstration assignment",status:"published",data:{eventId:event.id,organizers:[organizer.id]}},organizer);
  assert.equal((await request("/action","POST",{action:"assign-task",id:task.id,value:{userId:member.id}},organizer)).res.status,403);
  assert.equal((await request("/action","POST",{action:"assign-task",id:task.id,value:{userId:other.id}},organizer)).res.status,200);
  assert.equal((await request("/action","POST",{action:"claim-task",id:task.id,value:{consent:false}},other)).res.status,200);
  assert.equal((await request("/action","POST",{action:"release-task",id:task.id},other)).res.status,200);
  assert.equal((await request(`/records/event/${event.id}`,"PATCH",{...event,status:"cancelled"},organizer)).res.status,200);
  const ws=await request("/workspace","GET",undefined,member);assert.equal(ws.body.commitments.find((c:any)=>c.recordId===event.id).status,"event_cancelled");
  assert.equal(ws.body.commitments.find((c:any)=>c.recordId===event.id).data.venue,"");
  assert.equal((await request("/action","POST",{action:"claim-task",id:task.id,value:{consent:false}},member)).res.status,409);
});
test("22 validated media persists, cannot be confirmed by another user or overwritten with an old upload URL",async()=>{
  const image=await sharp({create:{width:4,height:4,channels:3,background:"#183de0"}}).png().toBuffer();
  const authorization=await request("/action","POST",{action:"upload-url",value:{contentType:"image/png",size:image.length,alt:"Isolated demonstration image"}},owner);assert.equal(authorization.res.status,200);
  const {uploadURL,objectPath}=authorization.body.data;mediaIds.push(objectPath);
  const path=new URL(uploadURL).pathname;const upload=()=>fetch(base+path,{method:"PUT",headers:{Origin:origin,"Content-Type":"image/png"},body:image});
  assert.equal((await upload()).status,204);
  assert.equal((await request("/action","POST",{action:"confirm-upload",value:{objectPath}},member)).res.status,404);
  const confirmed=await request("/action","POST",{action:"confirm-upload",value:{objectPath}},owner);assert.equal(confirmed.res.status,200);
  assert.equal((await fetch(base+confirmed.body.url)).status,404);
  assert.equal((await fetch(base+confirmed.body.url,{headers:{Cookie:moderator.cookie}})).status,404);
  const original=Buffer.from(await(await fetch(base+confirmed.body.url,{headers:{Cookie:owner.cookie}})).arrayBuffer());assert.ok(original.length>0);
  assert.equal((await upload()).status,404);
  assert.deepEqual(Buffer.from(await(await fetch(base+confirmed.body.url,{headers:{Cookie:owner.cookie}})).arrayBuffer()),original);
});
test("23 approved advertising respects dates, rejects script URLs and records only aggregate events",async()=>{
  const input={title:`Demonstration campaign ${run}`,body:"Synthetic sponsor test.",status:"approved",data:{image:"https://example.invalid/demo.png",imageAlt:"Demonstration creative",url:"https://example.invalid/support",startsAt:new Date(Date.now()-10000).toISOString(),endsAt:new Date(Date.now()+86400000).toISOString(),placement:"article",topics:["Community Questions"]}};
  assert.equal((await request("/records/ad","POST",{...input,data:{...input.data,url:"javascript:alert(1)"}},owner)).res.status,400);
  const ad=await create("ad",input,owner);assert.ok((await request("/records?kind=ad")).body.items.some((r:any)=>r.id===ad.id));
  assert.equal((await request("/action","POST",{action:"ad-impression",id:ad.id})).res.status,200);
  const click=await request("/action","POST",{action:"ad-click",id:ad.id});assert.equal(click.body.url,"https://example.invalid/support");
  assert.equal((await request("/action","POST",{action:"ad-metrics"},moderator)).res.status,403);
  const expired=await request(`/records/ad/${ad.id}`,"PATCH",{...ad,data:{...ad.data,startsAt:new Date(Date.now()-86400000).toISOString(),endsAt:new Date(Date.now()-1000).toISOString()}},owner);assert.equal(expired.res.status,200);
  assert.equal((await request(`/records/ad/${ad.id}`)).res.status,404);
});
test("24 optional integration absence never creates a checkout or a published social post",async()=>{
  if(!process.env.STRIPE_SECRET_KEY)assert.equal((await request("/action","POST",{action:"checkout",value:{amount:500,recurring:false}},member)).res.status,503);
  const social=await create("social",{title:`Demonstration social ${run}`,body:"Local workflow only",status:"approved",data:{platform:"Mastodon",caption:"A demonstration draft, not an actual external post."}},owner);
  const queued=await request("/action","POST",{action:"queue-social",id:social.id},owner);
  if(process.env.ALLOW_EXTERNAL_DELIVERY!=="true"){assert.equal(queued.body.ok,false);assert.equal((await request(`/records/social/${social.id}`,"GET",undefined,owner)).body.status,"needs_setup");assert.equal((await query("SELECT count(*)::int AS n FROM jobs WHERE record_id=$1 AND status='published'",[social.id]))[0].n,0);}
  if(!process.env.SMTP_URL){
    assert.equal((await request("/auth/request-password-reset","POST",{email:member.email,redirectTo:origin+"/account/reset"})).res.status,503);
    assert.equal((await request("/auth/request-password-reset","POST",{email:`absent-${run}@example.invalid`,redirectTo:origin+"/account/reset"})).res.status,503);
  }
});
test("25 ownership transfer requires an offer, recipient ownership proof and explicit acceptance",async()=>{
  assert.equal((await request("/action","POST",{action:"accept-ownership",id:"invented"},other)).res.status,403);
  await fixtureRole(other,"member",true);
  assert.equal((await request("/action","POST",{action:"offer-ownership",id:other.id,value:{confirmation:"TRANSFER OWNERSHIP"}},owner)).res.status,200);
  const ws=await request("/workspace","GET",undefined,other);const offer=ws.body.ownershipOffers.find((o:any)=>o.direction==="incoming");assert.ok(offer);
  assert.equal((await request("/action","POST",{action:"accept-ownership",id:offer.id},member)).res.status,403);
  assert.equal((await request("/action","POST",{action:"accept-ownership",id:offer.id},other)).res.status,400);
  assert.equal((await request("/action","POST",{action:"accept-ownership",id:offer.id,value:{confirmation:"ACCEPT OWNERSHIP"}},other)).res.status,200);
  assert.ok((await request("/session","GET",undefined,other)).body.roles.includes("owner"));
  assert.ok(!(await request("/session","GET",undefined,owner)).body.roles.includes("owner"));
  assert.equal((await request("/action","POST",{action:"accept-ownership",id:offer.id,value:{confirmation:"ACCEPT OWNERSHIP"}},other)).res.status,404);
});
test("26 authorized pagination counts beyond the former cap; status and categories are server filtered",async()=>{
  const prefix=`pagination-${run}-`;const ids=Array.from({length:2025},(_,i)=>prefix+i);recordIds.push(...ids);
  await query(`INSERT INTO content(id,kind,author_id,title,body,status,category,data,demonstration,created_at)
    SELECT $1||g,'article',$2,$1||g,'Demonstration pagination fixture',
    CASE WHEN g<1005 THEN 'published' ELSE 'draft' END,
    CASE WHEN g%2=0 THEN 'Category A' ELSE 'Category B' END,'{}',true,
    now()-interval '1 year'+g*interval '1 microsecond' FROM generate_series(0,2024) g`,[prefix,owner.id]);
  const path=`/records?kind=article&q=${prefix}`;
  const first=await request(path);assert.equal(first.res.status,200,JSON.stringify(first.body));assert.equal(first.body.total,1005);assert.equal(first.body.pages,51);assert.equal(first.body.items.length,20);
  const last=await request(path+"&page=51");assert.equal(last.body.items.length,5);
  assert.equal((await request(path+"&status=draft")).body.total,0);
  assert.equal((await request(path+"&status=draft&view=admin","GET",undefined,owner)).body.total,1020);
  assert.equal((await request(path+"&category=Category%20A")).body.total,503);
  assert.equal((await request(path,"GET",undefined,owner)).body.total,1005,"An owner's public view must not contain drafts.");
  const draftAd=await create("ad",{title:"Unapproved test advertisement",body:"Demonstration draft",status:"draft",data:{image:"https://example.invalid/demo.png",imageAlt:"Demonstration creative",url:"https://example.invalid",startsAt:new Date().toISOString(),endsAt:new Date(Date.now()+86400000).toISOString(),placement:"home"}},owner);
  assert.equal((await request("/records?kind=ad","GET",undefined,owner)).body.items.some((r:any)=>r.id===draftAd.id),false);
});
test("27 public contact, policy and support settings persist without claiming payment readiness",async()=>{
  const [original]=await query("SELECT data FROM installation WHERE id=1");
  try{
    const saved=await request("/action","POST",{action:"settings",value:{contactEmail:"operator@example.invalid",policyText:"Demonstration additional community policy.",supportPayee:"Demonstration organization",supportWording:""}},other);
    assert.equal(saved.res.status,200,JSON.stringify(saved.body));
    await query("UPDATE installation SET data=jsonb_set(data,'{internalOnlyFixture}','\"not a public setting\"') WHERE id=1");
    const site=await request("/site");assert.equal(site.body.contactEmail,"operator@example.invalid");assert.equal(site.body.policyText,"Demonstration additional community policy.");assert.equal(site.body.supportPayee,"Demonstration organization");
    assert.equal(site.body.internalOnlyFixture,undefined,"Runtime configuration must pass the explicit public contract.");
  }finally{await query("UPDATE installation SET data=$1 WHERE id=1",[JSON.stringify(original.data)]);}
});
test("28 recurring invoice ledger is duplicate-safe, ordered, private and refund-monotonic",async()=>{
  const id=uid(),subscription=`sub_ledger_${run}`,checkout=`cs_ledger_${run}`;paymentIds.push(id);
  await query("INSERT INTO payments(id,user_id,checkout_id,subscription_id,amount,status,recurring) VALUES($1,$2,$3,$4,1500,'pending',true)",[id,owner.id,checkout,subscription]);
  const t=Math.floor(Date.now()/1000)-1000;
  async function event(type:string,object:any){const evt:any={id:`evt_ledger_${uid()}`,type,created:t+500,data:{object}};eventIds.push(evt.id);await reconcile(evt);}
  const invoice=(n:number,created:number)=>({id:`in_ledger_${run}_${n}`,parent:{subscription_details:{subscription}},created,amount_paid:1500,amount_due:1500,currency:"usd",payments:{data:[{payment:{type:"payment_intent",payment_intent:`pi_ledger_${run}_${n}`}}]},hosted_invoice_url:"https://invoice.stripe.com/i/test-only"});
  await event("checkout.session.completed",{id:checkout,payment_status:"paid",subscription,amount_total:1500,currency:"usd",created:t});
  await event("invoice.paid",invoice(1,t+10));
  await event("invoice.payment_failed",{...invoice(2,t+20),amount_paid:0});
  await event("invoice.paid",invoice(1,t+10)); // Delayed older invoice must not clear past due.
  assert.equal((await query("SELECT status FROM payments WHERE id=$1",[id]))[0].status,"past_due");
  await event("invoice.paid",invoice(2,t+20));
  await event("invoice.payment_failed",{...invoice(2,t+20),amount_paid:0});
  assert.equal((await query("SELECT status FROM payments WHERE id=$1",[id]))[0].status,"paid");
  const charge={id:`ch_ledger_${run}`,payment_intent:`pi_ledger_${run}_2`,amount:1500,amount_refunded:1500,receipt_url:"https://pay.stripe.com/receipts/test-only"};
  await event("charge.refunded",charge);await event("charge.refunded",{...charge,amount_refunded:200});
  const entries=await query("SELECT * FROM payment_transactions WHERE payment_id=$1 ORDER BY processor_id",[id]);assert.equal(entries.length,2);assert.equal(entries[1].status,"refunded");assert.equal(entries[1].refunded_amount,1500);
  await event("customer.subscription.deleted",{id:subscription});
  await event("checkout.session.completed",{id:checkout,payment_status:"paid",subscription});
  assert.equal((await query("SELECT status FROM payments WHERE id=$1",[id]))[0].status,"cancelled");
  const own=await request("/workspace","GET",undefined,owner);assert.equal(own.body.supportTransactions.filter((r:any)=>entries.some(e=>e.id===r.id)).length,2);
  const stranger=await request("/workspace","GET",undefined,member);assert.equal(stranger.body.supportTransactions.some((r:any)=>entries.some(e=>e.id===r.id)),false);
  for(const action of ["reconcile-payment","refund-payment","cancel-subscription"])assert.equal((await request("/action","POST",{action,id,value:{confirmation:"REFUND"}},moderator)).res.status,403);
});
test("29 explicit financial actions use positive processor evidence and preserve pending/retry states",async()=>{
  const id=uid(),checkout=`cs_ops_${run}`,intent=`pi_ops_${run}`,entry=`checkout:${checkout}`;paymentIds.push(id);
  await query("INSERT INTO payments(id,user_id,checkout_id,amount,status,recurring) VALUES($1,$2,$3,700,'paid',false)",[id,owner.id,checkout]);
  await query("INSERT INTO payment_transactions(id,payment_id,processor_id,kind,amount,status,payment_intent_id,created_at) VALUES($1,$2,$3,'checkout',700,'paid',$4,now())",[entry,id,checkout,intent]);
  const me=(await request("/session","GET",undefined,owner)).body;
  let refundCalls=0,cancelCalls=0;
  const processor:any={
    refunds:{create:async()=>{refundCalls++;return {id:`re_ops_${run}`,status:"pending",amount:700};},retrieve:async()=>({id:`re_ops_${run}`,status:"succeeded",amount:700})},
    checkout:{sessions:{retrieve:async()=>({id:checkout,status:"complete",payment_status:"paid",amount_total:700,currency:"usd",payment_intent:intent})}},
    paymentIntents:{retrieve:async()=>({id:intent,latest_charge:{id:`ch_ops_${run}`,amount_refunded:0,receipt_url:"https://pay.stripe.com/receipts/test-only"}})},
    subscriptions:{cancel:async(sub:string)=>{cancelCalls++;return {id:sub,status:"canceled"};}}
  };
  await assert.rejects(()=>paymentOperation(me,"refund-payment",entry,{},processor),(e:any)=>e.status===400);
  const pending=await paymentOperation(me,"refund-payment",entry,{confirmation:"REFUND",requestId:"isolated-request"},processor);
  assert.equal(pending.data?.status,"pending");assert.equal((await query("SELECT status FROM payment_transactions WHERE id=$1",[entry]))[0].status,"paid");
  await assert.rejects(()=>paymentOperation(me,"refund-payment",entry,{confirmation:"REFUND"},processor),(e:any)=>e.status===409);assert.equal(refundCalls,1);
  eventIds.push(`reconcile:${checkout}:paid:complete`);
  await paymentOperation(me,"reconcile-payment",id,{},processor);
  await paymentOperation(me,"reconcile-payment",id,{},processor);
  const [refunded]=await query("SELECT * FROM payment_transactions WHERE id=$1",[entry]);assert.equal(refunded.refunded_amount,700);assert.equal(refunded.status,"refunded");
  assert.equal((await query("SELECT status FROM payments WHERE id=$1",[id]))[0].status,"refunded");
  const sub=`sub_ops_${run}`;await query("UPDATE payments SET subscription_id=$2,recurring=true,subscription_status='active' WHERE id=$1",[id,sub]);
  await assert.rejects(()=>paymentOperation(me,"cancel-subscription",id,{},processor),(e:any)=>e.status===400);
  await paymentOperation(me,"cancel-subscription",id,{confirmation:"CANCEL SUPPORT"},processor);
  await paymentOperation(me,"cancel-subscription",id,{confirmation:"CANCEL SUPPORT"},processor);
  assert.equal(cancelCalls,1);assert.equal((await query("SELECT subscription_status FROM payments WHERE id=$1",[id]))[0].subscription_status,"canceled");
  if(!process.env.STRIPE_SECRET_KEY)assert.equal((await request("/action","POST",{action:"reconcile-payment",id},owner)).res.status,503);
});
test("30 article discussion locking and forum pinning do not grant editorial publication rights",async()=>{
  await query("DELETE FROM throttle WHERE key=ANY($1::text[])",[[`post-user:${member.id}`,`probation:${member.id}`,`post-ip:${testIP}`]]);
  const prefix=`Pinned fixture ${run}`;
  const article=await create("article",{title:`${prefix} article`,body:"Demonstration shared discussion.",status:"published",data:{}},owner);
  const topic=await create("topic",{title:`${prefix} topic`,body:"Demonstration unpinned topic.",status:"published",data:{}},owner);
  await query("UPDATE content SET created_at=now()-interval '1 year' WHERE id=$1",[article.id]);
  const moderated=await request("/action","POST",{action:"moderate-discussion",id:article.id,value:{locked:true,pinned:true,reason:"Isolated discussion management test."}},moderator);assert.equal(moderated.res.status,200,JSON.stringify(moderated.body));
  const record=(await request(`/records/article/${article.id}`)).body;assert.equal(record.status,"published");assert.equal(record.data.locked,true);
  assert.equal((await request("/records/comment","POST",{title:"",body:"Posting into locked discussion",status:"published",parent:article.id,data:{}},member)).res.status,423);
  const forum=(await request(`/records?kind=topic&q=${encodeURIComponent(prefix)}`)).body;assert.equal(forum.items[0].id,article.id);
  assert.equal((await request("/action","POST",{action:"moderate",id:article.id,value:{status:"published",reason:"Must not become editorial permission."}},moderator)).res.status,403);
  await request("/action","POST",{action:"moderate-discussion",id:article.id,value:{locked:false,pinned:false,reason:"Restore the test discussion."}},moderator);
  await create("comment",{title:"",body:"Demonstration restored discussion reply.",status:"published",parent:article.id,data:{}},member);
  const draft=await create("article",{title:"Unpublished test draft",body:"Private editorial workflow",status:"draft",data:{}},owner);
  assert.equal((await request("/action","POST",{action:"moderate-discussion",id:draft.id,value:{locked:false,pinned:true,reason:"Must not expose private drafts."}},moderator)).res.status,404);
});
test("31 a moderator cannot restore a staff account over an administrator restriction",async()=>{
  assert.equal((await request("/action","POST",{action:"restrict",id:organizer.id,value:{status:"banned",reason:"Isolated staff restriction."}},owner)).res.status,200);
  const appeal=await create("appeal",{title:"Staff appeal",body:"Demonstration staff appeal.",status:"open",parent:"account",data:{reason:"Please review this isolated restriction."}},organizer);
  assert.equal((await request("/action","POST",{action:"moderate",id:appeal.id,value:{status:"restored",reason:"Moderator must not override staff boundaries."}},moderator)).res.status,403);
  assert.equal((await query("SELECT status FROM content WHERE id=$1",[appeal.id]))[0].status,"open");
  assert.equal((await request("/action","POST",{action:"moderate",id:appeal.id,value:{status:"restored",reason:"Administrator reviewed this test restriction."}},owner)).res.status,200);
  assert.equal((await query("SELECT status FROM membership WHERE user_id=$1",[organizer.id]))[0].status,"active");
});
test("32 bulk demo removal refuses to destroy real member contributions",async()=>{
  await query("DELETE FROM throttle WHERE key=ANY($1::text[])",[[`post-user:${member.id}`,`probation:${member.id}`,`post-ip:${testIP}`]]);
  const demo=await create("article",{...articleInput(`Demonstration ${run} retained sample`),status:"published"},owner);
  await query("UPDATE content SET demonstration=true WHERE id=$1",[demo.id]);
  const comment=await create("comment",{title:"",body:`Demonstration ${run} real member participation survives cleanup.`,status:"published",parent:demo.id,data:{}},member);
  const result=await request("/action","POST",{action:"remove-demo",value:{confirmation:"REMOVE DEMO"}},other);
  assert.equal(result.res.status,409,JSON.stringify(result.body));
  assert.equal((await query("SELECT id FROM content WHERE id=ANY($1::text[])",[[demo.id,comment.id]])).length,2);
});
test("33 unverified login email cannot export or erase a separately confirmed newsletter subscription",async()=>{
  const unverified=await query('SELECT "emailVerified" FROM "user" WHERE id=$1',[member.id]);assert.equal(unverified[0].emailVerified,false);
  const subscriber=uid();
  try{
    await query("INSERT INTO newsletter(id,email,consent,confirmed,token_hash) VALUES($1,$2,true,true,$3)",[subscriber,member.email,randomBytes(32).toString("hex")]);
    const exported=await request("/account/export","GET",undefined,member);assert.equal(exported.res.status,200);assert.deepEqual(exported.body.newsletter,[]);
    const deleted=await request("/action","POST",{action:"delete-account",value:{confirmation:"DELETE"}},member);assert.equal(deleted.res.status,200,JSON.stringify(deleted.body));
    assert.equal((await query("SELECT id FROM newsletter WHERE id=$1",[subscriber])).length,1);
    assert.equal((await request("/workspace","GET",undefined,member)).res.status,401);
  }finally{await query("DELETE FROM newsletter WHERE id=$1",[subscriber]);}
});
test("34 provider linking is explicit, session-bound and cannot remove the last login method",async()=>{
  const linking=auth.options.account?.accountLinking;assert.equal(linking?.enabled,true);assert.equal(linking?.disableImplicitLinking,true);assert.equal(linking?.allowDifferentEmails,false);assert.equal(linking?.allowUnlinkingAll,false);
  const value={provider:"google",callbackURL:origin+"/account/security"};
  assert.equal((await request("/auth/link-social","POST",value)).res.status,401);
  assert.equal((await request("/auth/link-social","POST",value,organizer)).res.status,403);
  const missing=await request("/auth/link-social","POST",value,other);assert.ok(missing.res.status>=400&&missing.res.status<500);assert.ok(!missing.body.url);
  const methods=await request("/auth/list-accounts","GET",undefined,other);assert.equal(methods.res.status,200);assert.equal(methods.body.length,1);
  const method=methods.body[0];
  const unlink=await request("/auth/unlink-account","POST",{providerId:method.providerId,accountId:method.accountId},other);assert.equal(unlink.res.status,400,JSON.stringify(unlink.body));
  assert.equal((await request("/auth/list-accounts","GET",undefined,other)).body.length,1);
});
test("35 newsletter issues persist, reject stale edits, require approval and never fake delivery without mail setup",async()=>{
  let id="";
  try{
    assert.equal((await request("/action","POST",{action:"newsletter-campaigns"},moderator)).res.status,403);
    const saved=await request("/action","POST",{action:"newsletter-campaign-save",value:{subject:`Demonstration issue ${run}`,body:"Demonstration newsletter body. No outside delivery."}},owner);
    assert.equal(saved.res.status,200,JSON.stringify(saved.body));id=saved.body.data.id;assert.ok(id);
    let list=await request("/action","POST",{action:"newsletter-campaigns",value:{q:run}},owner);
    assert.equal(list.body.data.campaigns.length,1);assert.equal(list.body.data.campaigns[0].subject,`Demonstration issue ${run}`);assert.equal(list.body.data.campaigns[0].accepted,0);assert.ok(!JSON.stringify(list.body).includes("@example.invalid"));
    assert.equal((await request("/action","POST",{action:"newsletter-campaign-queue",id},owner)).res.status,409);
    const updated=await request("/action","POST",{action:"newsletter-campaign-save",id,value:{subject:`Demonstration revised ${run}`,body:"Demonstration revised body, safely persisted.",version:1}},owner);assert.equal(updated.res.status,200);
    assert.equal((await request("/action","POST",{action:"newsletter-campaign-save",id,value:{subject:"Stale newsletter",body:"This must not overwrite the current draft.",version:1}},owner)).res.status,409);
    assert.equal((await request("/action","POST",{action:"newsletter-campaign-review",id},owner)).res.status,200);
    assert.equal((await request("/action","POST",{action:"newsletter-campaign-approve",id},owner)).res.status,200);
    assert.equal((await request("/action","POST",{action:"newsletter-campaign-queue",id},owner)).res.status,503);
    list=await request("/action","POST",{action:"newsletter-campaigns",value:{q:run}},owner);assert.equal(list.body.data.campaigns[0].status,"approved");assert.equal(list.body.data.campaigns[0].accepted,0);
    assert.equal((await request("/action","POST",{action:"newsletter-campaign-cancel",id,value:{confirmation:"CANCEL ISSUE"}},owner)).res.status,200);
    assert.equal((await query("SELECT status FROM newsletter_campaigns WHERE id=$1",[id]))[0].status,"cancelled");
  }finally{if(id)await query("DELETE FROM newsletter_campaigns WHERE id=$1",[id]);}
});
test("36 full settings preserve the runtime brand while rejecting missing or unsafe upload references",async()=>{
  const [original]=await query("SELECT data FROM installation WHERE id=1");
  try{
    const site=(await request("/site")).body;
    const fields=Object.fromEntries(["name","tagline","timezone","canonicalUrl","contactEmail","policyText","supportPayee","supportWording","primary","accent","logo"].filter(key=>site[key]!=null).map(key=>[key,site[key]]));
    const saved=await request("/action","POST",{action:"settings",value:fields},other);assert.equal(saved.res.status,200,JSON.stringify(saved.body));
    for(const logo of ["/api/media/not-a-ready-image","/api/media/../../account/export","https://example.invalid/tracker.png"]){
      assert.equal((await request("/action","POST",{action:"settings",value:{logo}},other)).res.status,400);
    }
    assert.equal((await request("/site")).body.logo,site.logo);
  }finally{await query("UPDATE installation SET data=$1 WHERE id=1",[JSON.stringify(original.data)]);}
});
test("37 members cannot set moderation flags and ordinary edits preserve moderator decisions",async()=>{
  const attempt=await request("/records/topic","POST",{title:`Demonstration unauthorized pin ${run}`,body:"Demonstration ordinary account must not pin its own topic.",status:"published",data:{pinned:true}},organizer);
  if(attempt.body.id)recordIds.push(attempt.body.id);
  assert.equal(attempt.res.status,403,JSON.stringify(attempt.body));
  const topic=await create("topic",{title:`Demonstration preserved pin ${run}`,body:"Demonstration topic edited after a reasoned moderator pin.",status:"published",data:{}},organizer);
  await request("/action","POST",{action:"moderate-discussion",id:topic.id,value:{locked:false,pinned:true,reason:"Demonstration moderator decision."}},moderator);
  const current=(await request(`/records/topic/${topic.id}`)).body;
  const edited=await request(`/records/topic/${topic.id}`,"PATCH",{...current,body:"Demonstration ordinary edit must preserve the existing moderator pin.",data:{tags:[]}},organizer);
  assert.equal(edited.res.status,200,JSON.stringify(edited.body));assert.equal(edited.body.data.pinned,true);
});
test("38 replies cannot move conversations or create self/ancestor cycles",async()=>{
  await query('UPDATE "user" SET "createdAt"=now()-interval \'2 days\' WHERE id=$1',[organizer.id]);
  await query("UPDATE membership SET created_at=now()-interval '2 days' WHERE user_id=$1",[organizer.id]);
  await query("DELETE FROM throttle WHERE key=ANY($1::text[])",[[`post-user:${organizer.id}`,`probation:${organizer.id}`,`post-ip:${testIP}`]]);
  const first=await create("article",articleInput(`Demonstration cycle root ${run}`),owner);const second=await create("article",articleInput(`Demonstration other root ${run}`),owner);
  const comment=await create("comment",{title:"",body:`Demonstration root reply ${run}`,status:"published",parent:first.id,data:{}},organizer);
  const reply=await create("comment",{title:"",body:`Demonstration nested reply ${run}`,status:"published",parent:first.id,data:{replyTo:comment.id}},organizer);
  for(const data of [{replyTo:comment.id},{replyTo:reply.id}]){
    const result=await request(`/records/comment/${comment.id}`,"PATCH",{...comment,data},organizer);assert.equal(result.res.status,400,JSON.stringify(result.body));
  }
  assert.equal((await request(`/records/comment/${comment.id}`,"PATCH",{...comment,parent:second.id},organizer)).res.status,400);
  const persisted=(await request(`/records/comment/${comment.id}`)).body;assert.equal(persisted.parent,first.id);assert.ok(!persisted.data.replyTo);
  const edited=await request(`/records/comment/${reply.id}`,"PATCH",{...reply,body:"Demonstration legitimate text edit preserves the reply target.",data:{}},organizer);assert.equal(edited.res.status,200,JSON.stringify(edited.body));assert.equal(edited.body.data.replyTo,comment.id);
});
test("39 changing the record-kind URL cannot bypass an editorial publication boundary",async()=>{
  const draft=await create("article",{...articleInput(`Demonstration route-boundary ${run}`),status:"submitted"},organizer);
  const published=await request(`/records/article/${draft.id}`,"PATCH",{...draft,status:"published"},owner);assert.equal(published.res.status,200);
  const bypass=await request(`/records/topic/${draft.id}`,"PATCH",{...published.body,title:"Demonstration forbidden cross-kind update",body:"Demonstration unauthorized published modification.",status:"published",data:{}},organizer);
  assert.equal(bypass.res.status,404,JSON.stringify(bypass.body));assert.equal((await query("SELECT title FROM content WHERE id=$1",[draft.id]))[0].title,draft.title);
});
test("40 media follows field and publication privacy, blocks reference injection and erases unused account uploads",async()=>{
  await query("DELETE FROM throttle WHERE key=$1",[`action-ip:${testIP}`]);
  const image=await sharp({create:{width:3,height:3,channels:3,background:"#00c8e0"}}).png().toBuffer();
  const authz=await request("/action","POST",{action:"upload-url",value:{contentType:"image/png",size:image.length,alt:"Demonstration private avatar"}},moderator);
  const {objectPath,uploadURL}=authz.body.data;mediaIds.push(objectPath);
  assert.equal((await fetch(base+new URL(uploadURL).pathname,{method:"PUT",headers:{Origin:origin,"Content-Type":"image/png"},body:image})).status,204);
  const confirmed=await request("/action","POST",{action:"confirm-upload",value:{objectPath}},moderator);assert.equal(confirmed.res.status,200);
  const url=confirmed.body.url;const get=(client?:{cookie:string})=>fetch(base+url,{headers:client?{Cookie:client.cookie}:{}});
  assert.equal((await get()).status,404);assert.equal((await get(organizer)).status,404);
  const own=await get(moderator);assert.equal(own.status,200);assert.match(own.headers.get("cache-control")||"",/no-store/);
  const forged=await request("/records/topic","POST",{title:`Demonstration private image injection ${run}`,body:`Demonstration unauthorized image ![not authorized](${url})`,status:"published",data:{}},organizer);
  if(forged.body.id)recordIds.push(forged.body.id);assert.equal(forged.res.status,403);
  const profile={name:"Demonstration media owner",avatar:url,publicAvatar:true};
  assert.equal((await request("/action","POST",{action:"profile",value:profile},moderator)).res.status,200);assert.equal((await get()).status,200);
  await request("/action","POST",{action:"profile",value:{...profile,publicAvatar:false}},moderator);assert.equal((await get()).status,404);
  const draft=await create("article",{...articleInput(`Demonstration private image draft ${run}`),status:"draft",body:`Demonstration publication image ![Descriptive demonstration image](${url})`},moderator);
  assert.equal((await get()).status,404);
  const published=await request(`/records/article/${draft.id}`,"PATCH",{...draft,status:"published"},owner);assert.equal(published.res.status,200);assert.equal((await get()).status,200);
  assert.equal((await request(`/records/article/${draft.id}`,"PATCH",{...published.body,status:"unpublished"},owner)).res.status,200);assert.equal((await get()).status,404);
  const stored=(await query("SELECT storage_key FROM media WHERE id=$1",[objectPath]))[0];
  await query("DELETE FROM content WHERE id=$1",[draft.id]);
  assert.equal((await request("/action","POST",{action:"delete-account",value:{confirmation:"DELETE"}},moderator)).res.status,200);
  assert.equal((await query("SELECT id FROM media WHERE id=$1",[objectPath])).length,0);
  for(let n=0;n<100;n++){const job=(await query("SELECT status FROM jobs WHERE type='media-delete' AND record_id=$1",[`unused:${objectPath}`]))[0];if(job?.status==="completed")break;await new Promise(r=>setTimeout(r,100));}
  assert.equal((await query("SELECT status FROM jobs WHERE type='media-delete' AND record_id=$1",[`unused:${objectPath}`]))[0]?.status,"completed");
  await assert.rejects(stat(resolve(root,process.env.MEDIA_DIR||".local/private/media",stored.storage_key.split("/")[1])),{code:"ENOENT"});
  await query("DELETE FROM jobs WHERE type='media-delete' AND record_id=ANY($1::text[])",[[`unused:${objectPath}`,`staging:${objectPath}`]]);
});
test("41 request logs redact upload capabilities and reset tokens; OAuth tokens use authenticated encryption",async()=>{
  const {safeRequestPath}=await import("../src/lib/logger");
  assert.equal(safeRequestPath("/api/media-upload/demonstration.capability?secret=demonstration"),"/api/media-upload/[redacted]");
  assert.equal(safeRequestPath("/api/auth/reset-password/demonstration-reset?callbackURL=demonstration"),"/api/auth/reset-password/[redacted]");
  assert.equal(safeRequestPath("/api/auth/callback/google?code=demonstration"),"/api/auth/callback/google");
  const {auth}=await import("../src/platform/auth");assert.equal(auth.options.account?.encryptOAuthTokens,true);
});
test("42 an owned task cannot reveal a different organizer's event participants",async()=>{
  await query('INSERT INTO mfa_sessions(session_id) SELECT id FROM "session" WHERE "userId"=$1 ON CONFLICT DO NOTHING',[organizer.id]);
  const event=await create("event",{title:`Demonstration scoped candidates ${run}`,body:"Demonstration private participant scope.",status:"published",data:{startsAt:new Date(Date.now()+86400000).toISOString(),endsAt:new Date(Date.now()+90000000).toISOString(),timezone:"UTC",capacity:3,venue:"Demonstration venue",accessibility:"Demonstration step-free access."}},owner);
  await request("/action","POST",{action:"rsvp",id:event.id,value:{consent:true}},owner);
  const task=await create("task",{title:`Demonstration cross-scope task ${run}`,body:"Demonstration association does not grant roster access.",status:"published",data:{eventId:event.id}},organizer);
  assert.equal((await request("/action","POST",{action:"roster",id:task.id},organizer)).res.status,403);
  const allowed=await request("/action","POST",{action:"roster",id:task.id},owner);assert.equal(allowed.res.status,200);assert.equal(allowed.body.data.candidates.length,1);
});
test("43 simultaneous manual recoveries can queue an uncertain job only once",async()=>{
  const id=uid();await query("INSERT INTO jobs(id,type,record_id,status,payload) VALUES($1,'mail',$2,'needs_review',$3)",[id,`demonstration-recovery:${run}`,JSON.stringify({to:"demonstration@example.invalid",subject:"Demonstration only",text:"No outside delivery is permitted."})]);
  try{
    const results=await Promise.all([1,2].map(()=>request("/action","POST",{action:"review-job",id,value:{decision:"retry",confirmedNotPublished:true}},owner)));
    assert.equal(results.filter(r=>r.res.status===200).length,1,JSON.stringify(results.map(r=>({status:r.res.status,body:r.body}))));
    assert.ok(results.some(r=>[400,409].includes(r.res.status)));
  }finally{await query("DELETE FROM jobs WHERE id=$1",[id]);}
});
test("44 task confirmation serializes with release and rechecks an event cancelled while waiting",async()=>{
  const event=await create("event",{title:`Demonstration cancellation race ${run}`,body:"Demonstration cancellation serialization.",status:"published",data:{startsAt:new Date(Date.now()+86400000).toISOString(),endsAt:new Date(Date.now()+90000000).toISOString(),timezone:"UTC",capacity:3,venue:"Demonstration venue"}},owner);
  const task=await create("task",{title:`Demonstration confirmation race ${run}`,body:"Demonstration task confirmation transaction.",status:"published",data:{eventId:event.id}},owner);
  await request("/action","POST",{action:"claim-task",id:task.id,value:{consent:true}},organizer);await request("/action","POST",{action:"complete-task",id:task.id},organizer);
  const client=await pool.connect();await client.query("BEGIN");await client.query("SELECT id FROM content WHERE id=$1 FOR UPDATE",[event.id]);const pid=(await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  let confirmation:ReturnType<typeof request>|undefined;
  let cancellation:ReturnType<typeof request>|undefined;
  try{
    cancellation=request(`/records/event/${event.id}`,"PATCH",{...event,status:"cancelled"},owner);
    for(let n=0;n<100;n++){if((await blockedBy(pid)).length)break;await new Promise(r=>setTimeout(r,20));}
    confirmation=request("/action","POST",{action:"confirm-task",id:task.id,value:{userId:organizer.id}},owner);
    let blocked=false;for(let n=0;n<100;n++){if((await blockedBy(pid)).length>=2){blocked=true;break;}await new Promise(r=>setTimeout(r,20));}
    assert.ok(blocked,"Cancellation and confirmation must actually wait on the same parent event lock.");
    await client.query("COMMIT");
    assert.equal((await cancellation).res.status,200);
    assert.equal((await confirmation).res.status,409);
    assert.equal((await query("SELECT count(*)::int AS count FROM achievement_events WHERE user_id=$1 AND event='volunteer-confirmed' AND evidence=$2",[organizer.id,task.id]))[0].count,0);
  }finally{await client.query("ROLLBACK").catch(()=>{});client.release();if(confirmation)await confirmation;if(cancellation)await cancellation;}
  const other=await create("task",{title:`Demonstration release race ${run}`,body:"Demonstration release versus confirmation.",status:"published",data:{}},owner);
  await request("/action","POST",{action:"claim-task",id:other.id,value:{consent:true}},organizer);await request("/action","POST",{action:"complete-task",id:other.id},organizer);
  const results=await Promise.all([request("/action","POST",{action:"release-task",id:other.id},organizer),request("/action","POST",{action:"confirm-task",id:other.id,value:{userId:organizer.id}},owner)]);
  assert.equal(results.filter(r=>r.res.status===200).length,1);
  const commit=(await query("SELECT status FROM commitments WHERE record_id=$1 AND user_id=$2",[other.id,organizer.id]))[0];
  const awarded=(await query("SELECT count(*)::int AS count FROM achievement_events WHERE user_id=$1 AND event='volunteer-confirmed' AND evidence=$2",[organizer.id,other.id]))[0].count;
  assert.equal(awarded,commit.status==="confirmed"?1:0);
});
test("45 deletion retains published and branded media without retaining uploader identity",async()=>{
  await query("DELETE FROM throttle WHERE key=$1",[`request:${testIP}`]);
  const before=(await query("SELECT data FROM installation"))[0].data;
  const upload=async()=>{
    const image=await sharp({create:{width:3,height:3,channels:3,background:"#193ee0"}}).png().toBuffer();
    const authz=await request("/action","POST",{action:"upload-url",value:{contentType:"image/png",size:image.length,alt:"Demonstration retained publication asset"}},organizer);
    const {objectPath,uploadURL}=authz.body.data;mediaIds.push(objectPath);
    assert.equal((await fetch(base+new URL(uploadURL).pathname,{method:"PUT",headers:{Origin:origin,"Content-Type":"image/png"},body:image})).status,204);
    const response=await request("/action","POST",{action:"confirm-upload",value:{objectPath}},organizer);assert.equal(response.res.status,200);return {id:objectPath,url:response.body.url};
  };
  const publication=await upload();const brand=await upload();
  try{
    const draft=await create("article",{...articleInput(`Demonstration retained publication ${run}`),status:"draft",body:`Demonstration retained editorial asset ![Demonstration image](${publication.url})`},organizer);
    assert.equal((await request(`/records/article/${draft.id}`,"PATCH",{...draft,status:"published"},owner)).res.status,200);
    await query("UPDATE installation SET data=data||$1",[JSON.stringify({logo:brand.url})]);
    assert.equal((await request("/action","POST",{action:"delete-account",value:{confirmation:"DELETE"}},organizer)).res.status,200);
    for(const image of [publication,brand]){
      assert.equal((await query("SELECT owner_id FROM media WHERE id=$1",[image.id]))[0]?.owner_id,null);
      assert.equal((await fetch(base+image.url)).status,200,"Retained public assets must survive account deletion.");
    }
  }finally{await query("UPDATE installation SET data=$1",[JSON.stringify(before)]);}
});
test("46 approved social snapshots survive queue/edit races and only the frozen approved bytes reach a controlled local publisher",async()=>{
  await query("DELETE FROM throttle WHERE key=$1",[`request:${testIP}`]);
  const {queueSocial}=await import("../src/platform/social-queue");const {tick}=await import("../src/platform/worker");
  const who=await actor({headers:{cookie:owner.cookie}} as any);assert.ok(who);
  const schedule=new Date(Date.now()+7200000);
  const social=await create("social",{title:`Demonstration immutable approval ${run}`,body:"Demonstration approved caption A.",status:"approved",data:{platform:"Mastodon",caption:"Demonstration approved caption A.",scheduleAt:schedule.toISOString()}},owner);
  const client=await pool.connect();await client.query("BEGIN");await client.query("SELECT id FROM content WHERE id=$1 FOR UPDATE",[social.id]);const pid=(await client.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  let queueing:ReturnType<typeof queueSocial>|undefined;let editing:ReturnType<typeof request>|undefined;
  try{
    queueing=queueSocial(who,social.id,false,()=>true);
    for(let n=0;n<100;n++){if((await blockedBy(pid)).length)break;await new Promise(r=>setTimeout(r,20));}
    editing=request(`/records/social/${social.id}`,"PATCH",{...social,body:"Demonstration unapproved caption B.",status:"draft",data:{...social.data,caption:"Demonstration unapproved caption B."}},owner);
    let blocked=false;for(let n=0;n<100;n++){if((await blockedBy(pid)).length>=2){blocked=true;break;}await new Promise(r=>setTimeout(r,20));}
    assert.ok(blocked,"Queue and stale save must actually contend on the same content lock.");
    await client.query("COMMIT");assert.equal((await queueing).ok,true);assert.equal((await editing).res.status,409);
  }finally{await client.query("ROLLBACK").catch(()=>{});client.release();if(queueing)await queueing;if(editing)await editing;}
  try{
    const queued=(await request(`/records/social/${social.id}`,undefined,undefined,owner)).body;
    assert.equal(queued.status,"queued");
    assert.equal((await request(`/records/social/${social.id}`,"PATCH",{...queued,status:"draft",body:"Demonstration forbidden later edit."},owner)).res.status,409);
    const job=(await query("SELECT * FROM jobs WHERE type='social' AND record_id=$1",[social.id]))[0];
    assert.equal(job.payload.approvedRecord.data.caption,"Demonstration approved caption A.");
    let caption="";await tick({jobId:job.id,now:new Date(schedule.getTime()+1000),publisher:async record=>{caption=record.data.caption;return "demonstration-controlled-provider-response";}});
    assert.equal(caption,"Demonstration approved caption A.");
    const final=(await query("SELECT status,data FROM content WHERE id=$1",[social.id]))[0];assert.equal(final.status,"published");assert.equal(final.data.providerId,"demonstration-controlled-provider-response");
  }finally{await query("DELETE FROM jobs WHERE type='social' AND record_id=$1",[social.id]);}
});
test("47 historical images stay private and recoverable after uploader deletion and revision restoration",async()=>{
  await query("DELETE FROM throttle WHERE key=$1",[`request:${testIP}`]);
  const uploader=await account("HistoricalUploader");const editor=await account("HistoricalEditor");await fixtureRole(editor,"editor");
  const reader=await account("HistoricalReader");
  const image=await sharp({create:{width:3,height:3,channels:3,background:"#193ee0"}}).png().toBuffer();
  const authz=await request("/action","POST",{action:"upload-url",value:{contentType:"image/png",size:image.length,alt:"Demonstration historical publication asset"}},uploader);
  const {objectPath,uploadURL}=authz.body.data;mediaIds.push(objectPath);
  assert.equal((await fetch(base+new URL(uploadURL).pathname,{method:"PUT",headers:{Origin:origin,"Content-Type":"image/png"},body:image})).status,204);
  const confirmed=await request("/action","POST",{action:"confirm-upload",value:{objectPath}},uploader);assert.equal(confirmed.res.status,200);const url=confirmed.body.url;
  const draft=await create("article",{...articleInput(`Demonstration historical asset ${run}`),status:"draft",body:`Demonstration historical image ![Descriptive demonstration](${url})`},uploader);
  const published=await request(`/records/article/${draft.id}`,"PATCH",{...draft,status:"published"},editor);assert.equal(published.res.status,200);
  const removed=await request(`/records/article/${draft.id}`,"PATCH",{...published.body,body:"Demonstration updated article without its old image."},editor);assert.equal(removed.res.status,200);
  assert.equal((await request("/action","POST",{action:"delete-account",value:{confirmation:"DELETE"}},uploader)).res.status,200);
  assert.equal((await fetch(base+url)).status,404);
  assert.equal((await fetch(base+url,{headers:{Cookie:reader.cookie}})).status,404);
  assert.equal((await fetch(base+url,{headers:{Cookie:editor.cookie}})).status,200);
  const revision=(await query("SELECT id FROM revisions WHERE record_id=$1 AND version=$2",[draft.id,published.body.version]))[0];
  const restored=await request("/action","POST",{action:"restore-revision",id:draft.id,value:{revisionId:revision.id,version:removed.body.version}},editor);assert.equal(restored.res.status,200,JSON.stringify(restored.body));
  assert.equal((await fetch(base+url)).status,200);assert.equal((await query("SELECT owner_id FROM media WHERE id=$1",[objectPath]))[0].owner_id,null);
});
test("48 all six real adapters accept the immutable snapshot contract using injected local HTTP responses",async()=>{
  const configuration:Record<string,string>={ALLOW_EXTERNAL_DELIVERY:"true",BLUESKY_TOKEN:"synthetic-fixture-token",BLUESKY_PDS:"https://pds.example.invalid",BLUESKY_DID:"did:plc:demonstration",MASTODON_TOKEN:"synthetic-fixture-token",MASTODON_URL:"https://mastodon.example.invalid",FACEBOOK_TOKEN:"synthetic-fixture-token",FACEBOOK_PAGE_ID:"123456789",INSTAGRAM_TOKEN:"synthetic-fixture-token",INSTAGRAM_ACCOUNT_ID:"987654321",META_API_VERSION:"v99.0",LINKEDIN_TOKEN:"synthetic-fixture-token",LINKEDIN_AUTHOR_URN:"urn:li:organization:123456789",LINKEDIN_API_VERSION:"209901",X_TOKEN:"synthetic-fixture-token"};
  const saved=new Map(Object.keys(configuration).map(key=>[key,process.env[key]]));Object.assign(process.env,configuration);
  const {queueSocial}=await import("../src/platform/social-queue");const who=await actor({headers:{cookie:owner.cookie}} as any);assert.ok(who);
  try{
    for(const platform of ["Bluesky","Mastodon","Facebook","Instagram","LinkedIn","X"]){
      const schedule=new Date(Date.now()+10800000).toISOString();
      const {providerFingerprint}=await import("../src/platform/operations");
      const social=await create("social",{title:`Demonstration adapter contract ${platform} ${run}`,body:`Demonstration ${platform} adapter contract only.`,status:"approved",data:{platform,caption:"Demonstration adapter contract only.",...(platform==="Instagram"?{image:"https://images.example.invalid/demonstration.png",imageAlt:"Fictional adapter fixture image"}:{}),accountRef:"configured-default",destinationVersion:providerFingerprint(platform),scheduleAt:schedule}},owner);
      try{
        assert.equal((await queueSocial(who,social.id)).ok,true);
        const job=(await query("SELECT * FROM jobs WHERE type='social' AND record_id=$1",[social.id]))[0];
        assert.equal(job.payload.approvedRecord.created_at,schedule);
        const calls:{url:string,body:any}[]=[];
        const fake=(async(input:any,init:any)=>{
          const url=String(input);const body=JSON.parse(init.body);calls.push({url,body});
          const result=platform==="Bluesky"?{uri:"at://did:plc:demonstration/app.bsky.feed.post/local"}:platform==="X"?{data:{id:"demonstration-provider-response"}}:{id:"demonstration-provider-response"};
          return new Response(JSON.stringify(result),{status:201,headers:{"Content-Type":"application/json","x-restli-id":"urn:li:share:demonstration"}});
        }) as typeof fetch;
        assert.ok(await publishSocial(job.payload.approvedRecord,job.id,fake));
        assert.equal(calls.length,platform==="Instagram"?2:1);
        if(platform!=="Instagram")await assert.rejects(()=>publishSocial({...job.payload.approvedRecord,data:{...job.payload.approvedRecord.data,image:"https://images.example.invalid/unsupported.png"}},job.id,fake),/text only/);
        if(platform==="Bluesky")assert.equal(calls[0].body.record.createdAt,schedule);
        const unauthorized=(async()=>new Response("{}",{status:401,headers:{"Content-Type":"application/json"}})) as typeof fetch;
        await assert.rejects(()=>publishSocial(job.payload.approvedRecord,job.id,unauthorized),(error:any)=>error instanceof ProviderError&&error.status===401&&!error.ambiguous&&!error.retryable);
      }finally{await query("DELETE FROM jobs WHERE type='social' AND record_id=$1",[social.id]);}
    }
  }finally{for(const[key,value]of saved){if(value===undefined)delete process.env[key];else process.env[key]=value;}}
});
test("49 worker authorization and legacy-snapshot states are truthful without any external publishing",async()=>{
  await query("DELETE FROM throttle WHERE key=$1",[`request:${testIP}`]);
  const {queueSocial}=await import("../src/platform/social-queue");const {tick}=await import("../src/platform/worker");const who=await actor({headers:{cookie:owner.cookie}} as any);assert.ok(who);
  const schedule=new Date(Date.now()+14400000);
  const social=await create("social",{title:`Demonstration authorization recovery ${run}`,body:"Demonstration local authorization contract.",status:"approved",data:{platform:"Mastodon",caption:"Demonstration local authorization contract.",scheduleAt:schedule.toISOString()}},owner);
  try{
    await queueSocial(who,social.id,false,()=>true);let job=(await query("SELECT * FROM jobs WHERE type='social' AND record_id=$1",[social.id]))[0];
    const stamp=job.payload.approvedRecord.created_at;
    await tick({jobId:job.id,now:new Date(schedule.getTime()+1000),publisher:async()=>{throw new ProviderError("Demonstration authorization is required.",false,false,401);}});
    assert.equal((await query("SELECT status FROM content WHERE id=$1",[social.id]))[0].status,"authorization_required");
    await queueSocial(who,social.id,true,()=>true);job=(await query("SELECT * FROM jobs WHERE id=$1",[job.id]))[0];assert.equal(job.payload.approvedRecord.created_at,stamp);
    await query("UPDATE jobs SET payload=payload#-'{approvedRecord,created_at}' WHERE id=$1",[job.id]);let called=false;
    await tick({jobId:job.id,now:new Date(schedule.getTime()+1000),publisher:async()=>{called=true;return "must-not-be-used";}});
    assert.equal(called,false);assert.equal((await query("SELECT status FROM jobs WHERE id=$1",[job.id]))[0].status,"needs_review");assert.equal((await query("SELECT status FROM content WHERE id=$1",[social.id]))[0].status,"needs_review");
  }finally{await query("DELETE FROM jobs WHERE type='social' AND record_id=$1",[social.id]);}
});
test("50 genuinely earned recognition requires explicit recorded visibility consent, including legacy profiles",async()=>{
  await query("DELETE FROM throttle WHERE key=$1",[`request:${testIP}`]);
  const person=await account("private-recognition");const profile={name:"Demonstration private recognition",bio:"A genuine onboarding introduction in an isolated account."};
  assert.equal((await request("/action","POST",{action:"profile",value:profile},person)).res.status,200);
  const awards=await query("SELECT a.id FROM achievements a JOIN achievement_events e ON e.id=a.event_id WHERE a.user_id=$1 AND e.event='onboarding'",[person.id]);assert.equal(awards.length,1);
  const visible=async()=>{const r=await request(`/records/person/${person.id}`,"GET");assert.equal(r.res.status,200);return r.body.data.achievements;};
  assert.deepEqual(await visible(),[]);
  await query("UPDATE membership SET profile=profile||'{\"publicAchievements\":true}'::jsonb WHERE user_id=$1",[person.id]);assert.deepEqual(await visible(),[]);
  await request("/action","POST",{action:"profile",value:{...profile,publicAchievements:true}},person);
  assert.equal((await visible()).length,1);assert.ok((await query("SELECT profile FROM membership WHERE user_id=$1",[person.id]))[0].profile.achievementVisibilityConsentAt);
  await request("/action","POST",{action:"profile",value:{...profile,publicAchievements:true}},person);
  await request("/action","POST",{action:"profile",value:{...profile,publicAchievements:false}},person);assert.deepEqual(await visible(),[]);
  assert.deepEqual((await query("SELECT granted FROM consent_history WHERE subject_id=$1 AND purpose='public-achievements' ORDER BY created_at",[person.id])).map(x=>x.granted),[true,false]);
  assert.equal((await query("SELECT id FROM achievements WHERE user_id=$1",[person.id])).length,1);
});
test("51 session-level MFA gates direct private reads, simultaneous sessions, demotion and authenticator reset",async()=>{
  await fixtureRole(owner,"owner");
  const staff=await account("SessionBoundary");
  const signIn=async()=>{
    const result=await request("/auth/sign-in/email","POST",{email:staff.email,password:staff.password});
    assert.equal(result.res.status,200);
    return {...staff,cookie:result.res.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ")};
  };
  const olderMember=await signIn(),simultaneous=await signIn();
  let backupCodes:string[]=[];
  const enable=async(client:Client)=>{
    const start=await request("/auth/two-factor/enable","POST",{password:staff.password},client);
    assert.equal(start.res.status,200,JSON.stringify(start.body));cookies(client,start.res);
    backupCodes=start.body.backupCodes;
    return new URL(start.body.totpURI).searchParams.get("secret")!;
  };
  const verify=async(client:Client,secret:string)=>{
    const result=await request("/auth/two-factor/verify-totp","POST",{code:totp(secret)},client);
    assert.equal(result.res.status,200,JSON.stringify(result.body));cookies(client,result.res);
    assert.equal((await request("/session","GET",undefined,client)).body.mfaVerified,true);
  };
  const secret=await enable(staff);await verify(staff,secret);
  assert.equal((await request("/action","POST",{action:"role",id:staff.id,value:{role:"administrator"}},owner)).res.status,200);
  const draft=await create("article",{...articleInput(`Private session-bound evidence ${run}`),status:"draft"},owner);
  const denied=async(client:Client)=>{
    assert.equal((await request("/action","POST",{action:"payments"},client)).res.status,403);
    assert.equal((await request("/records?kind=article&view=admin","GET",undefined,client)).res.status,403);
    assert.equal((await request(`/records/article/${draft.id}`,"GET",undefined,client)).res.status,404,"An unproven staff session must not read another editor's draft.");
    assert.equal((await request("/workspace","GET",undefined,client)).body.integrations.length,0);
  };
  for(const client of [olderMember,simultaneous]){
    const me=(await request("/session","GET",undefined,client)).body;
    assert.equal(me.twoFactorEnabled,true);assert.equal(me.mfaVerified,false);await denied(client);
  }
  // A password plus an old cookie must not reveal or replace the existing
  // second factor and thereby escape the session-proof requirement.
  for(const stale of [olderMember,simultaneous])for(const path of ["get-totp-uri","generate-backup-codes","disable","enable"]){
    const management=await request(`/auth/two-factor/${path}`,"POST",{password:staff.password},stale);
    assert.equal(management.res.status,403,`Unverified session must not use two-factor/${path}.`);
  }
  for(const path of ["get-totp-uri/","%67et-totp-uri","/get-totp-uri"]){
    let alternate=await request(`/auth/two-factor/${path}`,"POST",{password:staff.password},olderMember);
    // A reverse proxy may canonicalize slash variants before the app sees them.
    // Follow only same-origin, method-preserving redirects, then require denial.
    for(let n=0;n<2&&[307,308].includes(alternate.res.status);n++){
      const destination=new URL(alternate.res.headers.get("location")!,base);
      assert.equal(destination.origin,new URL(base).origin);assert.ok(destination.pathname.startsWith("/api/"));
      alternate=await request(destination.pathname.slice(4)+destination.search,"POST",{password:staff.password},olderMember);
    }
    assert.equal(alternate.res.status,403,"Path spelling must not bypass the MFA-management proof gate.");
  }
  assert.equal((await request(`/records/article/${draft.id}`,"GET",undefined,staff)).res.status,200);
  await verify(simultaneous,secret);
  assert.equal((await request("/action","POST",{action:"payments"},simultaneous)).res.status,200);
  await denied(olderMember);
  assert.equal((await request("/action","POST",{action:"role",id:staff.id,value:{role:"member"}},owner)).res.status,200);
  await denied(staff);await denied(simultaneous);
  assert.equal((await request("/action","POST",{action:"role",id:staff.id,value:{role:"administrator"}},owner)).res.status,200);
  const disabled=await request("/auth/two-factor/disable","POST",{password:staff.password},simultaneous);
  assert.equal(disabled.res.status,200);cookies(simultaneous,disabled.res);
  assert.equal((await query('SELECT p.session_id FROM mfa_sessions p JOIN "session" s ON s.id=p.session_id WHERE s."userId"=$1',[staff.id])).length,0);
  await denied(staff);await denied(olderMember);
  const replacement=await enable(simultaneous);await verify(simultaneous,replacement);
  await denied(staff);await denied(olderMember);
  assert.equal((await request("/action","POST",{action:"payments"},simultaneous)).res.status,200,"A genuinely verified replacement session must still work.");
  // Better Auth intentionally limits TOTP verification to three attempts per
  // ten seconds. Respect that separate authenticator limit; never bypass it.
  await new Promise(r=>setTimeout(r,11000));
  const challenged=await signIn();
  assert.equal((await request("/session","GET",undefined,challenged)).body.authenticated,false,"A password alone must not complete challenged staff sign-in.");
  await verify(challenged,replacement);
  assert.equal((await request("/action","POST",{action:"payments"},challenged)).res.status,200);
  const backup=await signIn();assert.ok(backupCodes.length);
  const recovery=await request("/auth/two-factor/verify-backup-code","POST",{code:backupCodes[0]},backup);
  assert.equal(recovery.res.status,200);cookies(backup,recovery.res);
  assert.equal((await request("/session","GET",undefined,backup)).body.mfaVerified,true);
  assert.equal((await request("/action","POST",{action:"payments"},backup)).res.status,200);
  const replay=await signIn();const reused=await request("/auth/two-factor/verify-backup-code","POST",{code:backupCodes[0]},replay);
  assert.ok([400,401,403].includes(reused.res.status));assert.equal((await request("/session","GET",undefined,replay)).body.authenticated,false);
});

test("52 finalization publishes the immutable validated snapshot despite a controlled staging replacement",async()=>{
  const intruder=await account("SnapshotIntruder");
  const original=await sharp({create:{width:11,height:9,channels:3,background:"#214adf"}}).png().toBuffer();
  const replacement=await sharp({create:{width:12,height:10,channels:3,background:"#06b6d4"}}).png().toBuffer();
  const authorized=async(image:Buffer)=>{
    const result=await request("/action","POST",{action:"upload-url",value:{contentType:"image/png",size:image.length,alt:"Isolated immutable snapshot evidence"}},owner);
    assert.equal(result.res.status,200);mediaIds.push(result.body.data.objectPath);return result.body.data;
  };
  const put=(url:string,data:Buffer,client?:Client)=>fetch(base+new URL(url).pathname,{method:"PUT",headers:{Origin:origin,"Content-Type":"image/png",...(client?{Cookie:client.cookie}:{})},body:data});
  const grant=await authorized(original);assert.equal((await put(grant.uploadURL,original)).status,204);
  const lock=await pool.connect();let confirmation:ReturnType<typeof request>|undefined;
  try{
    await lock.query("BEGIN");const [{pid}]=(await lock.query("SELECT pg_backend_pid() AS pid")).rows;
    await lock.query("SELECT id FROM media WHERE id=$1 FOR UPDATE",[grant.objectPath]);
    confirmation=request("/action","POST",{action:"confirm-upload",value:{objectPath:grant.objectPath}},owner);
    let observed=false;
    for(let n=0;n<200;n++){
      const waiters=await blockedBy(pid);
      if(waiters.length){const queries=await query("SELECT query FROM pg_stat_activity WHERE pid=ANY($1::int[])",[waiters.map(w=>w.pid)]);observed=queries.some(q=>q.query.includes("UPDATE media SET status='ready'"));if(observed)break;}
      await new Promise(r=>setTimeout(r,25));
    }
    assert.ok(observed,"Prove finalization is waiting after its validated bytes were written, before publishing the media row.");
    const malicious=Buffer.alloc(original.length,65);
    assert.equal((await put(grant.uploadURL,malicious)).status,204,"The staging capability may still be usable, but must never point at the validated object.");
    assert.equal((await request("/action","POST",{action:"confirm-upload",value:{objectPath:grant.objectPath}},intruder)).res.status,404);
    await lock.query("COMMIT");
  }finally{await lock.query("ROLLBACK").catch(()=>{});lock.release();}
  assert.equal((await confirmation!).res.status,200);
  const [saved]=await query("SELECT storage_key,status FROM media WHERE id=$1",[grant.objectPath]);assert.equal(saved.status,"ready");assert.ok(saved.storage_key.startsWith("validated/"));
  const imageUrl=`/api/media/${grant.objectPath}`;
  const story=await create("article",{...articleInput(`Immutable snapshot ${run}`),body:`Validated image ![Isolated snapshot](${imageUrl})`},owner);
  const publicBytes=async(path:string)=>{const response=await fetch(base+path);assert.equal(response.status,200);return Buffer.from(await response.arrayBuffer());};
  const expected=await sharp(original).rotate().toBuffer();
  assert.deepEqual(await publicBytes(imageUrl),expected,"Published bytes must be the captured, decoded and re-encoded original, never the later staging replacement.");
  assert.equal((await put(grant.uploadURL,replacement,intruder)).status,404);
  assert.equal((await request("/action","POST",{action:"confirm-upload",value:{objectPath:grant.objectPath}},intruder)).res.status,404);
  assert.deepEqual(await publicBytes(imageUrl),expected);
  const fresh=await authorized(replacement);assert.notEqual(fresh.objectPath,grant.objectPath);
  assert.equal((await put(fresh.uploadURL,replacement)).status,204);
  assert.equal((await request("/action","POST",{action:"confirm-upload",value:{objectPath:fresh.objectPath}},owner)).res.status,200);
  const edited=await request(`/records/article/${story.id}`,"PATCH",{...story,body:`Newly validated replacement ![Replacement](/api/media/${fresh.objectPath})`},owner);assert.equal(edited.res.status,200);
  assert.deepEqual(await publicBytes(`/api/media/${fresh.objectPath}`),await sharp(replacement).rotate().toBuffer());
  const old=await fetch(base+imageUrl,{headers:{Cookie:owner.cookie}});assert.equal(old.status,200);assert.deepEqual(Buffer.from(await old.arrayBuffer()),expected);
});

test("53 public support readiness distinguishes unavailable, sandbox configuration and unapproved live keys without contacting a provider",async()=>{
  const {supportAvailability}=await import("../src/platform/payments");
  assert.equal(supportAvailability({supportPayee:"Demonstration payee"},{}).supportAvailable,false);
  const fixture={STRIPE_SECRET_KEY:"sk_test_readiness_fixture_not_provider_credentials",STRIPE_WEBHOOK_SECRET:"whsec_fixture_not_provider_credentials"};
  assert.equal(supportAvailability({},fixture).supportAvailable,false);
  assert.equal(supportAvailability({supportPayee:"Demonstration payee"},{STRIPE_SECRET_KEY:fixture.STRIPE_SECRET_KEY}).supportAvailable,false);
  const configured=supportAvailability({supportPayee:"Demonstration payee"},fixture);
  assert.equal(configured.supportAvailable,true);assert.equal(configured.supportMode,"sandbox");assert.match(configured.supportMessage,/testing only/);
  assert.equal(supportAvailability({supportPayee:"Demonstration payee"},{...fixture,STRIPE_SECRET_KEY:"sk_live_fixture_not_provider_credentials"}).supportAvailable,false);
  const publicSite=(await request("/site")).body;assert.equal(typeof publicSite.supportAvailable,"boolean");
  if(publicSite.supportMode==="disabled")assert.equal(publicSite.supportAvailable,false);
});

test("54 event list, detail, RSVP receipt and calendar retain identical DST-transition instants",async()=>{
  const attendee=await account("CalendarAttendee");
  const data={startsAt:"2030-11-03T06:30:00Z",endsAt:"2030-11-03T07:30:00Z",timezone:"America/Chicago",venue:"Isolated fixture",capacity:4};
  const event=await create("event",{title:`Demonstration DST instant ${run}`,body:"Isolated calendar consistency fixture",status:"published",data},owner);
  const before=(await query("SELECT data FROM content WHERE id=$1",[event.id]))[0].data;
  const detail=(await request(`/records/event/${event.id}`)).body;
  const listed=(await request(`/records?kind=event&q=${encodeURIComponent(event.title)}`)).body.items.find((r:any)=>r.id===event.id);
  const receipt=await request("/action","POST",{action:"rsvp",id:event.id,value:{consent:false}},attendee);assert.equal(receipt.res.status,200);
  for(const surface of [detail.data,listed.data,receipt.body.data])for(const key of ["startsAt","endsAt","timezone"])assert.equal(surface[key],data[key as keyof typeof data]);
  const calendar=await fetch(base+`/api/events/${event.id}/calendar`);assert.equal(calendar.status,200);const text=await calendar.text();
  assert.ok(text.includes("DTSTART:20301103T063000Z"));assert.ok(text.includes("DTEND:20301103T073000Z"));assert.ok(text.includes("Timezone: America/Chicago"));
  assert.deepEqual((await query("SELECT data FROM content WHERE id=$1",[event.id]))[0].data,before,"Rendering, registration and calendar downloads must not silently change event time.");
});

async function blockedBy(pid:number){
  // PostgreSQL may report a later waiter as soft-blocked by an earlier waiter,
  // not directly by the original holder. Include the complete wait chain.
  return query("WITH RECURSIVE blocked(pid) AS (SELECT pid FROM pg_stat_activity WHERE $1::int=ANY(pg_blocking_pids(pid)) UNION SELECT a.pid FROM pg_stat_activity a JOIN blocked b ON b.pid=ANY(pg_blocking_pids(a.pid))) SELECT DISTINCT pid FROM blocked",[pid]);
}
after(async()=>{
  // Only isolated fixture identifiers collected by this run are removed.
  for(const id of paymentIds)await query("DELETE FROM payments WHERE id=$1",[id]);
  for(const id of eventIds)await query("DELETE FROM payment_events WHERE id=$1",[id]);
  for(const id of mediaIds){const [row]=await query("SELECT storage_key FROM media WHERE id=$1",[id]);if(row&&!process.env.S3_BUCKET){for(const file of [id,row.storage_key.split("/").at(-1)])await unlink(resolve(root,process.env.MEDIA_DIR||".local/private/media",file)).catch(()=>{});}await query("DELETE FROM media WHERE id=$1",[id]);}
  for(const id of userIds){await query("DELETE FROM achievements WHERE user_id=$1",[id]);await query("DELETE FROM achievement_events WHERE user_id=$1",[id]);}
  for(const id of recordIds.reverse())await query("DELETE FROM content WHERE id=$1",[id]);
  for(const id of userIds)await query("DELETE FROM content WHERE data->>'subjectId'=$1",[id]);
  for(const id of userIds){await query("DELETE FROM audit WHERE actor=$1",[id]);await query('DELETE FROM "user" WHERE id=$1',[id]);}
  await query("DELETE FROM throttle WHERE key LIKE $1",[`%${run}%`]);
  await query("DELETE FROM throttle WHERE key=$1",[`post-ip:${testIP}`]);
  await pool.end();
});
