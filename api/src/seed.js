export function createSeedState() {
  const now = new Date();
  const future = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
  const past = new Date(now.getTime() - 10 * 24 * 60 * 60 * 1000).toISOString();
  const sampleVideo = "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4";

  const contents = [
    { id:"cnt-bloom", title:"A Flower in Time", slug:"a-flower-in-time", description:"A quiet short-form nature film used as the StreamSphere sample playback asset.", synopsis:"Watch a simple flower study in this CC0 demonstration clip. This is a test asset, not licensed catalogue content.", category:"Nature", tags:["nature","calm","short"], year:2026, durationSec:45, maturity:"G", tier:"free", status:"published", featured:true, createdAt:now.toISOString(), assetId:"asset-bloom" },
    { id:"cnt-garden", title:"Garden Notes", slug:"garden-notes", description:"A sample editorial entry for the nature collection.", synopsis:"A metadata-first catalogue record that demonstrates category browsing and playback entitlements.", category:"Documentary", tags:["garden","documentary","sample"], year:2026, durationSec:45, maturity:"G", tier:"standard", status:"published", featured:true, createdAt:now.toISOString(), assetId:"asset-garden" },
    { id:"cnt-planet", title:"The Living Planet", slug:"the-living-planet", description:"Premium-tier sample content metadata with test footage.", synopsis:"A premium entitlement example. The attached video is a generic test clip and does not represent the title.", category:"Science", tags:["science","planet","premium"], year:2026, durationSec:45, maturity:"PG", tier:"premium", status:"published", featured:false, createdAt:now.toISOString(), assetId:"asset-planet" },
    { id:"cnt-cinema", title:"Cinema Lab: Behind the Frame", slug:"cinema-lab", description:"A sample title for the editor workflow.", synopsis:"A sample editorial record. Replace this with properly licensed content before real publication.", category:"Film", tags:["film","making-of","sample"], year:2026, durationSec:45, maturity:"PG", tier:"standard", status:"published", featured:false, createdAt:now.toISOString(), assetId:"asset-cinema" },
    { id:"cnt-draft", title:"Untitled Studio Upload", slug:"untitled-studio-upload", description:"Unpublished metadata record for upload workflow tests.", synopsis:"This title is still a draft and must not appear in the public catalogue.", category:"Behind the Scenes", tags:["draft"], year:2026, durationSec:0, maturity:"G", tier:"free", status:"draft", featured:false, createdAt:now.toISOString(), assetId:"asset-upload-pending" }
  ];
  const assets = contents.map((content, index) => ({
    id:content.assetId, contentId:content.id, fileName:index===4?"upload-pending.mp4":"sample-flower-cc0.mp4",
    contentType:"video/mp4", sizeBytes:0, status:index===4?"pending":"ready",
    sourceUrl:index===4?null:sampleVideo, storageKey:null,
    provider:"demo-cdn", processingMode:"external-test-asset",
    durationSec:content.durationSec, thumbnailUrl:null, createdAt:now.toISOString()
  }));

  return {
    version:1,
    users:[],
    sessions:[],
    plans:[
      {id:"free",name:"Free",priceInr:0,billingPeriod:"monthly",maxDevices:1,allowedTiers:["free"],features:["Free catalogue","One device"]},
      {id:"standard",name:"Standard",priceInr:149,billingPeriod:"monthly",maxDevices:2,allowedTiers:["free","standard"],features:["Standard catalogue","Two devices","Watch progress sync"]},
      {id:"premium",name:"Premium",priceInr:299,billingPeriod:"monthly",maxDevices:4,allowedTiers:["free","standard","premium"],features:["Full catalogue","Four devices","Premium releases"]}
    ],
    subscriptions:[],
    contents, assets,
    jobs:[],
    playbackSessions:[],
    watchProgress:[],
    playlists:[],
    analyticsEvents:[],
    auditEvents:[]
  };
}

export const DEMO_USERS = [
  { id:"usr-viewer", email:"viewer@streamsphere.test", name:"Demo Viewer", role:"viewer", password:"DemoPass123!" },
  { id:"usr-expired", email:"expired@streamsphere.test", name:"Expired Subscriber", role:"viewer", password:"DemoPass123!" },
  { id:"usr-editor", email:"editor@streamsphere.test", name:"Content Editor", role:"content_editor", password:"DemoPass123!" },
  { id:"usr-mediaops", email:"mediaops@streamsphere.test", name:"Media Operations", role:"media_operations", password:"DemoPass123!" },
  { id:"usr-support", email:"support@streamsphere.test", name:"Subscription Support", role:"subscription_support", password:"DemoPass123!" },
  { id:"usr-admin", email:"admin@streamsphere.test", name:"StreamSphere Admin", role:"administrator", password:"DemoPass123!" }
];

export function attachDemoSubscriptions(state) {
  const now = Date.now();
  state.subscriptions.push(
    { id:"sub-viewer", userId:"usr-viewer", planId:"standard", status:"active", startedAt:new Date(now-5*86400000).toISOString(), expiresAt:new Date(now+25*86400000).toISOString(), provider:"sandbox", externalReference:"DEMO-SUB-1001" },
    { id:"sub-expired", userId:"usr-expired", planId:"premium", status:"expired", startedAt:new Date(now-40*86400000).toISOString(), expiresAt:new Date(now-10*86400000).toISOString(), provider:"sandbox", externalReference:"DEMO-SUB-1002" }
  );
  state.playlists.push({ id:"pl-viewer", userId:"usr-viewer", name:"My Weekend Watchlist", contentIds:["cnt-bloom","cnt-garden"], createdAt:new Date().toISOString() });
  state.watchProgress.push({ id:"wp-viewer-1", userId:"usr-viewer", contentId:"cnt-bloom", currentTimeSec:12, durationSec:45, completed:false, updatedAt:new Date().toISOString() });
  return state;
}
