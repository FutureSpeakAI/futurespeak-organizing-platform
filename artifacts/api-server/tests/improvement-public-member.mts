/** Public/member journey review. Uses real local accounts and persisted actions. */
import { chromium, expect } from "@playwright/test";
import { randomBytes, randomUUID, createHmac, createHash } from "node:crypto";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { query, pool } from "../src/platform/database";
import { root } from "../src/platform/config";

if (process.env.NODE_ENV === "production") throw Error("This review requires a disposable development environment.");
const base = process.env.BROWSER_BASE_URL || (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : "");
if (!base) throw Error("Set BROWSER_BASE_URL or REPLIT_DEV_DOMAIN to the proxied development URL.");

const out = resolve(root, "generated-artifacts/gauntlet");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROMIUM_PATH || (existsSync("/repl/tools/bin/chromium") ? "/repl/tools/bin/chromium" : undefined),
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
const memberCtx = await browser.newContext({ viewport: { width: 390, height: 900 }, timezoneId: "America/Los_Angeles", reducedMotion: "reduce" });
const secondCtx = await browser.newContext({ viewport: { width: 390, height: 900 }, timezoneId: "Asia/Tokyo", reducedMotion: "reduce" });
const guestCtx = await browser.newContext({ viewport: { width: 390, height: 900 }, reducedMotion: "reduce" });
const member = await memberCtx.newPage();
const second = await secondCtx.newPage();
const guest = await guestCtx.newPage();
const run = randomUUID().slice(0, 8);
const accounts = [
  { name: `Isolated member ${run}`, email: `member-${run}@example.invalid`, password: randomBytes(24).toString("base64url") },
  { name: `Isolated contributor ${run}`, email: `contributor-${run}@example.invalid`, password: randomBytes(24).toString("base64url") },
];
const files = [
  "artifacts/futurespeak/src/components/issues.tsx",
  "artifacts/futurespeak/src/components/parts.tsx",
  "artifacts/futurespeak/src/pages/account.tsx",
  "artifacts/futurespeak/src/pages/public.tsx",
  "artifacts/api-server/src/platform/issues.ts",
  "artifacts/api-server/src/platform/content.ts",
  "artifacts/api-server/src/platform/organizing.ts",
  "artifacts/api-server/src/platform/actions.ts",
  "artifacts/api-server/src/platform/notifications.ts",
  "artifacts/api-server/src/platform/auth.ts",
  "artifacts/api-server/src/platform/routes.ts",
  "artifacts/api-server/migrations/011-connected-issues.sql",
];
const evidence: any = {
  startedAt: new Date().toISOString(),
  sourceAtStart: "",
  sourceAtEnd: "",
  viewport: { width: 390, height: 900 },
  roleCoverage: ["guest", "member", "second member"],
  checks: [],
  browserExceptions: [],
  screenshots: [],
  privateDataPolicy: "No passwords, cookies, TOTP seeds/codes, emails, names, or private response payloads are included.",
  boundaries: "All accounts and records created by this run are temporary and removed in cleanup. No external messages or real-world attendance are asserted.",
};
let memberId = "";
let secondId = "";
let tempIssueId = "";
let tempEventId = "";
let tempUpdateId = "";
let tempFollowupId = "";
let tempCommentId = "";
const sourceHash = async () => {
  const h = createHash("sha256");
  for (const file of files) h.update(file).update("\0").update(await readFile(resolve(root, file))).update("\0");
  return h.digest("hex");
};
const fileHashMap = async () => Object.fromEntries(await Promise.all(files.map(async (file) => [
  file,
  createHash("sha256").update(await readFile(resolve(root, file))).digest("hex"),
])));
evidence.sourceAtStart = await sourceHash();
evidence.sourceFilesAtStart = await fileHashMap();
for (const p of [member, second, guest]) p.on("pageerror", (e) => evidence.browserExceptions.push({ page: p.url().split("?")[0], message: e.message }));

function totp(secret: string) {
  let bits = "";
  for (const c of secret.toUpperCase().replace(/=+$/, "")) bits += "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)));
  const count = Buffer.alloc(8);
  count.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac("sha1", key).update(count).digest();
  return ((h.readUInt32BE(h[h.length - 1] & 15) & 0x7fffffff) % 1000000).toString().padStart(6, "0");
}

async function register(p: any, person: typeof accounts[number]) {
  await p.goto(`${base}/account/register`);
  await p.getByTestId("input-name").fill(person.name);
  await p.getByTestId("input-email").fill(person.email);
  await p.getByTestId("input-password").fill(person.password);
  const waits = [3000, 10000];
  for (let attempt = 0; attempt < 3; attempt++) {
    const responsePromise = p.waitForResponse((r: any) => r.request().method() === "POST" && new URL(r.url()).pathname.includes("/sign-up/email"), { timeout: 30000 });
    await p.getByTestId("button-register").click();
    const response = await responsePromise;
    if (response.status() === 429 && attempt < waits.length) {
      await p.waitForTimeout(waits[attempt]);
      continue;
    }
    expect(response.status(), "Local signup must succeed or fail explicitly; do not bypass throttles.").toBeLessThan(400);
    await expect(p).not.toHaveURL(/account\/register/);
    return;
  }
  throw new Error("Signup remained throttled after bounded retries.");
}
async function action(p: any, name: string, id: string, value: Record<string, unknown> = {}, kind?: string) {
  const response = await p.request.post(`${base}/api/action`, { headers: { Origin: base }, data: { action: name, id, value, ...(kind ? { kind } : {}) } });
  return { response, body: await response.json().catch(() => ({})) };
}
async function apiRecord(p: any, kind: string, payload: Record<string, unknown>) {
  return p.request.post(`${base}/api/records/${kind}`, { headers: { Origin: base }, data: payload });
}
async function check(name: string, fn: () => Promise<void>) {
  evidence.currentJourneyStep = name;
  await fn();
  evidence.checks.push({ name, status: "passed" });
}
async function shot(p: any, name: string) {
  await p.screenshot({ path: resolve(out, `${name}.png`), fullPage: true });
  evidence.screenshots.push(name);
}
async function workspace(p: any) {
  const r = await p.request.get(`${base}/api/workspace`);
  expect(r.status()).toBe(200);
  return r.json();
}
async function createComment(p: any, body: string) {
  const r = await apiRecord(p, "comment", { title: "", body, status: "published", parent: "demo-shared-spaces", data: {} });
  expect(r.status()).toBe(201);
  return r.json();
}

try {
  await check("public route to issue relationship, dates, source/open-question disclosure, canonical article discussion", async () => {
    await member.goto(`${base}/news/demo-shared-spaces`);
    await expect(member.getByTestId("text-article-title")).toBeVisible();
    await expect(member.locator('[data-testid="link-related-issue-demo-shared-spaces-issue"]')).toHaveAttribute("href", "/issues/demo-shared-spaces-issue");
    await member.locator('[data-testid="link-related-issue-demo-shared-spaces-issue"]').click();
    await expect(member.getByTestId("text-issue-title")).toBeVisible();
    await expect(member.getByText(/Explained /)).toBeVisible();
    await expect(member.getByRole("heading", { name: "Open questions" })).toBeVisible();
    await expect(member.getByText("Sources", { exact: true })).toHaveCount(0);
    await expect(member.locator('[data-testid="link-issue-related-demo-shared-spaces"]')).toHaveAttribute("href", "/news/demo-shared-spaces");
    const hub = await (await member.request.get(`${base}/api/issues/demo-shared-spaces-issue/hub`)).json();
    expect(hub.discussion.id).toBe("demo-shared-spaces");
    await expect(member.getByTestId("link-issue-discussion")).toHaveAttribute("href", "/news/demo-shared-spaces#discussion");
    await member.getByTestId("link-issue-discussion").click();
    await expect(member).toHaveURL(/news\/demo-shared-spaces#discussion$/);
    await expect(member.locator("#disc-h")).toBeInViewport();
    await expect(member.getByTestId("input-comment-guest")).toBeVisible();
    await shot(member, "improvement-public-issue-discussion");
  });

  await check("guest composition survives actual sign-in-route navigation and browser Back without posting", async () => {
    await guest.goto(`${base}/news/demo-shared-spaces#discussion`);
    const text = `Unsubmitted guest draft ${run}`;
    await guest.getByTestId("input-comment-guest").fill(text);
    const signin = guest.locator('#discussion a[href^="/account/login"]');
    await expect(signin).toHaveAttribute("href", /returnTo=/);
    await signin.click();
    await expect(guest).toHaveURL(/account\/login/);
    await guest.goBack();
    await expect(guest.getByTestId("input-comment-guest")).toHaveValue(text);
    const rows = await guest.request.get(`${base}/api/records?kind=comment&parent=demo-shared-spaces`);
    expect(rows.status()).toBe(200);
    expect((await rows.json()).items.some((x: any) => x.body === text)).toBe(false);
    await shot(guest, "improvement-public-guest-draft");
  });

  await check("actual isolated local signup, privacy defaults, and duplicate issue-root refusal", async () => {
    await register(member, accounts[0]);
    memberId = (await (await member.request.get(`${base}/api/session`)).json()).id;
    expect(memberId).toBeTruthy();
    const self = await (await member.request.get(`${base}/api/records/person/${memberId}`)).json();
    expect(self.body).toBe("");
    expect(self.data.locality).toBe("");
    expect(self.data.avatar).toBe("");
    expect(self.data.history).toEqual([]);
    expect(self.data.achievements).toEqual([]);
    const profileRows = await query('SELECT profile FROM membership WHERE user_id=$1', [memberId]);
    expect(profileRows).toHaveLength(1);
    expect(profileRows[0].profile.publicBio).not.toBe(true);
    expect(profileRows[0].profile.publicHistory).not.toBe(true);
    expect(profileRows[0].profile.publicAchievements).not.toBe(true);
    const duplicateRoot = await apiRecord(member, "comment", {
      title: "",
      body: `Duplicate issue-root attempt ${run}`,
      status: "published",
      parent: "demo-shared-spaces-issue",
      data: {},
    });
    expect(duplicateRoot.status()).toBe(409);
  });

  await check("member follows issue and story, saves story, server-saves unfinished canonical reply, reloads and resumes privately", async () => {
    await member.goto(`${base}/issues/demo-shared-spaces-issue`);
    await member.getByTestId("button-follow-demo-shared-spaces-issue").click();
    await expect(member.getByTestId("button-follow-demo-shared-spaces-issue")).toHaveAttribute("aria-pressed", "true");
    await member.goto(`${base}/news/demo-shared-spaces#discussion`);
    await member.getByTestId("button-follow-demo-shared-spaces").click();
    await member.getByTestId("button-bookmark-demo-shared-spaces").click();
    const draft = `Private unfinished reply ${run}`;
    await member.getByTestId("input-comment").fill(draft);
    await expect(member.getByTestId("status-draft")).toContainText("Draft saved privately", { timeout: 12000 });
    let ws = await workspace(member);
    expect(ws.drafts.some((d: any) => d.key === "comment:demo-shared-spaces" && d.body === draft)).toBe(true);
    expect(ws.followed.some((r: any) => r.id === "demo-shared-spaces-issue")).toBe(true);
    expect(ws.followed.some((r: any) => r.id === "demo-shared-spaces")).toBe(true);
    expect(ws.saved.some((r: any) => r.id === "demo-shared-spaces")).toBe(true);
    await member.reload();
    await expect(member.getByTestId("input-comment")).toHaveValue(draft);
    await member.goto(`${base}/account`);
    await expect(member.locator('[data-testid="row-draft-comment:demo-shared-spaces"]')).toContainText(draft);
    await member.getByTestId("link-resume-draft-comment:demo-shared-spaces").click();
    await expect(member.getByTestId("input-comment")).toHaveValue(draft);
  });

  await check("second isolated account contributes a real reply and first member receives accurate persisted unread notification", async () => {
    await register(second, accounts[1]);
    secondId = (await (await second.request.get(`${base}/api/session`)).json()).id;
    expect(secondId).toBeTruthy();
    const reply = `A test reply on the existing shared conversation ${run}`;
    const comment = await createComment(second, reply);
    tempCommentId = comment.id;
    expect(comment.parent).toBe("demo-shared-spaces");
    const ws = await workspace(member);
    const note = ws.notifications.find((n: any) => n.kind === "article" && n.recordId === "demo-shared-spaces" && n.type === "replies" && !n.readAt);
    expect(note).toBeTruthy();
    expect(ws.unreadCount).toBeGreaterThan(0);
    await member.goto(`${base}/account`);
    await expect(member.getByTestId("text-unread-count")).toContainText("unread");
    await member.getByTestId(`button-read-${note.id}`).click();
    await expect.poll(async () => (await workspace(member)).notifications.find((n: any) => n.id === note.id)?.readAt).toBeTruthy();
    const afterRead = await workspace(member);
    expect(afterRead.notifications.find((n: any) => n.id === note.id).readAt).toBeTruthy();
  });

  await check("member can cancel RSVP and stored commitment respects default contact privacy", async () => {
    await member.goto(`${base}/issues/demo-shared-spaces-issue`);
    await member.getByTestId("link-issue-related-demo-workshop").click();
    await expect(member).toHaveURL(/events\/demo-workshop$/);
    await expect(member.getByTestId("checkbox-rsvp-consent")).not.toBeChecked();
    await member.getByTestId("button-rsvp").click();
    await expect(member.getByText(/Your RSVP is saved|You are on the waitlist/)).toBeVisible();
    let ws = await workspace(member);
    let commitment = ws.commitments.find((c: any) => c.recordId === "demo-workshop" && c.kind === "event");
    expect(commitment).toBeTruthy();
    expect(commitment.consent).toBe(false);
    expect(["going", "waitlisted"]).toContain(commitment.status);
    let releaseCancel!: () => void;
    let resolveUpstream!: (value: { status: number; body: any }) => void;
    const upstream = new Promise<{ status: number; body: any }>((resolve) => { resolveUpstream = resolve; });
    const hold = new Promise<void>((resolve) => { releaseCancel = resolve; });
    await member.route("**/api/action", async (route: any) => {
      const payload = route.request().postDataJSON();
      if (payload?.action !== "cancel-rsvp" || payload?.id !== "demo-workshop") return route.continue();
      const response = await route.fetch();
      const raw = await response.body();
      const body = JSON.parse(raw.toString("utf8"));
      resolveUpstream({ status: response.status(), body });
      await hold;
      await route.fulfill({ status: response.status(), headers: response.headers(), body: raw });
    });
    const cancelResponse = member.waitForResponse((response: any) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === "/api/action" &&
      response.request().postDataJSON()?.action === "cancel-rsvp",
    { timeout: 30000 });
    try {
      await member.getByTestId("button-cancel-rsvp").click();
      await expect(member.getByTestId("button-cancel-rsvp")).toBeDisabled();
      const actual = await upstream;
      evidence.rsvpCancelResponse = { status: actual.status, ok: actual.body?.ok === true, message: actual.body?.message || "" };
      expect(actual.status).toBe(200);
      expect(actual.body?.ok).toBe(true);
      releaseCancel();
      const delivered = await cancelResponse;
      expect(delivered.status()).toBe(200);
      expect((await delivered.json()).ok).toBe(true);
      await expect(member.getByText("RSVP cancelled. Availability has been updated.")).toBeVisible();
      await expect(member.getByTestId("button-rsvp")).toBeVisible();
      ws = await workspace(member);
      commitment = ws.commitments.find((c: any) => c.recordId === "demo-workshop" && c.kind === "event");
      expect(commitment).toBeTruthy();
      expect(["cancelled", "event_cancelled"]).toContain(commitment.status);
      await member.unroute("**/api/action");
      await member.reload();
      await expect(member.getByTestId("button-rsvp")).toBeVisible();
      ws = await workspace(member);
      commitment = ws.commitments.find((c: any) => c.recordId === "demo-workshop" && c.kind === "event");
      expect(commitment).toBeTruthy();
      expect(["cancelled", "event_cancelled"]).toContain(commitment.status);
    } catch (error) {
      releaseCancel();
      const actual = await upstream.catch(() => undefined);
      const errors = await member.locator('[role="alert"]').allTextContents().catch(() => []);
      evidence.rsvpCancelFailure = {
        response: actual ? { status: actual.status, ok: actual.body?.ok === true, message: actual.body?.message || "" } : "no action response observed",
        uiErrors: errors.map((text: string) => text.slice(0, 240)),
      };
      throw error;
    } finally {
      releaseCancel();
      await member.unroute("**/api/action").catch(() => {});
    }
    await shot(member, "improvement-event-rsvp-cancelled");
  });

  await check("real organizer MFA proof, organizer event-follow-up no-send control, linked records, invalid outcome refusal, and valid fixture notification", async () => {
    await query("UPDATE membership SET roles=ARRAY['organizer','member'] WHERE user_id=$1", [memberId]);
    await member.goto(`${base}/account/security`);
    await member.locator("#mfa-pw").fill(accounts[0].password);
    await member.getByTestId("button-enable-2fa").click();
    const secret = await member.getByTestId("text-totp-secret").textContent();
    expect(secret).toBeTruthy();
    await member.locator("#v-code").fill(totp(secret!));
    await member.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(member.getByText("Two-factor authentication is now on.")).toBeVisible();
    await expect(member.getByText("Two-factor is on and verified for this session.")).toBeVisible();
    evidence.roleCoverage.push("isolated organizer after native MFA proof");
    // Only a public fixture account receives a temporary organizer role. MFA state is established by the native auth flow above.
    const issueResponse = await apiRecord(member, "issue", {
      title: `Temporary review issue ${run}`,
      body: `DEMONSTRATION: isolated validation fixture; no local reporting or real outcome is claimed.`,
      status: "published",
      data: {
        explainedAt: new Date().toISOString(),
        status: "Demonstration — validation only",
        sourceLinks: [],
        openQuestions: ["Can the update be tied to its public source record?"],
        organizers: [memberId],
      },
    });
    expect(issueResponse.status()).toBe(201);
    tempIssueId = (await issueResponse.json()).id;
    const eventResponse = await apiRecord(member, "event", {
      title: `DEMONSTRATION: temporary organizer record ${run}`,
      body: "DEMONSTRATION: organizer-record relationship fixture; no gathering or attendance is represented.",
      status: "published",
      data: {
        startsAt: new Date(Date.now() - 1800000).toISOString(),
        endsAt: new Date(Date.now() - 1200000).toISOString(),
        timezone: "UTC",
        venue: "No real venue",
        accessibility: "Validation fixture only",
        capacity: 2,
        organizers: [memberId],
        issueId: tempIssueId,
      },
    });
    expect(eventResponse.status()).toBe(201);
    tempEventId = (await eventResponse.json()).id;
    const prepared = await action(member, "prepare-event-followup", tempEventId, {
      subject: `DEMONSTRATION follow-up draft ${run}`,
      body: "DEMONSTRATION only. Verify organizer controls without sending or queueing any messages.",
    }, "event");
    expect(prepared.response.status()).toBe(200);
    expect(prepared.body.ok).toBe(true);
    expect(prepared.body.data.delivery).toBe("not_queued");
    expect(prepared.body.data.drafts.length).toBeGreaterThan(0);
    tempFollowupId = prepared.body.data.drafts[0].id;
    const canceledFollowup = await action(member, "cancel-event-followup", tempEventId, { followupId: tempFollowupId }, "event");
    expect(canceledFollowup.response.status()).toBe(200);
    expect(canceledFollowup.body.ok).toBe(true);
    expect(canceledFollowup.body.data.delivery).toBe("not_queued");
    const invalid = await apiRecord(member, "issue-update", {
      title: `Invalid outcome must be refused ${run}`,
      body: "DEMONSTRATION: this outcome intentionally has no supporting source.",
      status: "published",
      parent: tempIssueId,
      data: { updateType: "outcome", occurredAt: new Date().toISOString(), sourceRecordIds: [], evidenceLinks: [], remainingWork: [] },
    });
    expect(invalid.status()).toBe(400);
    const savedIssue = await (await member.request.get(`${base}/api/records/issue/${tempIssueId}`)).json();
    const followed = await action(second, "follow", tempIssueId, { enabled: true }, "issue");
    expect(followed.response.status()).toBe(200);
    const valid = await apiRecord(member, "issue-update", {
      title: `Demonstration outcome validation ${run}`,
      body: "DEMONSTRATION: schema and relationship validation only. This is not a real-world outcome, event recap, or attendance claim.",
      status: "published",
      parent: tempIssueId,
      data: { updateType: "outcome", occurredAt: new Date().toISOString(), sourceRecordIds: [tempEventId], evidenceLinks: [], eventId: tempEventId, remainingWork: ["No real-world outcome is asserted."] },
    });
    expect(valid.status()).toBe(201);
    tempUpdateId = (await valid.json()).id;
    const hub = await (await member.request.get(`${base}/api/issues/${tempIssueId}/hub`)).json();
    expect(hub.issue.id).toBe(tempIssueId);
    expect(hub.related.some((r: any) => r.id === tempEventId && r.data.issueId === tempIssueId)).toBe(true);
    expect(hub.updates.some((u: any) => u.id === tempUpdateId && u.data.issueId === tempIssueId && u.data.sourceRecordIds.includes(tempEventId) && u.data.eventId === tempEventId)).toBe(true);
    const notice = (await workspace(second)).notifications.find((n: any) => n.recordId === tempUpdateId && n.type === "issues" && !n.readAt);
    expect(notice).toBeTruthy();
    expect(savedIssue.id).toBe(tempIssueId);
  });

  await check("notification mark-read, follow removal, server-draft cleanup after successful post, and empty/not-found states", async () => {
    const ws = await workspace(second);
    const issueNote = ws.notifications.find((n: any) => n.recordId === tempUpdateId && !n.readAt);
    expect(issueNote).toBeTruthy();
    const marked = await action(second, "read-notification", issueNote.id);
    expect(marked.response.status()).toBe(200);
    expect((await workspace(second)).notifications.find((n: any) => n.id === issueNote.id).readAt).toBeTruthy();
    await member.goto(`${base}/news/demo-shared-spaces#discussion`);
    const postResponsePromise = member.waitForResponse((response: any) =>
      response.request().method() === "POST" && new URL(response.url()).pathname === "/api/records/comment",
    { timeout: 30000 });
    await member.getByTestId("button-post-comment").click();
    const postResponse = await postResponsePromise;
    expect(postResponse.status()).toBe(201);
    const posted = await postResponse.json();
    expect(posted.parent).toBe("demo-shared-spaces");
    await expect(member.getByTestId("input-comment")).toHaveValue("");
    await expect.poll(async () => (await workspace(member)).drafts.some((d: any) => d.key === "comment:demo-shared-spaces")).toBe(false);
    expect((await workspace(member)).drafts.some((d: any) => d.key === "comment:demo-shared-spaces")).toBe(false);
    const unFollow = await action(member, "follow", "demo-shared-spaces-issue", { enabled: false }, "issue");
    expect(unFollow.response.status()).toBe(200);
    expect((await workspace(member)).followed.some((r: any) => r.id === "demo-shared-spaces-issue")).toBe(false);
    await member.goto(`${base}/issues/not-a-real-issue-${run}`);
    await expect(member.getByRole("heading", { name: "Issue not found", exact: true })).toBeVisible();
    await member.goto(`${base}/issues`);
    await expect(member.getByRole("main")).toBeVisible();
    const missing = await member.request.get(`${base}/api/issues/not-a-real-issue-${run}/hub`);
    expect(missing.status()).toBe(404);
  });
} catch (error: any) {
  evidence.failure = String(error?.message || error).slice(0, 1000);
  evidence.failureContext = evidence.currentJourneyStep || "unknown step";
  evidence.checks.push({ name: "journey stopped at first meaningful failure", status: "failed", message: evidence.failure });
} finally {
  // Remove only records and accounts created by this isolated run. Cancel the fixture RSVP before account deletion.
  try {
    if (memberId) {
      for (const eventId of ["demo-workshop", tempEventId].filter(Boolean)) {
        let active = await query("SELECT id FROM commitments WHERE user_id=$1 AND record_id=$2 AND status IN('going','waitlisted')", [memberId, eventId]);
        for (let attempt = 0; active.length && attempt < 2; attempt++) {
          await action(member, "cancel-rsvp", eventId, {}, "event");
          active = await query("SELECT id FROM commitments WHERE user_id=$1 AND record_id=$2 AND status IN('going','waitlisted')", [memberId, eventId]);
        }
        if (active.length) throw new Error("A fixture RSVP remained active after cancellation retries.");
      }
    }
    const createdIds = [tempUpdateId, tempEventId, tempIssueId, tempCommentId].filter(Boolean);
    if (createdIds.length) await query("DELETE FROM content WHERE id=ANY($1::text[])", [createdIds]);
    for (const userId of [memberId, secondId].filter(Boolean)) {
      await query("DELETE FROM content WHERE author_id=$1", [userId]);
      await query("DELETE FROM audit WHERE actor=$1", [userId]);
      await query('DELETE FROM "user" WHERE id=$1', [userId]);
    }
  } catch {
    evidence.cleanup = "Cleanup encountered an error; inspect only this run's randomly generated fixture records.";
  }
  try { evidence.sourceAtEnd = await sourceHash(); } catch { evidence.sourceAtEnd = "unavailable"; }
  evidence.finishedAt = new Date().toISOString();
  try { evidence.sourceFilesAtEnd = await fileHashMap(); } catch { evidence.sourceFilesAtEnd = {}; }
  await writeFile(resolve(out, "improvement-public-member-review.json"), JSON.stringify(evidence, null, 2));
  const report = [
    "# Public/member journey review",
    "",
    `- Started: ${evidence.startedAt}`,
    `- Finished: ${evidence.finishedAt}`,
    `- Source fingerprint at start/end: ${evidence.sourceAtStart} / ${evidence.sourceAtEnd}`,
    "- Target: proxied development URL selected from environment; intentionally not retained in the report.",
    `- Role/viewport/state: ${evidence.roleCoverage.join(", ")}; 390 × 900 mobile viewport.`,
    "- Browser exceptions: " + (evidence.browserExceptions.length ? evidence.browserExceptions.map((x: any) => x.message).join("; ") : "none observed"),
    "- Data boundary: generated accounts/records only; no external delivery, real attendance, or private account data in evidence.",
    "",
    "## Source fingerprints",
    ...files.map((file) => `- ${file}: ${evidence.sourceFilesAtStart[file]} (start), ${evidence.sourceFilesAtEnd?.[file] || "unavailable"} (end)`),
    "",
    "## Results",
    ...evidence.checks.map((c: any) => `- ${c.status.toUpperCase()}: ${c.name}${c.message ? ` — ${c.message}` : ""}`),
    "",
    "## Screenshots",
    ...(evidence.screenshots.length ? evidence.screenshots.map((s: string) => `- generated-artifacts/gauntlet/${s}.png`) : ["- None captured before the run stopped."]),
    "",
    "## Severity and bounded ratings",
    `- Highest observed severity: ${evidence.failure ? "Medium (review stopped at the first meaningful failure)." : "No blocking failure observed."}`,
    `- Journey clarity: ${evidence.failure ? "6" : "8"}/10 based on the completed state transitions.`,
    `- Recovery/confidence: ${evidence.failure ? "3" : "8"}/10 based on persistence and recovery observed.`,
    "",
    "## Reproduction / expected / observed",
    "- Reproduction: `cd artifacts/api-server && npx tsx tests/improvement-public-member.mts` against an already-running proxied development preview with BROWSER_BASE_URL or REPLIT_DEV_DOMAIN configured.",
    "- Expected: public story links to the issue; one canonical article discussion; guest draft survives sign-in-route Back; private member actions persist and restore; other-member contributions generate accurate notifications; RSVP state is persisted and cancellable; temporary organizer updates require MFA and public source evidence.",
    `- Observed: ${evidence.failure ? evidence.failure : "All assertions passed."}`,
    ...(evidence.rsvpCancelResponse ? [`- Confirmed cancellation response: HTTP ${evidence.rsvpCancelResponse.status}; ok=${evidence.rsvpCancelResponse.ok}; ${evidence.rsvpCancelResponse.message}`] : []),
    ...(evidence.rsvpCancelFailure ? [`- RSVP failure detail: ${JSON.stringify(evidence.rsvpCancelFailure)}`] : []),
    ...(evidence.failureContext ? [`- Failure context: ${evidence.failureContext}`] : []),
    "- Source disclosure: the sample issue has no sourceLinks; the UI renders no sources section rather than fabricating a citation.",
    "- Evidence includes direct browser assertions and real workspace/backend observations. Temporary outcome text explicitly disclaims any real-world outcome or attendance.",
    "",
  ].join("\n");
  await writeFile(resolve(root, "improvement-public-member-review.md"), report);
  await writeFile(resolve(out, "improvement-public-member-review.md"), report);
  await Promise.all([memberCtx.close(), secondCtx.close(), guestCtx.close()]);
  await browser.close();
  await pool.end();
  if (evidence.failure || evidence.browserExceptions.length || evidence.cleanup) process.exitCode = 1;
}
