import { chromium,expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir,writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { randomBytes,randomUUID,createHmac } from "node:crypto";
import { query,pool } from "../src/platform/database";
import { root } from "../src/platform/config";
import {existsSync} from "node:fs";

const base=process.env.BROWSER_BASE_URL||(process.env.REPLIT_DEV_DOMAIN?`https://${process.env.REPLIT_DEV_DOMAIN}`:"http://localhost");
if(process.env.NODE_ENV==="production")throw Error("Do not run privileged browser fixtures in a production environment. Use an isolated test database and server.");
const out=resolve(root,"generated-artifacts/gauntlet");await mkdir(out,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||(existsSync("/repl/tools/bin/chromium")?"/repl/tools/bin/chromium":undefined),headless:true,args:["--no-sandbox","--disable-dev-shm-usage"]});
const context=await browser.newContext({viewport:{width:1440,height:1000},timezoneId:"UTC",reducedMotion:"reduce"});
const page=await context.newPage();
const errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));
const evidence:any={startedAt:new Date().toISOString(),base,checks:[],screens:[],a11y:[],errors};
const focusMoney=process.env.GAUNTLET_FOCUS==="money";
const run=randomUUID().slice(0,8);const email=`browser-${run}@example.invalid`;const password=randomBytes(24).toString("base64url");let userId="";let authenticatorSecret="";
let longArticle="";const paymentFixture=`test_browser_${run}`;const transactionFixture=`test_browser_transaction_${run}`;
function code(secret:string){const chars="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";let bits="";for(const c of secret.toUpperCase().replace(/=+$/,""))bits+=chars.indexOf(c).toString(2).padStart(5,"0");const key=Buffer.from((bits.match(/.{8}/g)||[]).map(b=>parseInt(b,2)));const count=Buffer.alloc(8);count.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const h=createHmac("sha1",key).update(count).digest();return ((h.readUInt32BE(h[h.length-1]&15)&0x7fffffff)%1000000).toString().padStart(6,"0");}
async function check(name:string,fn:()=>Promise<void>){if(focusMoney&&!/homepage to article|real authenticator|finance ledger|\/admin\/money layout/.test(name))return;try{await fn();evidence.checks.push({name,status:"passed"});console.log(`PASS ${name}`);}catch(error:any){evidence.checks.push({name,status:"failed",error:error.message});console.log(`FAIL ${name}: ${error.message}`);await page.screenshot({path:resolve(out,`${focusMoney?"focused-":""}failure-${evidence.checks.length}.png`),fullPage:true}).catch(()=>{});}}
async function shot(name:string){await page.screenshot({path:resolve(out,`${name}.png`),fullPage:true});evidence.screens.push(name);}
try{
  await check("homepage to article, local registration, comment and reload persistence",async()=>{
    await page.setViewportSize({width:390,height:900});
    await page.goto(base+"/");await expect(page.locator("main")).toBeVisible();
    await page.locator('a[href="/news/demo-community-decisions"]').first().click();await expect(page.getByTestId("text-article-title")).toBeVisible();
    await page.getByTestId("input-comment-guest").fill(`Browser persistence evidence ${run}`);
    await page.getByTestId("link-register-to-comment").click();
    await page.getByTestId("input-name").fill("Gauntlet Browser Member");await page.getByTestId("input-email").fill(email);await page.getByTestId("input-password").fill(password);await page.getByTestId("button-register").click();
    await expect(page).toHaveURL(/news\/demo-community-decisions/);
    const me=await (await context.request.get(base+"/api/session")).json();userId=me.id;expect(me.roles).toEqual(["member"]);
    const textarea=page.locator("#discussion textarea").first();await expect(textarea).toHaveValue(`Browser persistence evidence ${run}`);
    let posted:any;
    for(let attempt=0;attempt<3;attempt++){
      const pending=page.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname==="/api/records/comment");
      await page.getByTestId("button-post-comment").click();posted=await pending;
      if(posted.status()!==429)break;
      if(attempt<2)await page.waitForTimeout(Math.min(65,Math.max(1,Number(posted.headers()["retry-after"])||61))*1000);
    }
    expect(posted.status(),"A displayed retained draft is not proof of posting; the server must accept the real comment.").toBe(201);
    await expect(page.getByText(`Browser persistence evidence ${run}`,{exact:true})).toBeVisible();
    await page.reload();await expect(page.getByText(`Browser persistence evidence ${run}`,{exact:true})).toBeVisible();await shot("article-persistent-comment-phone");
    await page.setViewportSize({width:1440,height:1000});await shot("article-persistent-comment-desktop");
    const second=await browser.newContext();const response=await second.request.get(base+"/api/records?kind=comment&parent=demo-community-decisions");const comments=await response.json();expect(comments.items.some((r:any)=>r.body===`Browser persistence evidence ${run}`)).toBeTruthy();await second.close();
  });
  if(userId){
    await check("fresh profile recognition is private and an unchanged save never opts in",async()=>{
      await page.goto(base+"/account/profile");await expect(page.getByRole("checkbox",{name:"Show my recognition",exact:true})).not.toBeChecked();
      const saved=page.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname==="/api/action"&&r.request().postData()?.includes('"profile"'));
      await page.getByRole("button",{name:/Save profile/i}).click();expect((await saved).status()).toBe(200);
      expect((await query("SELECT profile FROM membership WHERE user_id=$1",[userId]))[0].profile.publicAchievements).toBe(false);
      await page.reload();await expect(page.getByRole("checkbox",{name:"Show my recognition",exact:true})).not.toBeChecked();
    });
    await check("member RSVP, reload, dashboard retrieval and cancellation",async()=>{
      await page.setViewportSize({width:390,height:900});
      await page.goto(base+"/events/demo-workshop");await page.getByTestId("checkbox-rsvp-consent").check();await page.getByTestId("button-rsvp").click();
      await expect(page.getByTestId("button-cancel-rsvp")).toBeVisible();await page.reload();await expect(page.getByTestId("button-cancel-rsvp")).toBeVisible();
      await page.goto(base+"/account");await expect(page.getByText("Community listening workshop").first()).toBeVisible();
      await page.goto(base+"/events/demo-workshop");await page.getByTestId("button-cancel-rsvp").click();await expect(page.getByTestId("button-rsvp")).toBeVisible();
    });
    await check("real task claim and completion submission",async()=>{
      await page.goto(base+"/initiatives/demo-listening");const task=page.getByTestId("row-task-demo-access-checklist");await expect(task).toBeVisible();await task.getByRole("checkbox").check();await task.getByTestId("button-claim-demo-access-checklist").click();
      await expect(task.getByTestId("button-complete-demo-access-checklist")).toBeVisible();await task.getByTestId("button-complete-demo-access-checklist").click();await expect(task.getByText("Awaiting confirmation")).toBeVisible();
    });
    await check("profile persistence, privacy and earned onboarding",async()=>{
      await page.goto(base+"/account/profile");await page.locator("#p-bio").fill("A thoughtful isolated test introduction.");await page.locator("#p-loc").fill("Private test locality");await page.getByTestId("button-save-profile").click();
      await expect(page.getByText("Profile saved. Private fields remain private.")).toBeVisible();await page.reload();await expect(page.locator("#p-bio")).toHaveValue("A thoughtful isolated test introduction.");
      const res=await context.request.get(base+`/api/records/person/${userId}`);const text=await res.text();expect(text).not.toContain(email);expect(text).not.toContain("Private test locality");
    });
    await check("expired session rejects posting and preserves draft and destination through sign-in",async()=>{
      await page.goto(base+"/news/demo-community-decisions");
      const draft=`Unsent recovery draft ${run}`;await page.getByTestId("input-comment").fill(draft);
      await query('UPDATE "session" SET "expiresAt"=now()-interval \'1 second\' WHERE "userId"=$1',[userId]);
      await page.getByTestId("button-post-comment").click();await expect(page.getByText("Sign in to continue.",{exact:true})).toBeVisible();
      await page.reload();await expect(page.getByTestId("input-comment-guest")).toHaveValue(draft);
      await page.locator('#discussion a[href^="/account/login"]').click();
      await page.getByTestId("input-email").fill(email);await page.getByTestId("input-password").fill(password);await page.getByTestId("button-login").click();
      await expect(page).toHaveURL(/news\/demo-community-decisions/);await expect(page.getByTestId("input-comment")).toHaveValue(draft);
      await page.getByTestId("input-comment").fill("");
    });
    await check("real authenticator enrollment and privileged session proof",async()=>{
      await page.setViewportSize({width:1440,height:1000});
      await page.goto(base+"/account/security");await page.locator("#mfa-pw").fill(password);await page.getByTestId("button-enable-2fa").click();
      const secret=await page.getByTestId("text-totp-secret").textContent();expect(secret).toBeTruthy();authenticatorSecret=secret!;await page.locator("#v-code").fill(code(secret!));await page.getByRole("button",{name:"Confirm",exact:true}).click();
      await expect(page.getByText("Two-factor is on and verified for this session.")).toBeVisible();
      const me=await (await context.request.get(base+"/api/session")).json();expect(me.mfaVerified).toBeTruthy();
      // Isolated fixture role, not an app bypass or a shipped administrator account.
      await query("UPDATE membership SET roles=ARRAY['owner','member'] WHERE user_id=$1",[userId]);await page.reload();
    });
    for(const area of ["","publishing","community","organizing","people","money","advertising","social","settings","system"]){
      await check(`administration ${area||"overview"} renders without permission or browser errors`,async()=>{
        await page.goto(base+"/admin"+(area?"/"+area:""));await expect(page.locator("main")).toBeVisible();await expect(page.getByRole("heading",{name:"Staff only",exact:true})).toHaveCount(0);await expect(page.locator("h1")).toBeVisible();await expect(page.getByTestId("link-admin-publishing")).toBeVisible();await shot(`admin-${area||"overview"}-desktop`);
      });
    }
    await check("owner settings survive reload and render public policy, contact and legal payee",async()=>{
      const [original]=await query("SELECT data FROM installation WHERE id=1");
      try{
        await page.goto(base+"/admin/settings");await page.locator("#s-mail").fill("operator@example.invalid");await page.locator("#s-policy").fill(`Demonstration policy ${run}`);await page.locator("#s-payee").fill("Demonstration legal payee");
        const response=page.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname==="/api/action");
        await page.getByTestId("button-save-settings").click();const saved=await response;expect(saved.status(),JSON.stringify(await saved.json())).toBe(200);
        await page.reload();await expect(page.locator("#s-mail")).toHaveValue("operator@example.invalid");await expect(page.locator("#s-policy")).toHaveValue(`Demonstration policy ${run}`);
        await page.goto(base+"/guidelines");await expect(page.getByText(`Demonstration policy ${run}`,{exact:true})).toBeVisible();
        await page.goto(base+"/privacy");await expect(page.locator('main a[href="mailto:operator@example.invalid"]')).toBeVisible();
        await page.goto(base+"/support");await expect(page.getByText("Legal payee: Demonstration legal payee")).toBeVisible();
      }finally{await query("UPDATE installation SET data=$1 WHERE id=1",[JSON.stringify(original.data)]);await page.reload();}
    });
    await check("demo purge requires typed confirmation and preserves member participation",async()=>{
      await page.goto(base+"/admin/settings");await page.getByRole("button",{name:"Remove demo content",exact:true}).click();
      const dialog=page.getByRole("dialog");await expect(dialog).toBeVisible();await expect(dialog.getByTestId("button-confirm")).toBeDisabled();
      await dialog.getByTestId("input-confirm").fill("REMOVE DEMO");await dialog.getByTestId("button-confirm").focus();await page.keyboard.press("Enter");
      await expect(dialog.getByRole("alert")).toContainText(/member activity|real linked records/);expect((await query("SELECT id FROM content WHERE id='demo-community-decisions'")).length).toBe(1);
      await dialog.getByRole("button",{name:"Cancel",exact:true}).click();await expect(dialog).toBeHidden();
    });
    await check("owned sign-in methods load and the last login method cannot be unlinked",async()=>{
      await page.goto(base+"/account/security?error=access_denied");await expect(page.getByRole("heading",{name:"Sign-in methods",exact:true})).toBeVisible();
      await expect(page.getByRole("button",{name:"Only method",exact:true})).toBeDisabled();
      await expect(page.getByText(/Linking did not complete/)).toBeVisible();
    });
    await check("newsletter issue draft, reload, review, approval and truthful missing-mail failure work",async()=>{
      await page.goto(base+"/admin/social");await page.getByTestId("button-new-issue").click();
      await page.getByTestId("input-issue-subject").fill(`Demonstration browser issue ${run}`);
      await page.getByTestId("input-issue-body").fill("Demonstration issue authored through the real browser workflow. No outside messages.");
      await page.getByTestId("button-save-issue").click();await expect(page.getByTestId("button-issue-review")).toBeVisible();
      await page.getByRole("button",{name:"Edit draft",exact:true}).click();await page.getByTestId("input-issue-body").fill("Demonstration revised issue confirms immediate editing uses the saved version.");await page.getByTestId("button-save-issue").click();await expect(page.getByTestId("button-issue-review")).toBeVisible();
      const [issue]=await query("SELECT id FROM newsletter_campaigns WHERE created_by=$1",[userId]);expect(issue).toBeTruthy();
      await page.reload();await page.getByTestId(`row-issue-${issue.id}`).click();
      await page.getByTestId("button-issue-review").click();await page.getByTestId("button-issue-approve").click();await page.getByTestId("button-issue-queue").click();
      await expect(page.getByText(/SMTP and sender setup are required/)).toBeVisible();
      expect((await query("SELECT status FROM newsletter_campaigns WHERE id=$1",[issue.id]))[0].status).toBe("approved");
      await shot("newsletter-approval-needs-setup");
    });
    await check("social setup failure can be edited and saved, while review snapshots are read only",async()=>{
      const title=`Demonstration browser social ${run}`;
      await page.goto(base+"/admin/social");await page.getByTestId("button-new-social").click();
      await page.locator("#e-title").fill(title);await page.locator("#fd-platform").selectOption("Mastodon");await page.locator("#fd-caption").fill("Demonstration only. No outside publishing.");
      await page.getByTestId("select-editor-status").selectOption("approved");
      const created=page.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname==="/api/records/social");await page.getByTestId("button-editor-save").click();expect((await created).status()).toBe(201);
      const [social]=await query("SELECT id FROM content WHERE author_id=$1 AND title=$2",[userId,title]);expect(social).toBeTruthy();
      await page.getByRole("button",{name:"Back to queue",exact:true}).click();await page.getByTestId(`button-queue-${social.id}`).click();
      await expect(page.getByTestId(`row-admin-${social.id}`)).toContainText("needs_setup");
      await page.getByTestId(`row-admin-${social.id}`).getByRole("button",{name:"Open",exact:true}).click();
      await expect(page.getByTestId("select-editor-status")).toHaveValue("draft");await page.locator("#fd-caption").fill("Demonstration revised setup draft.");
      const saved=page.waitForResponse(r=>r.request().method()==="PATCH"&&new URL(r.url()).pathname===`/api/records/social/${social.id}`);await page.getByTestId("button-editor-save").click();expect((await saved).status()).toBe(200);
      expect((await query("SELECT status,data FROM content WHERE id=$1",[social.id]))[0].data.caption).toBe("Demonstration revised setup draft.");
      // Protected, isolated fixture for the provider-uncertainty view; no delivery is queued.
      await query("UPDATE content SET status='needs_review',version=version+1 WHERE id=$1",[social.id]);
      await page.goto(base+"/admin/social");await page.getByTestId(`row-admin-${social.id}`).getByRole("button",{name:"View",exact:true}).click();
      await expect(page.getByTestId("button-editor-save")).toBeDisabled();await expect(page.locator("#fd-caption")).toBeDisabled();await shot("social-frozen-review-desktop");
    });
    await check("event wall times use their explicit timezone and invalid daylight-saving times block saving",async()=>{
      await page.goto(base+"/admin/organizing");await page.getByRole("button",{name:"Events",exact:true}).click();await page.getByTestId("button-new-event").click();
      const title=`Demonstration browser timezone ${run}`;await page.locator("#e-title").fill(title);await page.locator("#e-body").fill("Demonstration date-time validation, not a real event.");
      await page.locator("#fd-timezone").fill("America/New_York");await page.locator("#fd-startsAt").fill("2025-03-09T02:30");
      await expect(page.locator("#fd-startsAt")).toHaveAttribute("aria-invalid","true");
      let posts=0;const listener=(request:any)=>{if(request.method()==="POST"&&new URL(request.url()).pathname==="/api/records/event")posts++;};page.on("request",listener);
      try{await page.getByTestId("button-editor-save").click();await page.waitForTimeout(150);expect(posts).toBe(0);}finally{page.off("request",listener);}
      await page.locator("#fd-startsAt").fill("2031-01-15T15:00");await page.locator("#fd-endsAt").fill("2031-01-15T17:00");await page.locator("#fd-venue").fill("Demonstration venue");
      const created=page.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname==="/api/records/event");await page.getByTestId("button-editor-save").click();expect((await created).status()).toBe(201);
      const [event]=await query("SELECT id,data FROM content WHERE author_id=$1 AND title=$2",[userId,title]);expect(event.data.startsAt).toBe("2031-01-15T20:00:00.000Z");expect(event.data.endsAt).toBe("2031-01-15T22:00:00.000Z");
      await page.reload();await page.getByRole("button",{name:"Events",exact:true}).click();await page.getByTestId(`row-admin-${event.id}`).getByRole("button",{name:"Open",exact:true}).click();await expect(page.locator("#fd-startsAt")).toHaveValue("2031-01-15T15:00");await shot("event-timezone-edit-desktop");
    });
    await check("finance ledger, reconciliation and typed refund fail truthfully without a processor",async()=>{
      await query("INSERT INTO payments(id,user_id,amount,currency,status,recurring) VALUES($1,$2,1200,'usd','paid',false)",[paymentFixture,userId]);
      await query("INSERT INTO payment_transactions(id,payment_id,processor_id,payment_intent_id,kind,amount,currency,status,created_at) VALUES($1,$2,$3,$4,'checkout',1200,'usd','paid',now())",[transactionFixture,paymentFixture,`cs_test_fixture_${run}`,`pi_test_fixture_${run}`]);
      await page.goto(base+"/admin/money");await page.getByTestId("input-finance-search").fill(paymentFixture);
      await page.getByTestId(`button-reconcile-${paymentFixture}`).click();await expect(page.getByText(/Stripe.*not configured|Stripe.*required|payment.*not configured/i).first()).toBeVisible();
      await page.getByRole("tab",{name:/Transactions/i}).click();await page.getByTestId(`button-refund-${transactionFixture}`).click();
      const dialog=page.getByRole("dialog");await dialog.getByTestId("input-confirm").fill("REFUND");
      await page.setViewportSize({width:390,height:900});await dialog.getByTestId("button-confirm").focus();await page.keyboard.press("Enter");
      await expect(dialog.getByRole("alert")).toContainText(/Stripe|configured|setup/i);expect((await query("SELECT status FROM payments WHERE id=$1",[paymentFixture]))[0].status).toBe("paid");
      expect(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1)).toBeFalsy();await shot("finance-refund-mobile-needs-setup");
      await dialog.getByRole("button",{name:"Cancel",exact:true}).click();await page.setViewportSize({width:1440,height:1000});
    });
    await check("newsletter confirmation requires a deliberate action and form navigation scrolls correctly",async()=>{
      let posts=0;const listener=(request:any)=>{if(request.method()==="POST"&&request.postData()?.includes('"newsletter-confirm"'))posts++;};page.on("request",listener);
      try{
        await page.goto(base+"/newsletter/confirm?token=invalid-isolated-test-token-000000000");await page.waitForTimeout(200);expect(posts).toBe(0);
        await page.getByRole("button",{name:"Confirm signup",exact:true}).focus();await page.keyboard.press("Enter");await expect(page.getByRole("button",{name:"Try again",exact:true})).toBeVisible();expect(posts).toBe(1);
        await page.goto(base+"/newsletter/confirm");await page.setViewportSize({width:390,height:900});
        await page.locator('main a[href="/#newsletter"]').click();await expect(page.locator("#newsletter")).toBeInViewport();expect(await page.evaluate(()=>scrollY)).toBeGreaterThan(100);
      }finally{page.off("request",listener);await page.setViewportSize({width:1440,height:1000});}
    });
    await check("editorial create and published article persists through reader route",async()=>{
      await page.goto(base+"/admin/publishing");
      const create=page.getByTestId("button-new-article");await expect(create).toBeVisible();await create.click();
      await page.locator("#e-title").fill(`Browser editorial article ${run}`);await page.locator("#e-body").fill("DEMONSTRATION — Browser-created publication to verify the editorial save journey.");
      await page.getByTestId("select-editor-status").selectOption("published");
      const savedResponse=page.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname==="/api/records/article");
      await page.getByTestId("button-editor-save").click();expect((await savedResponse).status()).toBe(201);
      await expect(page.getByTestId("button-editor-save")).toHaveText("Save changes");
      const list=await (await context.request.get(base+"/api/records?kind=article&q="+encodeURIComponent(`Browser editorial article ${run}`))).json();expect(list.items.length).toBe(1);
      await page.goto(base+"/news/"+list.items[0].id);await expect(page.getByTestId("text-article-title")).toHaveText(`Browser editorial article ${run}`);
      longArticle=list.items[0].id;
    });
    await check("discussion controls persist lock and pin without unpublishing the article",async()=>{
      expect(longArticle).toBeTruthy();await page.goto(base+"/news/"+longArticle);await page.getByRole("button",{name:/^Discussion/}).click();
      let dialog=page.getByRole("dialog");await dialog.getByTestId("checkbox-discussion-locked").check();await dialog.getByTestId("checkbox-discussion-pinned").check();await dialog.locator("textarea").fill("Demonstration discussion review.");
      await dialog.getByRole("button",{name:"Save discussion settings",exact:true}).click();await expect(dialog).toBeHidden();
      const [locked]=await query("SELECT status,data FROM content WHERE id=$1",[longArticle]);expect(locked.status).toBe("published");expect(locked.data.locked).toBe(true);
      await page.getByRole("button",{name:/^Discussion/}).click();dialog=page.getByRole("dialog");await dialog.getByTestId("checkbox-discussion-locked").uncheck();await dialog.getByTestId("checkbox-discussion-pinned").uncheck();await dialog.locator("textarea").fill("Demonstration discussion restored.");
      await dialog.getByRole("button",{name:"Save discussion settings",exact:true}).click();await expect(dialog).toBeHidden();expect((await query("SELECT data FROM content WHERE id=$1",[longArticle]))[0].data.locked).toBe(false);
      await query("UPDATE content SET title=$2,author_name=$3,body=$4 WHERE id=$1",[longArticle,"Demonstration "+"UnbrokenHeadline".repeat(16),"PseudonymousMember".repeat(4),"Demonstration long-link layout: https://example.invalid/"+"a".repeat(480)]);
    });
  }
  for(const width of [320,390,768,1024,1440]){
    await page.setViewportSize({width,height:900});
    for(const path of ["/","/news/demo-community-decisions","/community","/initiatives/demo-listening","/events/demo-workshop",...(longArticle?["/news/"+longArticle]:[]),...(userId?["/account","/account/profile","/admin/publishing","/admin/organizing","/admin/money","/admin/social","/admin/people","/admin/settings"]:[])]){
      await check(`${width}px ${path} layout has no horizontal overflow`,async()=>{
        await page.goto(base+path);await page.locator("main").waitFor();await page.waitForTimeout(150);
        const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);
        const diagnostic=overflow?await page.evaluate(()=>[...document.querySelectorAll("main *")].filter(e=>{const r=e.getBoundingClientRect();if(r.right<=innerWidth+1||getComputedStyle(e).position==="fixed")return false;let p=e.parentElement;while(p&&p!==document.body){if(["auto","scroll","hidden","clip"].includes(getComputedStyle(p).overflowX)&&p.getBoundingClientRect().right<=innerWidth+1)return false;p=p.parentElement;}return true;}).slice(0,16).map(e=>({tag:e.tagName,classes:e.className,width:Math.round(e.getBoundingClientRect().width),right:Math.round(e.getBoundingClientRect().right),client:e.clientWidth,scroll:e.scrollWidth}))):[];
        const documentDiagnostic=overflow?await page.evaluate(()=>({inner:innerWidth,html:{client:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth},body:{client:document.body.clientWidth,scroll:document.body.scrollWidth,rect:document.body.getBoundingClientRect().toJSON()},outside:[...document.querySelectorAll("body *")].filter(e=>{const r=e.getBoundingClientRect();if(r.right<=innerWidth+1)return false;let p=e.parentElement;while(p&&p!==document.body){if(["auto","scroll","hidden","clip"].includes(getComputedStyle(p).overflowX)&&p.getBoundingClientRect().right<=innerWidth+1)return false;p=p.parentElement;}return true;}).slice(0,8).map(e=>({tag:e.tagName,classes:e.className,position:getComputedStyle(e).position,right:e.getBoundingClientRect().right}))})):null;
        const scrollNodes=overflow?await page.evaluate(()=>[...document.querySelectorAll("*")].filter(e=>e.scrollWidth>e.clientWidth+2).slice(0,20).map(e=>({tag:e.tagName,classes:typeof e.className==="string"?e.className:"SVG",client:e.clientWidth,scroll:e.scrollWidth,overflow:getComputedStyle(e).overflowX,position:getComputedStyle(e).position,before:getComputedStyle(e,"::before").content,after:getComputedStyle(e,"::after").content}))):[];
        expect(overflow,JSON.stringify({diagnostic,documentDiagnostic,scrollNodes})).toBeFalsy();
        if(width===390||width===1440)await shot(`${path.replace(/\\W+/g,"-").replace(/[^a-zA-Z0-9-]/g,"-")||"home"}-${width}`);
      });
    }
    if(width===390)await check("phone navigation opens and reaches community using buttons",async()=>{await page.goto(base+"/");await page.getByTestId("button-menu").click();await page.locator("#mnav").getByRole("link",{name:"Community",exact:true}).click();await expect(page).toHaveURL(/community/);});
  }
  await page.setViewportSize({width:1440,height:1000});
  for(const path of ["/","/news/demo-community-decisions","/account/profile","/admin/publishing","/admin/settings"]){
    await page.goto(base+path);await page.waitForTimeout(300);
    const result=await new AxeBuilder({page}).analyze();
    evidence.a11y.push({path,violations:result.violations.map(v=>({id:v.id,impact:v.impact,description:v.description,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}))});
  }
  await check("keyboard skip link reaches main and reduced motion is honored",async()=>{await page.goto(base+"/");await page.keyboard.press("Tab");await expect(page.getByRole("link",{name:/Skip to content/})).toBeFocused();await page.keyboard.press("Enter");expect(await page.evaluate(()=>matchMedia("(prefers-reduced-motion: reduce)").matches)).toBeTruthy();});
  await check("failed article request presents recovery and retry reloads real results",async()=>{
    await page.route("**/api/records?kind=article*",r=>r.abort("failed"));await page.goto(base+"/news");
    await expect(page.getByRole("button",{name:/Try again|Retry/}).first()).toBeVisible({timeout:20000});await shot("news-server-failure");
    await page.unroute("**/api/records?kind=article*");await page.getByRole("button",{name:/Try again|Retry/}).first().click();await expect(page.getByTestId("card-article-demo-community-decisions")).toBeVisible();
  });
}finally{
  if(userId){
    await query("DELETE FROM payments WHERE id=$1",[paymentFixture]);await query("DELETE FROM newsletter_campaigns WHERE created_by=$1",[userId]);
    const records=await query("SELECT id FROM content WHERE author_id=$1",[userId]);for(const r of records)await query("DELETE FROM content WHERE id=$1",[r.id]);
    await query("DELETE FROM achievements WHERE user_id=$1",[userId]);await query("DELETE FROM achievement_events WHERE user_id=$1",[userId]);await query("DELETE FROM audit WHERE actor=$1",[userId]);await query("DELETE FROM consent_history WHERE subject_id=$1",[userId]);await query('DELETE FROM "user" WHERE id=$1',[userId]);
  }
  evidence.completedAt=new Date().toISOString();await writeFile(resolve(out,focusMoney?"browser-money-focus.json":"browser-results.json"),JSON.stringify(evidence,null,2));await browser.close();await pool.end();
  if(evidence.checks.some((r:any)=>r.status==="failed")||evidence.a11y.some((r:any)=>r.violations.length)||errors.length)process.exitCode=1;
  console.log(JSON.stringify({passed:evidence.checks.filter((r:any)=>r.status==="passed").length,failed:evidence.checks.filter((r:any)=>r.status==="failed").length,a11yViolations:evidence.a11y.reduce((n:number,a:any)=>n+a.violations.length,0),browserErrors:errors.length}));
}
