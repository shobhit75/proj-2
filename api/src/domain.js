import { createHmac, timingSafeEqual } from "node:crypto";

export function activeSubscription(state,userId,now=Date.now()) {
  return state.subscriptions.filter(item=>item.userId===userId && item.status==="active" && Date.parse(item.expiresAt)>now).sort((a,b)=>Date.parse(b.expiresAt)-Date.parse(a.expiresAt))[0] ?? null;
}
export function effectivePlan(state,userId,now=Date.now()) {
  const subscription=activeSubscription(state,userId,now);
  return state.plans.find(plan=>plan.id===(subscription?.planId ?? "free")) ?? state.plans.find(plan=>plan.id==="free");
}
export function canPlayContent(state,userId,content,now=Date.now()) {
  if(!content || content.status!=="published") return {allowed:false,reason:"CONTENT_UNAVAILABLE"};
  const asset=state.assets.find(item=>item.id===content.assetId);
  if(!asset || asset.status!=="ready") return {allowed:false,reason:"ASSET_NOT_READY"};
  const plan=effectivePlan(state,userId,now);
  if(!plan || !plan.allowedTiers.includes(content.tier)) return {allowed:false,reason:"SUBSCRIPTION_REQUIRED",requiredTier:content.tier};
  return {allowed:true,plan,asset};
}
export function issuePlaybackToken(claims,secret,ttlSeconds=600,now=Date.now()) {
  if(!secret || secret.length<32) throw new Error("PLAYBACK_SIGNING_SECRET must contain at least 32 characters.");
  const payload={...claims,iat:Math.floor(now/1000),exp:Math.floor(now/1000)+ttlSeconds};
  const encoded=Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature=createHmac("sha256",secret).update(encoded).digest("base64url");
  return encoded+"."+signature;
}
export function verifyPlaybackToken(token,secret,now=Date.now()) {
  if(typeof token!=="string" || token.length>4096) return null;
  const parts=token.split(".");
  if(parts.length!==2) return null;
  const expected=createHmac("sha256",secret).update(parts[0]).digest();
  let supplied;
  try{supplied=Buffer.from(parts[1],"base64url");}catch{return null;}
  if(supplied.length!==expected.length || !timingSafeEqual(supplied,expected)) return null;
  try{
    const payload=JSON.parse(Buffer.from(parts[0],"base64url").toString("utf8"));
    if(!payload.sub || !payload.sid || !payload.aid || !Number.isFinite(payload.exp) || payload.exp<=Math.floor(now/1000)) return null;
    return payload;
  }catch{return null;}
}
export function deviceLimitReached(state,userId,deviceId,plan,now=Date.now()) {
  const active=state.playbackSessions.filter(session=>session.userId===userId && session.status==="active" && Date.parse(session.expiresAt)>now);
  return !active.some(session=>session.deviceId===deviceId) && active.length>=plan.maxDevices;
}
export function rankRecommendations({contents,progress=[],playlists=[],userId,limit=12}) {
  const watched=new Set(progress.filter(item=>item.userId===userId).map(item=>item.contentId));
  const saved=new Set(playlists.filter(item=>item.userId===userId).flatMap(item=>item.contentIds));
  const categoryCounts=new Map();
  for(const item of progress.filter(item=>item.userId===userId)){
    const content=contents.find(entry=>entry.id===item.contentId);
    if(content) categoryCounts.set(content.category,(categoryCounts.get(content.category)||0)+1);
  }
  const preferenceTotal=[...categoryCounts.values()].reduce((a,b)=>a+b,0);
  return contents.filter(item=>item.status==="published" && !watched.has(item.id)).map(item=>{
    const affinity=(categoryCounts.get(item.category)||0)/Math.max(1,preferenceTotal);
    const score=(item.featured?2:0)+affinity*5+(saved.has(item.id)?1.5:0)+(item.tier==="free"?0.25:0);
    return {...item,recommendationScore:Number(score.toFixed(4)),recommendationReason:preferenceTotal?"Because you watch "+item.category:"Popular starter pick"};
  }).sort((a,b)=>b.recommendationScore-a.recommendationScore || a.title.localeCompare(b.title)).slice(0,Math.max(1,Math.min(30,limit)));
}
export function safeInteger(value,min,max) { return Number.isInteger(value) && value>=min && value<=max; }
