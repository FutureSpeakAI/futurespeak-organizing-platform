import type {PoolClient} from "pg";
import type {Actor} from "./auth";
import {query,assert} from "./database";
import {origin,privateConfig} from "./config";
import {moduleEnabled} from "./modules";
type Visibility=(who:Actor|null,row:any)=>boolean;
export function referencedMedia(value:unknown){
  const text=JSON.stringify(value)||"";const ids=new Set<string>();
  for(const match of text.matchAll(/(?:https?:\/\/[^"\s<>()[\]\\]+)?\/api\/media\/([a-f0-9-]{36})(?![a-z0-9-])/gi)){
    try{if(new URL(match[0],origin).origin===new URL(origin).origin)ids.add(match[1]);}catch{}
  }
  return [...ids];
}
export async function mediaAccessible(who:Actor|null,id:string,canRead:Visibility,client?:PoolClient){
  const [image]=await query("SELECT owner_id FROM media WHERE id=$1 AND status='ready'",[id],client);if(!image)return false;
  if(who?.id===image.owner_id)return true;
  if(who?.status==="active"&&who.twoFactorEnabled&&who.mfaVerified&&who.roles.some(role=>["owner","administrator"].includes(role)))return true;
  const urls=[`/api/media/${id}`,`${origin}/api/media/${id}`];
  const [brand]=await query("SELECT id FROM installation WHERE data->>'logo'=ANY($1::text[])",[urls],client);
  if(brand||urls.includes(privateConfig().logo))return true;
  const [avatar]=await query("SELECT user_id FROM membership WHERE user_id=$1 AND profile->>'publicAvatar'='true' AND profile->>'avatar'=ANY($2::text[])",[image.owner_id,urls],client);
  if(avatar)return true;
  const records=await query(`SELECT c.*,r.is_current AS media_current,p.kind AS parent_kind,p.status AS parent_status,p.author_id AS parent_author_id,p.data AS parent_data,(SELECT data->'modules' FROM installation WHERE id=1) AS installation_modules
    FROM media_references r JOIN content c ON c.id=r.record_id LEFT JOIN content p ON p.id=c.parent WHERE r.media_id=$1`,[id],client);
  return records.some(row=>row.media_current?(canRead(who,row)||row.kind==="social"&&moduleEnabled(row.kind,row.installation_modules)&&["publishing","published"].includes(row.status)):!!who&&canRead(who,{...row,status:"draft"}));
}
export async function queueMediaDeletion(key:string,recordId:string,client?:PoolClient,delaySeconds=0){
  assert(/^(uploads|validated)\/[a-f0-9-]{36}$/.test(key),400,"Invalid stored image key.");
  await query("INSERT INTO jobs(id,type,record_id,payload,run_at) VALUES(gen_random_uuid()::text,'media-delete',$1,$2,now()+make_interval(secs=>$3)) ON CONFLICT(type,record_id) DO NOTHING",[recordId,JSON.stringify({storageKey:key}),delaySeconds],client);
}
export async function discardUnusedUploads(userId:string|null,client:PoolClient){
  const [settings]=await query("SELECT data FROM installation",[],client);const logos=referencedMedia([settings?.data?.logo,privateConfig().logo]);
  const unused=await query("DELETE FROM media m WHERE owner_id IS NOT DISTINCT FROM $1 AND NOT(id=ANY($2::text[])) AND NOT EXISTS(SELECT 1 FROM media_references r WHERE r.media_id=m.id) RETURNING id,storage_key",[userId,logos],client);
  for(const image of unused)await queueMediaDeletion(image.storage_key,`unused:${image.id}`,client);
}
export async function syncMediaReferences(who:Actor,recordId:string,body:string,data:any,canRead:Visibility,client:PoolClient){
  const ids=referencedMedia({body,data});assert(ids.length<=30,413,"Use at most 30 uploaded images in one item.");
  for(const id of ids)assert(await mediaAccessible(who,id,canRead,client),403,"An uploaded image is private or unavailable. Use an image you own or one already shared with you.");
  await query("UPDATE media_references SET is_current=false WHERE record_id=$1",[recordId],client);
  for(const id of ids)await query("INSERT INTO media_references(media_id,record_id,is_current) VALUES($1,$2,true) ON CONFLICT(media_id,record_id) DO UPDATE SET is_current=true",[id,recordId],client);
}
