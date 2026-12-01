import { Router,type IRouter } from "express";
import { readFile } from "node:fs/promises";
import {existsSync} from "node:fs";
import { resolve } from "node:path";
import { query,assert } from "./database";
import { record,readable,serialize } from "./content";
import { site } from "./routes";
import { root,origin } from "./config";
import { actor,requireActor } from "./auth";
import { exportAccount } from "./actions";
import { hash } from "./mail";
import sharp from "sharp";
import {moduleEnabled} from "./modules";

export const escape=(s:any)=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
export const publicRouter:IRouter=Router();
publicRouter.get("/public-meta/:id",async(req,res)=>{
  const row=await record(String(req.params.id));assert(["article","topic","initiative","event","issue"].includes(row.kind)&&readable(null,row),404,"Public content not found.");
  const cfg=await site(); const path=({article:"news",topic:"community",initiative:"initiatives",event:"events",issue:"issues"} as Record<string,string>)[row.kind];
  res.json({title:`${row.title} — ${cfg.name}`,description:row.data.excerpt||row.body.slice(0,180),url:`${cfg.canonicalUrl.replace(/\/$/,"")}/${path}/${row.id}`,image:`${cfg.canonicalUrl.replace(/\/$/,"")}/api/share/${row.id}.png`,html:`<article><h1>${escape(row.title)}</h1><p>${escape(row.author_name)}</p>${row.body.split("\n\n").map((p:string)=>`<p>${escape(p)}</p>`).join("")}</article>`});
});
publicRouter.get("/feed",async(_req,res)=>{
  const cfg=await site();const rows=await query("SELECT * FROM content WHERE kind='article' AND status='published' ORDER BY created_at DESC LIMIT 50");
  res.type("application/rss+xml").send(`<?xml version="1.0"?><rss version="2.0"><channel><title>${escape(cfg.name)}</title><link>${escape(cfg.canonicalUrl)}</link><description>${escape(cfg.tagline)}</description>${rows.map(r=>`<item><title>${escape(r.title)}</title><link>${escape(`${cfg.canonicalUrl}/news/${r.id}`)}</link><guid>${escape(`${cfg.canonicalUrl}/news/${r.id}`)}</guid><description>${escape(r.data.excerpt||r.body.slice(0,500))}</description><pubDate>${new Date(r.created_at).toUTCString()}</pubDate></item>`).join("")}</channel></rss>`);
});
publicRouter.get("/sitemap",async(_req,res)=>{
  const cfg=await site();const candidates=await query("SELECT id,kind,updated_at FROM content WHERE kind IN('article','topic','initiative','event','issue') AND status='published' LIMIT 10000");
  const rows=candidates.filter(r=>moduleEnabled(r.kind,cfg.modules));
  const path:Record<string,string>={article:"news",topic:"community",initiative:"initiatives",event:"events",issue:"issues"};
  const destinations=["","news",...(cfg.modules.community?["community"]:[]),...(cfg.modules.organizing?["initiatives","events"]:[]),...(cfg.modules.issues?["issues"]:[])];
  res.type("application/xml").send(`<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${destinations.map(p=>`<url><loc>${escape(`${cfg.canonicalUrl}/${p}`)}</loc></url>`).join("")}${rows.map(r=>`<url><loc>${escape(`${cfg.canonicalUrl}/${path[r.kind]}/${r.id}`)}</loc><lastmod>${new Date(r.updated_at).toISOString()}</lastmod></url>`).join("")}</urlset>`);
});
publicRouter.get("/share/:file",async(req,res)=>{
  const png=String(req.params.file).endsWith(".png");const id=String(req.params.file).replace(/\.(svg|png)$/,"");const row=await record(id);assert(readable(null,row)&&["article","topic","initiative","event","issue"].includes(row.kind),404,"Public content not found.");
  const cfg=await site();const words=row.title.match(/.{1,35}(?:\s|$)/g)||[row.title.slice(0,35)];
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#07162e"/><rect x="60" y="65" width="80" height="8" fill="${escape(cfg.primary)}"/><text x="60" y="140" fill="white" font-family="sans-serif" font-size="34">${escape(cfg.name)}</text>${words.slice(0,4).map((w:string,i:number)=>`<text x="60" y="${240+i*70}" fill="white" font-family="Georgia,serif" font-size="54">${escape(w.trim())}</text>`).join("")}<text x="60" y="575" fill="#92d7ec" font-family="sans-serif" font-size="24">${escape(cfg.tagline)}</text></svg>`;
  res.type(png?"image/png":"image/svg+xml").set("Content-Disposition",`inline; filename="share-${id}.${png?"png":"svg"}"`).send(png?await sharp(Buffer.from(svg)).png().toBuffer():svg);
});
const ical=(s:string)=>String(s||"").replace(/\\/g,"\\\\").replace(/\n/g,"\\n").replace(/,/g,"\\,").replace(/;/g,"\\;").replace(/\r/g,"");
const stamp=(d:string)=>new Date(d).toISOString().replace(/[-:]/g,"").replace(/\.\d{3}/,"");
publicRouter.get("/events/:id/calendar",async(req,res)=>{
  const raw=await record(String(req.params.id));assert(raw.kind==="event"&&readable(null,raw)&&raw.data.startsAt,404,"Event unavailable.");
  const r=await serialize(raw,await actor(req));
  const lines=["BEGIN:VCALENDAR","VERSION:2.0","PRODID:-//FutureSpeak.AI//Community calendar//EN","BEGIN:VEVENT",`UID:${r.id}@futurespeak.local`,`DTSTAMP:${stamp(new Date().toISOString())}`,`DTSTART:${stamp(r.data.startsAt)}`,...(r.data.endsAt?[`DTEND:${stamp(r.data.endsAt)}`]:[]),`SUMMARY:${ical(r.title)}`,`DESCRIPTION:${ical(`${r.body}\nTimezone: ${r.data.timezone}\nAccessibility: ${r.data.accessibility||"Contact organizer"}`)}`,`LOCATION:${ical(r.data.venue||r.data.onlineUrl)}`,`STATUS:${r.status==="cancelled"?"CANCELLED":"CONFIRMED"}`,"END:VEVENT","END:VCALENDAR"];
  res.type("text/calendar").attachment(`event-${r.id}.ics`).send(lines.join("\r\n"));
});
publicRouter.get("/account/export",async(req,res)=>{const who=await actor(req);requireActor(who);res.set("Cache-Control","no-store").attachment("account-export.json").json(await exportAccount(who));});
publicRouter.get("/source/license",async(_req,res)=>{res.type("text/plain").send(await readFile(resolve(root,"LICENSE"),"utf8"));});
publicRouter.get("/source/download",async(_req,res)=>{
  const archive=process.env.SOURCE_ARCHIVE||resolve(root,"generated-artifacts/futurespeak-source.tar.gz");
  assert(archive.endsWith(".tar.gz")&&existsSync(archive),503,"Corresponding source download is not configured. The operator must supply the complete source archive or repository link.");
  res.type("application/gzip").download(archive,"futurespeak-source.tar.gz");
});
publicRouter.get("/newsletter/confirm",async(req,res)=>{
  res.redirect(303,`/newsletter/confirm?token=${encodeURIComponent(String(req.query.token||"").slice(0,500))}`);
});
