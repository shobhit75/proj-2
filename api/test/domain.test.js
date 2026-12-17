import test from "node:test";
import assert from "node:assert/strict";
import { canPlayContent, deviceLimitReached, issuePlaybackToken, verifyPlaybackToken, rankRecommendations } from "../src/domain.js";

const plans=[
  {id:"free",maxDevices:1,allowedTiers:["free"]},
  {id:"premium",maxDevices:2,allowedTiers:["free","standard","premium"]}
];
function fixture(status="expired",expiresAt="2026-12-01T00:00:00.000Z"){
  return {
    plans,
    subscriptions:[{id:"sub-1",userId:"viewer-1",planId:"premium",status,expiresAt}],
    assets:[{id:"asset-1",status:"ready"}],
    contents:[
      {id:"free-film",status:"published",tier:"free",assetId:"asset-1"},
      {id:"premium-film",status:"published",tier:"premium",assetId:"asset-1"}
    ],
    playbackSessions:[]
  };
}

test("expired subscriber can watch free content but cannot access premium content",()=>{
  const state=fixture();
  assert.equal(canPlayContent(state,"viewer-1",state.contents[0]).allowed,true);
  const protectedContent=canPlayContent(state,"viewer-1",state.contents[1]);
  assert.equal(protectedContent.allowed,false);
  assert.equal(protectedContent.reason,"SUBSCRIPTION_REQUIRED");
});

test("active premium subscription grants premium content until expiry",()=>{
  const state=fixture("active","2027-01-01T00:00:00.000Z");
  assert.equal(canPlayContent(state,"viewer-1",state.contents[1],Date.parse("2026-12-17T00:00:00.000Z")).allowed,true);
  assert.equal(canPlayContent(state,"viewer-1",state.contents[1],Date.parse("2027-01-02T00:00:00.000Z")).allowed,false);
});

test("signed playback token rejects tampering and expiry",()=>{
  const secret="test-playback-secret-with-more-than-32-characters";
  const now=Date.parse("2026-12-17T00:00:00.000Z");
  const token=issuePlaybackToken({sub:"u1",sid:"s1",aid:"a1"},secret,60,now);
  assert.equal(verifyPlaybackToken(token,secret,now+1000).aid,"a1");
  assert.equal(verifyPlaybackToken(token,secret,now+61000),null);
  const parts=token.split(".");\n  const signature=parts[1];\n  const tampered=parts[0]+"."+(signature[0]==="A"?"B":"A")+signature.slice(1);
  assert.equal(verifyPlaybackToken(tampered,secret,now),null);
});

test("playback is rejected when the maximum concurrent device count is reached",()=>{
  const state=fixture("active","2027-01-01T00:00:00.000Z");
  const plan=plans[1];
  state.playbackSessions=[
    {userId:"viewer-1",deviceId:"phone",status:"active",expiresAt:"2027-01-01T00:00:00.000Z"},
    {userId:"viewer-1",deviceId:"tv",status:"active",expiresAt:"2027-01-01T00:00:00.000Z"}
  ];
  assert.equal(deviceLimitReached(state,"viewer-1","laptop",plan,Date.parse("2026-12-17T00:00:00.000Z")),true);
  assert.equal(deviceLimitReached(state,"viewer-1","phone",plan,Date.parse("2026-12-17T00:00:00.000Z")),false);
});

test("cold-start recommendations return featured published content only",()=>{
  const contents=[
    {id:"one",title:"One",category:"Nature",status:"published",featured:true,tier:"free"},
    {id:"two",title:"Two",category:"Science",status:"published",tier:"premium",featured:false},
    {id:"draft",title:"Draft",category:"Science",status:"draft"}
  ];
  const result=rankRecommendations({contents,userId:"new-user"});
  assert.deepEqual(result.map(item=>item.id),["one","two"]);
  assert.equal(result[0].recommendationReason,"Popular starter pick");
});
