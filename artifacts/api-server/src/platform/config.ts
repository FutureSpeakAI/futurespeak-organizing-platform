import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

function projectRoot() {
  let current=import.meta.dirname;
  while(!existsSync(resolve(current,"pnpm-workspace.yaml")) && current!==resolve(current,"..")) current=resolve(current,"..");
  return current;
}
export const root = process.env.PROJECT_ROOT || projectRoot();
export const origin = process.env.APP_URL || (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : "http://localhost:3000");
export const privateDirectory = process.env.PRIVATE_CONFIG_DIR || resolve(root, ".local/private");
export const ownerSetupEnabled=()=>!!process.env.OWNER_SETUP_SECRET&&process.env.OWNER_SETUP_SECRET.length>=32&&!/^replace-/i.test(process.env.OWNER_SETUP_SECRET);
export function privateConfig(): Record<string, any> {
  const file = resolve(privateDirectory, "installation.json");
  if (!existsSync(file)) return {};
  return JSON.parse(readFileSync(file, "utf8"));
}
export function socialConfigured(platform:string){
  const required:Record<string,string[]>={
    BLUESKY:["BLUESKY_TOKEN","BLUESKY_PDS","BLUESKY_DID"],MASTODON:["MASTODON_TOKEN","MASTODON_URL"],
    FACEBOOK:["FACEBOOK_TOKEN","FACEBOOK_PAGE_ID","META_API_VERSION"],INSTAGRAM:["INSTAGRAM_TOKEN","INSTAGRAM_ACCOUNT_ID","META_API_VERSION"],
    LINKEDIN:["LINKEDIN_TOKEN","LINKEDIN_AUTHOR_URN","LINKEDIN_API_VERSION"],X:["X_TOKEN"]
  };
  return (required[platform.toUpperCase()]||[]).length>0&&(required[platform.toUpperCase()]||[]).every(key=>!!process.env[key]);
}
export const defaults = {
  name: "FutureSpeak.AI",
  tagline: "Read. Discuss. Organize.",
  timezone: "UTC",
  primary: "#183de0",
  accent: "#06b6d4",
  logo: "",
  canonicalUrl: origin,
  sourceUrl: process.env.SOURCE_URL || "",
  supportPayee:process.env.SUPPORT_PAYEE||"",
  supportWording:process.env.SUPPORT_WORDING||"Support this community",
  contactEmail: "",
  policyText: "Respect people. Support claims with sources. Protect private information. No harassment, threats, spam, or discrimination. Reports receive human review and may be appealed.",
  categories: ["News and Accountability", "Community Questions", "Ideas and Solutions", "Organizing and Action Reports", "Introductions and Site Help"],
};
export function providerNames() {
  return ["google", "apple", "microsoft"].filter(p => process.env[`${p.toUpperCase()}_CLIENT_ID`] && process.env[`${p.toUpperCase()}_CLIENT_SECRET`]);
}
export function integrations() {
  const enabled = (name: string, ready: boolean, detail: string) => ({ name, status: ready ? "configured_unverified" : "needs_setup", detail });
  return [
    enabled("Email", !!process.env.SMTP_URL, process.env.SMTP_URL ? "SMTP configured; delivery must be verified. External delivery is disabled unless ALLOW_EXTERNAL_DELIVERY=true." : "Configure SMTP_URL and MAIL_FROM. No messages have been sent."),
    enabled("Stripe", !!process.env.STRIPE_SECRET_KEY && !!process.env.STRIPE_WEBHOOK_SECRET, "Hosted test Checkout and signed webhooks. Configure test keys; live mode requires explicit owner approval."),
    enabled("Media storage", !!process.env.S3_BUCKET || !!process.env.MEDIA_DIR, "Configure S3-compatible object storage, or an explicit persistent MEDIA_DIR volume. Uploads are validated before publication."),
    ...["Bluesky", "Mastodon", "Facebook", "Instagram", "LinkedIn", "X"].map(name => enabled(name, socialConfigured(name), "Provider credentials, endpoint/account identifiers, supported API version where applicable, permissions and potentially app review/API fees required. Publishing disabled unless ALLOW_EXTERNAL_DELIVERY=true.")),
    ...["google", "apple", "microsoft"].map(name => enabled(`${name} sign-in`, providerNames().includes(name), "Configure client ID/secret and callback URL. No automatic email-based account linking.")),
  ];
}
