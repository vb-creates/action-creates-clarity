"use strict";
const fs=require("node:fs"),path=require("node:path"),Module=require("node:module");
const actual={exports:require("../src/static/native-brain-dump.js")};
const harness=fs.readFileSync(path.join(__dirname,"test_native_runtime.js"),"utf8").split('test("native renderer')[0];
const checks=String.raw`
const allowance={available:true,model:"gpt-6.1-sol",remaining:1};
test("exact request is escaped and disclosed before separate unchecked transmission consent",async()=>{
 const v=conversation();v.status="thinking";
 const request=JSON.stringify({model:allowance.model,input:[{role:"user",content:"<script>never execute source text</script>"}]});
 const preview={conversation:v,ticket:{id:"review",request_sha256:"a".repeat(64)},maximum_estimate_usd:.23648,request_json:request,request_bytes:Buffer.byteLength(request),
  context:{recent_turns:[],historical_user_statements:[],context_limits:{older_turns_omitted:0}}};
 const f=setup({view:v,nativeAI:allowance,read:async()=>({status:allowance,preview})});await tick();
 assert.match(f.h.html,/Exact request to OpenAI/);assert.equal(f.h.html.includes("<script>"),false);
 assert.ok(f.h.html.indexOf("Exact request to OpenAI")<f.h.html.indexOf('id="native-ai-consent"'));
 assert.notEqual(f.q("native-ai-consent").checked,true);assert.equal(f.calls.filter(c=>c.options).length,0);
});
test("local mounting without an AI allowance neither prepares nor transmits a request",()=>{
 const f=setup();assert.equal(f.calls.length,0);assert.equal(f.q("native-ai-consent"),null);
 assert.equal(f.h.html.includes("Exact request to OpenAI"),false);
});
test("authorized source plan is opt-in and only selected prepare requests a capture",async()=>{
 const v=conversation(),plan={kind:"today_context_selection",plan_sha256:"b".repeat(64),git:true,documents:["report"],expires_at:"2099-01-01",max_age_seconds:300};
 const status={...allowance,project_evidence:plan};
 const f=setup({view:v,nativeAI:status,read:async()=>({status,preview:null}),post:async(url,data)=>({conversation:{...v,status:"thinking"},ticket:{id:"t"},context:{recent_turns:[],historical_user_statements:[],context_limits:{older_turns_omitted:0}}})});
 await tick();assert.equal(f.calls.filter(c=>c.options).length,0);
 assert.notEqual(f.q("native-project-context").checked,true);
 f.q("native-project-context").checked=true;f.q("native-project-context").fire("change");
 f.type("What next?");await f.q("conversation-form").fire("submit");
 const body=JSON.parse(f.calls.find(c=>c.options).options.body);
 assert.equal(body.project_context_plan_sha256,plan.plan_sha256);assert.equal(body.project_evidence_sha256,undefined);
 assert.equal(f.calls.filter(c=>c.url.endsWith("/send")).length,0);
});
test("unavailable context keeps saved words accessible and cancels the existing ticket without resend",async()=>{
 const v=conversation();v.status="thinking";v.turns=[{id:"u",speaker:"user",text:"Exact saved words",sequence:1}];
 let cancelled=false;
 const f=setup({view:v,nativeAI:allowance,read:async url=>url.endsWith("/ai")?{status:allowance,preview:null,stale_ticket:{id:"old"},context_notice:"Context expired; saved words remain."}:{...v,status:"response_failed"},
  post:async(url,data)=>{assert.ok(url.endsWith("/revoke"));assert.deepEqual(data,{ticket_id:"old"});cancelled=true;return {revoked:true};}});
 await tick();assert.match(f.h.html,/Exact saved words/);assert.match(f.q("conversation-error").textContent,/Context expired/);
 assert.equal(f.q("native-ai-send"),null);await f.q("native-ai-revoke").fire("click");assert.equal(cancelled,true);
 assert.equal(f.calls.filter(c=>c.url.endsWith("/prepare")||c.url.endsWith("/send")).length,0);
});
test("typed evidence displays observations and dated reports separately with escaped actual Git metadata",async()=>{
 const v=conversation();v.status="thinking";
 const evidence={kind:"project_context_envelope",as_of:"2026-10-29",sha256:"c".repeat(64),missing_connections:["No live Codex activity."],entries:[
  {id:"git",kind:"git_observation",evidence_class:"observed_git_state",summary:"Metadata only",observed_at:"2026-10-29",captured_at:"2026-10-29",freshness:"recent_as_of_capture",data:{branch:"<synthetic-branch>"}},
  {id:"report",kind:"implementation_report",evidence_class:"reported_implementation",summary:"Reported checks",observed_at:"2026-10-27",captured_at:"2026-10-29",freshness:"historical_or_stale"}]};
 const p={conversation:v,ticket:{id:"t"},maximum_estimate_usd:.2,request_json:"{}",request_bytes:2,
  context:{recent_turns:[],historical_user_statements:[],context_limits:{older_turns_omitted:0},project_evidence:evidence}};
 const f=setup({view:v,nativeAI:allowance,read:async()=>({status:allowance,preview:p})});await tick();
 assert.match(f.h.html,/Observed Git metadata/);assert.match(f.h.html,/Reported implementation/);assert.match(f.h.html,/2026-10-27/);
 assert.match(f.h.html,/&#60;synthetic-branch&#62;/);assert.equal(f.h.html.includes("<synthetic-branch>"),false);
 assert.equal(f.calls.filter(c=>c.options).length,0);
});
`;
const suite=new Module(__filename,module);suite.filename=__filename;suite.paths=module.paths;
suite.require=name=>name==="../src/static/native-brain-dump.js"?actual.exports:module.require(name);
suite._compile(harness+checks,__filename);
