/**
 * Verifies a disposable local PostgreSQL installation, not the operator's DB.
 * Requires Node, pnpm and standard PostgreSQL client/server binaries.
 */
import {spawn,execFile as execute} from "node:child_process";
import {promisify} from "node:util";
import {mkdir,writeFile,readFile,readdir,chmod,rm} from "node:fs/promises";
import {openSync,closeSync} from "node:fs";
import {resolve} from "node:path";
import {userInfo} from "node:os";
import {randomBytes,createHmac,createHash,randomUUID} from "node:crypto";
import {createRequire} from "node:module";
import {createTestMailbox,messageLinks} from "./verification-smtp.mjs";
const execFile=promisify(execute);
const root=resolve(process.argv[2]||resolve(import.meta.dirname,".."));
const dir=resolve(root,".local/selfhost-verification");const suffix=randomBytes(4).toString("hex");const socket=resolve("/tmp",`fs-pg-${suffix}`);const data=resolve(dir,`postgres-${suffix}`);const media=resolve(dir,`media-${suffix}`);
await mkdir(socket,{recursive:true});await mkdir(media,{recursive:true});await chmod(dir,0o700);
const descriptor=openSync(resolve(dir,"processes.log"),"a");const username=userInfo().username;
const processes=[];const result={startedAt:new Date().toISOString(),checks:[]};
const dbPort=55439;const webPort=39871;let postgres,mailbox;
const allowed=["PATH","HOME","TMPDIR","NIX_SSL_CERT_FILE","SSL_CERT_FILE","NODE_EXTRA_CA_CERTS","PNPM_HOME"];
const environment=Object.fromEntries(allowed.filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
Object.assign(environment,{LANG:"C.UTF-8",APP_URL:`http://127.0.0.1:${webPort}`,NODE_ENV:"production",PORT:String(webPort),BASE_PATH:"/",PROJECT_ROOT:root,MEDIA_DIR:media,ALLOW_EXTERNAL_DELIVERY:"false",SESSION_SECRET:randomBytes(32).toString("hex"),OWNER_SETUP_SECRET:randomBytes(32).toString("hex"),DATABASE_URL:`postgresql://${encodeURIComponent(username)}@localhost:${dbPort}/futurespeak_verify?host=${encodeURIComponent(socket)}`});
async function run(command,args=[],env=environment){const r=await execFile(command,args,{cwd:root,env,timeout:180000,maxBuffer:2e6});return r.stdout;}
const stopped=new Set();
function start(command,args=[],env=environment){const child=spawn(command,args,{cwd:root,env,detached:true,stdio:["ignore",descriptor,descriptor]});processes.push(child);return child;}
async function stop(child){if(!child||stopped.has(child.pid))return;stopped.add(child.pid);try{process.kill(-child.pid,"SIGTERM");}catch{return;}if(child.exitCode===null)await Promise.race([new Promise(r=>child.once("exit",r)),new Promise(r=>setTimeout(r,4000))]);try{process.kill(-child.pid,"SIGKILL");}catch{}}
async function waitFor(fn){let error;for(let n=0;n<60;n++){try{const value=await fn();if(value)return value;}catch(e){error=e;}await new Promise(r=>setTimeout(r,500));}throw error||Error("Timed out waiting for isolated service.");}
function require(condition,message){if(!condition)throw Error(message);}
function passed(name){result.checks.push({name,status:"passed"});console.log("PASS "+name);}
let cookie="";
async function api(path,body,expected=200,base=environment.APP_URL){
  const response=await fetch(base+"/api"+path,{method:body===undefined?"GET":"POST",headers:{Origin:base,...(body===undefined?{}:{"Content-Type":"application/json"}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  const cookies=new Map(cookie.split("; ").filter(Boolean).map(c=>[c.split("=")[0],c]));for(const value of response.headers.getSetCookie()){const pair=value.split(";")[0];cookies.set(pair.split("=")[0],pair);}cookie=[...cookies.values()].join("; ");
  require(response.status===expected,`${path} returned ${response.status}, expected ${expected}.`);
  return response.json();
}
function totp(secret){const chars="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";let bits="";for(const c of secret)bits+=chars.indexOf(c).toString(2).padStart(5,"0");const key=Buffer.from((bits.match(/.{8}/g)||[]).map(b=>parseInt(b,2)));const counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const h=createHmac("sha1",key).update(counter).digest();return ((h.readUInt32BE(h[h.length-1]&15)&0x7fffffff)%1000000).toString().padStart(6,"0");}
try{
  await run("initdb",["-D",data,"--auth=trust","--no-locale"]);
  postgres=start("postgres",["-D",data,"-k",socket,"-p",String(dbPort),"-h",""]);
  await waitFor(async()=>{try{await run("pg_isready",["-h",socket,"-p",String(dbPort)]);return true;}catch{return false;}});
  await run("createdb",["-h",socket,"-p",String(dbPort),"-U",username,"futurespeak_verify"]);
  await run("pnpm",["--filter","@workspace/api-server","migrate"]);passed("Blank PostgreSQL migrations without Replit or optional-provider environment");
  let web=start("node",["artifacts/api-server/dist/index.mjs"]);
  await waitFor(async()=>{const r=await fetch(environment.APP_URL+"/api/healthz");return r.ok;});
  const site=await api("/site");require(site.name==="FutureSpeak.AI","Clean installation used non-generic branding.");require(site.providers.length===0,"Optional sign-in unexpectedly enabled.");require(site.setupRequired&&site.setupEnabled,"Secure setup is unavailable in isolated installation.");
  const empty=await api("/records?kind=article");require(empty.total===0,"Blank installation unexpectedly installed content.");
  const home=await fetch(environment.APP_URL);require(home.status===200,"Production homepage failed.");require((await home.text()).includes("FutureSpeak.AI"),"Generic crawler title missing.");passed("Generic production homepage, empty state and no mandatory hosted identity");
  const source=await fetch(environment.APP_URL+"/api/source/download");const archive=Buffer.from(await source.arrayBuffer());
  require(source.ok&&archive.length>10000&&archive[0]===0x1f&&archive[1]===0x8b,"Corresponding source archive is missing or invalid; run package-source before verification.");
  const license=await fetch(environment.APP_URL+"/api/source/license");require(license.ok&&(await license.text()).includes("GNU AFFERO GENERAL PUBLIC LICENSE"),"Public license offer failed.");
  passed("Anonymous license and complete corresponding-source archive were reachable");
  await run("pnpm",["--filter","@workspace/api-server","seed"]);
  const missing=await fetch(environment.APP_URL+`/news/verification-missing-${suffix}`),missingHTML=await missing.text();
  require(missing.status===404&&missing.headers.get("content-type")?.includes("text/html")&&missing.headers.get("cache-control")==="no-store"&&missing.headers.get("x-robots-tag")==="noindex","Missing production content did not return a non-cacheable, noindex HTML 404.");
  require(missingHTML.includes("<h1>Content not found</h1>")&&missingHTML.includes('href="/">Return home</a>')&&missingHTML.includes('type="module"'),"Missing production content lost application or no-JS recovery.");
  passed("Production missing-content document retained HTTP 404, no private content, application loading and no-JS recovery");
  if(process.env.VERIFY_BROWSER_REVIEW==="1"){
    // The server remains production-mode. Only its disposable fixture client
    // runs in test mode, preserving the client's production-database guard.
    const output=await run("pnpm",["--filter","@workspace/api-server","exec","tsx","tests/review-regressions.mts"],{...environment,NODE_ENV:"test",BROWSER_BASE_URL:environment.APP_URL,TEST_BASE_URL:environment.APP_URL});
    console.log(output);
  }
  const storyHTML=await(await fetch(environment.APP_URL+"/news/demo-community-decisions")).text();require(storyHTML.includes("<h1>")&&storyHTML.includes('property="og:image"'),"Article is missing crawler-visible markup/metadata.");
  const image=await fetch(environment.APP_URL+"/api/share/demo-community-decisions.png");require(image.ok&&image.headers.get("content-type")?.includes("image/png"),"Share PNG failed.");passed("Neutral removable seed, crawler-readable article and per-article share PNG");
  const password=randomBytes(24).toString("base64url");
  await api("/auth/sign-up/email",{name:"Isolated installation owner",email:"isolated-owner@example.invalid",password});
  const member=await api("/session");require(member.roles.length===1&&member.roles[0]==="member","First registrant became privileged.");
  await api("/action",{action:"setup",value:{secret:environment.OWNER_SETUP_SECRET,name:"FutureSpeak.AI"}},403);
  const enroll=await api("/auth/two-factor/enable",{password});const secret=new URL(enroll.totpURI).searchParams.get("secret");
  await api("/auth/two-factor/verify-totp",{code:totp(secret)});
  await api("/action",{action:"setup",value:{secret:environment.OWNER_SETUP_SECRET,name:"FutureSpeak.AI"}});
  require((await api("/session")).roles.includes("owner"),"Owner activation did not persist.");
  await api("/action",{action:"setup",value:{secret:environment.OWNER_SETUP_SECRET,name:"FutureSpeak.AI"}},409);
  passed("No first-registrant owner; real TOTP required; secret-bound activation persisted and cannot replay");
  const scheduled=await api("/records/article",{title:"Demonstration scheduled article",body:"Isolated portable worker persistence test.",status:"scheduled",data:{contentType:"editorial",scheduledAt:new Date(Date.now()+2000).toISOString()}},201);
  let worker=start("pnpm",["--filter","@workspace/api-server","worker"]);
  await waitFor(async()=>{const r=await api("/records/article/"+scheduled.id);return r.status==="published";});passed("Separate durable worker published a scheduled article");
  const comment=await api("/records/comment",{title:"",body:"Demonstration comment retained across a process restart.",status:"published",parent:scheduled.id,data:{}},201);
  const sharp=createRequire(resolve(root,"artifacts/api-server/package.json"))("sharp");
  const pixels=await sharp({create:{width:4,height:4,channels:3,background:"#183de0"}}).png().toBuffer();
  const authorization=await api("/action",{action:"upload-url",value:{contentType:"image/png",size:pixels.length,alt:"Isolated storage persistence test"}});
  const upload=await fetch(authorization.data.uploadURL,{method:"PUT",headers:{"Content-Type":"image/png",Origin:environment.APP_URL},body:pixels});require(upload.status===204,"Persistent upload failed.");
  const validated=await api("/action",{action:"confirm-upload",value:{objectPath:authorization.data.objectPath}});
  require((await fetch(environment.APP_URL+validated.url)).status===404,"An unshared upload must not be anonymously accessible.");
  await api("/action",{action:"profile",value:{name:"Demonstration operator",avatar:validated.url,publicAvatar:true}});
  require((await fetch(environment.APP_URL+validated.url)).status===200,"Explicit public-avatar consent did not share the validated image.");
  passed("Uploads stayed private until explicit public sharing consent");
  const imageBeforeRestart=Buffer.from(await(await fetch(environment.APP_URL+validated.url)).arrayBuffer());
  await stop(web);web=start("node",["artifacts/api-server/dist/index.mjs"]);await waitFor(async()=>{try{return(await fetch(environment.APP_URL+"/api/healthz")).ok;}catch{return false;}});
  require((await api("/records/comment/"+comment.id)).body===comment.body,"Comment disappeared after process restart.");
  require((await api("/session")).roles.includes("owner"),"Persisted session or owner role disappeared on restart.");passed("Published comment, owner and real session survived production-process restart");
  require(Buffer.from(await(await fetch(environment.APP_URL+validated.url)).arrayBuffer()).equals(imageBeforeRestart),"Persistent media changed after restart.");passed("Validated explicitly shared media survived process restart on explicit persistent storage");
  await stop(web);await stop(worker);
  mailbox=await createTestMailbox();
  // This flag enables delivery solely to our loopback capture adapter, which
  // accepts reserved test addresses and cannot relay messages to the Internet.
  environment.SMTP_URL=mailbox.url;environment.MAIL_FROM="FutureSpeak.AI <mail@example.invalid>";environment.ALLOW_EXTERNAL_DELIVERY="true";
  web=start("node",["artifacts/api-server/dist/index.mjs"]);worker=start("pnpm",["--filter","@workspace/api-server","worker"]);
  await waitFor(async()=>{try{return(await fetch(environment.APP_URL+"/api/healthz")).ok;}catch{return false;}});
  await api("/auth/send-verification-email",{email:"isolated-owner@example.invalid",callbackURL:environment.APP_URL+"/account/security"});
  const verification=await waitFor(()=>mailbox.messages.flatMap(messageLinks).find(url=>url.includes("/verify-email?")));
  require(new URL(verification).origin===environment.APP_URL,"Verification link escaped the isolated origin.");
  await fetch(verification,{redirect:"manual"});require((await api("/session")).emailVerified,"Email verification did not persist.");
  passed("Real verification email traversed SMTP capture; verified identity persisted without outside delivery");
  await api("/auth/request-password-reset",{email:"isolated-owner@example.invalid",redirectTo:environment.APP_URL+"/account/reset"});
  const recovery=await waitFor(()=>mailbox.messages.flatMap(messageLinks).find(url=>url.includes("reset-password")||url.includes("/account/reset?")));
  let resetURL=new URL(recovery);require(resetURL.origin===environment.APP_URL,"Recovery link escaped isolated origin.");
  let resetToken=resetURL.searchParams.get("token");
  if(!resetToken){const redirect=await fetch(resetURL,{redirect:"manual"});resetURL=new URL(redirect.headers.get("location"),environment.APP_URL);resetToken=resetURL.searchParams.get("token");}
  require(resetToken,"Recovery message did not provide a usable reset token.");
  const resetPassword=randomBytes(24).toString("base64url");
  await api("/auth/reset-password",{token:resetToken,newPassword:resetPassword});
  await api("/auth/sign-out",{});
  const challenge=await api("/auth/sign-in/email",{email:"isolated-owner@example.invalid",password:resetPassword});
  require(challenge.twoFactorRedirect===true,"Password recovery bypassed the enrolled authenticator.");
  await api("/auth/two-factor/verify-totp",{code:totp(secret)});
  require((await api("/session")).mfaVerified,"Login challenge did not establish session-bound MFA proof.");
  passed("Password recovery, real new-password login and mandatory authenticator challenge completed through captured mail");
  const before=mailbox.messages.length;
  await api("/action",{action:"newsletter",value:{email:"newsletter@example.invalid",optIn:true}});
  await api("/action",{action:"newsletter",value:{email:"newsletter@example.invalid",optIn:true}});
  const newsletter=await waitFor(()=>mailbox.messages.slice(before).flatMap(messageLinks).find(url=>url.includes("/newsletter/confirm?")));
  const confirmToken=new URL(newsletter).searchParams.get("token");
  const unsubscribe=mailbox.messages.slice(before).flatMap(messageLinks).find(url=>url.includes("/unsubscribe?"));
  const unsubToken=new URL(unsubscribe).searchParams.get("token");
  require(mailbox.messages.length===before+1,"Repeated signup enqueued duplicate confirmation mail.");
  const unconfirmed=await run("psql",["-h",socket,"-p",String(dbPort),"-d","futurespeak_verify","-Atqc","SELECT confirmed FROM newsletter WHERE email='newsletter@example.invalid'"]);
  require(unconfirmed.trim()==="f","A GET or mail capture incorrectly activated a subscription.");
  await fetch(newsletter);
  const afterGet=await run("psql",["-h",socket,"-p",String(dbPort),"-d","futurespeak_verify","-Atqc","SELECT confirmed FROM newsletter WHERE email='newsletter@example.invalid'"]);
  require(afterGet.trim()==="f","Reading the confirmation page must not activate consent.");
  await api("/action",{action:"newsletter-confirm",value:{token:confirmToken}});
  await api("/action",{action:"newsletter-confirm",value:{token:confirmToken}});
  await api("/action",{action:"unsubscribe",value:{token:unsubToken}});
  await api("/action",{action:"unsubscribe",value:{token:unsubToken}});
  await api("/action",{action:"newsletter-confirm",value:{token:confirmToken}},404);
  const revoked=await run("psql",["-h",socket,"-p",String(dbPort),"-d","futurespeak_verify","-Atqc","SELECT consent FROM newsletter WHERE email='newsletter@example.invalid'"]);
  require(revoked.trim()==="f","Unsubscribe did not revoke active consent.");
  passed("Newsletter opt-in, duplicate prevention, explicit confirmation and idempotent unsubscribe worked through SMTP capture");
  await api("/action",{action:"preferences",value:{email:true,replies:true,events:true,tasks:true}});
  const event=await api("/records/event",{title:"Demonstration notification event",body:"Isolated notification fixture.",status:"published",demonstration:true,data:{startsAt:new Date(Date.now()+86400000).toISOString(),endsAt:new Date(Date.now()+90000000).toISOString(),timezone:"UTC",venue:"Private fixture venue",venueVisibility:"participants",capacity:5,accessibility:"Demonstration access details"}},201);
  await api("/action",{action:"rsvp",id:event.id,value:{consent:true}});
  const task=await api("/records/task",{title:"Demonstration email task",body:"Isolated assignment.",status:"published",demonstration:true,data:{eventId:event.id}},201);
  await api("/action",{action:"assign-task",id:task.id,value:{userId:member.id}});
  const notification=await waitFor(()=>mailbox.messages.find(text=>text.includes("new tasks notification")));
  require(!notification.includes("Private fixture venue"),"Notification email exposed private participant details.");
  passed("Verified opt-in task notification traversed the durable worker and local SMTP without private-content disclosure");
  const notificationCount=mailbox.messages.filter(text=>text.includes("new tasks notification")).length;
  await api("/action",{action:"preferences",value:{email:false,replies:true,events:true,tasks:true}});
  const quietTask=await api("/records/task",{title:"Demonstration inbox-only task",body:"Isolated preference test.",status:"published",demonstration:true,data:{eventId:event.id}},201);
  await api("/action",{action:"assign-task",id:quietTask.id,value:{userId:member.id}});
  await new Promise(resolve=>setTimeout(resolve,5500));
  require(mailbox.messages.filter(text=>text.includes("new tasks notification")).length===notificationCount,"Email opt-out did not suppress subsequent task mail.");
  require((await api("/workspace")).notifications.some(n=>n.recordId===quietTask.id),"Email opt-out incorrectly removed the on-site notification.");
  passed("Email preference opt-out preserved in-app notifications and suppressed actual SMTP delivery");
  const newsletterBefore=mailbox.messages.length;
  await api("/action",{action:"newsletter",value:{email:"newsletter@example.invalid",optIn:true}});
  const renewed=await waitFor(()=>mailbox.messages.slice(newsletterBefore).flatMap(messageLinks).find(url=>url.includes("/newsletter/confirm?")));
  await api("/action",{action:"newsletter-confirm",value:{token:new URL(renewed).searchParams.get("token")}});
  const issueSubject="Demonstration isolated newsletter issue";
  const issue=(await api("/action",{action:"newsletter-campaign-save",value:{subject:issueSubject,body:"Demonstration issue transmitted only to a loopback SMTP capture adapter."}})).data;
  await api("/action",{action:"newsletter-campaign-review",id:issue.id});
  await api("/action",{action:"newsletter-campaign-approve",id:issue.id});
  await api("/action",{action:"newsletter-campaign-queue",id:issue.id});
  await api("/action",{action:"newsletter-campaign-queue",id:issue.id});
  const issueState=await waitFor(async()=>{const list=await api("/action",{action:"newsletter-campaigns"});return list.data.campaigns.find(c=>c.id===issue.id&&c.deliveryStatus==="completed"&&c.accepted===1);});
  require(issueState.recipients===1&&mailbox.messages.filter(text=>text.includes(`Subject: ${issueSubject}`)).length===1,"Queued issue was duplicated or its acceptance evidence is inaccurate.");
  passed("Approved newsletter issue persisted, expanded once and recorded exactly one actual SMTP acceptance");
  mailbox.makeNextAcceptanceUncertain();
  const uncertain=(await api("/action",{action:"newsletter-campaign-save",value:{subject:"Demonstration uncertain acceptance",body:"The local SMTP adapter will close after DATA without confirming acceptance."}})).data;
  await api("/action",{action:"newsletter-campaign-review",id:uncertain.id});await api("/action",{action:"newsletter-campaign-approve",id:uncertain.id});await api("/action",{action:"newsletter-campaign-queue",id:uncertain.id});
  await waitFor(async()=>{const list=await api("/action",{action:"newsletter-campaigns"});return list.data.campaigns.some(c=>c.id===uncertain.id&&c.deliveryStatus==="needs_review"&&c.uncertain===1&&c.accepted===0);});
  await api("/action",{action:"newsletter-campaign-retry",id:uncertain.id},409);
  await new Promise(resolve=>setTimeout(resolve,5500));
  require(mailbox.messages.filter(text=>text.includes("Subject: Demonstration uncertain acceptance")).length===1,"Ambiguous acceptance was blindly retried.");
  passed("Ambiguous SMTP acceptance entered human review, recorded no success and did not resend on later worker ticks");
  await stop(worker);
  const cancelled=(await api("/action",{action:"newsletter-campaign-save",value:{subject:"Demonstration cancelled issue",body:"This issue must not reach even the local capture adapter."}})).data;
  await api("/action",{action:"newsletter-campaign-review",id:cancelled.id});await api("/action",{action:"newsletter-campaign-approve",id:cancelled.id});await api("/action",{action:"newsletter-campaign-queue",id:cancelled.id});
  await api("/action",{action:"newsletter-campaign-cancel",id:cancelled.id,value:{confirmation:"CANCEL ISSUE"}});
  // Even an older unsubscribe link must revoke a newly confirmed subscription.
  await api("/action",{action:"unsubscribe",value:{token:unsubToken}});
  worker=start("pnpm",["--filter","@workspace/api-server","worker"]);
  const emptyIssue=(await api("/action",{action:"newsletter-campaign-save",value:{subject:"Demonstration zero-recipient issue",body:"No confirmed consent remains; no mail may be sent."}})).data;
  await api("/action",{action:"newsletter-campaign-review",id:emptyIssue.id});await api("/action",{action:"newsletter-campaign-approve",id:emptyIssue.id});await api("/action",{action:"newsletter-campaign-queue",id:emptyIssue.id});
  await waitFor(async()=>{const list=await api("/action",{action:"newsletter-campaigns"});return list.data.campaigns.some(c=>c.id===emptyIssue.id&&c.deliveryStatus==="completed"&&c.recipients===0&&c.accepted===0);});
  require(!mailbox.messages.some(text=>text.includes("Subject: Demonstration cancelled issue")||text.includes("Subject: Demonstration zero-recipient issue")),"Cancellation or retained unsubscribe proof failed.");
  passed("Cancellation and retained unsubscribe links suppressed actual mail; a zero-recipient issue reported zero acceptance");
  await stop(web);await stop(worker);
  delete environment.SMTP_URL;delete environment.MAIL_FROM;environment.ALLOW_EXTERNAL_DELIVERY="false";await mailbox.close();mailbox=null;
  // Synthetic protocol test in this disposable database only. No processor
  // account, checkout, card, network request or genuine payment is involved.
  const recoveryJob=randomUUID(),recoveryConfirmToken=randomBytes(32).toString("hex");
  const pg=new (createRequire(resolve(root,"artifacts/api-server/package.json"))("pg").Client)({connectionString:environment.DATABASE_URL});await pg.connect();
  try{
    const paymentId=`demonstration-payment-${suffix}`,checkoutId=`cs_test_isolated_${suffix}`;
    await pg.query("INSERT INTO payments(id,user_id,checkout_id,amount,currency,status,recurring) VALUES($1,$2,$3,1200,'usd','pending',false)",[paymentId,member.id,checkoutId]);
    environment.STRIPE_SECRET_KEY="sk_test_synthetic_protocol_fixture_not_a_real_key";environment.STRIPE_WEBHOOK_SECRET="whsec_"+randomBytes(32).toString("hex");
    web=start("node",["artifacts/api-server/dist/index.mjs"]);await waitFor(async()=>{try{return(await fetch(environment.APP_URL+"/api/healthz")).ok;}catch{return false;}});
    const payload=JSON.stringify({id:`evt_isolated_${suffix}`,type:"checkout.session.completed",created:Math.floor(Date.now()/1000),livemode:false,data:{object:{id:checkoutId,payment_status:"paid",amount_total:1200,currency:"usd",payment_intent:`pi_test_isolated_${suffix}`,metadata:{paymentId,application:"FutureSpeak.AI"}}}});
    const timestamp=Math.floor(Date.now()/1000);const signature=createHmac("sha256",environment.STRIPE_WEBHOOK_SECRET).update(`${timestamp}.${payload}`).digest("hex");
    const send=async(digest)=>fetch(environment.APP_URL+"/api/stripe/webhook",{method:"POST",headers:{"Content-Type":"application/json","stripe-signature":`t=${timestamp},v1=${digest}`},body:payload});
    require((await send((signature[0]==="0"?"1":"0")+signature.slice(1))).status===400,"Forged payment signature was accepted.");
    require((await pg.query("SELECT status FROM payments WHERE id=$1",[paymentId])).rows[0].status==="pending","Forged notification changed a payment.");
    require((await send(signature)).ok&&(await send(signature)).ok,"Valid synthetic webhook/replay failed.");
    require((await pg.query("SELECT status FROM payments WHERE id=$1",[paymentId])).rows[0].status==="paid","Verified synthetic fixture was not reconciled.");
    require(Number((await pg.query("SELECT count(*) FROM payment_transactions WHERE payment_id=$1",[paymentId])).rows[0].count)===1,"Replayed payment notification duplicated credit.");
    require(Number((await pg.query("SELECT count(*) FROM payment_events WHERE id=$1",[`evt_isolated_${suffix}`])).rows[0].count)===1,"Replayed payment event was not idempotent.");
    passed("Real HTTP webhook pipeline rejected a forged signature and reconciled one synthetic signed event exactly once without contacting Stripe");
    await pg.query("INSERT INTO jobs(id,type,record_id,payload,run_at) VALUES($1,'mail',$2,$3,now()+interval '10 days')",[recoveryJob,`recovery-fixture:${suffix}`,JSON.stringify({to:"never-deliver@example.invalid",subject:"Synthetic restore fixture",text:"Do not send"})]);
    await pg.query("INSERT INTO newsletter(id,email,consent,confirmed,token_hash) VALUES($1,'synthetic-restore@example.invalid',true,true,$2)",[randomUUID(),createHash("sha256").update(recoveryConfirmToken).digest("hex")]);
    await api("/action",{action:"newsletter-confirm",value:{token:recoveryConfirmToken}});
  }finally{await stop(web);delete environment.STRIPE_SECRET_KEY;delete environment.STRIPE_WEBHOOK_SECRET;await pg.end();}
  environment.BACKUP_DIR=resolve(dir,`private-bundles-${suffix}`);
  environment.PRIVATE_CONFIG_DIR=resolve(dir,`source-private-${suffix}`);
  const fixtureBrand='<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><circle cx="4" cy="4" r="3"/></svg>';
  await mkdir(environment.PRIVATE_CONFIG_DIR,{recursive:true,mode:0o700});
  await writeFile(resolve(environment.PRIVATE_CONFIG_DIR,"brand.svg"),fixtureBrand,{mode:0o600});
  await run("node",["artifacts/api-server/dist/operations-cli.mjs","backup"]);
  const bundles=await readdir(environment.BACKUP_DIR);require(bundles.length===1,"Expected exactly one private backup.");
  const bundle=resolve(environment.BACKUP_DIR,bundles[0]);
  await run("createdb",["-h",socket,"-p",String(dbPort),"-U",username,"futurespeak_restored"]);
  const restored={...environment,DATABASE_URL:environment.DATABASE_URL.replace("/futurespeak_verify?","/futurespeak_restored?"),PORT:String(webPort+1),APP_URL:`http://127.0.0.1:${webPort+1}`,MEDIA_DIR:resolve(dir,`restored-media-${suffix}`),PRIVATE_CONFIG_DIR:resolve(dir,`restored-private-${suffix}`),RESTORE_CONFIRMATION:"RESTORE INTO EMPTY DATABASE"};
  await run("node",["artifacts/api-server/dist/operations-cli.mjs","restore",bundle],restored);
  await run("pnpm",["--filter","@workspace/api-server","migrate"],restored);
  const restoredWeb=start("node",["artifacts/api-server/dist/index.mjs"],restored);
  await waitFor(async()=>{try{return(await fetch(restored.APP_URL+"/api/healthz")).ok;}catch{return false;}});
  const restoredComment=await api("/records/comment/"+comment.id,undefined,200,restored.APP_URL);require(restoredComment.body===comment.body,"Restored comment differs.");
  require((await api("/site",undefined,200,restored.APP_URL)).setupRequired===false,"Restored owner activation was lost.");
  require(Buffer.from(await(await fetch(restored.APP_URL+validated.url)).arrayBuffer()).equals(imageBeforeRestart),"Restored media differs.");
  require((await api("/session",undefined,200,restored.APP_URL)).authenticated===false,"Restored old session remained authenticated.");
  cookie="";const recoveryLogin=await api("/auth/sign-in/email",{email:"isolated-owner@example.invalid",password:resetPassword},200,restored.APP_URL);
  require(recoveryLogin.twoFactorRedirect===true,"Restored owner login bypassed native MFA.");
  await api("/auth/two-factor/verify-backup-code",{code:enroll.backupCodes[0]},401,restored.APP_URL);
  await api("/auth/two-factor/verify-totp",{code:totp(secret)},200,restored.APP_URL);
  require((await api("/session",undefined,200,restored.APP_URL)).mfaVerified===true,"Legitimate restored owner could not prove MFA.");
  await api("/action",{action:"newsletter-confirm",value:{token:recoveryConfirmToken}},404,restored.APP_URL);
  await api("/action",{action:"unsubscribe",value:{token:recoveryConfirmToken}},200,restored.APP_URL);
  const held=await run("psql",["-h",socket,"-p",String(dbPort),"-d","futurespeak_restored","-Atqc",`SELECT status FROM jobs WHERE id='${recoveryJob}'`],restored);
  require(held.trim()==="needs_review","Restored pending mail was not quarantined.");
  require(await readFile(resolve(restored.PRIVATE_CONFIG_DIR,"brand.svg"),"utf8")===fixtureBrand,"Private runtime brand bytes were not restored.");
  passed("Documented populated CLI backup restored database, media and private runtime files into an empty target; migrations reran safely");
  passed("Restore revoked old sessions/backup codes, retained legitimate native owner MFA and quarantined pending delivery");
  passed("Restore invalidated synthetic old newsletter confirmation while retaining its unsubscribe capability");
  result.status="passed";result.containerRuntime="not executed; standard Node/PostgreSQL process deployment verified";
}catch(error){result.status="failed";result.failure=String(error.message);console.error("FAIL "+result.failure);process.exitCode=1;}
finally{
  for(const child of processes.filter(p=>p!==postgres).reverse())await stop(child);
  if(mailbox)await mailbox.close();
  await stop(postgres);closeSync(descriptor);await rm(socket,{recursive:true,force:true});await rm(data,{recursive:true,force:true});
  result.completedAt=new Date().toISOString();await writeFile(resolve(dir,"result.json"),JSON.stringify(result,null,2));console.log(JSON.stringify({status:result.status,checks:result.checks.length}));
}
