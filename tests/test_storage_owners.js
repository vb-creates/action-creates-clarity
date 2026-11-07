"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const source=fs.readFileSync(require.resolve("../src/static/storage-owners.js"),"utf8");
function storage(){const data=new Map();return {getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,v)};}
function topbar(){
  const select={value:"",disabled:false,events:{},addEventListener(n,f){this.events[n]=f;},fire(){return this.events.change();}};
  const error={textContent:""};
  return {hidden:true,select,error,html:"",set innerHTML(s){this.html=s;const selected=s.match(/value="([^"]+)" selected/);select.value=selected?selected[1]:"";},querySelector:s=>s==="#storage-owner-select"?select:error};
}
function fixture({saved,blocked=false,hash="a".repeat(64),path="#today"}={}){
  const store=storage();if(saved)store.setItem("acc-explicit-storage-owner-v1",JSON.stringify(saved));
  const ctx={localStorage:store,location:{hash:path},ACCPosts:{hasUnsavedChanges:()=>blocked,isPending:()=>false}};
  const api=vm.runInNewContext(source+"\nACCStorageOwners;",ctx);
  const host=topbar(),main={innerHTML:""},calls=[],navigations=[];
  const catalog={primary_owner:"history",default_selection:null,manifest_sha256:hash,owners:[
    {id:"history",label:"Original history",role:"history"},{id:"early",label:"Native <early>",role:"native"},
    {id:"later",label:"Native later",role:"native"},{id:"writing",label:"Founder writing",role:"writing"}]};
  const request=async path=>{calls.push(path);return catalog;};
  return {api,ctx,host,main,store,calls,navigations,catalog,async ensure(){return api.ensure({request,host,main,navigate:async p=>{navigations.push(p);},storage:store});}};
}
test("owner selection has no default or first-native/primary fallback",async()=>{
  const f=fixture();assert.equal(await f.ensure(),false);assert.equal(f.api.current(),null);
  assert.deepEqual(f.calls,["/api/storage-owners"]);assert.match(f.main.innerHTML,/Choose your storage owner/);
  assert.match(f.host.html,/Native &lt;early&gt;/);assert.doesNotMatch(f.host.html,/<early>/);
});

test("reviewed daily workspace opens My ACC without a storage selection step",async()=>{
  const f=fixture();f.catalog.daily_workspace={owner:"later",label:"My ACC"};
  assert.equal(await f.ensure(),true);assert.equal(f.api.current(),"later");
  assert.match(f.host.html,/<details><summary>My ACC · Workspaces/);
  assert.match(f.host.html,/value="later" selected>My ACC/);
  assert.equal(f.navigations.length,0);assert.equal(f.api.token(),0);
});

test("daily Today does not label a subscription awaiting Send as globally AI-disabled",()=>{
  const app=fs.readFileSync(require.resolve("../src/static/app.js"),"utf8"),start=app.indexOf("function renderToday()");
  const code=app.slice(start,app.indexOf("\nfunction ",start+10));
  const main={innerHTML:""};let mounts=0;
  const render=vm.runInNewContext(code+"\nrenderToday;",{main,e:String,state:{nativeCapabilities:{owner_routing:true,role:"native",native_brain_dump:true,native_write:true,native_ai:{experience:"daily",available:false}}},
    window:{ACCNativeBrainDump:{mountEntry(){mounts++;}}},$:()=>({}),api(){throw new Error("No request on render");}});
  render();assert.equal(mounts,1);assert.match(main.innerHTML,/connects when you send/);assert.doesNotMatch(main.innerHTML,/AI replies are currently disabled|requires your approval for each/);
});

test("daily default preserves an explicit other workspace and rejects an invalid identity",async()=>{
  const f=fixture({saved:{owner:"early",manifest_sha256:"a".repeat(64)}});
  f.catalog.daily_workspace={owner:"later",label:"My ACC"};await f.ensure();assert.equal(f.api.current(),"early");
  const bad=fixture();bad.catalog.daily_workspace={owner:"history",label:"My ACC"};
  await assert.rejects(bad.ensure(),/Daily workspace identity/);
  await assert.rejects(bad.ensure(),/Daily workspace identity/);
  assert.equal(bad.api.current(),null);
});
test("explicit selection binds owner and navigates to its existing workspace",async()=>{
  const f=fixture();await f.ensure();f.host.select.value="writing";await f.host.select.fire();
  assert.equal(f.api.current(),"writing");assert.equal(f.api.token(),1);assert.deepEqual(f.navigations,["posts/history"]);
});
test("unsaved or pending work blocks owner changes without changing stored selection",async()=>{
  const f=fixture({saved:{owner:"history",manifest_sha256:"a".repeat(64)},blocked:true});
  await f.ensure();f.host.select.value="early";await f.host.select.fire();
  assert.equal(f.api.current(),"history");assert.equal(f.host.select.value,"history");assert.equal(f.navigations.length,0);
});
test("remembered explicit choice is accepted only for the exact manifest",async()=>{
  const good=fixture({saved:{owner:"later",manifest_sha256:"a".repeat(64)}});assert.equal(await good.ensure(),true);assert.equal(good.api.current(),"later");
  const stale=fixture({saved:{owner:"later",manifest_sha256:"b".repeat(64)}});assert.equal(await stale.ensure(),false);assert.equal(stale.api.current(),null);
});
test("old single-owner hosts remain compatible while transient catalog errors fail closed",async()=>{
  const f=fixture();const old=async()=>{const e=new Error("Unsupported");e.status=403;throw e;};
  assert.equal(await f.api.ensure({request:old,host:f.host,main:f.main}),true);assert.equal(f.api.active(),false);
  const g=fixture();await assert.rejects(g.api.ensure({request:async()=>{throw new Error("Network down");},host:g.host,main:g.main}),/Network down/);
  assert.equal(g.api.current(),null);
});
test("actual app API stamps each request and rejects a delayed response after owner switching",async()=>{
  const app=fs.readFileSync(require.resolve("../src/static/app.js"),"utf8");
  const code=app.slice(app.indexOf("async function api("),app.indexOf("function toast("));
  let owner="early",epoch=1,release,headers;
  const waiting=new Promise(r=>release=r);
  const manager={active:()=>true,current:()=>owner,token:()=>epoch,manifest:()=>"a".repeat(64)};
  const api=vm.runInNewContext(code+"\napi;",{window:{ACCStorageOwners:manager},fetch:async(_path,options)=>{headers=options.headers;await waiting;return {ok:true,json:async()=>({private:"old owner"})};}});
  const pending=api("/api/brain-dump/threads/id");owner="later";epoch++;release();
  await assert.rejects(pending,/Storage owner changed/);assert.equal(headers["X-ACC-Storage-Owner"],"early");assert.equal(headers["X-ACC-Ownership-Manifest"],"a".repeat(64));
});
test("actual BUILD home performs GET only and offers no implicit exploration creation",async()=>{
  const app=fs.readFileSync(require.resolve("../src/static/app.js"),"utf8");
  const code=app.slice(app.indexOf("async function renderBuildHome("),app.indexOf("async function renderBuildProject("));
  const calls=[],host={innerHTML:""};
  const f=fixture();
  const render=vm.runInNewContext(code+"\nrenderBuildHome;",{main:host,state:{nativeCapabilities:{owner_routing:true}},
    api:async(path,opts)=>{calls.push([path,opts]);return [{id:"project",name:"Saved project"}];},window:{ACCStorageOwners:f.api}});
  await render();assert.equal(calls.length,1);assert.equal(calls[0][0],"/api/build/projects");assert.equal(calls[0][1],undefined);
  assert.match(host.innerHTML,/#build\/project\/project/);assert.doesNotMatch(host.innerHTML,/<form/);
});
test("read-only original/BUILD conversations expose saved words without mutation controls",()=>{
  const f=fixture(),host={innerHTML:""};
  f.api.readOnlyConversation(host,{title:"My <project>",turns:[{speaker:"user",created_at:"2026-10-27",text:"Exact <saved> words."}]});
  assert.match(host.innerHTML,/My &lt;project&gt;/);assert.match(host.innerHTML,/Exact &lt;saved&gt; words/);
  assert.doesNotMatch(host.innerHTML,/<textarea|<form|<button/);
});

test("an existing draft URL resumes after the first explicit owner selection",async()=>{
  const f=fixture({path:"#posts/draft/existing-id"});await f.ensure();
  f.host.select.value="writing";await f.host.select.fire();
  assert.deepEqual(f.navigations,["posts/draft/existing-id"]);
});
