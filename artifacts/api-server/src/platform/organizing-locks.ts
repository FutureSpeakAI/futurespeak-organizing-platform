import type {PoolClient} from "pg";
import {query} from "./database";
/** All related mutations acquire initiative → event → task → commitment locks.
 * Lock both old/new parents when editing associations; never acquire a parent
 * after a task lock. Cancellation uses the same order through saveRecord. */
export async function lockOrganizingParents(client:PoolClient,...data:any[]){
  const ids=[...new Set(data.flatMap(value=>[value?.initiativeId,value?.eventId]).filter(Boolean))];
  if(ids.length)await query("SELECT id FROM content WHERE id=ANY($1::text[]) ORDER BY CASE kind WHEN 'initiative' THEN 0 WHEN 'event' THEN 1 ELSE 2 END,id FOR UPDATE",[ids],client);
}
