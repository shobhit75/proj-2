import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
const scrypt=promisify(scryptCallback);
export const COOKIE_NAME="ss_session";

export async function hashPassword(password) {
  const salt=randomBytes(16);
  const key=await scrypt(password,salt,64);
  return salt.toString("base64url")+":"+Buffer.from(key).toString("base64url");
}
export async function verifyPassword(password,encoded) {
  if(typeof encoded!=="string" || !encoded.includes(":")) return false;
  const [saltPart,keyPart]=encoded.split(":");
  try{
    const salt=Buffer.from(saltPart,"base64url");
    const expected=Buffer.from(keyPart,"base64url");
    const actual=Buffer.from(await scrypt(password,salt,expected.length));
    return expected.length===actual.length && timingSafeEqual(expected,actual);
  }catch{return false;}
}
export function sha256(value) { return createHash("sha256").update(value).digest("hex"); }
export function createSessionToken() { return randomBytes(32).toString("base64url"); }
export function readCookie(header,name=COOKIE_NAME) {
  for(const segment of String(header||"").split(";")){
    const index=segment.indexOf("=");
    if(index<0)continue;
    if(segment.slice(0,index).trim()===name)return decodeURIComponent(segment.slice(index+1).trim());
  }
  return null;
}
export function setSessionCookie(res,token,maxAgeSeconds,secure) {
  const pieces=[nameValue(token),"Path=/","HttpOnly","SameSite=Lax","Max-Age="+maxAgeSeconds];
  if(secure)pieces.push("Secure");
  res.setHeader("Set-Cookie",pieces.join("; "));
}
function nameValue(token){return COOKIE_NAME+"="+encodeURIComponent(token);}
export function clearSessionCookie(res,secure) {
  const pieces=[COOKIE_NAME+"=","Path=/","HttpOnly","SameSite=Lax","Max-Age=0"];
  if(secure)pieces.push("Secure");
  res.setHeader("Set-Cookie",pieces.join("; "));
}
