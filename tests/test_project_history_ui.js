"use strict";
const fs=require("node:fs"),path=require("node:path"),Module=require("node:module");
const actual={exports:require("../src/static/native-brain-dump.js")};
const harness=fs.readFileSync(path.join(__dirname,"test_native_runtime.js"),"utf8").split('test("native renderer')[0];
const checks=String.raw`
const source={available:true,known_threads:12,coverage_complete:false,refresh_requested:true,last_successful_sync:null};
const ai={available:true,model:"gpt-6.1-sol",remaining:1,project_history:source};
test("opening a conversation requests refresh once and never presents the queue as fresh history",async()=>{
 const f=setup({nativeAI:ai,read:async()=>({status:ai,preview:null}),post:async(url,data)=>{
  assert.equal(url,"/api/project-context/history/refresh");assert.deepEqual(data,{reason:"app_open"});
  return {notice:"Refresh requested; publisher delivery is not verified."};
 }});await tick();await tick();
 assert.equal(f.calls.filter(c=>c.options).length,1);assert.match(f.h.html,/Refresh is queued/);
 assert.match(f.h.html,/Last successful source delivery: not verified/);
 assert.equal(f.calls.filter(c=>c.url.endsWith("/send")||c.url.endsWith("/prepare")).length,0);
 await tick();assert.equal(f.calls.filter(c=>c.options).length,1);
});
test("on-use metadata refresh preserves words typed while it is pending",async()=>{
 let release;const wait=new Promise(r=>release=r);
 const f=setup({nativeAI:ai,read:async()=>({status:ai,preview:null}),post:async()=>{await wait;return {notice:"Queued, not fresh."};}});
 await tick();f.type("Late exact words must remain.");release();await tick();await tick();
 assert.equal(f.q("conversation-text").value,"Late exact words must remain.");
});
test("automatically retrieved excerpts disclose original roles without a separate excerpt-permission checkbox",async()=>{
 const v=conversation();v.status="thinking";
 const envelope={kind:"project_context_envelope",as_of:"2026-10-30",sha256:"a".repeat(64),missing_connections:["Not a continuous feed"],entries:[{
  id:"gita",kind:"chatgpt_message",evidence_class:"gita_conversation_text",summary:"Original user <words>",
  data:{speaker:"user",source_time_basis:"turn_started_at"},origin:{thread_id:"chat",item_id:"message"},source_ref:"gita:message",source_sha256:"b".repeat(64)}]};
 const preview={conversation:v,ticket:{id:"t"},request_json:"{}",request_bytes:2,maximum_estimate_usd:.2,
  context:{recent_turns:[],historical_user_statements:[],context_limits:{older_turns_omitted:0},authorized_project_history:envelope}};
 const f=setup({view:v,nativeAI:ai,read:async()=>({status:ai,preview}),post:async()=>({notice:"Queued, not fresh."})});
 await tick();await tick();assert.match(f.h.html,/Speaker: user/);assert.match(f.h.html,/not verified outcomes/);
 assert.match(f.h.html,/Original user &#60;words&#62;/);assert.notEqual(f.q("native-ai-consent").checked,true);
 assert.equal(f.q("gita-excerpt-consent"),null);assert.equal(f.calls.filter(c=>c.url.endsWith("/send")).length,0);
});
`;
const suite=new Module(__filename,module);suite.filename=__filename;suite.paths=module.paths;
suite.require=name=>name==="../src/static/native-brain-dump.js"?actual.exports:module.require(name);
suite._compile(harness+checks,__filename);
