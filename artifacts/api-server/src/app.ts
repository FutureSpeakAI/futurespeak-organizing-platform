import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger,safeRequestPath } from "./lib/logger";
import { toNodeHandler } from "better-auth/node";
import { auth,actor,requireActor,privileged } from "./platform/auth";
import { platformRouter } from "./platform/routes";
import { publicRouter } from "./platform/public";
import { mediaRouter } from "./platform/media";
import { paymentWebhook } from "./platform/payments";
import { origin } from "./platform/config";
import { root } from "./platform/config";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";
import { escape } from "./platform/public";
import { HttpError, throttle,assert } from "./platform/database";
import { ZodError } from "zod";
import type { Request, Response, NextFunction } from "express";

const app: Express = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.disable("etag");

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: safeRequestPath(req.url),
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors({origin,credentials:true}));
app.use("/api",(_req,res,next)=>{res.set("Cache-Control","no-store");next();});
app.use((_req,res,next)=>{res.set({"X-Content-Type-Options":"nosniff","Referrer-Policy":"strict-origin-when-cross-origin","Permissions-Policy":"camera=(), microphone=(), geolocation=()"});next();});
app.post("/api/stripe/webhook",express.raw({type:"application/json",limit:"1mb"}),paymentWebhook);
app.use(async(req,res,next)=>{
  try{
    if(!["GET","HEAD","OPTIONS"].includes(req.method)){
      const requestOrigin=req.get("origin");
      if(requestOrigin&&requestOrigin!==origin){res.status(403).json({error:"Cross-origin request rejected."});return;}
      await throttle(`request:${req.ip||"unknown"}`,180,60);
    }
    next();
  }catch(error){next(error);}
});
app.use("/api/auth", async(req,res,next)=>{
  try{
  let nativePath:string;
  try{nativePath=decodeURIComponent(req.path).replace(/\/+/g,"/").replace(/\/+$/,"").toLowerCase();}
  catch{res.status(400).json({message:"Invalid authentication path."});return;}
  if(nativePath==="/request-password-reset"&&!process.env.SMTP_URL){res.status(503).json({message:"Account recovery email is not configured. Contact the installation operator; no reset message was sent."});return;}
  if(["/two-factor/enable","/two-factor/disable","/two-factor/get-totp-uri","/two-factor/generate-backup-codes"].includes(nativePath)){
    const who=await actor(req);requireActor(who);assert(who.status==="active",403,"This account is restricted.");
    if(who.twoFactorEnabled)assert(who.mfaVerified,403,"Verify an authenticator or recovery code in this session before changing MFA or viewing recovery material.");
  }
  if(["/link-social","/unlink-account"].includes(nativePath)){
    const who=await actor(req);requireActor(who);assert(who.status==="active",403,"This account is restricted.");
    const staff=["owner","administrator","editor","moderator","organizer"];
    if(who.roles.some(role=>staff.includes(role)))privileged(who,...staff);
  }
  next();
  }catch(error){next(error);}
});
app.all("/api/auth/{*splat}",toNodeHandler(auth));
app.use("/api",mediaRouter);
app.use(express.json({limit:"1mb"}));
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);
app.use("/api", platformRouter);
app.use("/api", publicRouter);
if(process.env.NODE_ENV==="production"){
  const publicDirectory=resolve(root,"artifacts/futurespeak/dist/public");
  app.use(express.static(publicDirectory,{index:false}));
  app.get("/{*splat}",async(req,res,next)=>{
    if(req.path.startsWith("/api/")){res.status(404).json({error:"Endpoint not found."});return;}
    try{
      let html=await readFile(resolve(publicDirectory,"index.html"),"utf8");
      const {site}=await import("./platform/routes");const cfg=await site();
      html=html.replace("<title>FutureSpeak.AI</title>",`<title>${escape(cfg.name)}</title>`).replaceAll('content="FutureSpeak.AI"',`content="${escape(cfg.name)}"`);
      const match=req.path.match(/^\/(?:news|community|initiatives|events|issues)\/([a-zA-Z0-9_-]+)/);
      if(match){
        const {record,readable}=await import("./platform/content");
        let row:Awaited<ReturnType<typeof record>>|undefined;
        try{row=await record(match[1]);}catch(error){if(!(error instanceof HttpError&&error.status===404))throw error;}
        if(!row||!readable(null,row)){
          // Keep the correct HTTP status and disclose no private title/body,
          // while retaining the usable application and a no-JS recovery link.
          html=html.replace(/<title>.*?<\/title>/s,`<title>Content not found — ${escape(cfg.name)}</title>`)
            .replace("</head>",'<meta name="robots" content="noindex,nofollow"/></head>')
            .replace('<div id="root"></div>','<div id="root"></div><noscript><main id="main-content"><h1>Content not found</h1><p>This content is unavailable or no longer public.</p><a href="/">Return home</a></main></noscript>');
          res.status(404).set("Cache-Control","no-store").set("X-Robots-Tag","noindex").type("html").send(html);return;
        }
        const title=escape(`${row.title} — ${cfg.name}`);const url=escape(`${cfg.canonicalUrl.replace(/\/$/,"")}${req.path}`);
        html=html.replace(/<title>.*?<\/title>/s,`<title>${title}</title>`).replace(/<meta (?:name="(?:description|twitter:title|twitter:description)"|property="og:(?:title|description)") content="[^"]*" \/>/g,"").replace("</head>",`<meta name="description" content="${escape(row.data.excerpt||row.body.slice(0,180))}"/><link rel="canonical" href="${url}"/><meta property="og:title" content="${title}"/><meta property="og:description" content="${escape(row.data.excerpt||row.body.slice(0,180))}"/><meta property="og:url" content="${url}"/><meta property="og:image" content="${escape(`${cfg.canonicalUrl}/api/share/${row.id}.png`)}"/><meta name="twitter:title" content="${title}"/><meta name="twitter:description" content="${escape(row.data.excerpt||row.body.slice(0,180))}"/></head>`).replace('<div id="root"></div>',`<div id="root"></div><noscript><article><h1>${escape(row.title)}</h1>${row.body.split("\n\n").map((p:string)=>`<p>${escape(p)}</p>`).join("")}</article></noscript>`);
      }
      res.type("html").send(html);
    }catch(error){next(error);}
  });
}
app.use((err:any,req:Request,res:Response,_next:NextFunction)=>{
  const status=err instanceof HttpError?err.status:err instanceof ZodError?400:err.status===413?413:500;
  if(status===500)req.log.error({name:err.name,code:err.code},"Request failed");
  res.status(status).json({error:status===500?"Unable to complete this request. Please retry; your unsaved input has not been discarded.":err instanceof ZodError?err.issues.map((i:any)=>`${i.path.join(".")}: ${i.message}`).join("; "):err.message});
});

export default app;
