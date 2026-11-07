"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const review=require("../src/static/project-context.js");
let serial=0;
function host(){
  return {html:"",nodes:{},isConnected:true,
    set innerHTML(value){this.html=value;this.nodes={};for(const m of value.matchAll(/<(textarea|button|p)[^>]*id="([^"]+)"[^>]*>/g)){
      const events={};const node={value:"",disabled:/disabled/.test(m[0]),addEventListener:(name,fn)=>events[name]=fn,
        fire:name=>events[name]?.({preventDefault(){},target:node})};this.nodes["#"+m[2]]=node;
    }for(const m of value.matchAll(/<textarea[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/textarea>/g)){
      this.nodes["#"+m[1]].value=m[2].replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(Number(n)));
    }},get innerHTML(){return this.html;},querySelector(id){return this.nodes[id]||null;}};
}
function proposal(){return {id:"proposal-"+(++serial),title:"A <proposal>",kind:"decision",status:"proposed",source_kind:"chatgpt_project",source_id:"gita",source_project_id:"synthetic-gita",
  source_record:{thread_id:null,turn_id:null,item_id:null},payload_sha256:"a".repeat(64),revision:0,text:"Original <source> words",wording:"Original <source> words",reported_at:"2026-10-28",received_at:"2026-10-29"};}
async function setup({p=proposal(),post,read,current=()=>true,ownerScope="native"}={}){
  const h=host(),calls=[];let saved=structuredClone(p);
  const request=async(url,options)=>{calls.push({url,options});if(!options)return read?read():{connectors_active:true,proposals:[saved],omitted:0};
    const data=JSON.parse(options.body);if(post)return post(url,data);
    saved={...saved,revision:saved.revision+1,status:data.action==="reject"?"rejected":"accepted",wording:data.wording};return structuredClone(saved);};
  const controller=await review.mount({host:h,request,isCurrent:current,ownerScope});
  return {h,calls,controller,p,q:id=>h.querySelector("#"+id),type(text){this.q("project-wording-"+p.id).value=text;this.q("project-wording-"+p.id).fire("input");}};
}
test("review page only reads the configured owner/project and escapes proposal text",async()=>{
  const f=await setup();assert.equal(f.calls.length,1);assert.equal(f.calls[0].url,"/api/project-context");assert.equal(f.calls[0].options,undefined);
  assert.equal(f.h.html.includes("<proposal>"),false);assert.match(f.h.html,/&#60;proposal&#62;/);assert.match(f.h.html,/Gita connector/);
  assert.equal(f.h.html.includes("/ai/send"),false);
});
test("accept edited wording sends exact source digest and revision as a founder edit",async()=>{
  const f=await setup();f.type("  My reviewed business decision.\nKeep these exact words.");
  await f.q("project-accept-"+f.p.id).fire("click");const data=JSON.parse(f.calls[1].options.body);
  assert.deepEqual(data,{revision:0,payload_sha256:f.p.payload_sha256,action:"edit",wording:"  My reviewed business decision.\nKeep these exact words."});
  assert.equal(f.p.text,"Original <source> words");assert.equal(f.controller.dirty(),false);assert.match(f.h.html,/does not run it/);
});
test("stale review preserves wording and explicit reload uses the newer revision without auto resend",async()=>{
  const p=proposal();let attempts=0,revision=0;
  const f=await setup({p,read:async()=>({connectors_active:true,proposals:[{...p,revision,wording:revision?"Someone else's saved review":p.wording}],omitted:0}),post:async(url,data)=>{
    attempts++;if(attempts===1){revision=1;throw Error("Review changed");}return {...p,revision:2,wording:data.wording,status:"accepted"};}});
  f.type("My unsaved review");await f.q("project-accept-"+p.id).fire("click");assert.equal(attempts,1);
  assert.equal(f.q("project-wording-"+p.id).value,"My unsaved review");assert.match(f.h.html,/wording is retained/);
  await f.q("project-context-reload").fire("click");assert.equal(attempts,1);
  assert.equal(f.q("project-wording-"+p.id).value,"My unsaved review");await f.q("project-accept-"+p.id).fire("click");
  assert.equal(JSON.parse(f.calls.at(-1).options.body).revision,1);assert.equal(attempts,2);
});
test("pending saves block navigation and late typing survives the saved response",async()=>{
  let release;const wait=new Promise(resolve=>release=resolve);const p=proposal();
  const f=await setup({p,post:async(url,data)=>{await wait;return {...p,revision:1,wording:data.wording,status:"accepted"};}});
  f.type("Submitted review");const pending=f.q("project-accept-"+p.id).fire("click");assert.equal(f.controller.pending(),true);
  assert.equal(f.controller.canLeave(),false);f.type("Late words must stay");release();await pending;
  assert.equal(f.q("project-wording-"+p.id).value,"Late words must stay");assert.equal(f.controller.dirty(),true);
});
test("review drafts never transfer between storage owners",async()=>{
  const p=proposal(),first=await setup({p,ownerScope:"first"});first.type("First owner's private draft");
  const second=await setup({p,ownerScope:"second"});assert.equal(second.q("project-wording-"+p.id).value,p.wording);
});
test("a late response cannot replace a page after its owner/navigation changed",async()=>{
  let current=true,release;const wait=new Promise(resolve=>release=resolve);const p=proposal();
  const f=await setup({p,current:()=>current,post:async(url,data)=>{await wait;return {...p,revision:1,wording:data.wording,status:"accepted"};}});
  const pending=f.q("project-accept-"+p.id).fire("click");current=false;f.h.innerHTML="A different owner page";release();await pending;
  assert.equal(f.h.innerHTML,"A different owner page");
});
test("actual Today route offers review only for the configured owner",()=>{
  const source=fs.readFileSync(require("node:path").join(__dirname,"../src/static/app.js"),"utf8");
  const body=source.slice(source.indexOf("function renderToday()"),source.indexOf("  const draft = getDraft()"));
  const run=new Function("state","main","e","$","window","history","route","api",body+"}\nreturn renderToday();");
  const main={innerHTML:"",insertAdjacentHTML(_where,value){this.innerHTML+=value;}};
  const cap={owner_routing:true,role:"native",native_brain_dump:true,native_write:true};
  const window={ACCNativeBrainDump:{mountEntry(){}}};
  run({nativeCapabilities:cap},main,String,()=>({}),window,{},()=>{},()=>{});assert.equal(main.innerHTML.includes("#project-context"),false);
  cap.project_context_connected=true;run({nativeCapabilities:cap},main,String,()=>({}),window,{},()=>{},()=>{});
  assert.match(main.innerHTML,/#project-context/);assert.match(main.innerHTML,/native-entry/);
});
test("actual owner selector blocks switching during a pending or unsaved business review",()=>{
  const owners=require("../src/static/storage-owners.js"),previous=globalThis.ACCProjectContext;
  try{
    globalThis.ACCProjectContext={isDirty:()=>true,isPending:()=>false};assert.equal(owners.blocked(),true);
    globalThis.ACCProjectContext={isDirty:()=>false,isPending:()=>true};assert.equal(owners.blocked(),true);
    globalThis.ACCProjectContext={isDirty:()=>false,isPending:()=>false};assert.equal(owners.blocked(),false);
  }finally{globalThis.ACCProjectContext=previous;}
});
