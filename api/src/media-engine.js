import { readFile } from "node:fs/promises";

export async function processAssetWithEngine(asset,env=process.env,fetchImpl=fetch) {
  const base=String(env.MEDIA_ENGINE_URL||"").trim().replace(/\/+$/,"");
  const token=String(env.MEDIA_ENGINE_TOKEN||"").trim();
  if(!base || !token) {
    return {status:"mocked",mode:"metadata-only",message:"Media engine is not connected. No transcoding or thumbnail generation was performed.",renditions:[]};
  }
  if(!asset.filePath)throw new Error("Uploaded media file is missing.");
  const bytes=await readFile(asset.filePath);
  const form=new FormData();
  form.set("asset_id",asset.id);
  form.set("original_name",asset.fileName);
  form.set("content_type",asset.contentType);
  form.set("file",new Blob([bytes],{type:asset.contentType}),asset.fileName);
  let response;
  try{
    response=await fetchImpl(base+"/v1/process",{
      method:"POST",headers:{"X-Internal-Token":token},body:form,
      signal:AbortSignal.timeout(120000)
    });
  }catch(error){const wrapped=new Error("Media engine is unavailable.");wrapped.retryable=true;throw wrapped;}
  if(!response.ok){const wrapped=new Error("Media engine returned HTTP "+response.status);wrapped.retryable=response.status>=500;throw wrapped;}
  return response.json();
}
