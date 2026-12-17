import express from "express";
import helmet from "helmet";
import cors from "cors";
import { randomUUID, randomBytes } from "node:crypto";
import { mkdir, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { JsonStore } from "./store.js";
import { createSeedState, DEMO_USERS, attachDemoSubscriptions } from "./seed.js";
import { hashPassword, verifyPassword, sha256, createSessionToken, readCookie, setSessionCookie, clearSessionCookie } from "./security.js";
import { activeSubscription, effectivePlan, canPlayContent, issuePlaybackToken, verifyPlaybackToken, deviceLimitReached, rankRecommendations, safeInteger } from "./domain.js";
import { aiConfigured, askCentralAI } from "./ai.js";
import { processAssetWithEngine } from "./media-engine.js";
import { createIntegrationsRouter, restoreIntegrationEnvironment } from "./integrations.js";

const app=express();
const PORT=Number(process.env.PORT||8001);
const DATA_DIR=path.resolve(process.env.DATA_DIR||"./var");
const MEDIA_DIR=path.join(DATA_DIR,"media");
const SESSION_SECRET=String(process.env.SESSION_SECRET||"development-session-secret-change-this-32chars");
const PLAYBACK_SECRET=String(process.env.PLAYBACK_SIGNING_SECRET||"development-playback-secret-change-this-32chars");
const SESSION_TTL_HOURS=Number(process.env.SESSION_TTL_HOURS||168);
const PLAYBACK_TTL_SECONDS=Number(process.env.PLAYBACK_TOKEN_TTL_SECONDS||600);
const MAX_UPLOAD_MB=Number(process.env.MAX_UPLOAD_MB||50);
const secureCookies=process.env.NODE_ENV==="production";
const store=new JsonStore(DATA_DIR);
const loginAttempts=new Map();
let workerBusy=false;

if(process.env.NODE_ENV==="production" && (SESSION_SECRET.length<32 || PLAYBACK_SECRET.length<32)) {
  throw new Error("Set SESSION_SECRET and PLAYBACK_SIGNING_SECRET to independent random values of at least 32 characters.");
}

app.disable("x-powered-by");
app.set("trust proxy",1);
app.use(helmet({crossOriginResourcePolicy:{policy:"cross-origin"}}));
const allowedOrigins=String(process.env.WEB_ORIGIN||"http://localhost:3000").split(",").map(x=>x.trim()).filter(Boolean);
app.use(cors({origin(origin,callback){if(!origin||allowedOrigins.includes(origin))return callback(null,true);return callback(new Error("Origin is not allowed."));},credentials:true,methods:["GET","POST","PUT","PATCH","DELETE","OPTIONS"],allowedHeaders:["Content-Type","X-CSRF-Token","Idempotency-Key"]}));
app.use(express.json({limit:"1mb"}));

function fail(res,status,error,details){
  return res.status(status).json({error, ...(details?{details}:{}), requestId:res.locals.requestId});
}
app.use((req,res,next)=>{res.locals.requestId=randomUUID();res.setHeader("X-Request-Id",res.locals.requestId);next();});
app.use((req,res,next)=>{
  const started=Date.now();
  res.on("finish",()=>console.log(JSON.stringify({level:"info",event:"http_request",requestId:res.locals.requestId,method:req.method,path:req.path,status:res.statusCode,durationMs:Date.now()-started})));
  next();
});

async function currentAuth(req){
  if(req.auth)return req.auth;
  const token=readCookie(req.headers.cookie);
  if(!token)return null;
  const digest=sha256(token);
  const snapshot=await store.read();
  const session=snapshot.sessions.find(item=>item.tokenHash===digest&&item.status==="active"&&Date.parse(item.expiresAt)>Date.now());
  if(!session)return null;
  const user=snapshot.users.find(item=>item.id===session.userId&&item.isActive);
  if(!user)return null;
  req.auth={user,session};
  return req.auth;
}
function requireAuth(req,res,next){
  currentAuth(req).then(auth=>{
    if(!auth)return fail(res,401,"AUTHENTICATION_REQUIRED");
    next();
  }).catch(next);
}
function requireRole(...roles){
  return async(req,res,next)=>{
    try{
      const auth=await currentAuth(req);
      if(!auth)return fail(res,401,"AUTHENTICATION_REQUIRED");
      if(!roles.includes(auth.user.role))return fail(res,403,"ROLE_NOT_ALLOWED");
      next();
    }catch(error){next(error);}
  };
}
function requireCsrf(req,res,next){
  currentAuth(req).then(auth=>{
    const supplied=req.get("X-CSRF-Token")||"";
    if(!auth || !supplied || supplied!==auth.session.csrfToken)return fail(res,403,"CSRF_TOKEN_INVALID");
    next();
  }).catch(next);
}

app.use("/api/v1/admin/integrations",createIntegrationsRouter({store,requireAuth,requireRole,requireCsrf,audit}));
function publicUser(user){return {id:user.id,email:user.email,name:user.name,role:user.role};}
function audit(state,actorId,action,entityId,details={}){
  state.auditEvents.unshift({id:randomUUID(),actorId,action,entityId,details,createdAt:new Date().toISOString()});
  state.auditEvents=state.auditEvents.slice(0,1000);
}
function getContent(state,id){return state.contents.find(item=>item.id===id);}
function getAsset(state,id){return state.assets.find(item=>item.id===id);}
function validText(value,min=1,max=500){return typeof value==="string"&&value.trim().length>=min&&value.trim().length<=max;}
function contentView(content,asset){
  return {...content,asset:asset?{id:asset.id,status:asset.status,contentType:asset.contentType,durationSec:asset.durationSec,processingMode:asset.processingMode,thumbnailUrl:asset.thumbnailUrl}:null};
}
function checkUserSubscription(state,userId){
  const sub=activeSubscription(state,userId);
  return sub?{...sub,plan:state.plans.find(plan=>plan.id===sub.planId)}:{status:"free",plan:state.plans.find(plan=>plan.id==="free")};
}
function issueForSession(playbackSession,assetId){
  return issuePlaybackToken({sub:playbackSession.userId,sid:playbackSession.id,aid:assetId},PLAYBACK_SECRET,PLAYBACK_TTL_SECONDS);
}
function pathForStoredMedia(asset){
  if(!asset.filePath)return null;
  const resolved=path.resolve(asset.filePath);
  return resolved.startsWith(MEDIA_DIR+path.sep)?resolved:null;
}
function safeExternalMediaUrl(value){
  try{
    const url=new URL(value);
    return url.protocol==="https:" && ["interactive-examples.mdn.mozilla.net","storage.googleapis.com"].includes(url.hostname);
  }catch{return false;}
}

app.get("/api/v1/system/status",(req,res)=>res.json({
  aiGatewayConfigured:aiConfigured(),
  mediaEngineConfigured:Boolean(process.env.MEDIA_ENGINE_URL&&process.env.MEDIA_ENGINE_TOKEN),
  storageMode:"file-backed-json",
  productionReady:false
}));
app.get("/healthz",(req,res)=>res.json({status:"ok",service:"streamsphere-api"}));
app.get("/ready",async(req,res,next)=>{try{await store.read();res.json({status:"ready",storage:"file-backed-json",aiGatewayConfigured:aiConfigured()});}catch(error){next(error);}});

app.post("/api/v1/auth/login",async(req,res,next)=>{
  try{
    const email=String(req.body?.email||"").trim().toLowerCase();
    const password=String(req.body?.password||"");
    if(!validText(email,3,254)||password.length<8||password.length>200)return fail(res,422,"INVALID_CREDENTIALS_FORMAT");
    const ip=req.ip||"unknown",attempts=(loginAttempts.get(ip)||[]).filter(at=>Date.now()-at<600000);
    if(attempts.length>=10){loginAttempts.set(ip,attempts);return fail(res,429,"TOO_MANY_LOGIN_ATTEMPTS");}
    const snapshot=await store.read();
    const user=snapshot.users.find(item=>item.email===email&&item.isActive);
    const valid=user?await verifyPassword(password,user.passwordHash):false;
    if(!valid){attempts.push(Date.now());loginAttempts.set(ip,attempts);return fail(res,401,"INVALID_EMAIL_OR_PASSWORD");}
    loginAttempts.delete(ip);
    const token=createSessionToken(),csrfToken=randomBytes(24).toString("base64url");
    const ttl=Math.max(1,SESSION_TTL_HOURS)*3600;
    const session={id:randomUUID(),userId:user.id,tokenHash:sha256(token),csrfToken,status:"active",createdAt:new Date().toISOString(),expiresAt:new Date(Date.now()+ttl*1000).toISOString()};
    await store.update(state=>{state.sessions=state.sessions.filter(item=>item.userId!==user.id||Date.parse(item.expiresAt)>Date.now());state.sessions.push(session);audit(state,user.id,"auth.login",session.id);});
    setSessionCookie(res,token,ttl,secureCookies);
    res.json({user:publicUser(user),csrfToken,expiresAt:session.expiresAt});
  }catch(error){next(error);}
});
app.get("/api/v1/auth/session",requireAuth,async(req,res,next)=>{
  try{const auth=await currentAuth(req);res.json({user:publicUser(auth.user),csrfToken:auth.session.csrfToken,subscription:checkUserSubscription(await store.read(),auth.user.id)});}catch(error){next(error);}
});
app.post("/api/v1/auth/logout",requireAuth,requireCsrf,async(req,res,next)=>{
  try{
    const auth=await currentAuth(req);
    await store.update(state=>{state.sessions=state.sessions.filter(item=>item.id!==auth.session.id);state.playbackSessions=state.playbackSessions.map(item=>item.userId===auth.user.id?{...item,status:"revoked"}:item);audit(state,auth.user.id,"auth.logout",auth.session.id);});
    clearSessionCookie(res,secureCookies);res.json({ok:true});
  }catch(error){next(error);}
});

app.get("/api/v1/catalog",async(req,res,next)=>{
  try{
    const state=await store.read();
    const query=String(req.query.q||"").trim().toLowerCase();
    const category=String(req.query.category||"all");
    const page=Math.max(1,Number(req.query.page)||1),limit=Math.min(30,Math.max(1,Number(req.query.limit)||12));
    let items=state.contents.filter(item=>item.status==="published");
    if(category!=="all")items=items.filter(item=>item.category.toLowerCase()===category.toLowerCase());
    if(query)items=items.filter(item=>(item.title+" "+item.description+" "+item.category+" "+item.tags.join(" ")).toLowerCase().includes(query));
    items.sort((a,b)=>Number(b.featured)-Number(a.featured)||b.year-a.year);
    const total=items.length;
    items=items.slice((page-1)*limit,page*limit).map(item=>contentView(item,getAsset(state,item.assetId)));
    res.json({items,total,page,limit,categories:[...new Set(state.contents.filter(x=>x.status==="published").map(x=>x.category))]});
  }catch(error){next(error);}
});
app.get("/api/v1/catalog/:contentId",async(req,res,next)=>{
  try{const state=await store.read();const content=getContent(state,req.params.contentId);if(!content||content.status!=="published")return fail(res,404,"CONTENT_NOT_FOUND");res.json(contentView(content,getAsset(state,content.assetId)));}catch(error){next(error);}
});

app.get("/api/v1/admin/content",requireAuth,requireRole("content_editor","media_operations","administrator"),async(req,res,next)=>{
  try{
    const state=await store.read();
    res.json({items:state.contents.map(item=>contentView(item,getAsset(state,item.assetId)))});
  }catch(error){next(error);}
});
app.post("/api/v1/admin/content",requireAuth,requireRole("content_editor","administrator"),requireCsrf,async(req,res,next)=>{
  try{
    const body=req.body||{};
    if(!validText(body.title,2,160)||!validText(body.category,2,60)||!validText(body.synopsis,10,1500))return fail(res,422,"INVALID_CONTENT_METADATA");
    const item={id:"cnt-"+randomUUID(),title:body.title.trim(),slug:String(body.title).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,100),description:String(body.description||"").slice(0,600),synopsis:body.synopsis.trim(),category:body.category.trim(),tags:Array.isArray(body.tags)?body.tags.map(x=>String(x).slice(0,40)).slice(0,12):[],year:Number(body.year)||new Date().getFullYear(),durationSec:0,maturity:["G","PG","PG-13","R"].includes(body.maturity)?body.maturity:"G",tier:["free","standard","premium"].includes(body.tier)?body.tier:"free",status:"draft",featured:false,createdAt:new Date().toISOString(),assetId:null};
    const created=await store.update(state=>{state.contents.unshift(item);audit(state,req.auth.user.id,"content.created",item.id);return item;});
    res.status(201).json(created);
  }catch(error){next(error);}
});
app.patch("/api/v1/admin/content/:contentId",requireAuth,requireRole("content_editor","administrator"),requireCsrf,async(req,res,next)=>{
  try{
    const allowed=["title","description","synopsis","category","tags","tier","maturity","featured"];
    const updated=await store.update(state=>{
      const item=getContent(state,req.params.contentId);if(!item)return null;
      for(const key of allowed){
        if(!(key in (req.body||{})))continue;
        const value=req.body[key];
        if(key==="title"||key==="category"||key==="synopsis"){if(!validText(value,2,key==="synopsis"?1500:160))throw Object.assign(new Error("INVALID_"+key.toUpperCase()),{status:422});item[key]=value.trim();}
        else if(key==="tags"){if(!Array.isArray(value)||value.length>12)throw Object.assign(new Error("INVALID_TAGS"),{status:422});item.tags=value.map(x=>String(x).slice(0,40));}
        else if(key==="tier"){if(!["free","standard","premium"].includes(value))throw Object.assign(new Error("INVALID_TIER"),{status:422});item.tier=value;}
        else if(key==="maturity"){if(!["G","PG","PG-13","R"].includes(value))throw Object.assign(new Error("INVALID_MATURITY"),{status:422});item.maturity=value;}
        else if(key==="featured")item.featured=Boolean(value);
        else item[key]=String(value||"").slice(0,600);
      }
      audit(state,req.auth.user.id,"content.updated",item.id);return item;
    });
    if(!updated)return fail(res,404,"CONTENT_NOT_FOUND");
    res.json(updated);
  }catch(error){next(error);}
});
app.post("/api/v1/admin/content/:contentId/publish",requireAuth,requireRole("content_editor","administrator"),requireCsrf,async(req,res,next)=>{
  try{
    const updated=await store.update(state=>{
      const item=getContent(state,req.params.contentId);if(!item)return null;
      const asset=getAsset(state,item.assetId);
      if(!asset||asset.status!=="ready")throw Object.assign(new Error("CONTENT_ASSET_NOT_READY"),{status:409});
      item.status="published";item.publishedAt=new Date().toISOString();audit(state,req.auth.user.id,"content.published",item.id);return item;
    });
    if(!updated)return fail(res,404,"CONTENT_NOT_FOUND");
    res.json(updated);
  }catch(error){next(error);}
});

app.get("/api/v1/admin/assets",requireAuth,requireRole("media_operations","administrator"),async(req,res,next)=>{
  try{const state=await store.read();res.json({items:state.assets.map(asset=>({...asset,filePath:undefined,sourceUrl:asset.sourceUrl? "[configured test source]":null}))});}catch(error){next(error);}
});
app.post("/api/v1/admin/assets",requireAuth,requireRole("media_operations","administrator"),requireCsrf,async(req,res,next)=>{
  try{
    const body=req.body||{};
    if(!validText(body.contentId,1,100)||!validText(body.fileName,3,180)||!["video/mp4","video/webm"].includes(body.contentType))return fail(res,422,"INVALID_ASSET_METADATA");
    const created=await store.update(state=>{
      const content=getContent(state,body.contentId);if(!content)return null;
      const asset={id:"asset-"+randomUUID(),contentId:content.id,fileName:path.basename(body.fileName),contentType:body.contentType,sizeBytes:0,status:"awaiting_upload",sourceUrl:null,storageKey:null,filePath:null,provider:"local-file-adapter",processingMode:"pending",durationSec:0,thumbnailUrl:null,createdAt:new Date().toISOString()};
      state.assets.unshift(asset);content.assetId=asset.id;content.status="draft";audit(state,req.auth.user.id,"asset.created",asset.id);return asset;
    });
    if(!created)return fail(res,404,"CONTENT_NOT_FOUND");
    res.status(201).json(created);
  }catch(error){next(error);}
});
app.put("/api/v1/admin/assets/:assetId/upload",requireAuth,requireRole("media_operations","administrator"),requireCsrf,express.raw({type:["video/mp4","video/webm"],limit:String(MAX_UPLOAD_MB)+"mb"}),async(req,res,next)=>{
  try{
    if(!Buffer.isBuffer(req.body)||req.body.length===0)return fail(res,422,"EMPTY_OR_UNSUPPORTED_UPLOAD");
    const mime=req.get("Content-Type")||"";
    const extension=mime==="video/webm"?"webm":"mp4";
    const asset=await store.read().then(state=>getAsset(state,req.params.assetId));
    if(!asset)return fail(res,404,"ASSET_NOT_FOUND");
    if(asset.contentType!==mime)return fail(res,415,"CONTENT_TYPE_DOES_NOT_MATCH_ASSET");
    await mkdir(MEDIA_DIR,{recursive:true});
    const filePath=path.join(MEDIA_DIR,asset.id+"."+extension);
    await writeFile(filePath,req.body,{mode:0o600,flag:"wx"}).catch(async error=>{
      if(error.code!=="EEXIST")throw error;
      await writeFile(filePath,req.body,{mode:0o600});
    });
    const updated=await store.update(state=>{
      const item=getAsset(state,req.params.assetId);if(!item)return null;
      item.filePath=filePath;item.sizeBytes=req.body.length;item.status="uploaded";item.storageKey=path.basename(filePath);item.uploadedAt=new Date().toISOString();item.processingMode="awaiting-engine";
      audit(state,req.auth.user.id,"asset.uploaded",item.id,{sizeBytes:item.sizeBytes});return item;
    });
    res.status(200).json({asset:updated,upload:{stored:true,bytes:req.body.length,storage:"local-file-adapter"}});
  }catch(error){next(error);}
});
app.post("/api/v1/admin/assets/:assetId/process",requireAuth,requireRole("media_operations","administrator"),requireCsrf,async(req,res,next)=>{
  try{
    const key=String(req.get("Idempotency-Key")||("process-"+req.params.assetId)).slice(0,160);
    const result=await store.update(state=>{
      const asset=getAsset(state,req.params.assetId);if(!asset)return {notFound:true};
      if(!asset.filePath||asset.status!=="uploaded")return {conflict:true};
      const existing=state.jobs.find(job=>job.idempotencyKey===key);
      if(existing)return {job:existing,duplicate:true};
      const job={id:"job-"+randomUUID(),assetId:asset.id,type:"transcode",status:"pending",attempts:0,maxAttempts:3,idempotencyKey:key,nextAttemptAt:new Date().toISOString(),createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),result:null,lastError:null};
      state.jobs.unshift(job);asset.status="queued";audit(state,req.auth.user.id,"media.job.enqueued",job.id);return {job,duplicate:false};
    });
    if(result.notFound)return fail(res,404,"ASSET_NOT_FOUND");
    if(result.conflict)return fail(res,409,"ASSET_MUST_BE_UPLOADED_BEFORE_PROCESSING");
    res.status(result.duplicate?200:202).json(result);
  }catch(error){next(error);}
});
app.get("/api/v1/admin/jobs",requireAuth,requireRole("media_operations","administrator"),async(req,res,next)=>{
  try{const state=await store.read();res.json({items:state.jobs.map(job=>({...job,assetName:getAsset(state,job.assetId)?.fileName||"Unknown"}))});}catch(error){next(error);}
});
app.post("/api/v1/admin/jobs/:jobId/retry",requireAuth,requireRole("media_operations","administrator"),requireCsrf,async(req,res,next)=>{
  try{
    const updated=await store.update(state=>{
      const job=state.jobs.find(item=>item.id===req.params.jobId);if(!job)return null;
      if(!["failed","completed"].includes(job.status))throw Object.assign(new Error("JOB_NOT_RETRYABLE"),{status:409});
      const asset=getAsset(state,job.assetId);if(!asset||!asset.filePath)throw Object.assign(new Error("ASSET_FILE_NOT_FOUND"),{status:409});
      job.status="pending";job.attempts=0;job.lastError=null;job.result=null;job.nextAttemptAt=new Date().toISOString();job.updatedAt=new Date().toISOString();
      asset.status="queued";audit(state,req.auth.user.id,"media.job.retried",job.id);return job;
    });
    if(!updated)return fail(res,404,"JOB_NOT_FOUND");
    res.status(202).json(updated);
  }catch(error){next(error);}
});

app.get("/api/v1/subscription/plans",async(req,res)=>res.json({items:(await store.read()).plans}));
app.get("/api/v1/subscription/me",requireAuth,async(req,res,next)=>{
  try{const state=await store.read();res.json(checkUserSubscription(state,req.auth.user.id));}catch(error){next(error);}
});
app.post("/api/v1/subscription/checkout",requireAuth,requireCsrf,async(req,res,next)=>{
  try{
    const result=await store.update(state=>{
      const plan=state.plans.find(item=>item.id===req.body?.planId);if(!plan)return {invalid:true};
      const now=Date.now();const expires=new Date(now+30*86400000).toISOString();
      state.subscriptions=state.subscriptions.map(item=>item.userId===req.auth.user.id&&item.status==="active"?{...item,status:"replaced"}:item);
      const subscription={id:"sub-"+randomUUID(),userId:req.auth.user.id,planId:plan.id,status:plan.id==="free"?"active":"active",startedAt:new Date(now).toISOString(),expiresAt:expires,provider:"sandbox",externalReference:"DEMO-"+randomUUID().slice(0,8)};
      state.subscriptions.push(subscription);audit(state,req.auth.user.id,"subscription.sandbox_started",subscription.id,{planId:plan.id});return {subscription,plan};
    });
    if(result.invalid)return fail(res,404,"PLAN_NOT_FOUND");
    res.json({...result,sandbox:true,message:"Sandbox subscription updated. No payment was taken."});
  }catch(error){next(error);}
});
app.post("/api/v1/subscription/cancel",requireAuth,requireCsrf,async(req,res,next)=>{
  try{
    const updated=await store.update(state=>{
      const sub=activeSubscription(state,req.auth.user.id);if(!sub)return null;
      sub.status="cancelled";sub.cancelledAt=new Date().toISOString();audit(state,req.auth.user.id,"subscription.cancelled",sub.id);return sub;
    });
    if(!updated)return fail(res,404,"ACTIVE_SUBSCRIPTION_NOT_FOUND");
    res.json(updated);
  }catch(error){next(error);}
});
app.post("/api/v1/support/subscriptions/:subscriptionId/expire",requireAuth,requireRole("subscription_support","administrator"),requireCsrf,async(req,res,next)=>{
  try{
    const updated=await store.update(state=>{
      const sub=state.subscriptions.find(item=>item.id===req.params.subscriptionId);if(!sub)return null;
      sub.status="expired";sub.expiresAt=new Date(Date.now()-1000).toISOString();audit(state,req.auth.user.id,"subscription.support_expired",sub.id);return sub;
    });
    if(!updated)return fail(res,404,"SUBSCRIPTION_NOT_FOUND");
    res.json(updated);
  }catch(error){next(error);}
});

app.get("/api/v1/playlists",requireAuth,async(req,res,next)=>{
  try{const state=await store.read();res.json({items:state.playlists.filter(item=>item.userId===req.auth.user.id)});}catch(error){next(error);}
});
app.post("/api/v1/playlists",requireAuth,requireCsrf,async(req,res,next)=>{
  try{
    if(!validText(req.body?.name,2,80))return fail(res,422,"INVALID_PLAYLIST_NAME");
    const list=await store.update(state=>{
      const playlist={id:"pl-"+randomUUID(),userId:req.auth.user.id,name:req.body.name.trim(),contentIds:[],createdAt:new Date().toISOString()};
      state.playlists.unshift(playlist);audit(state,req.auth.user.id,"playlist.created",playlist.id);return playlist;
    });
    res.status(201).json(list);
  }catch(error){next(error);}
});
app.post("/api/v1/playlists/:playlistId/items",requireAuth,requireCsrf,async(req,res,next)=>{
  try{
    const updated=await store.update(state=>{
      const playlist=state.playlists.find(item=>item.id===req.params.playlistId&&item.userId===req.auth.user.id);
      if(!playlist)return {notFound:true};
      const content=getContent(state,req.body?.contentId);
      if(!content||content.status!=="published")return {badContent:true};
      if(!playlist.contentIds.includes(content.id))playlist.contentIds.push(content.id);
      return playlist;
    });
    if(updated.notFound)return fail(res,404,"PLAYLIST_NOT_FOUND");
    if(updated.badContent)return fail(res,404,"CONTENT_NOT_FOUND");
    res.json(updated);
  }catch(error){next(error);}
});
app.delete("/api/v1/playlists/:playlistId/items/:contentId",requireAuth,requireCsrf,async(req,res,next)=>{
  try{
    const updated=await store.update(state=>{
      const playlist=state.playlists.find(item=>item.id===req.params.playlistId&&item.userId===req.auth.user.id);
      if(!playlist)return null;
      playlist.contentIds=playlist.contentIds.filter(id=>id!==req.params.contentId);return playlist;
    });
    if(!updated)return fail(res,404,"PLAYLIST_NOT_FOUND");
    res.json(updated);
  }catch(error){next(error);}
});

app.get("/api/v1/watch-history",requireAuth,async(req,res,next)=>{
  try{const state=await store.read();const rows=state.watchProgress.filter(item=>item.userId===req.auth.user.id).map(row=>({...row,content:getContent(state,row.contentId)}));res.json({items:rows});}catch(error){next(error);}
});
app.put("/api/v1/watch-history/:contentId",requireAuth,requireCsrf,async(req,res,next)=>{
  try{
    const currentTime=Number(req.body?.currentTimeSec),duration=Number(req.body?.durationSec);
    if(!Number.isFinite(currentTime)||!Number.isFinite(duration)||duration<=0||currentTime<0||currentTime>duration)return fail(res,422,"INVALID_WATCH_PROGRESS");
    const updated=await store.update(state=>{
      const content=getContent(state,req.params.contentId);if(!content||content.status!=="published")return null;
      let row=state.watchProgress.find(item=>item.userId===req.auth.user.id&&item.contentId===content.id);
      if(!row){row={id:"wp-"+randomUUID(),userId:req.auth.user.id,contentId:content.id};state.watchProgress.unshift(row);}
      row.currentTimeSec=Math.min(currentTime,duration);row.durationSec=duration;row.completed=currentTime/duration>=0.9;row.updatedAt=new Date().toISOString();
      state.analyticsEvents.unshift({id:randomUUID(),userId:req.auth.user.id,type:"progress_sync",contentId:content.id,createdAt:new Date().toISOString()});
      return row;
    });
    if(!updated)return fail(res,404,"CONTENT_NOT_FOUND");
    res.json(updated);
  }catch(error){next(error);}
});
app.delete("/api/v1/watch-history/:contentId",requireAuth,requireCsrf,async(req,res,next)=>{
  try{await store.update(state=>{state.watchProgress=state.watchProgress.filter(item=>!(item.userId===req.auth.user.id&&item.contentId===req.params.contentId));});res.json({ok:true});}catch(error){next(error);}
});

app.get("/api/v1/recommendations",requireAuth,async(req,res,next)=>{
  try{
    const state=await store.read();
    let items=rankRecommendations({contents:state.contents,progress:state.watchProgress,playlists:state.playlists,userId:req.auth.user.id,limit:Number(req.query.limit)||12});
    const base=String(process.env.MEDIA_ENGINE_URL||"").trim().replace(/\/+$/,"");
    const token=String(process.env.MEDIA_ENGINE_TOKEN||"").trim();
    if(base&&token){
      try{
        const response=await fetch(base+"/v1/recommendations",{method:"POST",headers:{"Content-Type":"application/json","X-Internal-Token":token},body:JSON.stringify({user_id:req.auth.user.id,contents:state.contents,progress:state.watchProgress.filter(x=>x.userId===req.auth.user.id)}),signal:AbortSignal.timeout(5000)});
        if(response.ok){const result=await response.json();if(Array.isArray(result.items))items=result.items;}
      }catch(error){console.warn(JSON.stringify({level:"warn",event:"recommendation_engine_fallback",message:error.message}));}
    }
    res.json({items,source:base&&token?"fastapi-or-fallback":"local-domain-ranking"});
  }catch(error){next(error);}
});

app.post("/api/v1/playback/:contentId/sessions",requireAuth,requireCsrf,async(req,res,next)=>{
  try{
    const deviceId=String(req.body?.deviceId||"").trim().slice(0,120);
    const deviceName=String(req.body?.deviceName||"Browser").trim().slice(0,80);
    if(!validText(deviceId,3,120))return fail(res,422,"DEVICE_ID_REQUIRED");
    const result=await store.update(state=>{
      const content=getContent(state,req.params.contentId);
      const entitlement=canPlayContent(state,req.auth.user.id,content);
      if(!entitlement.allowed)return {blocked:true,reason:entitlement.reason,requiredTier:entitlement.requiredTier};
      if(deviceLimitReached(state,req.auth.user.id,deviceId,entitlement.plan))return {deviceLimit:true,maxDevices:entitlement.plan.maxDevices};
      const session={id:"ps-"+randomUUID(),userId:req.auth.user.id,contentId:content.id,assetId:entitlement.asset.id,deviceId,deviceName,status:"active",startedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+4*60*60*1000).toISOString(),lastProgressSec:0};
      state.playbackSessions.unshift(session);
      state.analyticsEvents.unshift({id:randomUUID(),userId:req.auth.user.id,type:"playback_started",contentId:content.id,createdAt:new Date().toISOString()});
      return {session,content,asset:entitlement.asset};
    });
    if(result.blocked)return fail(res,result.reason==="SUBSCRIPTION_REQUIRED"?402:result.reason==="ASSET_NOT_READY"?409:404,result.reason,result.requiredTier?{requiredTier:result.requiredTier}:undefined);
    if(result.deviceLimit)return fail(res,409,"DEVICE_LIMIT_REACHED",{maxDevices:result.maxDevices});
    const token=issueForSession(result.session,result.asset.id);
    res.status(201).json({sessionId:result.session.id,expiresAt:result.session.expiresAt,tokenExpiresInSeconds:PLAYBACK_TTL_SECONDS,playbackUrl:"/api/v1/playback/assets/"+result.asset.id+"?token="+encodeURIComponent(token),content:contentView(result.content,result.asset)});
  }catch(error){next(error);}
});
app.post("/api/v1/playback/sessions/:sessionId/refresh",requireAuth,requireCsrf,async(req,res,next)=>{
  try{
    const state=await store.read(),session=state.playbackSessions.find(item=>item.id===req.params.sessionId&&item.userId===req.auth.user.id);
    if(!session||session.status!=="active"||Date.parse(session.expiresAt)<=Date.now())return fail(res,404,"PLAYBACK_SESSION_EXPIRED");
    const content=getContent(state,session.contentId),entitlement=canPlayContent(state,req.auth.user.id,content);
    if(!entitlement.allowed)return fail(res,403,"PLAYBACK_ENTITLEMENT_REVOKED");
    const token=issueForSession(session,session.assetId);
    res.json({playbackUrl:"/api/v1/playback/assets/"+session.assetId+"?token="+encodeURIComponent(token),tokenExpiresInSeconds:PLAYBACK_TTL_SECONDS});
  }catch(error){next(error);}
});
app.patch("/api/v1/playback/sessions/:sessionId/progress",requireAuth,requireCsrf,async(req,res,next)=>{
  try{
    const currentTime=Number(req.body?.currentTimeSec),duration=Number(req.body?.durationSec);
    if(!Number.isFinite(currentTime)||!Number.isFinite(duration)||duration<=0||currentTime<0||currentTime>duration)return fail(res,422,"INVALID_PLAYBACK_PROGRESS");
    const updated=await store.update(state=>{
      const session=state.playbackSessions.find(item=>item.id===req.params.sessionId&&item.userId===req.auth.user.id&&item.status==="active");
      if(!session||Date.parse(session.expiresAt)<=Date.now())return null;
      const content=getContent(state,session.contentId);
      if(!canPlayContent(state,req.auth.user.id,content).allowed)return {revoked:true};
      session.lastProgressSec=currentTime;session.lastSeenAt=new Date().toISOString();
      let progress=state.watchProgress.find(item=>item.userId===req.auth.user.id&&item.contentId===session.contentId);
      if(!progress){progress={id:"wp-"+randomUUID(),userId:req.auth.user.id,contentId:session.contentId};state.watchProgress.unshift(progress);}
      progress.currentTimeSec=currentTime;progress.durationSec=duration;progress.completed=currentTime/duration>=0.9;progress.updatedAt=new Date().toISOString();return progress;
    });
    if(!updated)return fail(res,404,"PLAYBACK_SESSION_EXPIRED");
    if(updated.revoked)return fail(res,403,"PLAYBACK_ENTITLEMENT_REVOKED");
    res.json(updated);
  }catch(error){next(error);}
});
app.delete("/api/v1/playback/sessions/:sessionId",requireAuth,requireCsrf,async(req,res,next)=>{
  try{
    const updated=await store.update(state=>{
      const session=state.playbackSessions.find(item=>item.id===req.params.sessionId&&item.userId===req.auth.user.id);
      if(!session)return null;session.status="ended";session.endedAt=new Date().toISOString();return session;
    });
    if(!updated)return fail(res,404,"PLAYBACK_SESSION_NOT_FOUND");
    res.json({ok:true});
  }catch(error){next(error);}
});

app.get("/api/v1/playback/assets/:assetId",async(req,res,next)=>{
  try{
    const token=String(req.query.token||"");
    const claims=verifyPlaybackToken(token,PLAYBACK_SECRET);
    if(!claims || claims.aid!==req.params.assetId)return fail(res,401,"PLAYBACK_TOKEN_INVALID_OR_EXPIRED");
    const state=await store.read();
    const session=state.playbackSessions.find(item=>item.id===claims.sid&&item.userId===claims.sub&&item.assetId===claims.aid&&item.status==="active"&&Date.parse(item.expiresAt)>Date.now());
    if(!session)return fail(res,403,"PLAYBACK_SESSION_REVOKED");
    const content=getContent(state,session.contentId);
    const entitlement=canPlayContent(state,claims.sub,content);
    if(!entitlement.allowed)return fail(res,403,"PLAYBACK_ENTITLEMENT_REVOKED");
    const asset=getAsset(state,claims.aid);if(!asset||asset.status!=="ready")return fail(res,404,"MEDIA_ASSET_NOT_READY");
    const localPath=pathForStoredMedia(asset);
    if(localPath){
      try{await stat(localPath);}catch{return fail(res,404,"MEDIA_FILE_NOT_FOUND");}
      res.setHeader("Cache-Control","private, no-store");
      res.setHeader("Referrer-Policy","no-referrer");
      return res.sendFile(localPath);
    }
    if(!asset.sourceUrl||!safeExternalMediaUrl(asset.sourceUrl))return fail(res,404,"MEDIA_SOURCE_NOT_AVAILABLE");
    const headers={};if(req.headers.range)headers.Range=req.headers.range;
    const upstream=await fetch(asset.sourceUrl,{headers,signal:AbortSignal.timeout(30000)});
    if(!upstream.ok && upstream.status!==206)return fail(res,502,"MEDIA_SOURCE_UNAVAILABLE");
    for(const name of ["content-type","content-length","content-range","accept-ranges"])if(upstream.headers.get(name))res.setHeader(name,upstream.headers.get(name));
    res.setHeader("Cache-Control","private, no-store");res.setHeader("Referrer-Policy","no-referrer");
    res.status(upstream.status);
    if(!upstream.body)return res.end();
    Readable.fromWeb(upstream.body).pipe(res);
  }catch(error){next(error);}
});

app.post("/api/v1/ai/ask",requireAuth,requireCsrf,async(req,res,next)=>{
  try{
    const task=req.body?.task==="metadata"?"metadata":"viewing";
    const prompt=String(req.body?.prompt||"").trim();
    if(!validText(prompt,3,4000))return fail(res,422,"PROMPT_REQUIRED");
    if(task==="metadata"&&!["content_editor","administrator"].includes(req.auth.user.role))return fail(res,403,"ROLE_NOT_ALLOWED");
    const state=await store.read();
    const context=task==="metadata"
      ?{publishedExamples:state.contents.filter(x=>x.status==="published").slice(0,10).map(({title,category,tags})=>({title,category,tags}))}
      :{catalog:state.contents.filter(x=>x.status==="published").map(({id,title,category,tier,description})=>({id,title,category,tier,description})),subscription:checkUserSubscription(state,req.auth.user.id),watchHistory:state.watchProgress.filter(x=>x.userId===req.auth.user.id)};
    const result=await askCentralAI({task,prompt,context});
    res.json({task,...result,provider:"ai_combined"});
  }catch(error){next(error);}
});

app.get("/api/v1/admin/analytics",requireAuth,requireRole("administrator"),async(req,res,next)=>{
  try{
    const state=await store.read();
    const byCategory={};for(const item of state.contents.filter(x=>x.status==="published"))byCategory[item.category]=(byCategory[item.category]||0)+1;
    const activeSubs=state.subscriptions.filter(x=>x.status==="active"&&Date.parse(x.expiresAt)>Date.now());
    const watchMinutes=state.watchProgress.reduce((sum,x)=>sum+(Number(x.currentTimeSec)||0),0)/60;
    res.json({catalogCount:state.contents.filter(x=>x.status==="published").length,assetsReady:state.assets.filter(x=>x.status==="ready").length,assetsProcessing:state.assets.filter(x=>["queued","processing","uploaded"].includes(x.status)).length,activeSubscriptions:activeSubs.length,playbackSessions:state.playbackSessions.filter(x=>x.status==="active"&&Date.parse(x.expiresAt)>Date.now()).length,watchMinutes:Number(watchMinutes.toFixed(1)),jobs:{pending:state.jobs.filter(x=>x.status==="pending").length,failed:state.jobs.filter(x=>x.status==="failed").length},byCategory});
  }catch(error){next(error);}
});
app.get("/api/v1/admin/audit",requireAuth,requireRole("administrator"),async(req,res,next)=>{
  try{const state=await store.read();res.json({items:state.auditEvents.slice(0,200)});}catch(error){next(error);}
});

async function servePlaybackAsset(req,res,next) {
  // The media URL is checked on every request/range, not just when the player session is created.
  return next();
}

async function processOneJob(){
  if(workerBusy)return;
  workerBusy=true;
  try{
    const claimed=await store.update(state=>{
      const job=state.jobs.find(item=>item.status==="pending"&&Date.parse(item.nextAttemptAt||0)<=Date.now());
      if(!job)return null;
      job.status="processing";job.attempts+=1;job.updatedAt=new Date().toISOString();
      const asset=getAsset(state,job.assetId);if(asset)asset.status="processing";
      return {job,asset};
    });
    if(!claimed)return;
    if(!claimed.asset){await store.update(state=>{const job=state.jobs.find(x=>x.id===claimed.job.id);if(job){job.status="failed";job.lastError="ASSET_NOT_FOUND";}});return;}
    try{
      const result=await processAssetWithEngine(claimed.asset);
      await store.update(state=>{
        const job=state.jobs.find(x=>x.id===claimed.job.id),asset=getAsset(state,claimed.asset.id);
        if(!job||!asset)return;
        job.status="completed";job.result=result;job.lastError=null;job.updatedAt=new Date().toISOString();
        if(result.status==="processed"){
          asset.status="ready";asset.processingMode=result.mode||"ffprobe-thumbnail";asset.durationSec=Number(result.durationSec)||asset.durationSec;asset.thumbnailUrl=result.thumbnailDataUrl||asset.thumbnailUrl;asset.mediaMetadata=result.metadata||{};asset.renditions=[{format:"source",note:"Original uploaded media; no HLS rendition is generated by this prototype."}];
        }else{
          asset.status="uploaded";asset.processingMode=result.mode||"mocked";
        }
      });
    }catch(error){
      await store.update(state=>{
        const job=state.jobs.find(x=>x.id===claimed.job.id),asset=getAsset(state,claimed.asset.id);if(!job)return;
        job.lastError=String(error.message||"PROCESSING_FAILED").slice(0,300);job.updatedAt=new Date().toISOString();
        if(job.attempts<job.maxAttempts&&error.retryable!==false){job.status="pending";job.nextAttemptAt=new Date(Date.now()+Math.min(60000,job.attempts*10000)).toISOString();}
        else{job.status="failed";if(asset)asset.status="failed";}
      });
    }
  }catch(error){console.error(JSON.stringify({level:"error",event:"media_worker_error",message:error.message}));}
  finally{workerBusy=false;}
}

async function initialize(){
  await mkdir(MEDIA_DIR,{recursive:true});
  const seed=createSeedState();
  const now=new Date();
  for(const item of DEMO_USERS){
    seed.users.push({id:item.id,email:item.email,name:item.name,role:item.role,passwordHash:await hashPassword(item.password),isActive:true,createdAt:now.toISOString()});
  }
  attachDemoSubscriptions(seed);
  await store.initialize(seed);
  await restoreIntegrationEnvironment(store);
}
await initialize();
const workerTimer=setInterval(()=>{processOneJob().catch(error=>console.error(error));},2500);
workerTimer.unref();

app.use((error,req,res,next)=>{
  if(res.headersSent)return next(error);
  const status=Number(error.status)|| (error.type==="entity.too.large"?413:500);
  const message=status>=500?"INTERNAL_SERVER_ERROR":String(error.message||"REQUEST_FAILED");
  console.error(JSON.stringify({level:"error",event:"request_failed",requestId:res.locals.requestId,status,message:status>=500?"Internal server error":message}));
  res.status(status).json({error:message,requestId:res.locals.requestId});
});

const server=app.listen(PORT,"0.0.0.0",()=>console.log(JSON.stringify({level:"info",event:"server_started",port:PORT,service:"streamsphere-api",storage:"file-backed-json",aiGatewayConfigured:aiConfigured()})));
function shutdown(){clearInterval(workerTimer);server.close(()=>process.exit(0));}
process.on("SIGTERM",shutdown);
process.on("SIGINT",shutdown);

export { app, server };
