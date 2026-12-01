import { S3Client,PutObjectCommand,GetObjectCommand,HeadObjectCommand,DeleteObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createHmac,timingSafeEqual } from "node:crypto";
import { mkdir,writeFile,readFile,unlink } from "node:fs/promises";
import { resolve } from "node:path";
import sharp from "sharp";
import { Router,type IRouter } from "express";
import { query,assert,uid,throttle,transaction } from "./database";
import { requireActor,actor,type Actor } from "./auth";
import { root,origin,privateDirectory } from "./config";
import {mediaAccessible,queueMediaDeletion} from "./media-access";
import {readable} from "./content";

const supported=new Set(["image/png","image/jpeg","image/webp"]);
const signingKey=()=>process.env.BETTER_AUTH_SECRET||process.env.SESSION_SECRET!;
const sign=(data:string)=>createHmac("sha256",signingKey()).update(data).digest("hex");
const mediaDir=()=>resolve(root,process.env.MEDIA_DIR||".local/private/media");
const s3=()=>new S3Client({region:process.env.S3_REGION||"us-east-1",endpoint:process.env.S3_ENDPOINT,forcePathStyle:process.env.S3_FORCE_PATH_STYLE==="true"});
export async function uploadUrl(who:Actor|null,value:any) {
  requireActor(who);assert(process.env.S3_BUCKET||process.env.MEDIA_DIR,503,"Persistent media storage is not configured.");
  assert(who.status==="active",403,"Restricted accounts cannot upload media.");await throttle(`upload:${who.id}`,15,3600);
  assert(supported.has(value.contentType),400,"Upload a PNG, JPEG or WebP image. Executable and SVG uploads are not allowed.");
  assert(Number.isInteger(value.size)&&value.size>0&&value.size<=5*1024*1024,400,"Images must be between 1 byte and 5 MB.");
  assert(typeof value.alt==="string"&&value.alt.trim().length>0&&value.alt.length<=500,400,"Alternative text is required.");
  const id=uid();const key=`uploads/${id}`;
  await query("INSERT INTO media(id,owner_id,storage_key,content_type,size,alt) VALUES($1,$2,$3,$4,$5,$6)",[id,who.id,key,value.contentType,value.size,value.alt]);
  const expires=Date.now()+600000;const token=`${id}.${expires}.${sign(`${id}.${expires}`)}`;
  const uploadURL=process.env.S3_BUCKET?await getSignedUrl(s3(),new PutObjectCommand({Bucket:process.env.S3_BUCKET,Key:key,ContentType:value.contentType,ContentLength:value.size}),{expiresIn:600,signableHeaders:new Set(["content-length"])}):`${origin}/api/media-upload/${token}`;
  return {ok:true,message:"Upload authorization created. The image stays private until you explicitly share it in published content, public profile or branding.",data:{uploadURL,objectPath:id}};
}
async function bytes(row:any):Promise<Buffer>{
  if(process.env.S3_BUCKET){
    const head=await s3().send(new HeadObjectCommand({Bucket:process.env.S3_BUCKET,Key:row.storage_key}));
    assert(head.ContentLength&&head.ContentLength<=5*1024*1024,413,"Image exceeds the safe size limit.");
    const out=await s3().send(new GetObjectCommand({Bucket:process.env.S3_BUCKET,Key:row.storage_key}));
    const chunks:Buffer[]=[];let size=0;for await(const chunk of out.Body as any){size+=chunk.length;assert(size<=5*1024*1024,413,"Image exceeds the safe size limit.");chunks.push(Buffer.from(chunk));}
    return Buffer.concat(chunks);
  }
  return readFile(resolve(mediaDir(),row.storage_key.startsWith("validated/")?row.storage_key.split("/")[1]:row.id));
}
/** Trusted operator backup only; never exposed as an HTTP read bypass. */
export async function backupMediaBytes(row:any){return bytes(row);}
/** Restore is restricted by the CLI to a blank database and trusted bundle. */
export async function restoreMediaBytes(row:any,data:Buffer){
  assert(/^[a-zA-Z0-9-]+$/.test(row.id),400,"Invalid restored media identifier.");
  if(process.env.S3_BUCKET){
    assert(/^validated\/[a-zA-Z0-9._-]+$/.test(row.storage_key),400,"Restore requires a validated immutable object key.");
    await s3().send(new PutObjectCommand({Bucket:process.env.S3_BUCKET,Key:row.storage_key,Body:data,ContentType:row.content_type,IfNoneMatch:"*"}));
  }else{
    const filename=row.storage_key.startsWith("validated/")?row.storage_key.split("/")[1]:row.id;
    assert(/^[a-zA-Z0-9._-]+$/.test(filename),400,"Invalid restored media key.");
    await mkdir(mediaDir(),{recursive:true});await writeFile(resolve(mediaDir(),filename),data,{flag:"wx",mode:0o600});
  }
}
export async function confirmUpload(who:Actor|null,value:any){
  requireActor(who);const [row]=await query("SELECT * FROM media WHERE id=$1 AND owner_id=$2",[value.objectPath,who.id]);assert(row,404,"Upload not found.");
  if(row.status==="ready")return {ok:true,message:"Image already validated.",url:`/api/media/${row.id}`,data:{objectPath:row.id}};
  assert(row.status==="pending",409,"This upload was rejected. Start a new upload.");
  const data=await bytes(row);assert(data.length===row.size&&data.length<=5*1024*1024,400,"Uploaded file size does not match the declared size.");
  try{
    const meta=await sharp(data,{limitInputPixels:25000000}).metadata().catch(()=>{assert(false,400,"Uploaded bytes are not a supported image.");return null as never;});const expected:Record<string,string>={png:"image/png",jpeg:"image/jpeg",webp:"image/webp"};
    assert(expected[meta.format||""]===row.content_type&&meta.width&&meta.height&&meta.width<=10000&&meta.height<=10000,400,"Unsupported image contents or dimensions.");
    const cleaned=await sharp(data,{limitInputPixels:25000000}).rotate().toBuffer();
    const outputId=uid();const outputKey=`validated/${outputId}`;
    if(process.env.S3_BUCKET)await s3().send(new PutObjectCommand({Bucket:process.env.S3_BUCKET,Key:outputKey,Body:cleaned,ContentType:row.content_type}));else await writeFile(resolve(mediaDir(),outputId),cleaned);
    await transaction(async client=>{
      const updated=await query("UPDATE media SET status='ready',storage_key=$2 WHERE id=$1 AND status='pending' RETURNING id",[row.id,outputKey],client);
      await queueMediaDeletion(updated.length?row.storage_key:outputKey,updated.length?`staging:${row.id}`:`redundant:${outputId}`,client,updated.length?660:0);
    });
    return {ok:true,message:"Image validated and saved.",url:`/api/media/${row.id}`,data:{objectPath:row.id}};
  }catch(error){await query("UPDATE media SET status='rejected' WHERE id=$1 AND status='pending'",[row.id]);throw error;}
}
export async function deleteStoredImage(key:string){
  assert(/^(uploads|validated)\/[a-f0-9-]{36}$/.test(key),400,"Invalid stored image key.");
  if(process.env.S3_BUCKET)await s3().send(new DeleteObjectCommand({Bucket:process.env.S3_BUCKET,Key:key}));
  else try{await unlink(resolve(mediaDir(),key.split("/")[1]));}catch(error:any){if(error.code!=="ENOENT")throw error;}
}
export const mediaRouter:IRouter=Router();
mediaRouter.put("/media-upload/:token",async(req,res)=>{
  const [id,expires,mac]=String(req.params.token).split(".");
  assert(id&&expires&&mac&&Date.now()<Number(expires),403,"Upload authorization expired.");
  const expected=sign(`${id}.${expires}`);assert(mac.length===expected.length&&timingSafeEqual(Buffer.from(mac),Buffer.from(expected)),403,"Invalid upload authorization.");
  const [row]=await query("SELECT * FROM media WHERE id=$1 AND status='pending'",[id]);assert(row,404,"Upload not found.");
  assert(req.headers["content-type"]===row.content_type,400,"Upload content type does not match.");
  const chunks:Buffer[]=[];let size=0;for await(const chunk of req){size+=chunk.length;assert(size<=5*1024*1024&&size<=row.size,413,"Image is too large.");chunks.push(chunk);}
  assert(size===row.size,400,"Incomplete image upload.");await mkdir(mediaDir(),{recursive:true});await writeFile(resolve(mediaDir(),id),Buffer.concat(chunks));res.status(204).end();
});
mediaRouter.get("/media/:id",async(req,res)=>{
  const [row]=await query("SELECT * FROM media WHERE id=$1 AND status='ready'",[String(req.params.id)]);assert(row,404,"Image not found.");
  assert(await mediaAccessible(await actor(req),row.id,readable),404,"Image not found.");
  res.set({"Content-Type":row.content_type,"X-Content-Type-Options":"nosniff","Cache-Control":"private, no-store"}).send(await bytes(row));
});
mediaRouter.get("/brand",async(_req,res)=>{
  try{const data=await readFile(resolve(privateDirectory,"brand.svg"));res.type("image/svg+xml").set("Cache-Control","public,max-age=3600").send(data);}catch{res.status(404).end();}
});
