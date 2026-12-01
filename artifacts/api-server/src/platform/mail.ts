import { createHash, randomBytes } from "node:crypto";
import nodemailer from "nodemailer";
import { query, uid, assert } from "./database";
import type {PoolClient} from "pg";

export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export async function queueMail(to: string, subject: string, text: string, purpose: string, recordId?: string,client?:PoolClient,metadata:Record<string,any>={}) {
  assert(process.env.SMTP_URL,503,"Email delivery is not configured. No message was sent. Contact the site owner.");
  const id = uid();
  const [job]=await query("INSERT INTO jobs(id,type,record_id,payload,status) VALUES($1,'mail',$2,$3,$4) ON CONFLICT(type,record_id) DO UPDATE SET record_id=jobs.record_id RETURNING id",[id,recordId || id,JSON.stringify({to,subject,text,purpose,...metadata}),process.env.ALLOW_EXTERNAL_DELIVERY==="true" ? "queued" : "local_preview"],client);
  return job.id as string;
}
export async function deliverMail(payload: any,onTransport?:()=>void) {
  assert(process.env.ALLOW_EXTERNAL_DELIVERY==="true",503,"External delivery is disabled. Message remains a local preview.");
  assert(process.env.SMTP_URL && process.env.MAIL_FROM,503,"SMTP and sender address are required.");
  const transport = nodemailer.createTransport(process.env.SMTP_URL);
  onTransport?.();
  const result = await transport.sendMail({ from: process.env.MAIL_FROM,to:payload.to,subject:payload.subject,text:payload.text });
  assert(result.accepted?.length,502,"Mail provider did not accept the message.");
  return String(result.messageId);
}
export function newToken() { const token = randomBytes(32).toString("base64url"); return { token, tokenHash: hash(token) }; }
