"use strict";
// Exercise the implemented controller and actual Today route, without activation artifacts.
const fs=require("node:fs"),path=require("node:path"),Module=require("node:module");
const root=path.resolve(__dirname,"..");
const patched=file=>fs.readFileSync(path.join(root,file),"utf8");
const actual={exports:require("../src/static/native-brain-dump.js")};
const harness=fs.readFileSync(path.join(__dirname,"test_native_runtime.js"),"utf8").split('test("native renderer')[0];
const checks=String.raw`
const packet={sha256:"b".repeat(64),as_of:"2026-10-28T00:00:00Z",entries:[{id:"report",kind:"implementation_report",summary:"<untrusted source>",source_ref:"docs/report.md",source_sha256:"c".repeat(64)}],missing_connections:["No current Codex activity or business metrics."]};
const aiAllowance={available:true,model:"gpt-6.1-sol",remaining:4,project_evidence:packet};
function preview(view,text,data) {
 const v=structuredClone(view);v.status="thinking";v.turns.push({id:"u",speaker:"user",sequence:1,text,created_at:"2026-10-28"});
 return {conversation:v,ticket:{id:"t",request_sha256:"a".repeat(64)},model:aiAllowance.model,maximum_estimate_usd:.23648,
  context:{recent_turns:v.turns,historical_user_statements:[],context_limits:{older_turns_omitted:0},...(data.project_evidence_sha256?{project_evidence:packet}:{})}};
}
test("actual controller defaults to conversation only, mounting performs only status GET",async()=>{
 const view=conversation(),f=setup({view,nativeAI:aiAllowance,read:async()=>({status:aiAllowance,preview:null}),post:async(url,data)=>preview(view,data.text,data)});
 await tick();assert.equal(f.calls.filter(c=>c.options).length,0);assert.notEqual(f.q("native-project-context"),null);
 assert.notEqual(f.q("native-project-context").checked,true);f.type("Where are we?");await f.q("conversation-form").fire("submit");
 const data=JSON.parse(f.calls.find(c=>c.options).options.body);assert.equal(data.project_evidence_sha256,undefined);
 assert.equal(f.calls.filter(c=>c.url.endsWith("/send")).length,0);
});
test("source choice and transmission consent are separate, escaped, exact and not retained for next message",async()=>{
 const view=conversation();let pending=null;
 const f=setup({view,nativeAI:aiAllowance,read:async()=>({status:aiAllowance,preview:pending}),post:async(url,data)=>{
  if(url.endsWith("/prepare")){pending=preview(view,data.text,data);return pending;}
  if(url.endsWith("/send")){const v=pending.conversation;v.status="active";v.turns.push({id:"a",speaker:"assistant",text:"Useful grounded advice.",response_diagnostic:{project_evidence:packet}});pending=null;return {conversation:v,model:aiAllowance.model};}
  throw Error("Unexpected request");}});
 await tick();f.q("native-project-context").checked=true;f.q("native-project-context").fire("change");
 f.type("Help with my product.");await f.q("conversation-form").fire("submit");
 const data=JSON.parse(f.calls.find(c=>c.options).options.body);assert.equal(data.project_evidence_sha256,packet.sha256);
 assert.match(f.h.html,/not live activity/);assert.equal(f.h.html.includes("<untrusted source>"),false);
 await f.q("native-ai-send").fire("click");assert.equal(f.calls.filter(c=>c.url.endsWith("/send")).length,0);
 f.q("native-ai-consent").checked=true;await f.q("native-ai-send").fire("click");
 assert.match(f.h.html,/Project evidence for a saved reply/);assert.notEqual(f.q("native-project-context").checked,true);
});
test("reopened pending snapshot is reviewable without automatic source selection or transmission",async()=>{
 const view=conversation(),p=preview(view,"Saved question",{project_evidence_sha256:packet.sha256});
 const f=setup({view:p.conversation,nativeAI:aiAllowance,read:async()=>({status:aiAllowance,preview:p})});await tick();
 assert.match(f.h.html,/No current Codex activity or business metrics/);assert.match(f.h.html,/Snapshot SHA-256/);
 assert.equal(f.calls.filter(c=>c.options).length,0);assert.notEqual(f.q("native-ai-consent").checked,true);
});
`;
const suite=new Module(__filename,module);suite.filename=__filename;suite.paths=module.paths;
suite.require=function(name){return name==="../src/static/native-brain-dump.js"?actual.exports:module.require(name);};
suite._compile(harness+checks,__filename);
const test=require("node:test"),assert=require("node:assert/strict");
test("actual Today route keeps native entry and uses provider capability without claiming a connection",()=>{
 const source=patched("src/static/app.js");
 const body=source.slice(source.indexOf("function renderToday()"),source.indexOf("  const draft = getDraft()"));
 const run=new Function("state","main","e","$","window","history","route","api",body+"}\nreturn renderToday();");
 const main={innerHTML:""},cap={owner_routing:true,role:"native",native_brain_dump:true,native_write:true};let mounts=0;
 run({nativeCapabilities:cap},main,String,()=>({}),{ACCNativeBrainDump:{mountEntry(){mounts++;}}},{},()=>{});
 assert.match(main.innerHTML,/<h1>Today<\/h1>/);assert.match(main.innerHTML,/AI replies are currently disabled/);assert.equal(mounts,1);
 cap.native_ai={available:true};run({nativeCapabilities:cap},main,String,()=>({}),{ACCNativeBrainDump:{mountEntry(){}}},{},()=>{});
 assert.match(main.innerHTML,/approval for each reviewed request/);assert.match(main.innerHTML,/Connected ingestion is disabled/);
});
