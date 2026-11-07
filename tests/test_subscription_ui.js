"use strict";
const fs=require("node:fs"),path=require("node:path"),Module=require("node:module");
const actual={exports:require("../src/static/native-brain-dump.js")};
const harness=fs.readFileSync(path.join(__dirname,"test_native_runtime.js"),"utf8").split('test("native renderer')[0];
const checks=String.raw`
const plan={available:true,model:"gpt-6.1-sol",remaining:50,billing:"chatgpt_subscription",online_research_available:true,
 preview_notice:"Exact ACC input. Codex adds its own model instructions; not its final HTTP request.",
 subscription:{connected:true,ready:true,account:{email:"founder@example.test"},notice:"Using ChatGPT plan.",
 quota:{state:"warning",observed_at:"2026-10-30T03:00:00+00:00",windows:[{bucket:"codex",remaining_percent:20,duration_minutes:300,resets_at:1793336400}]}}};
test("subscription mounting only reads cached status; shows usage and no dollar estimate",async()=>{
 const f=setup({nativeAI:plan,read:async()=>({status:plan,preview:null})});await tick();
 assert.match(f.h.html,/Using ChatGPT plan/);assert.match(f.h.html,/Approaching a usage limit/);
 assert.match(f.h.html,/20% remaining/);assert.match(f.h.html,/Manage usage/);
 assert.match(f.h.html,/not your subscription balance/);assert.equal(f.h.html.includes("Maximum estimate: $"),false);
 assert.equal(f.calls.filter(c=>c.options).length,0);assert.notEqual(f.q("native-online-research").checked,true);
});
test("sign-in is an explicit metadata action and preserves an unsent draft",async()=>{
 const f=setup({nativeAI:plan,read:async()=>({status:plan,preview:null}),post:async(url,data)=>{
  assert.equal(url,"/api/brain-dump/ai/subscription");assert.deepEqual(data,{action:"sign_in"});return {};
 }});await tick();f.type("Do not lose my exact words.");await f.q("native-subscription-signin").fire("click");
 assert.equal(f.q("conversation-text").value,"Do not lose my exact words.");
 assert.equal(f.calls.filter(c=>c.options).length,1);assert.equal(f.calls.filter(c=>c.url.endsWith("/send")).length,0);
});
test("preview names its actual boundary and transmission consent stays unchecked",async()=>{
 const v=conversation();v.status="thinking";
 const preview={conversation:v,ticket:{id:"t",request_sha256:"a".repeat(64)},billing:plan.billing,preview_notice:plan.preview_notice,
 request_json:'{"context":"<private>"}',request_bytes:23,maximum_estimate_usd:null,
 context:{recent_turns:[],historical_user_statements:[],context_limits:{older_turns_omitted:0}}};
 const f=setup({view:v,nativeAI:plan,read:async()=>({status:plan,preview})});await tick();
 assert.match(f.h.html,/Exact ACC input to Codex/);assert.match(f.h.html,/not its final HTTP request/);
 assert.match(f.h.html,/&#60;private&#62;/);assert.equal(f.h.html.includes("Maximum estimate: $"),false);
 assert.notEqual(f.q("native-ai-consent").checked,true);assert.equal(f.calls.filter(c=>c.options).length,0);
});
test("web research selection applies only to preparation and never starts inference",async()=>{
 const v=conversation();let body;
 const f=setup({view:v,nativeAI:plan,read:async()=>({status:plan,preview:null}),post:async(url,data)=>{
  if(url==="/api/brain-dump/ai/subscription"){assert.deepEqual(data,{action:"connect"});return {};}
  assert.ok(url.endsWith("/prepare"));body=data;return {conversation:{...v,status:"thinking"},ticket:{id:"t"},
  context:{recent_turns:[],historical_user_statements:[],context_limits:{older_turns_omitted:0}}};
 }});await tick();f.q("native-online-research").checked=true;f.q("native-online-research").fire("change");
 f.type("Find relevant builders with accessible post evidence.");await f.q("conversation-form").fire("submit");
 assert.equal(body.online_research,true);assert.equal(f.calls.filter(c=>c.url.endsWith("/send")).length,0);
});
test("unknown and reached limits stay visible and no billing or purchase action appears",async()=>{
 const status={...plan,available:false,subscription:{...plan.subscription,ready:false,limit_reached:true,quota:{state:"unavailable",windows:[]}}};
 const f=setup({nativeAI:status,read:async()=>({status,preview:null})});await tick();
 assert.match(f.h.html,/Remaining subscription usage is unavailable/);assert.match(f.h.html,/previously reached limit/);
 assert.equal(f.h.html.includes("0% remaining"),false);assert.equal(f.h.html.includes("Buy credits"),false);
 assert.equal(f.calls.filter(c=>c.options).length,0);
});

const daily={...plan,experience:"daily"};
function previewFor(v){return {conversation:v,ticket:{id:"t",request_sha256:"a".repeat(64)},
 context:{recent_turns:[],historical_user_statements:[],context_limits:{older_turns_omitted:0}}};}
test("one daily Send connects on use, saves/prepares and sends exactly once without a checkbox",async()=>{
 let connected=false;const v=conversation();
 const f=setup({nativeAI:{...daily,available:false},read:async()=>({status:{...daily,available:connected},preview:null}),post:async(url,data)=>{
  if(url==="/api/brain-dump/ai/subscription"){connected=true;return {};}
  if(url.endsWith("/prepare")){assert.equal(data.text,"My exact thought.");v.status="thinking";v.turns=[{id:"u",sequence:1,speaker:"user",text:data.text}];return previewFor(v);}
  assert.ok(url.endsWith("/send"));assert.deepEqual(data,{ticket_id:"t",request_sha256:"a".repeat(64),consent:true});
  v.status="active";v.turns.push({id:"a",sequence:2,speaker:"assistant",text:"A genuine synthetic reply."});return {conversation:v,model:plan.model};
 }});await tick();assert.equal(f.calls.filter(c=>c.options).length,0);
 f.type("My exact thought.");await f.q("conversation-form").fire("submit");
 assert.equal(f.controller.view().turns.length,2);assert.equal(f.q("conversation-text").value,"");
 assert.equal(f.calls.filter(c=>c.url.endsWith("/send")).length,1);
 assert.equal(f.calls.filter(c=>c.url.endsWith("/turns")).length,0);
 assert.equal(f.q("native-ai-consent"),null);assert.match(f.h.html,/<details><summary>Connections and context/);
});
test("opening a prepared daily request never sends and puts its Send beside the conversation",async()=>{
 const v=conversation();v.status="thinking";let preview=previewFor(v);
 const f=setup({view:v,nativeAI:daily,read:async()=>({status:daily,preview}),post:async(url)=>{
  if(url==="/api/brain-dump/ai/subscription")return {};
  assert.ok(url.endsWith("/send"));preview=null;v.status="active";return {conversation:v,model:plan.model};
 }});await tick();assert.equal(f.calls.filter(c=>c.options).length,0);
 assert.match(f.h.html,/No AI request is running/);assert.doesNotMatch(f.h.html,/Waiting for ACC/);
 assert.ok(f.h.html.indexOf('id="native-daily-resume"')<f.h.html.indexOf("Connections and context"));
 await f.q("native-daily-resume").fire("click");assert.equal(f.calls.filter(c=>c.url.endsWith("/send")).length,1);
});
test("a recovered preparation is kept for an explicit Send, never automatically transmitted",async()=>{
 const v=conversation();let preview=null;
 const f=setup({view:v,nativeAI:daily,read:async(url)=>url.endsWith("/ai")?{status:daily,preview}:v,post:async(url,data)=>{
  if(url==="/api/brain-dump/ai/subscription")return {};
  assert.ok(url.endsWith("/prepare"));v.status="thinking";v.turns=[{id:"u",sequence:1,speaker:"user",text:data.text}];preview=previewFor(v);throw new Error("Lost preparation response");
 }});await tick();f.type("Preserve my saved words.");await f.q("conversation-form").fire("submit");
 assert.equal(f.calls.filter(c=>c.url.endsWith("/send")).length,0);
 assert.equal(f.controller.view().turns[0].text,"Preserve my saved words.");assert.ok(f.q("native-daily-resume"));
});
test("an expired connection keeps the draft without silently substituting an offline reply",async()=>{
 const f=setup({nativeAI:daily,read:async()=>({status:daily,preview:null}),post:async()=>{throw new Error("Subscription authorization expired");}});
 await tick();f.type("Do not lose this thought.");await f.q("conversation-form").fire("submit");
 assert.equal(f.q("conversation-text").value,"Do not lose this thought.");
 assert.match(f.q("conversation-error").textContent,/expired/);
 assert.equal(f.calls.filter(c=>c.url.endsWith("/turns")||c.url.endsWith("/send")).length,0);
});
test("a failed daily send does not retry or silently send locally",async()=>{
 const v=conversation();let preview=null;
 const f=setup({nativeAI:daily,read:async(url)=>url.endsWith("/ai")?{status:daily,preview}:v,post:async(url,data)=>{
  if(url==="/api/brain-dump/ai/subscription")return {};
  if(url.endsWith("/prepare")){v.status="thinking";v.turns=[{id:"u",sequence:1,speaker:"user",text:data.text}];preview=previewFor(v);return preview;}
  v.status="response_failed";preview=null;throw new Error("Reply failed");
 }});await tick();f.type("Already saved once.");await f.q("conversation-form").fire("submit");
 assert.equal(f.calls.filter(c=>c.url.endsWith("/send")).length,1);
 assert.equal(f.calls.filter(c=>c.url.endsWith("/turns")).length,0);assert.equal(f.controller.view().turns.length,1);
});
test("microphone reuses browser capture into the draft and never starts or sends automatically",async()=>{
 let recognition;const previous=globalThis.SpeechRecognition;
 globalThis.SpeechRecognition=class{constructor(){recognition=this;}start(){this.onstart();}stop(){this.onend();}abort(){this.onend();}};
 try{
  const f=setup();assert.equal(recognition,undefined);f.type("My thought:");
  await f.q("voice-listen").fire("click");assert.equal(f.controller.pending(),true);assert.equal(f.controller.canLeave(),false);
  const result=[{transcript:"keep the exact words"}];result.isFinal=true;
  recognition.onresult({results:[result]});assert.equal(f.q("conversation-text").value,"My thought: keep the exact words");
  assert.equal(f.calls.length,0);await f.q("conversation-form").fire("submit");
  assert.equal(f.controller.view().turns[0].text,"My thought: keep the exact words");assert.equal(f.controller.pending(),false);
 }finally{if(previous===undefined)delete globalThis.SpeechRecognition;else globalThis.SpeechRecognition=previous;}
});
`;
const suite=new Module(__filename,module);suite.filename=__filename;suite.paths=module.paths;
suite.require=name=>name==="../src/static/native-brain-dump.js"?actual.exports:module.require(name);
suite._compile(harness+checks,__filename);
