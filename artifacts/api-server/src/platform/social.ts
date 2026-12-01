import { assert } from "./database";
import { origin } from "./config";

export class ProviderError extends Error {
  constructor(message:string,public retryable=false,public ambiguous=false,public status?:number){super(message);}
}
export type SocialPublicationSnapshot={id:string;kind:"social";title:string;body:string;data:Record<string,any>;created_at:string};
type Fetcher=typeof fetch;
const requireEnv=(name:string)=>{const value=process.env[name];assert(value,503,`${name} must be configured by the owner.`);return value;};
export async function publishSocial(row:any,jobId:string,fetcher:Fetcher=fetch,onTransport?:()=>void):Promise<string>{
  assert(process.env.ALLOW_EXTERNAL_DELIVERY==="true",503,"External publishing is disabled.");
  const platform=row.data.platform;const token=requireEnv(`${String(platform).toUpperCase()}_TOKEN`);
  const caption=row.data.caption||row.body;const text=caption+(row.data.recordId?`\n\n${origin}/news/${encodeURIComponent(row.data.recordId)}`:"");assert(text&&text.length<=5000,400,"A supported caption is required.");
  async function send(url:string,body:any,headers:Record<string,string>={}){
    let response:Response;
    try{onTransport?.();response=await fetcher(url,{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${token}`,...headers},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});}
    catch{throw new ProviderError("Provider response was not received. Verify the account manually before retrying to avoid duplicate publication.",false,true);}
    if(!response.ok)throw new ProviderError(`Provider rejected the request (HTTP ${response.status}). ${[401,403].includes(response.status)?"Authorization is required. Renew the account permissions or credentials.":"Check permissions, account status and API limits."}`,response.status===429,response.status>=500||response.status===409,response.status);
    let result:any={};try{result=await response.json();}catch{}
    return {response,result};
  }
  let id:string|undefined;
  assert(!row.data.image||platform==="Instagram",400,"This adapter publishes text only; an attached image cannot be silently dropped.");
  if(platform==="Bluesky"){
    assert(text.length<=300,400,"Bluesky captions must be 300 characters or fewer.");
    const pds=new URL(requireEnv("BLUESKY_PDS"));assert(pds.protocol==="https:",400,"Bluesky PDS must use HTTPS.");
    const {result}=await send(`${pds.origin}/xrpc/com.atproto.repo.createRecord`,{repo:requireEnv("BLUESKY_DID"),collection:"app.bsky.feed.post",rkey:jobId.replace(/-/g,""),record:{$type:"app.bsky.feed.post",text,createdAt:new Date(row.created_at).toISOString()}});
    id=result.uri;
  }else if(platform==="Mastodon"){
    const server=new URL(requireEnv("MASTODON_URL"));assert(server.protocol==="https:",400,"Mastodon instance must use HTTPS.");
    const {result}=await send(`${server.origin}/api/v1/statuses`,{status:text,visibility:"public"},{"Idempotency-Key":jobId});id=result.id;
  }else if(platform==="Facebook"){
    const version=requireEnv("META_API_VERSION");assert(/^v\d+\.\d+$/.test(version),503,"Configure a currently supported Meta API version.");const page=requireEnv("FACEBOOK_PAGE_ID");assert(/^[0-9]+$/.test(page),400,"A Facebook Page ID is required.");
    const {result}=await send(`https://graph.facebook.com/${version}/${page}/feed`,{message:text});id=result.id;
  }else if(platform==="Instagram"){
    const version=requireEnv("META_API_VERSION");assert(/^v\d+\.\d+$/.test(version),503,"Configure a currently supported Meta API version.");const account=requireEnv("INSTAGRAM_ACCOUNT_ID");assert(/^[0-9]+$/.test(account),400,"A professional Instagram account ID is required.");
    const image=new URL(row.data.image,origin);assert(image.protocol==="https:",400,"Instagram needs a publicly reachable HTTPS image.");
    const described=row.data.imageAlt?`${text}\n\nImage description: ${row.data.imageAlt}`:text;
    assert(described.length<=2200,400,"The caption and image description must fit Instagram's 2,200 character limit.");
    const {result:container}=await send(`https://graph.facebook.com/${version}/${account}/media`,{image_url:image.toString(),caption:described});
    assert(container.id,502,"Instagram did not return a media container.");
    const {result}=await send(`https://graph.facebook.com/${version}/${account}/media_publish`,{creation_id:container.id});id=result.id;
  }else if(platform==="LinkedIn"){
    const author=requireEnv("LINKEDIN_AUTHOR_URN");assert(/^urn:li:(person|organization):[a-zA-Z0-9_-]+$/.test(author),400,"Configure an authorized LinkedIn author URN.");
    const version=requireEnv("LINKEDIN_API_VERSION");assert(/^\d{6}$/.test(version),503,"Configure a currently supported LinkedIn API version.");
    const {response,result}=await send("https://api.linkedin.com/rest/posts",{author,commentary:text,visibility:"PUBLIC",distribution:{feedDistribution:"MAIN_FEED",targetEntities:[],thirdPartyDistributionChannels:[]},lifecycleState:"PUBLISHED",isReshareDisabledByAuthor:false},{"LinkedIn-Version":version,"X-Restli-Protocol-Version":"2.0.0"});id=response.headers.get("x-restli-id")||result.id;
  }else if(platform==="X"){
    assert(text.length<=280,400,"X captions must fit the connected account's supported limit (280 characters by default).");
    const {result}=await send("https://api.x.com/2/tweets",{text});id=result.data?.id;
  }else assert(false,400,"Unsupported publishing platform.");
  if(!id)throw new ProviderError("Provider did not return a published identifier. Verify the account manually before retrying.",false,true);
  return String(id);
}
