export async function processAssetWithEngine(asset,env=process.env,fetchImpl=fetch) {
  const base=String(env.MEDIA_ENGINE_URL||"").trim().replace(/\/+$/,"");
  const token=String(env.MEDIA_ENGINE_TOKEN||"").trim();
  if(!base || !token) return {status:"mocked",mode:"metadata-only",message:"Media engine is not connected. No transcoding or thumbnail generation was performed.",renditions:[]};
  let response;
  try{
    response=await fetchImpl(base+"/v1/process",{
      method:"POST",headers:{"Content-Type":"application/json","X-Internal-Token":token},
      body:JSON.stringify({asset_id:asset.id,file_path:asset.filePath||null,source_url:asset.sourceUrl||null,content_type:asset.contentType,original_name:asset.fileName}),
      signal:AbortSignal.timeout(120000)
    });
  }catch(error){const wrapped=new Error("Media engine is unavailable.");wrapped.retryable=true;throw wrapped;}
  if(!response.ok){const wrapped=new Error("Media engine returned HTTP "+response.status);wrapped.retryable=response.status>=500;throw wrapped;}
  return response.json();
}
