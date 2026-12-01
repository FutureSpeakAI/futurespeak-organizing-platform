import { betterAuth } from "better-auth";
import { twoFactor } from "better-auth/plugins";
import { fromNodeHeaders } from "better-auth/node";
import { createAuthMiddleware } from "better-auth/api";
import type { Request } from "express";
import { pool, query, assert, uid } from "./database";
import { origin, providerNames } from "./config";
import { queueMail } from "./mail";

const socialProviders: any = {};
for (const provider of providerNames()) socialProviders[provider] = {
  clientId: process.env[`${provider.toUpperCase()}_CLIENT_ID`]!,
  clientSecret: process.env[`${provider.toUpperCase()}_CLIENT_SECRET`]!,
  ...(provider === "microsoft" ? { tenantId: process.env.MICROSOFT_TENANT_ID || "common" } : {}),
  ...(provider === "apple" ? { appBundleIdentifier: process.env.APPLE_APP_BUNDLE_IDENTIFIER } : {}),
};
const secret = process.env.BETTER_AUTH_SECRET || process.env.SESSION_SECRET;
if (!secret || secret.length < 32 || /^replace-/i.test(secret)) throw new Error("A high-entropy authentication secret of at least 32 characters is required. Example placeholders are not accepted.");
export const auth = betterAuth({
  appName: "FutureSpeak.AI",
  baseURL: origin,
  basePath: "/api/auth",
  secret,
  database: pool,
  trustedOrigins: [origin],
  emailAndPassword: {
    enabled: true, minPasswordLength: 12, maxPasswordLength: 128,
    requireEmailVerification: process.env.REQUIRE_EMAIL_VERIFICATION === "true",
    sendResetPassword: async ({ user, url }) => { await queueMail(user.email,"Reset your password",`Open this link to reset your password: ${url}`,"password-reset"); },
  },
  emailVerification: {
    sendOnSignUp: !!process.env.SMTP_URL,
    sendVerificationEmail: async ({ user, url }) => { await queueMail(user.email,"Verify your email",`Verify your email address: ${url}`,"verification"); },
  },
  account: { encryptOAuthTokens:true,accountLinking: { enabled: true,disableImplicitLinking:true,allowDifferentEmails:false,trustedProviders:[],allowUnlinkingAll:false } },
  logger:{disabled:true},
  user: { deleteUser: { enabled: false } },
  session: { expiresIn: 60 * 60 * 24 * 7, updateAge: 60 * 60, cookieCache: { enabled: false } },
  socialProviders,
  databaseHooks:{
    account:{create:{after:async account=>{
      if(["google","apple","microsoft"].includes(account.providerId)){
        // This hook runs only after the authentication library's successful
        // state-checked provider exchange/link, not after saving configuration.
        const {providerObservation}=await import("./operations");
        await providerObservation(`${account.providerId} sign-in`,"verified",account.accountId);
      }
    }}},
  },
  plugins: [twoFactor({ issuer: "FutureSpeak.AI" })],
  hooks: {
    after:createAuthMiddleware(async ctx=>{
      if(ctx.path==="/two-factor/disable"&&ctx.context.returned&&!(ctx.context.returned instanceof Error)){
        const who=ctx.context.session?.user.id;
        if(who)await query('DELETE FROM mfa_sessions WHERE session_id IN(SELECT id FROM "session" WHERE "userId"=$1)',[who]);
        return;
      }
      if(!["/two-factor/verify-totp","/two-factor/verify-backup-code"].includes(ctx.path))return;
      const returned=ctx.context.returned as any;
      if(!returned || returned instanceof Error || !returned.token)return;
      const proof=ctx.context.newSession || ctx.context.session;
      if(proof?.session?.id)await query("INSERT INTO mfa_sessions(session_id) VALUES($1) ON CONFLICT DO NOTHING",[proof.session.id]);
    }),
  },
  rateLimit: { enabled: true, window: 60, max: 30, storage: "database" },
});
export type Actor = { id: string; name: string; email: string; emailVerified: boolean; twoFactorEnabled: boolean; mfaVerified:boolean; roles: string[]; profile: any; preferences: any; createdAt: Date; status: string };
export async function actor(req: Request): Promise<Actor | null> {
  const session = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
  if (!session) return null;
  await query("INSERT INTO membership(user_id) VALUES($1) ON CONFLICT DO NOTHING",[session.user.id]);
  const [member] = await query("SELECT m.*, u.\"twoFactorEnabled\",u.\"emailVerified\",u.name,u.email FROM membership m JOIN \"user\" u ON u.id=m.user_id WHERE m.user_id=$1",[session.user.id]);
  if (!member) return null;
  const status=member.status==="timeout"&&member.restricted_until&&new Date(member.restricted_until)<=new Date()?"active":member.status;
  const [proof]=await query("SELECT session_id FROM mfa_sessions WHERE session_id=$1",[session.session.id]);
  return { id: session.user.id, name: member.name, email: member.email, emailVerified: member.emailVerified, twoFactorEnabled: !!member.twoFactorEnabled,mfaVerified:!!proof, roles: member.roles, profile: {...member.profile,restriction:{status,reason:member.reason||"",until:member.restricted_until}}, preferences: member.preferences, createdAt: member.created_at, status };
}
export function requireActor(who: Actor | null): asserts who is Actor { assert(who,401,"Sign in to continue."); }
export function hasRole(who: Actor | null, ...roles: string[]) { return !!who && who.status==="active" && who.roles.some(r => roles.includes(r)); }
export function privileged(who: Actor | null, ...roles: string[]): asserts who is Actor {
  requireActor(who);
  assert(hasRole(who,...roles),403,"You do not have permission for this action.");
  assert(who.twoFactorEnabled,403,"Enable and verify two-factor authentication in Account security before privileged operations.");
  assert(who.mfaVerified,403,"Verify an authenticator code in Account security for this session before privileged operations.");
}
export async function award(userId: string, event: string, evidence: string, by: string | null,client?:import("pg").PoolClient):Promise<void> {
  if(!client){const {transaction}=await import("./database");return transaction(c=>award(userId,event,evidence,by,c));}
  const id = uid();
  const rows = await query("INSERT INTO achievement_events(id,user_id,event,evidence,actor) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING id",[id,userId,event,evidence,by],client);
  const eventId=rows[0]?.id||(await query("SELECT id FROM achievement_events WHERE user_id=$1 AND event=$2 AND evidence=$3",[userId,event,evidence],client))[0]?.id;
  if(!eventId)return;
  const rules = await query("SELECT id FROM content WHERE kind='achievement-rule' AND status='enabled' AND data->>'event'=$1",[event],client);
  for (const rule of rules) await query("INSERT INTO achievements(id,user_id,rule_id,event_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",[uid(),userId,rule.id,eventId],client);
}
