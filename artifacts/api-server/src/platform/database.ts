import { pool } from "@workspace/db";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";

export { pool };
export const uid = () => randomUUID();
export async function query(sql: string, params: any[] = [], client?: PoolClient): Promise<any[]> {
  return (await (client || pool).query(sql, params)).rows;
}
export async function transaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try { await client.query("BEGIN"); const value = await fn(client); await client.query("COMMIT"); return value; }
  catch (error) { await client.query("ROLLBACK"); throw error; }
  finally { client.release(); }
}
export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
export function assert(condition: any, status: number, message: string): asserts condition {
  if (!condition) throw new HttpError(status, message);
}
export async function audit(actor: string | null, action: string, target: string, detail: Record<string, any> = {}, client?: PoolClient) {
  await query("INSERT INTO audit(id,actor,action,target,detail) VALUES($1,$2,$3,$4,$5)", [uid(),actor,action,target,JSON.stringify(detail)],client);
}
export async function throttle(key: string, limit = 20, seconds = 60,client?:PoolClient) {
  const rows = await query(`INSERT INTO throttle(key,count,reset_at) VALUES($1,1,now()+make_interval(secs=>$2))
    ON CONFLICT(key) DO UPDATE SET count=CASE WHEN throttle.reset_at<now() THEN 1 ELSE throttle.count+1 END,
    reset_at=CASE WHEN throttle.reset_at<now() THEN now()+make_interval(secs=>$2) ELSE throttle.reset_at END RETURNING count`,[key,seconds],client);
  assert(rows[0].count <= limit,429,"Too many requests. Please wait before trying again.");
}
