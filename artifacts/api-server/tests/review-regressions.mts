/** Independent-review regressions. Real local auth/data; no external delivery.
 * Explicit browser response fixtures test UI recovery, NOT Stripe verification. */
import {chromium,expect} from "@playwright/test";
import {randomBytes,randomUUID,createHmac,createHash} from "node:crypto";
import {mkdir,writeFile,readFile} from "node:fs/promises";
import {existsSync} from "node:fs";
import {resolve} from "node:path";
import {query,pool} from "../src/platform/database";
import {root} from "../src/platform/config";

if(process.env.NODE_ENV==="production")throw Error("Use disposable development fixtures, never production.");
const base=process.env.BROWSER_BASE_URL||(process.env.REPLIT_DEV_DOMAIN?`https://${process.env.REPLIT_DEV_DOMAIN}`:"http://localhost:3000");
const out=resolve(root,"generated-artifacts/gauntlet");await mkdir(out,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||(existsSync("/repl/tools/bin/chromium")?"/repl/tools/bin/chromium":undefined),args:["--no-sandbox","--disable-dev-shm-usage"]});
const visitor=await browser.newContext({viewport:{width:390,height:900},timezoneId:"Asia/Tokyo",reducedMotion:"reduce"});
const account=await browser.newContext({viewport:{width:390,height:900},timezoneId:"America/Los_Angeles",reducedMotion:"reduce"});
// Capture outgoing payloads without opening an OS share sheet or clipboard.
// Raw browser JavaScript avoids tsx/esbuild injecting Node-only __name helpers
// into nested functions serialized for another execution context.
for(const c of [visitor,account])await c.addInitScript({content:`
  Object.defineProperty(navigator,"clipboard",{configurable:true,value:{writeText:async function(text){window.__reviewClipboard=text;}}});
  Object.defineProperty(navigator,"share",{configurable:true,value:async function(value){window.__reviewShare=value;}});
`});
const page=await visitor.newPage(),staff=await account.newPage();
const evidence:any={startedAt:new Date().toISOString(),base,reviewedPublicCommit:"c958df002a60c7bb7a25d63c53222987f5aa0a3a",checks:[],errors:[],screens:[],providerScope:"Readiness/browser-response fixtures only. No Stripe sandbox credentials, checkout session or charge is verified."};
evidence.testHarnessFingerprint=createHash("sha256").update(await readFile(resolve(root,"artifacts/api-server/tests/review-regressions.mts"))).digest("hex");
for(const p of [page,staff])p.on("pageerror",e=>evidence.errors.push(e.message));
const fingerprint=createHash("sha256");for(const file of ["artifacts/futurespeak/src/pages/public.tsx","artifacts/futurespeak/src/pages/admin.tsx","artifacts/futurespeak/src/lib/tz.ts","artifacts/futurespeak/src/lib/fs.ts","artifacts/futurespeak/src/components/shell.tsx","artifacts/futurespeak/src/components/parts.tsx","artifacts/api-server/src/app.ts","artifacts/api-server/src/platform/auth.ts","artifacts/api-server/src/platform/media.ts","artifacts/api-server/src/platform/payments.ts","artifacts/api-server/src/platform/routes.ts","artifacts/api-server/src/platform/organizing.ts","artifacts/api-server/src/platform/public.ts","lib/api-spec/openapi.yaml"])fingerprint.update(file).update("\0").update(await readFile(resolve(root,file))).update("\0");
evidence.sourceFingerprint=fingerprint.digest("hex");
const run=randomUUID().slice(0,8),email=`review-${run}@example.invalid`,password=randomBytes(24).toString("base64url");
let userId="",articleId="",eventId="";const oldSessions:any[]=[];
const eventData={startsAt:"2030-11-03T06:30:00Z",endsAt:"2030-11-03T07:30:00Z",timezone:"America/Chicago",venue:"Demonstration venue",accessibility:"Step-free demonstration fixture",capacity:3};
const expectedSchedule="Sunday, November 3, 2030, 1:30 AM UTC-5 – 1:30 AM UTC-6 (America/Chicago)";
function totp(secret:string){let bits="";for(const c of secret.toUpperCase().replace(/=+$/,""))bits+="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5,"0");const key=Buffer.from((bits.match(/.{8}/g)||[]).map(b=>parseInt(b,2)));const count=Buffer.alloc(8);count.writeBigUInt64BE(BigInt(Math.floor(Date.now()/30000)));const h=createHmac("sha1",key).update(count).digest();return ((h.readUInt32BE(h[h.length-1]&15)&0x7fffffff)%1000000).toString().padStart(6,"0");}
async function check(name:string,fn:()=>Promise<void>){try{await fn();evidence.checks.push({name,status:"passed",evidence:"Direct browser assertions and/or actual HTTP/database observations"});console.log("PASS",name);}catch(error:any){evidence.checks.push({name,status:"failed",error:error.message});console.error("FAIL",name,error.message);}}
async function shot(p:any,name:string){await p.screenshot({path:resolve(out,`${name}.png`),fullPage:true});evidence.screens.push(name);}
async function noOverflow(p:any){expect(await p.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}))).toEqual(expect.objectContaining({scroll:expect.any(Number)}));expect(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBeTruthy();}
try{
  await check("review: public pages and sign-in disclose no operator setup-secret instructions",async()=>{
    for(const path of ["/","/events","/community","/support","/search?q=shared","/account/login"]){
      await page.goto(base+path);await expect(page.locator("main")).toBeVisible();
      await expect(page.getByText(/Setup is disabled until the operator/)).toHaveCount(0);
      await expect(page.getByText("This installation has not finished setup.",{exact:true})).toHaveCount(0);
    }
    const site=await (await visitor.request.get(base+"/api/site")).json();expect(site.setupRequired).toBe(true);
    const denied=await visitor.request.post(base+"/api/action",{headers:{Origin:base},data:{action:"setup",value:{}}});expect(denied.status()).toBe(401);
  });
  await check("review: discussion controls use actual keyboard-operated filter buttons, not incomplete tabs",async()=>{
    await page.goto(base+"/community");const group=page.getByRole("group",{name:"Discussion filters",exact:true});
    await expect(group.getByRole("button")).toHaveCount(4);await expect(page.getByRole("tab")).toHaveCount(0);
    const latest=group.getByRole("button",{name:"Latest",exact:true});await latest.focus();await page.keyboard.press("Tab");
    const unanswered=group.getByRole("button",{name:"Unanswered",exact:true});await expect(unanswered).toBeFocused();await page.keyboard.press("Space");await expect(unanswered).toHaveAttribute("aria-pressed","true");await expect(latest).toHaveAttribute("aria-pressed","false");
    const focus=await unanswered.evaluate(el=>({outline:getComputedStyle(el).outlineStyle,width:parseFloat(getComputedStyle(el).outlineWidth),shadow:getComputedStyle(el).boxShadow}));
    expect(focus.outline!=="none"&&focus.width>0||focus.shadow!=="none").toBeTruthy();
    await page.keyboard.press("Tab");await page.keyboard.press("Enter");await expect(group.getByRole("button",{name:"Active",exact:true})).toHaveAttribute("aria-pressed","true");
    await page.keyboard.press("Tab");await page.keyboard.press("Enter");await expect(group.getByRole("button",{name:"Categories",exact:true})).toHaveAttribute("aria-pressed","true");
    const categories=(await (await visitor.request.get(base+"/api/site")).json()).categories;await page.getByRole("button",{name:categories[0],exact:true}).click();await expect(page.getByRole("button",{name:categories[0],exact:true})).toHaveAttribute("aria-pressed","true");
    evidence.filterAccessibleSnapshot=await group.ariaSnapshot();await shot(page,"review-discussion-filters-phone");
  });
  await check("review: discussion search targets canonical section with focus, sticky-header clearance, direct entry and Back state",async()=>{
    await page.goto(base+"/search?q=shared");await expect(page.getByTestId("input-search")).toHaveValue("shared");
    const discussions=page.locator("section").filter({has:page.getByRole("heading",{name:/^Discussions/})});
    const link=discussions.getByRole("link").first();await expect(link).toHaveText(/Discussion:/);const href=await link.getAttribute("href");expect(href).toMatch(/#discussion$/);
    await link.click();await expect(page.locator("#disc-h")).toBeFocused();
    const clear=await page.locator("#disc-h").evaluate(el=>el.getBoundingClientRect().top>=(document.querySelector("header")?.getBoundingClientRect().bottom??0));expect(clear).toBeTruthy();
    await page.goBack();await expect(page).toHaveURL(/search[?]q=shared/);await expect(page.getByTestId("input-search")).toHaveValue("shared");
    await page.goto(base+href);await expect(page.locator("#disc-h")).toBeFocused();await expect(page.locator("#disc-h")).toBeInViewport();
    await shot(page,"review-canonical-discussion-phone");
  });
  await check("review: guest comment input survives sign-in and Back without posting",async()=>{
    await page.goto(base+"/");await page.locator('a[href="/news/demo-community-decisions"]').first().click();await expect(page.getByTestId("text-article-title")).toBeVisible();
    const draft=`Unsubmitted independent-review regression ${run}`;await page.getByTestId("input-comment-guest").fill(draft);
    const signin=page.locator('#discussion a[href^="/account/login"]');const href=await signin.getAttribute("href");expect(decodeURIComponent(href!)).toContain("#discussion");await signin.click();await page.goBack();
    await expect(page.getByTestId("input-comment-guest")).toHaveValue(draft);await page.getByTestId("input-comment-guest").fill("");
  });
  await check("review: unavailable processor is clear before authentication and offers no working-looking checkout",async()=>{
    await page.goto(base+"/support");const site=await (await visitor.request.get(base+"/api/site")).json();expect(site.supportAvailable).toBe(false);
    await expect(page.getByTestId("text-support-readiness")).toContainText("Contributions are not open yet");
    await expect(page.getByTestId("button-checkout")).toBeDisabled();await expect(page.getByTestId("link-checkout-signin")).toHaveCount(0);await shot(page,"review-support-unavailable-phone");
  });
  await check("fixture only: sandbox-ready UI preserves custom amount/frequency through actual local sign-in and recovers from processor failure",async()=>{
    await staff.goto(base+"/account/register");await staff.getByTestId("input-name").fill(`Isolated review member ${run}`);await staff.getByTestId("input-email").fill(email);await staff.getByTestId("input-password").fill(password);await staff.getByTestId("button-register").click();await expect(staff).not.toHaveURL(/account[/]register/);
    userId=(await (await account.request.get(base+"/api/session")).json()).id;expect(userId).toBeTruthy();
    const fixture=await browser.newContext({viewport:{width:390,height:900}});const p=await fixture.newPage();
    await p.route("**/api/site",async route=>{const response=await route.fetch();const site=await response.json();await route.fulfill({json:{...site,supportPayee:"Demonstration test payee",supportAvailable:true,supportMode:"sandbox",supportMessage:"Sandbox checkout is configured for testing only. Provider connection is not verified."}});});
    try{
      await p.goto(base+"/support");expect(decodeURIComponent((await p.getByTestId("link-checkout-signin").getAttribute("href"))!)).toContain("amount=1500&frequency=monthly&resume=1");await p.getByRole("button",{name:"One time",exact:true}).click();await p.locator("#amt").fill("22.50");await p.getByTestId("link-checkout-signin").click();
      await p.getByTestId("input-email").fill(email);await p.getByTestId("input-password").fill(password);await p.getByTestId("button-login").click();
      await expect(p).toHaveURL(/support[?]amount=2250&frequency=once&resume=1/);await expect(p.getByRole("button",{name:"One time",exact:true})).toHaveAttribute("aria-pressed","true");await expect(p.getByTestId("button-checkout")).toHaveText("Resume checkout with $22.50");await expect(p.locator("#amt")).toHaveValue("22.50");
      let sent:any;await p.route("**/api/action",async route=>{const data=route.request().postDataJSON();if(data.action!=="checkout")return route.continue();sent=data;await route.fulfill({status:503,json:{error:"Controlled provider-unavailable fixture. No checkout or charge was created."}});});
      await p.getByTestId("button-checkout").click();await expect(p.getByText("Controlled provider-unavailable fixture. No checkout or charge was created.",{exact:true})).toBeVisible();
      expect(sent.value.amount).toBe(2250);expect(sent.value.recurring).toBe(false);expect(sent.value.requestId).toBeTruthy();await expect(p.getByTestId("button-checkout")).toBeEnabled();
      await p.goto(base+"/support?checkout=returned");await expect(p.getByText(/Payment is pending verification with the processor/)).toBeVisible();await expect(p.getByText("confirmed by processor",{exact:true})).toHaveCount(0);
    }finally{await fixture.close();}
  });
  await check("review: older member and simultaneous sessions show MFA step-up while genuine staff session works",async()=>{
    for(let n=0;n<2;n++){const c=await browser.newContext();const response=await c.request.post(base+"/api/auth/sign-in/email",{headers:{Origin:base},data:{email,password}});expect(response.status()).toBe(200);oldSessions.push(c);}
    await staff.goto(base+"/account/security");await staff.locator("#mfa-pw").fill(password);await staff.getByTestId("button-enable-2fa").click();const secret=await staff.getByTestId("text-totp-secret").textContent();expect(secret).toBeTruthy();await staff.locator("#v-code").fill(totp(secret!));await staff.getByRole("button",{name:"Confirm",exact:true}).click();await expect(staff.getByText("Two-factor is on and verified for this session.")).toBeVisible();
    await query("UPDATE membership SET roles=ARRAY['owner','member'] WHERE user_id=$1",[userId]);await staff.goto(base+"/admin/publishing");await expect(staff.getByTestId("button-new-article")).toBeVisible();
    for(const c of oldSessions){const p=await c.newPage();await p.goto(base+"/admin/publishing");await expect(p.getByRole("link",{name:"Verify this session",exact:true})).toBeVisible();const denied=await c.request.get(base+"/api/records?kind=article&view=admin");expect(denied.status()).toBe(403);const me=await (await c.request.get(base+"/api/session")).json();expect(me.twoFactorEnabled).toBe(true);expect(me.mfaVerified).toBe(false);}
  });
  await check("review: mobile editorial create/save/reload/edit/publish/unpublish persists with recoverable server failure",async()=>{
    await staff.setViewportSize({width:320,height:900});await staff.goto(base+"/admin/publishing");await staff.getByTestId("button-new-article").click();
    const title=`Isolated editorial lifecycle ${run} ${"LongUnbrokenHeadline".repeat(8)}`;await staff.locator("#e-title").fill(title);await staff.locator("#e-body").fill("DEMONSTRATION: a real persisted editorial lifecycle; all test data is removed.");
    await staff.getByTestId("select-editor-status").selectOption("draft");
    await staff.route("**/api/records/article",async route=>route.request().method()==="POST"?route.fulfill({status:503,json:{error:"Controlled save failure; retry retains this draft."}}):route.continue(),{times:1});
    await staff.getByTestId("button-editor-save").click();await expect(staff.getByText("Controlled save failure; retry retains this draft.",{exact:true})).toBeVisible();await expect(staff.locator("#e-title")).toHaveValue(title);
    const saved=staff.waitForResponse(r=>r.request().method()==="POST"&&new URL(r.url()).pathname==="/api/records/article");await staff.getByTestId("button-editor-save").click();const response=await saved;expect(response.status()).toBe(201);articleId=(await response.json()).id;
    await expect(staff.getByTestId("button-editor-save")).toHaveText("Save changes");await noOverflow(staff);
    await staff.reload();await staff.getByTestId("input-admin-search").fill(title.slice(0,40));await staff.getByTestId(`row-admin-${articleId}`).getByRole("button",{name:title,exact:true}).click();await expect(staff.locator("#e-title")).toHaveValue(title);
    await staff.locator("#e-body").fill("DEMONSTRATION: edited and persisted after reload.");await staff.getByTestId("select-editor-status").selectOption("published");
    const published=staff.waitForResponse(r=>r.request().method()==="PATCH"&&r.url().endsWith("/api/records/article/"+articleId));await staff.getByTestId("button-editor-save").click();expect((await published).status()).toBe(200);
    await page.goto(base+"/news/"+articleId);await expect(page.getByTestId("text-article-title")).toHaveText(title);await expect(page.getByText("DEMONSTRATION: edited and persisted after reload.",{exact:true})).toBeVisible();await page.reload();await expect(page.getByTestId("text-article-title")).toHaveText(title);
    await staff.getByTestId("select-editor-status").selectOption("unpublished");const unpublished=staff.waitForResponse(r=>r.request().method()==="PATCH"&&r.url().endsWith("/api/records/article/"+articleId));await staff.getByTestId("button-editor-save").click();expect((await unpublished).status()).toBe(200);
    expect((await visitor.request.get(base+"/api/records/article/"+articleId)).status()).toBe(404);
    const removed=await page.reload();expect(removed).not.toBeNull();expect(await removed!.text()).not.toContain(title);
    await expect(page.getByRole("heading",{name:"Story not found",exact:true})).toBeVisible();await shot(staff,"review-editor-unpublished-320");
  });
  await check("review: event instant and explicit DST offsets agree on lists/detail/RSVP/calendar across browser zones",async()=>{
    const workshop=(await (await visitor.request.get(base+"/api/records/event/demo-workshop")).json()).data;
    await page.goto(base+"/events/demo-workshop");const workshopLabel=await page.getByTestId("text-event-schedule").innerText();expect(workshopLabel).toContain(`(${workshop.timezone})`);
    await page.goto(base+"/events");await expect(page.getByTestId("row-event-demo-workshop")).toContainText(workshopLabel);
    await staff.goto(base+"/events/demo-workshop");await expect(staff.getByTestId("text-event-schedule")).toHaveText(workshopLabel);await expect(staff.getByTestId("text-rsvp-schedule")).toHaveText(workshopLabel);
    await staff.getByTestId("button-rsvp").click();await expect(staff.getByText(/Your RSVP is saved/)).toContainText(workshopLabel);
    const workshopCalendar=await (await visitor.request.get(base+"/api/events/demo-workshop/calendar")).text();
    const stamp=(s:string)=>new Date(s).toISOString().replace(/[-:]/g,"").replace(/[.][0-9]{3}/,"");
    expect(workshopCalendar).toContain("DTSTART:"+stamp(workshop.startsAt));expect(workshopCalendar).toContain("DTEND:"+stamp(workshop.endsAt));
    await staff.getByTestId("button-cancel-rsvp").click();
    const unchanged=(await (await visitor.request.get(base+"/api/records/event/demo-workshop")).json()).data;
    for(const key of ["startsAt","endsAt","timezone"])expect(unchanged[key]).toBe(workshop[key]);
    evidence.demonstrationEvent={startsAt:workshop.startsAt,endsAt:workshop.endsAt,timezone:workshop.timezone,presented:workshopLabel,changed:false};
    const response=await account.request.post(base+"/api/records/event",{headers:{Origin:base},data:{title:`Demonstration DST review ${run}`,body:"Isolated timezone fixture",status:"published",data:eventData}});expect(response.status()).toBe(201);eventId=(await response.json()).id;
    await page.goto(base+"/events");await expect(page.getByTestId(`row-event-${eventId}`)).toContainText(expectedSchedule);
    await page.getByTestId(`row-event-${eventId}`).click();await expect(page.getByTestId("text-event-schedule")).toHaveText(expectedSchedule);
    await staff.goto(base+"/events/"+eventId);await expect(staff.getByTestId("text-event-schedule")).toHaveText(expectedSchedule);await expect(staff.getByTestId("text-rsvp-schedule")).toHaveText(expectedSchedule);
    for(const p of [page,staff]){
      await p.getByTestId("button-copy-caption").click();expect(await p.evaluate(()=>(window as any).__reviewClipboard)).toContain(expectedSchedule);
      await p.getByTestId("button-share").click();expect((await p.evaluate(()=>(window as any).__reviewShare)).text).toContain(expectedSchedule);
    }
    evidence.sharingScope="Cross-zone payloads captured at actual Share/Copy-caption handlers; OS share sheet and system clipboard remain unverified.";
    await staff.getByTestId("button-rsvp").click();await expect(staff.getByText(new RegExp("Your RSVP is saved"))).toContainText(expectedSchedule);await staff.reload();await expect(staff.getByTestId("text-rsvp-schedule")).toHaveText(expectedSchedule);
    const calendar=await (await visitor.request.get(base+`/api/events/${eventId}/calendar`)).text();expect(calendar).toContain("DTSTART:20301103T063000Z");expect(calendar).toContain("DTEND:20301103T073000Z");
    expect((await (await account.request.get(base+"/api/records/event/"+eventId)).json()).data.startsAt).toBe(eventData.startsAt);
    await staff.getByTestId("button-cancel-rsvp").click();await expect(staff.getByTestId("button-rsvp")).toBeVisible();await shot(page,"review-event-dst-phone");
  });
  for(const width of [320,390,768,1024,1440])await check(`review: ${width}px administration queues and populated long-title editorial row do not overflow`,async()=>{
    await staff.setViewportSize({width,height:900});
    for(const area of ["publishing","community","organizing","people","money","advertising","social","settings","system"]){await staff.goto(base+"/admin/"+area);await expect(staff.locator("main")).toBeVisible();await noOverflow(staff);}
    await staff.goto(base+"/admin/publishing");await staff.getByTestId("input-admin-search").fill(`Isolated editorial lifecycle ${run}`);await expect(staff.getByTestId(`row-admin-${articleId}`)).toBeVisible();await noOverflow(staff);
    if(width===390||width===1440)await shot(staff,`review-admin-publishing-${width}`);
  });
}finally{
  if(userId){
    const rows=await query("SELECT id FROM content WHERE author_id=$1",[userId]);for(const row of rows)await query("DELETE FROM content WHERE id=$1",[row.id]);
    await query("DELETE FROM audit WHERE actor=$1",[userId]);await query('DELETE FROM "user" WHERE id=$1',[userId]);
  }
  for(const c of oldSessions)await c.close();await browser.close();await pool.end();
  evidence.finishedAt=new Date().toISOString();await writeFile(resolve(out,"review-regressions.json"),JSON.stringify(evidence,null,2));
  if(evidence.checks.some((x:any)=>x.status==="failed")||evidence.errors.length)process.exitCode=1;
  console.log(JSON.stringify({passed:evidence.checks.filter((x:any)=>x.status==="passed").length,failed:evidence.checks.filter((x:any)=>x.status==="failed").length,browserErrors:evidence.errors.length}));
}
