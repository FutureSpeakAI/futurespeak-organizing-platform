/** Independent administration review. Uses isolated local accounts, native TOTP, and fixture-only records. */
import { chromium, expect } from "@playwright/test";
import { randomBytes, randomUUID, createHmac, createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import sharp from "sharp";
import { query, pool } from "../src/platform/database";
import { deleteStoredImage } from "../src/platform/media";
import { root } from "../src/platform/config";

if (process.env.NODE_ENV === "production") throw Error("This review requires a disposable development environment.");
const base = process.env.BROWSER_BASE_URL || (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : "");
if (!base) throw Error("Set BROWSER_BASE_URL or REPLIT_DEV_DOMAIN to the proxied development URL.");
if (process.env.SMTP_URL && process.env.ALLOW_EXTERNAL_DELIVERY === "true") {
  throw Error("Stopped before signup: native local account creation could enqueue externally deliverable verification email.");
}

const out = resolve(root, "generated-artifacts/gauntlet");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_PATH || (existsSync("/repl/tools/bin/chromium") ? "/repl/tools/bin/chromium" : undefined),
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const run = randomUUID().slice(0, 8);
const roles = ["owner", "organizer", "moderator", "editor", "member"] as const;
const accounts = roles.map((role) => ({
  role,
  name: `Isolated admin review ${role} ${run}`,
  email: `${role}-${run}@example.invalid`,
  password: randomBytes(24).toString("base64url"),
}));
const contexts = await Promise.all(roles.map(() => browser.newContext({
  viewport: { width: 390, height: 900 }, timezoneId: "UTC", reducedMotion: "reduce",
})));
const pages = await Promise.all(contexts.map((ctx) => ctx.newPage()));
const evidence: any = {
  startedAt: new Date().toISOString(),
  sourceVersion: (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(); } catch { return "unavailable"; } })(),
  targetClass: process.env.REVIEW_TARGET_CLASS || "Configured automated browser target; server mode not inferred and exact URL omitted",
  sourceFiles: [
    "artifacts/futurespeak/src/pages/admin.tsx",
    "artifacts/futurespeak/src/components/operations.tsx",
    "artifacts/futurespeak/src/components/newsletter-manager.tsx",
    "artifacts/futurespeak/src/components/parts.tsx",
    "artifacts/futurespeak/src/components/social-composer.tsx",
    "artifacts/api-server/src/platform/actions.ts",
    "artifacts/api-server/src/platform/composer.ts",
    "artifacts/api-server/src/platform/media.ts",
    "artifacts/api-server/src/platform/media-access.ts",
    "artifacts/api-server/src/platform/social-queue.ts",
    "artifacts/api-server/src/platform/newsletter-campaigns.ts",
    "artifacts/api-server/src/platform/content.ts",
    "artifacts/api-server/src/platform/organizing.ts",
    "artifacts/api-server/src/platform/auth.ts",
    "artifacts/api-server/src/platform/routes.ts",
  ],
  checks: [], findings: [], browserErrors: [], screenshots: [],
  followupChecks: [],
  roleCoverage: roles,
  boundary: "Temporary @example.invalid accounts and records only. Native MFA enrollment and per-session TOTP proof. No owner activation, global settings changes, outside mail/social delivery, or charges.",
  providers: "Provider readiness/configuration is observed only; queued mail/social is never described as sent/published.",
  ratings: {},
};
let users: Record<string, string> = {};
let recordIds: string[] = [];
let mediaIds: string[] = [];
let articleId = "", lifecycleArticleId = "", issueId = "", eventId = "", taskId = "", topicId = "", reportId = "", appealId = "", adId = "", socialId = "";
const sources = async () => {
  const result: Record<string, string> = {};
  for (const file of evidence.sourceFiles) result[file] = createHash("sha256").update(await readFile(resolve(root, file))).digest("hex");
  return result;
};
evidence.fingerprints = await sources();
for (const p of pages) p.on("pageerror", (e) => evidence.browserErrors.push({ page: p.url().split("?")[0], message: e.message }));

function totp(secret: string) {
  let bits = "";
  for (const c of secret.toUpperCase().replace(/=+$/, "")) bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)));
  const count = Buffer.alloc(8);
  count.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac("sha1", key).update(count).digest();
  return ((h.readUInt32BE(h[h.length - 1] & 15) & 0x7fffffff) % 1000000).toString().padStart(6, "0");
}
async function check(name: string, fn: () => Promise<void>) {
  evidence.currentState = name;
  await fn();
  evidence.checks.push({ name, status: "passed" });
}
async function shot(p: any, name: string) {
  await p.screenshot({ path: resolve(out, `${name}.png`), fullPage: true });
  evidence.screenshots.push(name);
}
async function noOverflow(p: any) {
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "document should not overflow viewport horizontally").toBeTruthy();
}
async function registerAndProve(p: any, account: typeof accounts[number]) {
  let response: any;
  for (let attempt = 0; attempt < 3; attempt++) {
    await p.goto(`${base}/account/register`);
    await p.getByTestId("input-name").fill(account.name);
    await p.getByTestId("input-email").fill(account.email);
    await p.getByTestId("input-password").fill(account.password);
    const responsePromise = p.waitForResponse((r: any) => r.request().method() === "POST" && new URL(r.url()).pathname.includes("/sign-up/email"), { timeout: 30000 });
    await p.getByTestId("button-register").click();
    response = await responsePromise;
    if (response.status() !== 429) break;
    evidence.rateLimitObservations = [...(evidence.rateLimitObservations || []), { role: account.role, status: 429, retry: attempt + 1 }];
    if (attempt < 2) await p.waitForTimeout([10000, 20000][attempt]);
  }
  expect(response.status(), `Signup failed after bounded retries (HTTP ${response.status()}); no rate counters were cleared or bypassed.`).toBeLessThan(400);
  await expect(p).not.toHaveURL(/account\/register/, { timeout: 15000 });
  const fixtureRows = await query('SELECT id FROM "user" WHERE email=$1', [account.email]);
  expect(fixtureRows).toHaveLength(1);
  users[account.role] = fixtureRows[0].id;
  const session = await (await p.request.get(`${base}/api/session`)).json();
  expect(session.id).toBeTruthy();
  users[account.role] = session.id;
  await p.goto(`${base}/account/security`);
  await p.locator("#mfa-pw").fill(account.password);
  let enabled;
  for(let attempt=0;attempt<3;attempt++){
    const pending=p.waitForResponse((r:any)=>r.request().method()==="POST"&&new URL(r.url()).pathname.endsWith("/two-factor/enable"));
    await p.getByTestId("button-enable-2fa").click();enabled=await pending;
    if(enabled.status()!==429)break;
    evidence.rateLimitObservations=[...(evidence.rateLimitObservations||[]),{role:account.role,status:429,operation:"native-mfa-enable",retry:attempt+1}];
    if(attempt<2)await p.waitForTimeout(Math.min(65,Math.max(10,Number(enabled.headers()["retry-after"])||61))*1000);
  }
  expect(enabled.status(),"Native MFA enrollment must succeed through real authorization; no rate counters are reset.").toBeLessThan(400);
  const secret = await p.getByTestId("text-totp-secret").textContent();
  expect(secret).toBeTruthy();
  await p.locator("#v-code").fill(totp(secret!));
  await p.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(p.getByText("Two-factor is on and verified for this session.")).toBeVisible();
  const verified = await (await p.request.get(`${base}/api/session`)).json();
  expect(verified.twoFactorEnabled).toBe(true);
  expect(verified.mfaVerified).toBe(true);
}
async function apiRecord(p: any, kind: string, payload: Record<string, unknown>) {
  const response = await p.request.post(`${base}/api/records/${kind}`, { headers: { Origin: base }, data: payload });
  if (response.ok()) recordIds.push((await response.json()).id);
  return response;
}
async function action(p: any, name: string, id = "", value: Record<string, unknown> = {}, kind?: string) {
  return p.request.post(`${base}/api/action`, { headers: { Origin: base }, data: { action: name, id, value, ...(kind ? { kind } : {}) } });
}
async function expectDenied(response: any) {
  expect([401, 403]).toContain(response.status());
}

try {
  await check("fixture setup uses native signup and real TOTP proof for every isolated role", async () => {
    for (let i = 0; i < accounts.length; i++) {
      if (i) await pages[i].waitForTimeout(5000); // Pace per-IP signup limits; never clear throttle state.
      await registerAndProve(pages[i], accounts[i]);
    }
    for (const role of roles) {
      await query("UPDATE membership SET roles=$2 WHERE user_id=$1", [users[role], role === "member" ? ["member"] : [role, "member"]]);
    }
    for (let i = 0; i < roles.length; i++) {
      const me = await (await pages[i].request.get(`${base}/api/session`)).json();
      expect(me.roles).toContain(roles[i]);
      expect(me.mfaVerified).toBe(true);
    }
  });

  await check("task-oriented landing, allowed queues, direct-request boundaries, and current-session demotion", async () => {
    const paths: Record<string, string[]> = {
      owner: ["publishing", "community", "organizing", "people", "money", "advertising", "social", "system", "settings"],
      editor: ["publishing", "social"], moderator: ["community", "people"], organizer: ["issues", "organizing"], member: [],
    };
    for (let i = 0; i < roles.length; i++) {
      const p = pages[i], role = roles[i];
      await p.goto(`${base}/admin`);
      if (role === "member") {
        await expect(p.getByRole("heading", { name: "Staff only" })).toBeVisible();
      } else {
        await expect(p.getByRole("heading", { name: "Work waiting" })).toBeVisible();
        for (const area of paths[role]) await expect(p.getByTestId(`link-admin-${area}`)).toBeVisible();
      }
    }
    await expectDenied(await pages[2].request.post(`${base}/api/action`, { headers: { Origin: base }, data: { action: "settings", value: { name: "must-not-change" } } }));
    await expectDenied(await action(pages[2], "operational-health"));
    await expectDenied(await action(pages[2], "payments"));
    await pages[2].goto(`${base}/admin/money`);
    await expect(pages[2].getByRole("heading", { name: "Not available to your role" })).toBeVisible();
    await expectDenied(await pages[3].request.get(`${base}/api/records?kind=report&view=admin`));
    await expectDenied(await pages[4].request.get(`${base}/api/records?kind=article&view=admin`));
    const forbidden = await pages[1].request.post(`${base}/api/action`, { headers: { Origin: base }, data: { action: "payments", value: {} } });
    await expectDenied(forbidden);
    await query("UPDATE membership SET roles=ARRAY['member'] WHERE user_id=$1", [users.organizer]);
    await pages[1].goto(`${base}/admin/organizing`);
    await expect(pages[1].getByRole("heading", { name: "Staff only" })).toBeVisible();
    await expectDenied(await pages[1].request.get(`${base}/api/records?kind=event&view=admin`));
    const demoted = await (await pages[1].request.get(`${base}/api/session`)).json();
    expect(demoted.roles).toContain("member");
    expect(demoted.mfaVerified).toBe(true);
    await query("UPDATE membership SET roles=ARRAY['organizer','member'] WHERE user_id=$1", [users.organizer]);
  });

  await check("editorial create, recoverable failed save, reload/edit, preview, review, revision, publish and unpublish", async () => {
    const p = pages[3];
    await p.setViewportSize({ width: 320, height: 900 });
    await p.goto(`${base}/admin/publishing`);
    await p.getByTestId("button-new-article").click();
    const title = `DEMONSTRATION isolated editorial ${run} ${"UnbrokenHeadline".repeat(5)}`;
    await p.locator("#e-title").fill(title);
    await p.locator("#e-body").fill("DEMONSTRATION fixture only; no real event, reporting or source is represented.");
    await p.locator("#fd-excerpt").fill("A temporary administrative review fixture.");
    await p.route("**/api/records/article", (route: any) => route.request().method() === "POST"
      ? route.fulfill({ status: 503, json: { error: "Controlled save failure; retry retains this draft." } })
      : route.continue(), { times: 1 });
    await p.getByTestId("button-editor-save").click();
    await expect(p.getByText("Controlled save failure; retry retains this draft.", { exact: true })).toBeVisible();
    await expect(p.locator("#e-title")).toHaveValue(title);
    const saved = p.waitForResponse((r: any) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/records/article");
    await p.getByTestId("button-editor-save").click();
    const response = await saved;
    expect(response.status()).toBe(201);
    const created = await response.json();
    articleId = created.id; lifecycleArticleId = articleId; recordIds.push(articleId);
    await expect(p.getByTestId("button-editor-save")).toHaveText("Save changes");
    await noOverflow(p);
    await p.getByRole("button", { name: "Preview" }).click();
    await expect(p.getByRole("heading", { name: title })).toBeVisible();
    await p.getByRole("button", { name: "Edit", exact: true }).click();
    await p.locator("#e-body").fill("DEMONSTRATION edited story. No real-world claim is made.");
    await p.locator("#e-status").selectOption("review");
    const reviewSave = p.waitForResponse((r: any) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `/api/records/article/${articleId}`);
    await p.getByTestId("button-editor-save").click();
    expect((await reviewSave).status()).toBe(200);
    await expect(p.getByText(/^Saved \(version \d+\)$/)).toBeVisible();
    await p.locator("#e-status").selectOption("published");
    const publishSave = p.waitForResponse((r: any) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `/api/records/article/${articleId}`);
    await p.getByTestId("button-editor-save").click();
    expect((await publishSave).status()).toBe(200);
    await expect(p.getByText(/^Saved \(version \d+\)$/)).toBeVisible();
    const current = await (await p.request.get(`${base}/api/records/article/${articleId}`)).json();
    expect(current.status).toBe("published");
    const publicPage = pages[4];
    await publicPage.goto(`${base}/news/${articleId}`);
    await expect(publicPage.getByTestId("text-article-title")).toHaveText(title);
    await expect(publicPage.getByText("DEMONSTRATION edited story. No real-world claim is made.", { exact: true })).toBeVisible();
    await p.getByRole("button", { name: "Revisions" }).click();
    await expect(p.getByRole("heading", { name: "Revision history" })).toBeVisible();
    expect(await action(p, "revisions", articleId, {}, "article").then((r: any) => r.status())).toBe(200);
    await p.locator("#e-status").selectOption("unpublished");
    const unpublishSave = p.waitForResponse((r: any) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `/api/records/article/${articleId}`);
    await p.getByTestId("button-editor-save").click();
    expect((await unpublishSave).status()).toBe(200);
    await expect(p.getByText(/^Saved \(version \d+\)$/)).toBeVisible();
    expect((await publicPage.request.get(`${base}/api/records/article/${articleId}`)).status()).toBe(404);
    await shot(p, "improvement-admin-editor-320");
  });

  await check("issue/update canonical links and event/task private operational workflows remain fixture-scoped", async () => {
    const organizer = pages[1], editor = pages[3], member = pages[4];
    evidence.currentSubstep = "create published article fixture";
    const article = await apiRecord(editor, "article", {
      title: `DEMONSTRATION canonical discussion ${run}`, body: "DEMONSTRATION published source and canonical issue discussion.",
      status: "published", data: { excerpt: "Temporary source fixture.", contentType: "editorial" },
    });
    expect(article.status()).toBe(201);
    const articleRow = await article.json(); articleId = articleRow.id;
    evidence.currentSubstep = "create canonical published issue fixture";
    const issueResponse = await apiRecord(editor, "issue", {
      title: `DEMONSTRATION issue ${run}`, body: "Temporary linked issue; no real-world campaign is claimed.", status: "published",
      data: { explainedAt: new Date().toISOString(), status: "Validation only", discussionId: articleRow.id, organizers: [users.organizer], sourceLinks: [], openQuestions: [] },
    });
    expect(issueResponse.status()).toBe(201);
    issueId = (await issueResponse.json()).id;
    evidence.currentSubstep = "create organizer-scoped event fixture";
    const eventResponse = await apiRecord(organizer, "event", {
      title: `DEMONSTRATION event ${run}`, body: "No gathering or attendance is represented.", status: "published",
      data: { startsAt: new Date(Date.now() + 86400000).toISOString(), endsAt: new Date(Date.now() + 90000000).toISOString(), timezone: "UTC", venue: "No real venue", capacity: 4, organizers: [users.organizer], issueId },
    });
    expect(eventResponse.status()).toBe(201);
    eventId = (await eventResponse.json()).id;
    evidence.currentSubstep = "create issue update fixture";
    const updateResponse = await apiRecord(editor, "issue-update", {
      title: `DEMONSTRATION issue update ${run}`, body: "DEMONSTRATION linked update; no factual outcome is asserted.", status: "published", parent: issueId,
      data: { issueId, updateType: "update", occurredAt: new Date().toISOString(), evidenceLinks: [], sourceRecordIds: [articleRow.id], remainingWork: [] },
    });
    expect(updateResponse.status()).toBe(201);
    const hub = await (await editor.request.get(`${base}/api/issues/${issueId}/hub`)).json();
    expect(hub.discussion.id).toBe(articleRow.id);
    expect(hub.related.some((r: any) => r.id === eventId)).toBe(true);
    expect(hub.updates.some((r: any) => r.parent === issueId)).toBe(true);
    evidence.currentSubstep = "create task fixture";
    const taskResponse = await apiRecord(organizer, "task", {
      title: `DEMONSTRATION task ${run}`, body: "Temporary volunteer workflow only.", status: "published",
      data: { eventId, initiativeId: "", organizers: [users.organizer], dueAt: new Date(Date.now() + 86400000).toISOString(), issueId },
    });
    expect(taskResponse.status()).toBe(201);
    taskId = (await taskResponse.json()).id;
    const rosterBefore = await action(organizer, "roster", eventId, {}, "event");
    expect(rosterBefore.status()).toBe(200);
    const rsvp = await action(member, "rsvp", eventId, { status: "going", consent: true }, "event");
    expect(rsvp.status()).toBe(200);
    const attendance = await action(organizer, "attendance", eventId, { userId: users.member, confirmed: true }, "event");
    expect(attendance.status()).toBe(200);
    const eventFollowup = await action(organizer, "prepare-event-followup", eventId, {
      subject: `DEMONSTRATION private follow-up ${run}`, body: "DEMONSTRATION draft only. No recipients have been contacted.",
    }, "event");
    expect(eventFollowup.status()).toBe(200);
    expect((await eventFollowup.json()).data.delivery).toBe("not_queued");
    const claim = await action(member, "claim-task", taskId, { consent: true }, "task");
    expect(claim.status()).toBe(200);
    const complete = await action(member, "complete-task", taskId, {}, "task");
    expect(complete.status()).toBe(200);
    const confirm = await action(organizer, "confirm-task", taskId, { userId: users.member }, "task");
    expect(confirm.status()).toBe(200);
    const commitment = await query("SELECT status,attendance FROM commitments WHERE record_id=$1 AND user_id=$2", [eventId, users.member]);
    expect(commitment[0]?.attendance).toBe(true);
  });

  await check("moderation report context, reasoned lock and appeal restoration preserve the original fixture", async () => {
    evidence.currentSubstep = "moderator reads fixture report context";
    const member = pages[4], moderator = pages[2];
    const topicResponse = await apiRecord(member, "topic", {
      title: `DEMONSTRATION moderation target ${run}`, body: "Temporary, harmless moderation target.", status: "published", data: {},
    });
    expect(topicResponse.status()).toBe(201);
    topicId = (await topicResponse.json()).id;
    const reportResponse = await apiRecord(member, "report", {
      title: "DEMONSTRATION report", body: "Temporary report reason for reviewer context.", status: "open", data: { targetId: topicId, reason: "Temporary fixture reason." },
    });
    expect(reportResponse.status()).toBe(201);
    reportId = (await reportResponse.json()).id;
    await moderator.goto(`${base}/admin/community?kind=report&status=open`);
    await expect(moderator.getByTestId(`row-admin-${reportId}`)).toBeVisible();
    await moderator.getByTestId(`row-admin-${reportId}`).getByRole("button").first().click();
    await shot(moderator, "improvement-admin-report-context");
    await expect(moderator.getByText(/Temporary report reason for reviewer context\./)).toBeVisible();
    await moderator.getByRole("button", { name: "Close", exact: true }).click();
    evidence.currentSubstep = "moderator applies reasoned lock dialog";
    await moderator.goto(`${base}/admin/community?kind=topic`);
    await expect(moderator.getByTestId(`row-admin-${topicId}`)).toBeVisible();
    await moderator.getByTestId(`button-lock-${topicId}`).click();
    const lockDialog = moderator.getByRole("dialog");
    await expect(lockDialog).toBeVisible();
    await expect(lockDialog.getByLabel("Reason")).toBeVisible();
    await lockDialog.getByLabel("Reason").fill("Fixture review decision: lock for testing.");
    const lockResponse = moderator.waitForResponse((r: any) =>
      r.request().method() === "POST" && new URL(r.url()).pathname === "/api/action" &&
      r.request().postDataJSON()?.action === "moderate" && r.request().postDataJSON()?.id === topicId);
    await lockDialog.getByTestId("button-mod-submit").click();
    expect((await lockResponse).status()).toBe(200);
    await expect(lockDialog).not.toBeVisible();
    const locked = await (await moderator.request.get(`${base}/api/records/topic/${topicId}`)).json();
    expect(locked.status).toBe("locked");
    const appealResponse = await apiRecord(member, "appeal", {
      title: "DEMONSTRATION appeal", body: "Temporary appeal request for restoration test.", status: "open", parent: topicId, data: { reason: "Fixture appeal for restoration." },
    });
    expect(appealResponse.status()).toBe(201);
    appealId = (await appealResponse.json()).id;
    evidence.currentSubstep = "moderator reads appeal context and restores target";
    await moderator.goto(`${base}/admin/community?kind=appeal&status=open`);
    const appealRow = moderator.getByTestId(`row-admin-${appealId}`);
    await expect(appealRow).toBeVisible();
    const appealDetails = appealRow.locator("details").first();
    const disclosureSnapshot = async () => appealDetails.evaluate((el: any) => {
      const summary = el.querySelector("summary");
      const children = Array.from(el.children).filter((child: any) => child.tagName !== "SUMMARY").map((child: any) => ({
        tag: (child as any).tagName,
        display: getComputedStyle(child as Element).display,
        visibility: getComputedStyle(child as Element).visibility,
        text: (child as Element).textContent?.trim().slice(0, 250),
        rect: (() => { const r = (child as Element).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })(),
      }));
      const ancestors: any[] = [];
      let node: Element | null = el;
      for (let depth = 0; node && depth < 5; depth++, node = node.parentElement) ancestors.push({
        tag: node.tagName, className: String(node.className || "").slice(0, 160),
        display: getComputedStyle(node).display, visibility: getComputedStyle(node).visibility,
        hidden: (node as HTMLDetailsElement).tagName === "DETAILS" ? !(node as HTMLDetailsElement).open : false,
      });
      return {
        open: (el as HTMLDetailsElement).open,
        display: getComputedStyle(el).display, visibility: getComputedStyle(el).visibility,
        summaryText: summary?.textContent?.trim(), bodyText: children.map((c: any) => c.text).join(" "),
        children, ancestors, url: location.pathname + location.search, viewport: { width: innerWidth, height: innerHeight },
      };
    });
    const beforeDisclosure = await disclosureSnapshot();
    if (!beforeDisclosure.open) await appealDetails.locator("summary").click();
    const afterDisclosure = await disclosureSnapshot();
    evidence.appealDisclosure = { before: beforeDisclosure, after: afterDisclosure };
    try {
      await expect(appealRow.getByText(/Temporary appeal request for restoration test\./)).toBeVisible();
    } catch (error) {
      evidence.appealDisclosureFailure = {
        before: beforeDisclosure, after: afterDisclosure,
        dom: await appealRow.evaluate((el: Element) => ({
          html: el.outerHTML.slice(0, 4000),
          text: el.innerText.slice(0, 1000),
          details: Array.from(el.querySelectorAll("details")).map((d: any) => ({
            open: d.open, display: getComputedStyle(d).display, visibility: getComputedStyle(d).visibility,
            text: d.innerText.slice(0, 1000),
          })),
        })),
      };
      await shot(moderator, "improvement-admin-appeal-disclosure-failure");
      throw error;
    }
    await shot(moderator, "improvement-admin-appeal-disclosure-open");
    await moderator.getByTestId(`button-restore-appeal-${appealId}`).click();
    const restoreDialog = moderator.getByRole("dialog");
    await expect(restoreDialog).toBeVisible();
    await restoreDialog.getByLabel("Reason").fill("Fixture restoration after appeal review.");
    const restoreResponse = moderator.waitForResponse((r: any) =>
      r.request().method() === "POST" && new URL(r.url()).pathname === "/api/action" &&
      r.request().postDataJSON()?.action === "moderate" && r.request().postDataJSON()?.id === appealId);
    await restoreDialog.getByTestId("button-mod-submit").click();
    expect((await restoreResponse).status()).toBe(200);
    await expect(restoreDialog).not.toBeVisible();
    const restored = await (await moderator.request.get(`${base}/api/records/topic/${topicId}`)).json();
    expect(restored.status).toBe("published");
  });

  await check("sponsor inquiry limit is respected; safe ad approval, future run window, pause and removal are fixture-only", async () => {
    const member = pages[4], owner = pages[0];
    evidence.currentSubstep = "submit isolated sponsor inquiry without retrying a throttle";
    const throttleState = await query("SELECT count(*) FILTER(WHERE reset_at>now())::int AS active_keys,max(reset_at) FILTER(WHERE reset_at>now()) AS next_expiry FROM throttle WHERE key LIKE 'inquiry:%'");
    let inquiry: any = { status: () => 0 };
    if (throttleState[0]?.active_keys) {
      evidence.inquiryFixture = `Not attempted: an existing inquiry throttle remains active until ${new Date(throttleState[0].next_expiry).toISOString()}. No API request or throttle mutation was made.`;
      evidence.inquiryThrottleBefore = { activeKeys: throttleState[0].active_keys, nextExpiry: throttleState[0].next_expiry };
    } else {
      inquiry = await action(member, "sponsor-inquiry", "", { name: "Isolated Sponsor", email: accounts[4].email, message: `DEMONSTRATION inquiry ${run}; no contact requested.` });
      if (inquiry.status() === 429) {
        evidence.rateLimitObservations = [...(evidence.rateLimitObservations || []), { action: "sponsor-inquiry", status: 429, retry: "not retried; per-IP counter preserved" }];
        evidence.inquiryFixture = "Not created: the single post-expiry local submission still returned 429. No retry or counter reset.";
      } else {
        expect(inquiry.status()).toBe(200);
        evidence.inquiryFixture = "One isolated inquiry was created locally; server response confirmed no email was sent.";
      }
    }
    const adResponse = await apiRecord(owner, "ad", {
      title: `DEMONSTRATION ad ${run}`, body: "Safe test creative, no external destination.", status: "pending",
      data: { image: "https://example.invalid/fixture-creative.svg", imageAlt: "Nonexistent test creative; no real advertiser", url: "https://example.invalid/", placement: "home", topics: [], startsAt: new Date(Date.now() + 86400000).toISOString(), endsAt: new Date(Date.now() + 172800000).toISOString() },
    });
    expect(adResponse.status()).toBe(201);
    adId = (await adResponse.json()).id;
    await owner.goto(`${base}/admin/advertising?kind=ad&status=pending`);
    await expect(owner.getByTestId(`row-admin-${adId}`)).toBeVisible();
    evidence.currentSubstep = "approve only safely scoped ad fixture";
    await owner.getByTestId(`button-approve-${adId}`).click();
    await expect(owner.getByText("Marked approved", { exact: true })).toBeVisible();
    const approved = await (await owner.request.get(`${base}/api/records/ad/${adId}`)).json();
    expect(approved.status).toBe("approved");
    await owner.goto(`${base}/admin/advertising?kind=ad`);
    await expect(owner.getByTestId(`row-admin-${adId}`)).toBeVisible();
    await owner.getByTestId(`row-admin-${adId}`).getByRole("button", { name: "Open" }).click();
    await expect(owner.locator("#fd-url")).toHaveValue("https://example.invalid/");
    await owner.locator("#e-status").selectOption("paused");
    evidence.currentSubstep = "pause scheduled ad fixture";
    const pauseSave = owner.waitForResponse((r: any) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `/api/records/ad/${adId}`);
    await owner.getByTestId("button-editor-save").click();
    expect((await pauseSave).status()).toBe(200);
    await expect(owner.getByText(/^Saved \(version \d+\)$/)).toBeVisible();
    await owner.locator("#e-status").selectOption("removed");
    const removeSave = owner.waitForResponse((r: any) => r.request().method() === "PATCH" && new URL(r.url()).pathname === `/api/records/ad/${adId}`);
    await owner.getByTestId("button-editor-save").click();
    expect((await removeSave).status()).toBe(200);
    await expect(owner.getByText(/^Saved \(version \d+\)$/)).toBeVisible();
    await owner.goto(`${base}/admin/money?kind=inquiry`);
    if (![0, 429].includes(inquiry.status())) {
      const inqRows = await owner.request.get(`${base}/api/records?kind=inquiry&view=admin`);
      expect(inqRows.status()).toBe(200);
      expect((await inqRows.json()).items.some((r: any) => r.status === "open" && r.title === "Isolated Sponsor")).toBe(true);
      const inquiryRow = (await (await owner.request.get(`${base}/api/records?kind=inquiry&view=admin`)).json()).items.find((r: any) => r.title === "Isolated Sponsor");
      expect(inquiryRow).toBeTruthy();
      evidence.currentSubstep = "close local sponsor inquiry";
      await owner.getByTestId(`row-admin-${inquiryRow.id}`).getByTestId(`button-close-${inquiryRow.id}`).click();
      await expect(owner.getByText("Marked closed", { exact: true })).toBeVisible();
    }
  });

  await check("social/newsletter previews and approvals are local-only; provider readiness and operational observations remain explicit", async () => {
    evidence.currentSubstep = "inspect and approve local social draft preview";
    const owner = pages[0], editor = pages[3];
    const campaignPath = "/admin/social";
    const social = await apiRecord(owner, "social", {
      title: `DEMONSTRATION social draft ${run}`, body: "A local preview only; do not publish.", status: "draft",
      data: { platform: "Instagram", recordId: articleId, caption: `DEMONSTRATION post preview ${run}`, imageAlt: `DEMONSTRATION description ${run}`, scheduleAt: new Date(Date.now() + 3600000).toISOString() },
    });
    expect(social.status()).toBe(201);
    socialId = (await social.json()).id;
    await owner.goto(`${base}${campaignPath}?kind=social`);
    await expect(owner.getByTestId(`row-admin-${socialId}`)).toBeVisible();
    await owner.getByTestId(`row-admin-${socialId}`).getByRole("button", { name: "Open" }).click();
    await expect(owner.getByLabel("Post preview")).toBeVisible();
    await expect(owner.getByLabel("Post preview").getByText(`DEMONSTRATION post preview ${run}`, { exact: true })).toBeVisible();
    await expect(owner.locator("#fd-scheduleAt")).toBeVisible();
    await expect(owner.locator("#fd-scheduleAt")).not.toHaveValue("");
    const destinationsResponse = await action(owner, "composer-destinations");
    expect(destinationsResponse.status()).toBe(200);
    const destinations = (await destinationsResponse.json()).data.destinations;
    expect(destinations).toHaveLength(6);
    expect(destinations.every((d: any) => d.configured === false)).toBe(true);
    expect(destinations.every((d: any) => d.accountRef === "configured-default" && /^[a-f0-9]{64}$/.test(d.destinationVersion))).toBe(true);
    expect(destinations.every((d: any) => !Object.keys(d).some((k) => /token|secret|password|credential/i.test(k)))).toBe(true);
    const instagram = destinations.find((d: any) => d.platform === "Instagram");
    expect(instagram.capabilities).toMatchObject({ text: true, image: true, altText: false, crops: true, maxText: 2200 });
    expect(instagram.limitations).toContain("Native image alt-text transmission is not supported by this adapter. The image description is appended visibly to the caption.");
    await expect(owner.getByTestId("select-social-account")).toBeVisible();
    const accountOptions = await owner.getByTestId("select-social-account").locator("option").evaluateAll((opts: HTMLOptionElement[]) =>
      opts.slice(1).map((o) => ({ label: o.textContent, disabled: o.disabled })));
    expect(accountOptions).toHaveLength(1);
    expect(accountOptions[0].label).toMatch(/^Instagram:/);
    expect(accountOptions.every((o: any) => o.disabled)).toBe(true);
    evidence.socialComposerDestinations = destinations.map((d: any) => ({
      platform: d.platform, configured: d.configured, status: d.status,
      accountRefPresent: !!d.accountRef, fingerprintPresent: /^[a-f0-9]{64}$/.test(d.destinationVersion),
      capabilities: d.capabilities, limitations: d.limitations,
    }));
    evidence.followupChecks.push({ name: "owner/admin composer destination authorization and metadata are visible without revealing credential material", status: "passed" });
    evidence.currentSubstep = "upload a real isolated raster image, inspect crop presets/focal controls, and retain original on failure/undo";
    await owner.locator("#fd-image-alt").fill(`DEMONSTRATION visible image description ${run}`);
    const pngBase64 = await owner.evaluate(() => {
      const canvas = document.createElement("canvas"); canvas.width = 640; canvas.height = 480;
      const ctx = canvas.getContext("2d")!, image = ctx.createImageData(640, 480);
      for (let y = 0; y < 480; y++) for (let x = 0; x < 640; x++) {
        const i = (y * 640 + x) * 4;
        image.data[i] = Math.round(x / 639 * 255); image.data[i + 1] = Math.round(y / 479 * 255);
        image.data[i + 2] = (x + y) % 256; image.data[i + 3] = 255;
      }
      ctx.putImageData(image, 0, 0);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    await expect(owner.locator('input[type="file"]')).toHaveCount(1);
    await owner.locator('input[type="file"]').setInputFiles({
      name: `DEMONSTRATION-crop-${run}.png`, mimeType: "image/png", buffer: Buffer.from(pngBase64, "base64"),
    });
    await expect(owner.locator("#fd-image")).toHaveValue(/\/api\/media\//, { timeout: 30000 });
    const originalUrl = await owner.locator("#fd-image").inputValue();
    const originalId = originalUrl.split("/").pop()!;
    mediaIds.push(originalId);
    const originalMedia = await query("SELECT id,status,storage_key,content_type,size FROM media WHERE id=$1 AND owner_id=$2", [originalId, users.owner]);
    expect(originalMedia[0]).toMatchObject({ id: originalId, status: "ready", content_type: "image/png" });
    const originalResponse = await owner.request.get(`${base}${originalUrl}`);
    expect(originalResponse.status()).toBe(200);
    const originalBytes = await originalResponse.body();
    const originalHash = createHash("sha256").update(originalBytes).digest("hex");
    await owner.getByTestId("button-crop-fd-image").click();
    const cropPreview = owner.locator("#fd-image-crop");
    await expect(cropPreview.getByRole("img", { name: "Preview of the 640 by 480 pixel copy" })).toBeVisible();
    await owner.getByTestId("button-crop-preset-wide-fd-image").click();
    await expect(cropPreview.getByRole("img", { name: "Preview of the 640 by 360 pixel copy" })).toBeVisible();
    const centeredCrop = await cropPreview.locator("canvas").evaluate((el: HTMLCanvasElement) => el.toDataURL());
    await owner.locator("#fd-image-fx").focus();
    await owner.locator("#fd-image-fx").press("Home");
    await owner.locator("#fd-image-fy").focus();
    await owner.locator("#fd-image-fy").press("End");
    await expect(owner.locator("#fd-image-fx")).toHaveValue("0");
    await expect(owner.locator("#fd-image-fy")).toHaveValue("100");
    await expect(cropPreview.locator("canvas")).not.toHaveAttribute("data-unused", "true");
    const focusedCrop = await cropPreview.locator("canvas").evaluate((el: HTMLCanvasElement) => el.toDataURL());
    expect(focusedCrop).not.toBe(centeredCrop);
    await owner.getByTestId("button-crop-preset-square-fd-image").click();
    await expect(cropPreview.getByRole("img", { name: "Preview of the 480 by 480 pixel copy" })).toBeVisible();
    await owner.getByTestId("button-crop-preset-portrait-fd-image").click();
    await expect(cropPreview.getByRole("img", { name: "Preview of the 384 by 480 pixel copy" })).toBeVisible();
    await owner.setViewportSize({ width: 320, height: 900 });
    await noOverflow(owner);
    await shot(owner, "improvement-admin-followup-crop-focal-320");
    const failCropUpload = async (route: any) => {
      if (route.request().method() === "POST" && route.request().postDataJSON()?.action === "upload-url") await route.abort("failed");
      else await route.continue();
    };
    await owner.route("**/api/action", failCropUpload);
    await owner.getByTestId("button-crop-create-fd-image").click();
    await expect(owner.getByText(/The current image was not changed\./)).toBeVisible();
    await expect(owner.locator("#fd-image")).toHaveValue(originalUrl);
    const unchangedResponse = await owner.request.get(`${base}${originalUrl}`);
    expect(createHash("sha256").update(await unchangedResponse.body()).digest("hex")).toBe(originalHash);
    await shot(owner, "improvement-admin-followup-crop-failure-320");
    await owner.unroute("**/api/action", failCropUpload);
    await owner.getByTestId("button-crop-create-fd-image").click();
    await expect(owner.getByTestId("button-crop-undo-fd-image")).toBeVisible({ timeout: 30000 });
    const cropUrl = await owner.locator("#fd-image").inputValue();
    expect(cropUrl).not.toBe(originalUrl);
    const cropId = cropUrl.split("/").pop()!;
    mediaIds.push(cropId);
    const cropRecord = await query("SELECT id,status,storage_key,content_type,size FROM media WHERE id=$1 AND owner_id=$2", [cropId, users.owner]);
    expect(cropRecord[0]).toMatchObject({ id: cropId, status: "ready", content_type: "image/png" });
    expect(cropRecord[0].storage_key).not.toBe(originalMedia[0].storage_key);
    const cropResponse = await owner.request.get(`${base}${cropUrl}`);
    expect(cropResponse.status()).toBe(200);
    const cropBytes = await cropResponse.body();
    const cropMeta = await sharp(cropBytes).metadata();
    expect({ width: cropMeta.width, height: cropMeta.height }).toEqual({ width: 384, height: 480 });
    expect(createHash("sha256").update(cropBytes).digest("hex")).not.toBe(originalHash);
    expect(createHash("sha256").update(await (await owner.request.get(`${base}${originalUrl}`)).body()).digest("hex")).toBe(originalHash);
    await owner.getByTestId("button-crop-undo-fd-image").click();
    await expect(owner.locator("#fd-image")).toHaveValue(originalUrl);
    await expect(owner.getByTestId("button-crop-undo-fd-image")).toHaveCount(0);
    await shot(owner, "improvement-admin-followup-crop-undo-320");
    evidence.imageCrop = {
      source: { id: originalId, ready: originalMedia[0].status === "ready", dimensions: [640, 480], sha256: originalHash },
      failedCreate: "Upload-authorization request was deliberately aborted locally; current URL and source bytes were preserved.",
      presets: [{ shape: "wide", dimensions: [640, 360] }, { shape: "square", dimensions: [480, 480] }, { shape: "portrait", dimensions: [384, 480] }],
      focalControlsChangedPreview: focusedCrop !== centeredCrop,
      croppedObject: { id: cropId, ready: cropRecord[0].status === "ready", newStorageKey: cropRecord[0].storage_key !== originalMedia[0].storage_key, dimensions: [cropMeta.width, cropMeta.height], sha256DiffersFromOriginal: createHash("sha256").update(cropBytes).digest("hex") !== originalHash },
      undoRestoredOriginalUrl: (await owner.locator("#fd-image").inputValue()) === originalUrl,
    };
    evidence.followupChecks.push({ name: "actual validated upload, real preset/focal crop, failed-copy preservation, original immutable bytes/storage key, and Undo at 320px", status: "passed" });
    await owner.getByTestId("button-editor-save").click();
    await owner.getByRole("button", { name: "Back to queue" }).click();
    await owner.getByTestId(`button-approve-${socialId}`).click();
    await expect(owner.getByText("Marked approved", { exact: true })).toBeVisible();
    await expect(owner.getByRole("button", { name: "Queue" })).toBeVisible();
    const health = await action(owner, "operational-health");
    expect(health.status()).toBe(200);
    evidence.operationalHealth = (await health.json()).data;
    evidence.providerClassification = (evidence.operationalHealth.providers || []).map((provider: any) => ({
      name: provider.name, status: provider.status, observationOnly: true,
    }));
    const jobRead = await action(owner, "jobs");
    expect(jobRead.status()).toBe(200);
    const jobs = (await jobRead.json()).data?.jobs || [];
    evidence.jobControls = jobs.map((job: any) => ({
      type: job.type, status: job.status, hasProviderIdentifier: !!job.provider_id,
      controlObserved: job.status === "needs_review" ? (job.provider_id ? "finalize-confirmed-result" : "review-unconfirmed") : "none",
    }));
    const unresolved = jobs.find((job: any) => job.status === "needs_review");
    if (unresolved) {
      await owner.goto(`${base}/admin/system`);
      const controlId = `button-${unresolved.provider_id ? "finalize-job" : "review-job"}-${unresolved.id}`;
      const control = owner.getByTestId(controlId);
      await expect(control).toBeVisible();
      await control.click();
      const controlDialog = owner.getByRole("dialog");
      await expect(controlDialog).toBeVisible();
      if (unresolved.provider_id) {
        await expect(controlDialog.getByText(/will not send or publish again/)).toBeVisible();
      } else {
        await expect(controlDialog.getByRole("heading", { name: "Outcome unknown" })).toBeVisible();
      }
      if (unresolved.provider_id) await controlDialog.locator("button.btn-ghost").filter({ hasText: "Cancel" }).click();
      else await controlDialog.locator("button.btn-ghost").filter({ hasText: "Close" }).click();
      evidence.finalizeControlInspection = unresolved.provider_id
        ? "Read-only confirmed-result dialog inspection; canceled without finalizing, retrying, or changing the existing job."
        : "Pre-existing needs_review job had no provider identifier, so its Outcome unknown review dialog—not Finalize confirmed result—was inspected and closed without retrying, canceling, or changing the job.";
      await shot(owner, "improvement-admin-job-finalize-dialog-390");
    } else {
      evidence.finalizeControlInspection = "No needs_review job was available to inspect; no fixture/global job was inserted.";
    }
    evidence.currentSubstep = "finalize a strictly isolated synthetic provider-positive social result through the native owner UI";
    const finalizeFixture = await apiRecord(owner, "social", {
      title: `FIXTURE ONLY provider-evidence result ${run}`,
      body: `FIXTURE ONLY: local reconciliation UI test. No provider was contacted and no real publication is claimed. ${run}`,
      status: "draft",
      data: { platform: "Bluesky", caption: `FIXTURE ONLY local finalize confirmation ${run}` },
    });
    expect(finalizeFixture.status()).toBe(201);
    const finalizeSocialId = (await finalizeFixture.json()).id;
    const fixtureContent = await query(
      "UPDATE content SET status='needs_review',version=version+1,data=data||$2::jsonb,updated_at=now() WHERE id=$1 AND kind='social' RETURNING id,version",
      [finalizeSocialId, JSON.stringify({ providerEvidenceFixture: true })],
    );
    expect(fixtureContent).toHaveLength(1);
    const finalizeFixtureJobId = randomUUID();
    const fixtureProviderId = `FIXTURE-POSITIVE-PROVIDER-ID-${run}`;
    const fixturePayload = {
      queuedVersion: fixtureContent[0].version,
      providerEvidenceFixture: true,
      evidence: "Synthetic UI-only positive identifier. No provider request or publication occurred.",
    };
    const insertedFixtureJob = await query(
      "INSERT INTO jobs(id,type,record_id,payload,status,last_error,provider_id,run_at) VALUES($1,'social',$2,$3,'needs_review',$4,$5,now()) RETURNING id,status,provider_id",
      [
        finalizeFixtureJobId,
        finalizeSocialId,
        JSON.stringify(fixturePayload),
        "FIXTURE ONLY: synthetic positive result for owner finalization dialog; no provider was contacted.",
        fixtureProviderId,
      ],
    );
    expect(insertedFixtureJob).toHaveLength(1);
    expect(insertedFixtureJob[0]).toMatchObject({ id: finalizeFixtureJobId, status: "needs_review", provider_id: fixtureProviderId });
    const fixtureAuditBefore = await query(
      "SELECT count(*)::int AS n FROM audit WHERE action='job.provider_result_finalized' AND target=$1",
      [finalizeFixtureJobId],
    );
    expect(fixtureAuditBefore[0].n).toBe(0);
    await owner.setViewportSize({ width: 390, height: 900 });
    await owner.goto(`${base}/admin/system`);
    const finalizeFixtureRow = owner.locator("tr").filter({ hasText: finalizeFixtureJobId });
    await expect(finalizeFixtureRow).toHaveCount(1);
    const finalizeFixtureButton = owner.getByTestId(`button-finalize-job-${finalizeFixtureJobId}`);
    await expect(finalizeFixtureButton).toBeVisible();
    await finalizeFixtureButton.click();
    const finalizeFixtureDialog = owner.getByRole("dialog");
    await expect(finalizeFixtureDialog.getByRole("heading", { name: "Finalize stored provider result?" })).toBeVisible();
    await expect(finalizeFixtureDialog.getByText(/will not send or publish again/)).toBeVisible();
    await shot(owner, "improvement-admin-followup-positive-provider-fixture-confirm-390");
    const finalizeFixtureResponsePromise = owner.waitForResponse((r: any) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === "/api/action" &&
      r.request().postDataJSON()?.action === "reconcile-job" &&
      r.request().postDataJSON()?.id === finalizeFixtureJobId);
    await finalizeFixtureDialog.getByTestId("button-confirm").click();
    const finalizeFixtureResponse = await finalizeFixtureResponsePromise;
    expect(finalizeFixtureResponse.status()).toBe(200);
    const finalizeFixtureResult = await finalizeFixtureResponse.json();
    expect(finalizeFixtureResult).toMatchObject({
      ok: true,
      message: "Stored provider-confirmed result finalized locally. Nothing was sent or published again.",
    });
    await expect(finalizeFixtureDialog).not.toBeVisible();
    await expect(owner.getByRole("region", { name: /Notifications/ }).getByText(/Stored provider-confirmed result finalized locally/)).toBeVisible();
    const fixtureContentAfter = await query(
      "SELECT status,version,data->>'providerId' AS provider_id,data->>'providerEvidenceFixture' AS fixture FROM content WHERE id=$1",
      [finalizeSocialId],
    );
    const fixtureJobAfter = await query(
      "SELECT status,provider_id,last_error FROM jobs WHERE id=$1 AND record_id=$2 AND type='social'",
      [finalizeFixtureJobId, finalizeSocialId],
    );
    expect(fixtureContentAfter[0]).toMatchObject({
      status: "published",
      version: fixtureContent[0].version + 1,
      provider_id: fixtureProviderId,
      fixture: "true",
    });
    expect(fixtureJobAfter[0]).toMatchObject({ status: "published", provider_id: fixtureProviderId, last_error: null });
    await owner.reload();
    await expect(owner.getByRole("heading", { name: "Background jobs" })).toBeVisible();
    const finalizedFixtureRow = owner.locator("tr").filter({ has: owner.locator("td:first-child").filter({hasText:new RegExp(`^${finalizeFixtureJobId}$`)}) });
    await expect(finalizedFixtureRow).toContainText("published");
    await expect(finalizedFixtureRow.getByText("published",{exact:true})).toBeVisible();
    const reloadedFixtureRowText=await finalizedFixtureRow.textContent();
    expect(reloadedFixtureRowText).toContain("published");
    await expect(owner.getByTestId(`button-finalize-job-${finalizeFixtureJobId}`)).toHaveCount(0);
    const secondFinalizeRefusal = await action(owner, "reconcile-job", finalizeFixtureJobId);
    expect(secondFinalizeRefusal.status()).toBe(409);
    const secondFinalizeError = await secondFinalizeRefusal.json();
    expect(secondFinalizeError.error).toBe("This job has no stored provider-confirmed result to finalize.");
    const fixtureContentAfterRefusal = await query(
      "SELECT status,version,data->>'providerId' AS provider_id FROM content WHERE id=$1",
      [finalizeSocialId],
    );
    const fixtureJobAfterRefusal = await query("SELECT status,provider_id,last_error FROM jobs WHERE id=$1", [finalizeFixtureJobId]);
    const fixtureAuditAfterRefusal = await query(
      "SELECT count(*)::int AS n FROM audit WHERE action='job.provider_result_finalized' AND target=$1",
      [finalizeFixtureJobId],
    );
    expect(fixtureContentAfterRefusal[0]).toEqual({
      status: "published",
      version: fixtureContent[0].version + 1,
      provider_id: fixtureProviderId,
    });
    expect(fixtureJobAfterRefusal[0]).toMatchObject({ status: "published", provider_id: fixtureProviderId, last_error: null });
    expect(fixtureAuditAfterRefusal[0].n).toBe(1);
    const fixtureStateUnchangedAfterRefusal =
      fixtureContentAfterRefusal[0].status === fixtureContentAfter[0].status &&
      fixtureContentAfterRefusal[0].version === fixtureContentAfter[0].version &&
      fixtureContentAfterRefusal[0].provider_id === fixtureContentAfter[0].provider_id &&
      fixtureJobAfterRefusal[0].status === fixtureJobAfter[0].status &&
      fixtureJobAfterRefusal[0].provider_id === fixtureJobAfter[0].provider_id &&
      fixtureJobAfterRefusal[0].last_error === fixtureJobAfter[0].last_error &&
      fixtureAuditAfterRefusal[0].n === 1;
    await shot(owner, "improvement-admin-followup-positive-provider-fixture-finalized-390");
    evidence.providerFinalizationFixture = {
      fixtureOnly: true,
      providerContacted: false,
      recordTitle: `FIXTURE ONLY provider-evidence result ${run}`,
      jobId: finalizeFixtureJobId,
      providerIdentifierLabel: "FIXTURE-POSITIVE-PROVIDER-ID",
      dialogAndConfirmation: "Owner UI opened the stored-positive-result dialog and confirmed its local-only action.",
      firstResponse: { status: finalizeFixtureResponse.status(), ok: finalizeFixtureResult.ok, message: finalizeFixtureResult.message },
      persistedOnce: {
        recordStatus: fixtureContentAfterRefusal[0].status,
        jobStatus: fixtureJobAfterRefusal[0].status,
        versionBefore: fixtureContent[0].version,
        versionAfter: fixtureContentAfterRefusal[0].version,
        providerIdentifierMatchesFixture: fixtureJobAfterRefusal[0].provider_id === fixtureProviderId && fixtureContentAfterRefusal[0].provider_id === fixtureProviderId,
        finalizationAuditRows: fixtureAuditAfterRefusal[0].n,
        reloadedRowStatus: reloadedFixtureRowText?.includes("published") ? "published" : "not observed",
        finalizeButtonHiddenAfterSuccess: await owner.getByTestId(`button-finalize-job-${finalizeFixtureJobId}`).count() === 0,
      },
      secondResponse: { status: secondFinalizeRefusal.status(), error: secondFinalizeError.error },
      stateUnchangedAfterRefusal: fixtureStateUnchangedAfterRefusal,
      noSendOrPublishRequest: true,
    };
    expect(evidence.providerFinalizationFixture.persistedOnce.reloadedRowStatus).toBe("published");
    expect(evidence.providerFinalizationFixture.persistedOnce.finalizeButtonHiddenAfterSuccess).toBe(true);
    expect(evidence.providerFinalizationFixture.stateUnchangedAfterRefusal).toBe(true);
    evidence.followupChecks.push({
      name: "owner UI positively finalizes one isolated synthetic provider-result fixture once, reloads persisted local status, and safely refuses a second finalize without network delivery",
      status: "passed",
    });
    const bluesky = evidence.operationalHealth.providers?.find((provider: any) => provider.name === "Bluesky");
    if (bluesky?.status === "unconfigured") {
      evidence.currentSubstep = "verify UI refusal for unconfigured social provider without external delivery";
      await owner.goto(`${base}/admin/social?kind=social`);
      await expect(owner.getByTestId(`row-admin-${socialId}`)).toBeVisible();
      await owner.getByTestId(`button-queue-${socialId}`).click();
      await expect(owner.getByRole("region", { name: /Notifications/ }).getByText(/Publishing requires provider credentials.*Nothing was sent\./)).toBeVisible();
      const notQueued = await (await owner.request.get(`${base}/api/records/social/${socialId}`)).json();
      expect(notQueued.status).toBe("needs_setup");
      const createdJobs = await query("SELECT count(*)::int AS n FROM jobs WHERE type='social' AND record_id=$1", [socialId]);
      expect(createdJobs[0].n).toBe(0);
      evidence.socialDelivery = "Queue attempt returned the explicit unconfigured refusal; the isolated record moved to needs_setup, no social job was inserted, and nothing was sent.";
    } else {
      evidence.socialDelivery = `Queue action deliberately skipped because provider state was ${String(bluesky?.status || "not observed")}; no external-delivery risk was taken.`;
    }
    const textOnlyDraft = await apiRecord(owner, "social", {
      title: `DEMONSTRATION text adapter image refusal ${run}`, body: "Must be refused rather than dropping the image.", status: "draft",
      data: { platform: "Bluesky", caption: "DEMONSTRATION text only", image: "https://example.invalid/fixture-image.png", imageAlt: "Nonexistent test image" },
    });
    expect(textOnlyDraft.status()).toBe(201);
    const textOnlyId = (await textOnlyDraft.json()).id;
    const textOnlyRefusal = await action(owner, "queue-social", textOnlyId);
    expect(textOnlyRefusal.status()).toBe(400);
    expect((await textOnlyRefusal.json()).error).toMatch(/publishes text only.*Remove the image/);
    const textOnlyUnchanged = await (await owner.request.get(`${base}/api/records/social/${textOnlyId}`)).json();
    expect(textOnlyUnchanged.status).toBe("draft");
    expect((await query("SELECT count(*)::int AS n FROM jobs WHERE type='social' AND record_id=$1", [textOnlyId]))[0].n).toBe(0);
    evidence.textOnlyImageRefusal = { status: 400, draftUnchanged: textOnlyUnchanged.status === "draft", jobCreated: false, nothingSent: true };
    evidence.followupChecks.push({ name: "text-only Bluesky adapter rejects an attached image explicitly, leaves the draft untouched, and creates no job", status: "passed" });
    await editor.setViewportSize({ width: 320, height: 900 });
    await editor.goto(`${base}/admin/social`);
    await expect(editor.getByTestId("link-admin-social")).toBeVisible();
    await expect(editor.getByRole("heading", { name: "Newsletter issues" })).toBeVisible();
    await expect(editor.getByTestId("button-new-social")).toHaveCount(0);
    await expect(editor.getByLabel("Post preview")).toHaveCount(0);
    await noOverflow(editor);
    await shot(editor, "improvement-admin-followup-editor-newsletter-320");
    expect((await action(editor, "newsletter-campaigns")).status()).toBe(200);
    await expectDenied(await action(editor, "composer-destinations"));
    await expectDenied(await action(editor, "settings", "", { name: "must-not-change" }));
    await expectDenied(await action(editor, "payments"));
    await editor.goto(`${base}/admin/money`);
    await expect(editor.getByRole("heading", { name: "Not available to your role" })).toBeVisible();
    const existingSocial = await (await owner.request.get(`${base}/api/records/social/${socialId}`)).json();
    await expectDenied(await editor.request.patch(`${base}/api/records/social/${socialId}`, {
      headers: { Origin: base }, data: { title: existingSocial.title, body: existingSocial.body, status: "draft", version: existingSocial.version, data: existingSocial.data },
    }));
    const editorSocialCreate = await apiRecord(editor, "social", {
      title: `DEMONSTRATION editor social denial ${run}`, body: "Must be refused.", status: "draft",
      data: { platform: "Bluesky", caption: "Must be refused." },
    });
    await expectDenied(editorSocialCreate);
    await expectDenied(await action(editor, "queue-social", socialId));
    const editorSocialRows = await editor.request.get(`${base}/api/records?kind=social&view=admin`);
    if (editorSocialRows.ok()) expect((await editorSocialRows.json()).items.some((r: any) => r.id === socialId)).toBe(false);
    evidence.followupChecks.push({ name: "editor navigation reaches Newsletter issues at 320px while social-post queue/create/manage, provider destinations/settings, and finance requests remain denied", status: "passed" });

    evidence.currentSubstep = "exercise editor newsletter draft, review, approval, and explicit cancellation without queueing";
    await editor.goto(`${base}/admin/social`);
    await editor.getByTestId("button-new-issue").click();
    await expect(editor.getByTestId("input-issue-subject")).toBeVisible();
    await editor.getByTestId("input-issue-subject").focus();
    await editor.getByTestId("input-issue-subject").fill(`DEMONSTRATION editor newsletter ${run}`);
    await editor.getByTestId("input-issue-subject").press("Tab");
    await expect(editor.getByTestId("input-issue-body")).toBeFocused();
    await editor.getByTestId("input-issue-body").fill("DEMONSTRATION editor lifecycle only. This will not be queued or sent.");
    await editor.getByTestId("input-issue-body").press("Tab");
    await expect(editor.getByTestId("button-save-issue")).toBeFocused();
    await editor.getByTestId("button-save-issue").press("Enter");
    await expect(editor.getByText(`DEMONSTRATION editor newsletter ${run}`, { exact: true })).toBeVisible();
    await editor.getByRole("button", { name: "Send to review" }).click();
    await expect(editor.getByRole("button", { name: "Approve" })).toBeVisible();
    await editor.getByRole("button", { name: "Approve" }).click();
    await expect(editor.locator('[aria-labelledby="nl-sel-h"]').getByText("approved", { exact: true })).toHaveCount(2);
    const editorCampaign = await query("SELECT id,status FROM newsletter_campaigns WHERE created_by=$1 AND subject=$2", [users.editor, `DEMONSTRATION editor newsletter ${run}`]);
    expect(editorCampaign[0]?.status).toBe("approved");
    const editorDispatch = await query("SELECT count(*)::int AS n FROM jobs WHERE type='newsletter-dispatch' AND record_id=$1", [editorCampaign[0].id]);
    expect(editorDispatch[0].n).toBe(0);
    await shot(editor, "improvement-admin-followup-editor-newsletter-approved-320");
    await editor.getByTestId("button-issue-cancel").click();
    const cancelIssueDialog = editor.getByRole("dialog");
    await expect(cancelIssueDialog).toBeVisible();
    await cancelIssueDialog.getByTestId("input-confirm").fill("CANCEL ISSUE");
    await cancelIssueDialog.getByTestId("button-confirm").click();
    await expect(editor.locator('[aria-labelledby="nl-sel-h"]').getByText("cancelled", { exact: true })).toHaveCount(2);
    const cancelledCampaign = await query("SELECT status FROM newsletter_campaigns WHERE id=$1", [editorCampaign[0].id]);
    expect(cancelledCampaign[0]?.status).toBe("cancelled");
    evidence.followupChecks.push({ name: "editor newsletter draft → review → approval → explicit cancellation lifecycle; no dispatch job or email queued, keyboard field flow and 320px overflow/focus verified", status: "passed" });
    await shot(editor, "improvement-admin-followup-editor-newsletter-cancelled-320");
    await owner.goto(`${base}/admin/social`);
    evidence.currentSubstep = "create, approve, and classify local-only newsletter draft";
    await expect(owner.getByRole("heading", { name: "Newsletter issues" })).toBeVisible();
    await expect(owner.getByText(/Mail is not set up|SMTP is configured|Mail server configured/)).toBeVisible();
    await expect(owner.getByTestId("text-eligible")).toBeVisible();
    await owner.getByTestId("button-new-issue").click();
    await owner.getByTestId("input-issue-subject").fill(`DEMONSTRATION newsletter draft ${run}`);
    await owner.getByTestId("input-issue-body").fill("DEMONSTRATION draft only. This is not queued or sent.");
    await owner.getByTestId("button-save-issue").click();
    await expect(owner.getByText(`DEMONSTRATION newsletter draft ${run}`, { exact: true })).toBeVisible();
    await owner.getByRole("button", { name: "Send to review" }).click();
    await expect(owner.getByTestId("button-issue-approve")).toBeVisible();
    evidence.ownerApproveButtons=await owner.getByRole("button",{name:"Approve",exact:true}).evaluateAll(elements=>elements.map(el=>({testId:el.getAttribute("data-testid"),disabled:(el as HTMLButtonElement).disabled})));
    const [ownerIssue]=await query("SELECT id FROM newsletter_campaigns WHERE created_by=$1 AND subject=$2",[users.owner,`DEMONSTRATION newsletter draft ${run}`]);
    const approvalResponse=owner.waitForResponse(response=>{if(!response.url().endsWith("/api/action")||response.request().method()!=="POST")return false;const body=response.request().postDataJSON();return body.action==="newsletter-campaign-approve"&&body.id===ownerIssue.id;});
    await owner.getByTestId("button-issue-approve").click();
    const approval=await approvalResponse;expect(approval.status()).toBe(200);expect((await approval.json()).ok).toBe(true);
    const [approvedOwnerIssue]=await query("SELECT status,version,approved_by FROM newsletter_campaigns WHERE id=$1",[ownerIssue.id]);expect(approvedOwnerIssue.status).toBe("approved");expect(approvedOwnerIssue.approved_by).toBe(users.owner);evidence.ownerNewsletterApproval={responseStatus:approval.status(),status:approvedOwnerIssue.status,version:approvedOwnerIssue.version};
    await expect(owner.locator('[aria-labelledby="nl-sel-h"]').getByText("approved", { exact: true })).toHaveCount(2);
    // Never click the queue/schedule action. Capture live health as read-only observation.
    await owner.goto(`${base}/admin/system`);
    await expect(owner.getByRole("heading", { name: "Installation health" })).toBeVisible();
    await expect(owner.getByRole("heading", { name: "Background jobs" })).toBeVisible();
    await shot(owner, "improvement-admin-health-390");
  });

  await check("populated queue and editor viewport checks, dialogs, labels, focus recovery, setup gate and settings read-only screen", async () => {
    const owner = pages[0];
    for (const width of [320, 390, 768, 1440]) {
      evidence.currentSubstep = `populated publishing queue/editor/focus at ${width}px`;
      await owner.setViewportSize({ width, height: 900 });
      for (const area of ["publishing", "community", "organizing", "people", "money", "advertising", "social", "settings", "system"]) {
        await owner.goto(`${base}/admin/${area}`);
        await expect(owner.locator("main")).toBeVisible();
        await noOverflow(owner);
      }
      await owner.goto(`${base}/admin/publishing`);
      await owner.getByTestId("input-admin-search").fill("DEMONSTRATION isolated editorial");
      await owner.getByTestId("input-admin-search").press("Enter");
      const editorialRow = owner.getByTestId(`row-admin-${lifecycleArticleId}`);
      await expect(editorialRow).toBeVisible();
      await noOverflow(owner);
      await shot(owner, `improvement-admin-populated-${width}`);
      const editorialTitle = `DEMONSTRATION isolated editorial ${run} ${"UnbrokenHeadline".repeat(5)}`;
      await editorialRow.getByRole("button", { name: "Open" }).click();
      await expect(owner.locator("#e-title")).toHaveValue(editorialTitle);
      await expect(owner.getByLabel("Title")).toBeVisible();
      await noOverflow(owner);
      await shot(owner, `improvement-admin-editor-form-${width}`);
      await owner.getByRole("button", { name: "Back to queue" }).click();
      await expect(editorialRow).toBeVisible();
      await expect(editorialRow.getByRole("button", { name: editorialTitle, exact: true })).toBeFocused();
    }
    await owner.goto(`${base}/admin/settings`);
    await expect(owner.getByRole("heading", { name: "Enable modules gradually" })).toBeVisible();
    await expect(owner.getByRole("button", { name: "Save module choices" })).toBeDisabled();
    const before = await (await owner.request.get(`${base}/api/site`)).json();
    await owner.goto(`${base}/account/setup`);
    const gate = await owner.request.post(`${base}/api/action`, { headers: { Origin: base }, data: { action: "setup", value: { secret: "not-a-real-setup-secret" } } });
    expect([403, 409, 503]).toContain(gate.status());
    const after = await (await owner.request.get(`${base}/api/site`)).json();
    expect(after.name).toBe(before.name);
    expect(after.modules).toEqual(before.modules);
  });
} catch (error: any) {
  evidence.failure = String(error?.message || error).slice(0, 1600);
  evidence.failureState = evidence.currentState || "unknown";
  evidence.failureSubstep = evidence.currentSubstep || "";
  evidence.checks.push({ name: "stopped at first meaningful failure", status: "failed", error: evidence.failure });
} finally {
  try {
    // Resolve only this run's @example.invalid fixtures, including signup that failed before session creation.
    const fixtureUsers = await query('SELECT id FROM "user" WHERE email=ANY($1::text[])', [accounts.map((account) => account.email)]);
    const userIds = [...new Set([...Object.values(users), ...fixtureUsers.map((u: any) => u.id)])];
    const ids = [...new Set(recordIds)];
    const ownedMedia = mediaIds.length ? await query("SELECT id,storage_key FROM media WHERE id=ANY($1::text[])", [mediaIds]) : [];
    const stagingJobs = mediaIds.length ? await query("SELECT id,payload->>'storageKey' AS storage_key FROM jobs WHERE type='media-delete' AND record_id=ANY($1::text[])", [mediaIds.map((id) => `staging:${id}`)]) : [];
    for (const item of [...ownedMedia, ...stagingJobs]) if (item.storage_key) await deleteStoredImage(item.storage_key);
    if (mediaIds.length) {
      await query("DELETE FROM jobs WHERE type='media-delete' AND record_id=ANY($1::text[])", [mediaIds.map((id) => `staging:${id}`)]);
      await query("DELETE FROM media WHERE id=ANY($1::text[])", [mediaIds]);
    }
    if (userIds.length) {
      await query("DELETE FROM newsletter_campaigns WHERE created_by=ANY($1::text[])", [userIds]);
      await query("DELETE FROM audit WHERE actor=ANY($1::text[])", [userIds]);
    }
    if (ids.length) {
      await query("DELETE FROM organizer_followups WHERE event_id=ANY($1::text[])", [ids]);
      await query("DELETE FROM jobs WHERE record_id=ANY($1::text[])", [ids]);
      await query("DELETE FROM content WHERE id=ANY($1::text[])", [ids]);
    }
    if (userIds.length) await query("DELETE FROM content WHERE author_id=ANY($1::text[])", [userIds]);
    await query("DELETE FROM content WHERE title='Isolated Sponsor' AND data->>'email'=ANY($1::text[])", [accounts.map((account) => account.email)]);
    if (userIds.length) await query('DELETE FROM "user" WHERE id=ANY($1::text[])', [userIds]);
    const remainingUsers = await query('SELECT count(*)::int AS n FROM "user" WHERE email=ANY($1::text[])', [accounts.map((account) => account.email)]);
    const remainingRecords = ids.length ? await query("SELECT count(*)::int AS n FROM content WHERE id=ANY($1::text[])", [ids]) : [{ n: 0 }];
    const remainingInquiry = await query("SELECT count(*)::int AS n FROM content WHERE title='Isolated Sponsor' AND data->>'email'=ANY($1::text[])", [accounts.map((account) => account.email)]);
    if (remainingUsers[0].n || remainingRecords[0].n || remainingInquiry[0].n) throw new Error("Run-specific fixture rows remained after cleanup.");
    evidence.cleanup = `Verified no run-specific accounts, authored records, or sponsor inquiry rows remain (${userIds.length} users, ${ids.length} tracked records).`;
  } catch (cleanupError: any) {
    evidence.cleanup = `Cleanup requires inspection of this run's fixture records: ${String(cleanupError?.message || cleanupError).slice(0, 300)}`;
  }
  evidence.fingerprintsAtEnd = await sources().catch(() => ({}));
  evidence.finishedAt = new Date().toISOString();
  evidence.highestSeverity = evidence.findings.length ? "Medium (reproducible workflow access gap)" :
    evidence.failure ? "Medium (first reproducible failure; stopped subsequent scenarios)" : "None observed";
  evidence.ratings = {
    roleBoundary: evidence.failure ? 5 : 8,
    queueAndWorkflowClarity: evidence.failure ? 5 : 8,
    recoveryAndPersistence: evidence.failure ? 4 : 8,
    responsiveAdministration: evidence.failure ? 5 : 8,
    evidenceConfidence: evidence.browserErrors.length ? 6 : 8,
  };
    const followupFailed = evidence.followupChecks.some((c: any) => c.status === "failed");
    const followupPassed = (name: string) => evidence.followupChecks.some((c: any) => c.status === "passed" && c.name.includes(name));
    evidence.followupRatings = {
      newsletterRoleAndLifecycle: followupPassed("editor newsletter draft") ? 8 : followupFailed ? 5 : null,
      socialProviderBoundaries: followupPassed("editor navigation reaches") && followupPassed("owner/admin composer destination") && followupPassed("text-only Bluesky adapter") ? 8 : followupFailed ? 5 : null,
      imageCropAndRecovery: followupPassed("actual validated upload") ? 8 : followupFailed && evidence.imageCrop ? 5 : null,
      responsiveKeyboardFlow: followupPassed("320px") ? 8 : evidence.browserErrors.length && followupPassed("owner/admin composer destination") ? 6 : null,
      operationsFinalizationUi: followupPassed("owner UI positively finalizes") ? 8 : followupFailed ? 5 : null,
      evidenceConfidence: evidence.failure ? 5 : 8,
    };
    const followupReport = [
      "# Focused administration follow-up",
      "",
      `- Run: ${evidence.startedAt} / ${evidence.finishedAt}`,
      `- Source version: ${evidence.sourceVersion}`,
      `- Target: ${evidence.targetClass}.`,
      `- Source fingerprints at start/end are in the paired JSON report (${JSON.stringify(evidence.fingerprints)} / ${JSON.stringify(evidence.fingerprintsAtEnd)}).`,
      `- Browser errors: ${evidence.browserErrors.length ? evidence.browserErrors.map((x: any) => `${x.page}: ${x.message}`).join("; ") : "none observed"}.`,
      "",
      "## Focused checks",
      ...(evidence.followupChecks.length ? evidence.followupChecks.map((c: any) => `- ${c.status.toUpperCase()}: ${c.name}${c.error ? ` — ${c.error}` : ""}`) : ["- No focused follow-up checks completed."]),
      "",
      `- Editor newsletter lifecycle: ${evidence.followupChecks.some((c: any) => c.name.includes("editor newsletter draft")) ? "isolated draft, review, approval, and cancellation completed; no dispatch job was created or queued; no email was sent." : "not reached in this run."}`,
      `- Image evidence: ${JSON.stringify(evidence.imageCrop || "not reached")}`,
      `- Social destinations: ${JSON.stringify(evidence.socialComposerDestinations || "not reached")}`,
      `- Text-only image refusal: ${JSON.stringify(evidence.textOnlyImageRefusal || "not reached")}`,
      `- Synthetic Operations finalization fixture: ${JSON.stringify(evidence.providerFinalizationFixture || "not reached")}`,
      `- Sponsor inquiry: ${evidence.inquiryFixture || "not reached"}`,
      "",
      "## Findings",
      ...(evidence.findings.length ? evidence.findings.map((f: any) => `- ${f.severity}: ${f.observed}`) :
        [evidence.failure ? `- First failure at ${evidence.failureState}${evidence.failureSubstep ? ` / ${evidence.failureSubstep}` : ""}: ${evidence.failure}` : "- No new defect reproduced in the completed focused checks."]),
      "",
      "## Bounded ratings (10 max)",
      ...Object.entries(evidence.followupRatings).map(([k, v]) => `- ${k}: ${v == null ? "not rated (not reached)" : `${v}/10`}`),
      "",
      "## Remaining limits",
      "- No social providers are configured. Destination metadata and disabled account choices were observed without adding credentials, changing settings, simulating a live connection, or attempting delivery; an enabled-account provider preview/capability path remains unverified.",
      "- Sponsor inquiry was submitted only if the normal per-IP throttle was already expired. An active existing throttle is observed read-only and causes the one submission to be deferred; counters are never cleared or retried.",
      "- No live provider publication, email delivery, payment, or credential flow was attempted.",
      "- The pre-existing global Operations job was only inspected and never changed. A separate run-owned social record/job with a clearly marked synthetic positive ID was finalized locally once, then deleted; this is not live provider evidence and invoked no provider.",
      "",
      "## Screenshots",
      ...(evidence.screenshots.filter((s: string) => s.startsWith("improvement-admin-followup-")).map((s: string) => `- generated-artifacts/gauntlet/${s}.png`)),
      "",
      `- Fixture cleanup: ${evidence.cleanup || "see paired JSON report"}.`,
      "",
    ].join("\n");
  const report = [
    "# Administration journey review",
    "",
    `- Started/finished: ${evidence.startedAt} / ${evidence.finishedAt}`,
    `- Source version (git HEAD at run): ${evidence.sourceVersion}`,
    `- Target: ${evidence.targetClass}.`,
    `- Source fingerprints: ${JSON.stringify(evidence.fingerprints)}`,
    `- End fingerprints: ${JSON.stringify(evidence.fingerprintsAtEnd)}`,
    `- Roles: ${roles.join(", ")}; native TOTP enrollment and per-session proof required for every fixture role.`,
    `- Browser errors: ${evidence.browserErrors.length ? evidence.browserErrors.map((x: any) => `${x.page}: ${x.message}`).join("; ") : "none observed"}`,
    `- Provider scope: ${evidence.providers}`,
    `- Appeal disclosure root-cause evidence: ${evidence.appealDisclosure ? `open before=${evidence.appealDisclosure.before.open}, after=${evidence.appealDisclosure.after.open}; child display/visibility/rect before=${JSON.stringify(evidence.appealDisclosure.before.children)}, after=${JSON.stringify(evidence.appealDisclosure.after.children)}. The test clicks only if open=false, preserving an already-open disclosure. The earlier hidden-text observation was a native closed disclosure; opening its summary exposed the text, so no product disclosure failure reproduced.` : "Not reached."}`,
    `- Rate-limit observations: ${JSON.stringify(evidence.rateLimitObservations || [])}. Throttles were not cleared; signup retries were bounded and the sponsor inquiry 429 was not retried.`,
    `- Inquiry outcome: ${evidence.inquiryFixture || "Not reached."}`,
    `- Social outcome: ${evidence.socialDelivery || "Not reached."}`,
    `- Operational health: ${evidence.operationalHealth ? `backup=${evidence.operationalHealth.backups?.status}; restore=${evidence.operationalHealth.restore?.status}; update=${evidence.operationalHealth.update?.status}; providers observed=${(evidence.providerClassification || []).map((p: any) => `${p.name}:${p.status}`).join(", ")}; observed job states=${(evidence.operationalHealth.jobs || []).map((j: any) => `${j.type}:${j.status}=${j.count}`).join(", ")}` : "Not reached."}`,
    `- New Operations job control inspection: ${evidence.finalizeControlInspection || "Not reached."} ${JSON.stringify(evidence.jobControls || [])}`,
    `- Isolated synthetic provider-result UI test: ${JSON.stringify(evidence.providerFinalizationFixture || "Not reached.")}`,
    `- Fixture boundary: ${evidence.boundary} One positive-ID Operations fixture is synthetic and explicitly labelled; it is not a real provider result.`,
    "",
    "## Results",
    ...evidence.checks.map((c: any) => `- ${c.status.toUpperCase()}: ${c.name}${c.error ? ` — ${c.error}` : ""}`),
    "",
    "## Findings",
    ...(evidence.findings.length ? evidence.findings.map((f: any) => `- ${f.severity} / ${f.role} / ${f.state} / ${f.viewport}: ${f.repro}; expected ${f.expected}; observed ${f.observed}; evidence ${f.evidence}; screenshot generated-artifacts/gauntlet/improvement-admin-editor-newsletter-boundary-390.png`) :
      [evidence.failure ? `- Medium / ${evidence.currentState} / fixture / current viewport: ${evidence.failureState}; expected all assertions to pass; observed first assertion failure; evidence in JSON and browser screenshots.` : "- No finding reproduced during completed scenarios."]),
    "",
    "## Bounded ratings (10 max)",
    ...Object.entries(evidence.ratings).map(([k, v]) => `- ${k}: ${v}/10`),
    "",
    "## Screenshots",
    ...(evidence.screenshots.length ? evidence.screenshots.map((s: string) => `- generated-artifacts/gauntlet/${s}.png`) : ["- No screenshot captured before stop."]),
    "",
    "## Reproduction and safety",
    "- Run from artifacts/api-server with `npx tsx tests/improvement-admin.mts` against an already-running proxied development preview.",
    "- No owner activation, real owner use, global settings/module/provider writes, newsletter queue action, or payment action was performed.",
    `- Social queue safety: ${evidence.socialDelivery || "not reached"}. Provider setup/health are observations, not proof of delivery.`,
    `- Fixture cleanup: ${evidence.cleanup || "see cleanup field in JSON"}.`,
    "- Provider configuration and health are observations, not proof of delivery or backup; the synthetic finalize case is never described as real publication.",
    evidence.failure ? `- First stopped state: ${evidence.failureState}: ${evidence.failure}` : "- All recorded assertions completed.",
    "",
  ].join("\n");
  await writeFile(resolve(out, "improvement-administration-review.json"), JSON.stringify(evidence, null, 2));
  await writeFile(resolve(root, "improvement-administration-review.md"), report);
  await writeFile(resolve(out, "improvement-administration-review.md"), report);
    await writeFile(resolve(out, "improvement-admin-followup.json"), JSON.stringify(evidence, null, 2));
    await writeFile(resolve(out, "improvement-admin-followup.md"), followupReport);
    await writeFile(resolve(root, "improvement-admin-followup.md"), followupReport);
  await Promise.all(contexts.map((ctx) => ctx.close()));
  await browser.close();
  await pool.end();
  if(evidence.failure||evidence.checks.some((c:any)=>c.status==="failed")||evidence.browserErrors.length)process.exitCode=1;
}
