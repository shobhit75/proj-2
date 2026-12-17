import test from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword } from "../src/security.js";
import { askCentralAI } from "../src/ai.js";

test("password hashes verify without storing the original password",async()=>{
  const hash=await hashPassword("DemoPass123!");
  assert.equal(hash.includes("DemoPass123!"),false);
  assert.equal(await verifyPassword("DemoPass123!",hash),true);
  assert.equal(await verifyPassword("wrong-password",hash),false);
});

test("AI asks fail closed when shared gateway configuration is absent",async()=>{
  await assert.rejects(
    askCentralAI({task:"viewing",prompt:"What should I watch?",context:{},env:{AI_GATEWAY_URL:"",AI_APP_KEY:""}}),
    error=>error.status===503
  );
});

test("AI asks send the app key only to AI Combined from the backend",async()=>{
  let received;
  const fetchImpl=async(url,options)=>{
    received={url,options};
    return {ok:true,json:async()=>({model:"openai/gpt-4o-mini",choices:[{message:{content:"Try the nature collection."}}]})};
  };
  const result=await askCentralAI({
    task:"viewing",prompt:"Suggest a title",context:{catalog:[]},
    env:{AI_GATEWAY_URL:"https://ai-gateway.example.test",AI_APP_KEY:"server-only-key",AI_MODEL:"openai/gpt-4o-mini"},
    fetchImpl
  });
  assert.equal(received.url,"https://ai-gateway.example.test/v1/chat/completions");
  assert.equal(received.options.headers["X-App-Key"],"server-only-key");
  assert.equal(result.answer,"Try the nature collection.");
});

test("metadata task requests structured JSON from the central gateway",async()=>{
  let sent;
  const fetchImpl=async(url,options)=>{
    sent=JSON.parse(options.body);
    return {ok:true,json:async()=>({choices:[{message:{content:'{"description":"Short sample","synopsis":"A calm nature film","category":"Nature","tags":["nature"]}'}}]})};
  };
  await askCentralAI({
    task:"metadata",prompt:"Suggest tags",context:{},
    env:{AI_GATEWAY_URL:"https://ai-gateway.example.test",AI_APP_KEY:"server-only-key"},
    fetchImpl
  });
  assert.deepEqual(sent.response_format,{type:"json_object"});
});
