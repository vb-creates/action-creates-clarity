"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const source=fs.readFileSync(require.resolve("../src/static/development-handoffs.js"),"utf8");
const decode=s=>s.replace(/&#(\d+);/g,(_,n)=>String.fromCharCode(Number(n)));
function host(){
  return {isConnected:true,nodes:{},html:"",set innerHTML(value){
    this.html=value;this.nodes={};
    for(const m of value.matchAll(/<(button|textarea|select|input)\b([^>]*\bid="([^"]+)"[^>]*)>/g)){
      const events={};this.nodes["#"+m[3]]={value:"",checked:false,disabled:/\bdisabled\b/.test(m[2]),
        addEventListener(n,fn){events[n]=fn;},fire(n){return events[n]?.({target:this,preventDefault(){}});}};
    }
    for(const m of value.matchAll(/<textarea[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/textarea>/g))this.nodes["#"+m[1]].value=decode(m[2]);
  },get innerHTML(){return this.html;},querySelector(s){return this.nodes[s]||null;}};
}
async function setup({requestOverride,owner="native",clipboardFails=false}={}){
  const calls=[],copied=[],history=[],state={tasks:[]};let serial=0;
  const context={console,crypto:{randomUUID:()=>"task-"+(++serial)},confirm:()=>false,
    history:{replaceState:(_a,_b,value)=>history.push(value)},navigator:{clipboard:{writeText:async text=>{if(clipboardFails)throw new Error("Denied");copied.push(text);}}}};
  vm.runInNewContext(source,context);
  const h=host(),conversation={id:"same-id",storage_owner:owner,turns:[
    {id:"user",speaker:"user",input_method:"text",sequence:1,created_at:"2026-11-01T00:00:00Z",text:"My original <words>"},
    {id:"assistant",speaker:"assistant",input_method:"system",sequence:2,text:"Assistant suggestion is not authority"}]};
  const request=async(url,options)=>{
    calls.push({url,options});
    if(requestOverride){const result=await requestOverride(url,options,state);if(result!==undefined)return result;}
    if(!options){if(url.endsWith('/prompt'))return {prompt:"EXACT REVIEWED PACKET"};return {worktree:"existing/worktree",restrictions:["No automatic execution"],tasks:structuredClone(state.tasks)};}
    const data=JSON.parse(options.body);
    if(url.endsWith('/review')){const t=state.tasks[0];assert.equal(data.payload_sha256,t.payload_sha256);t.revision++;t.status=data.action;return structuredClone(t);}
    let saved=state.tasks.find(t=>t.id===data.id);
    if(!saved){saved={...data,revision:0,status:"preview",fresh:true,payload_sha256:"a".repeat(64),events:[]};state.tasks.push(saved);}
    return structuredClone(saved);
  };
  const api=context.ACCDevelopmentHandoffs;
  await api.mount({host:h,conversation,request,ownerScope:owner});
  const q=id=>h.querySelector("#"+id);
  function fill(){q('dev-source').value='user';q('dev-source').fire('change');for(const k of ['objective','business_benefit','scope','acceptance_test']){q('dev-'+k).value=k==='objective'?'<script>task</script>':k;q('dev-'+k).fire('input');}}
  return {h,q,fill,api,calls,copied,state,history,context,conversation,request};
}

test("mount is GET only; preview is escaped, explicit consent is unchecked and only saved user words are offered",async()=>{
  const f=await setup();assert.equal(f.calls.length,1);assert.equal(f.calls[0].options,undefined);
  assert.doesNotMatch(f.h.html,/Assistant suggestion is not authority/);
  f.fill();await f.q('dev-preview').fire('click');
  assert.match(f.h.html,/&#60;script&#62;task&#60;\/script&#62;/);assert.doesNotMatch(f.h.html,/<script>/);
  assert.equal(f.q('dev-consent').checked,false);assert.equal(f.q('dev-approve').disabled,true);
  const writes=f.calls.filter(c=>c.options).length;
  await f.q('dev-approve').fire('click');assert.equal(f.calls.filter(c=>c.options).length,writes);
  assert.equal(f.copied.length,0);
});

test("approve and copy recheck the exact saved prompt without any Codex dispatch; clipboard failure retains a manual fallback",async()=>{
  const f=await setup({clipboardFails:true});f.fill();await f.q('dev-preview').fire('click');
  f.q('dev-consent').checked=true;f.q('dev-consent').fire('change');await f.q('dev-approve').fire('click');
  await f.q('dev-copy').fire('click');
  assert.equal(f.calls.at(-1).options,undefined);assert.match(f.calls.at(-1).url,/\/prompt$/);
  assert.equal(f.q('dev-prompt').value,'EXACT REVIEWED PACKET');assert.match(f.h.html,/Clipboard unavailable/);
  assert.equal(f.calls.filter(c=>c.options).length,2);assert.equal(f.q('dev-objective').value,'<script>task</script>');
});

test("ambiguous preview retries reuse the same task identity and retain wording",async()=>{
  let first=true;
  const f=await setup({requestOverride:async(_url,options)=>{if(options&&!JSON.parse(options.body).action&&first){first=false;throw new Error('Response lost');}}});
  f.fill();await f.q('dev-preview').fire('click');assert.match(f.h.html,/Response lost/);
  assert.equal(f.q('dev-objective').value,'<script>task</script>');await f.q('dev-preview').fire('click');
  const writes=f.calls.filter(c=>c.options);assert.equal(JSON.parse(writes[0].options.body).id,JSON.parse(writes[1].options.body).id);
});

test("pending mutations and retained drafts block navigation; owner namespaces never reuse another owner's wording",async()=>{
  let release;
  const f=await setup({requestOverride:async(_url,options)=>{if(options)await new Promise(resolve=>{release=resolve;});}});
  f.fill();const pending=f.q('dev-preview').fire('click');await new Promise(setImmediate);
  assert.equal(f.api.isPending(),true);assert.equal(f.api.canLeave(),false);assert.equal(f.history.at(-1),'#brain-dump/same-id/codex-task');
  release();await pending;assert.equal(f.api.isDirty(),false);
  f.q('dev-objective').value='A new unsaved edit';f.q('dev-objective').fire('input');assert.equal(f.api.isDirty(),true);assert.equal(f.api.canLeave(),false);
  await f.api.mount({host:f.h,conversation:{...f.conversation,storage_owner:'other'},request:f.request,ownerScope:'other'});
  assert.equal(f.q('dev-objective').value,'');
  await assert.rejects(f.api.mount({host:f.h,conversation:f.conversation,request:f.request,ownerScope:'other'}),/exact workspace/);
});

test("revoked prompt is never copied or left visible as a fresh packet",async()=>{
  const f=await setup({requestOverride:async(url)=>{if(url.endsWith('/prompt'))throw new Error('Handoff revoked');}});
  f.fill();await f.q('dev-preview').fire('click');f.q('dev-consent').checked=true;await f.q('dev-approve').fire('click');
  await f.q('dev-copy').fire('click');assert.deepEqual(f.copied,[]);assert.equal(f.q('dev-prompt'),null);assert.match(f.h.html,/Handoff revoked/);
});

test("actual app router requires the handoff capability and mounts the existing native conversation",async()=>{
  const app=fs.readFileSync(require.resolve('../src/static/app.js'),'utf8');
  const routes=app.slice(app.indexOf('async function route('),app.indexOf('$("#export-button").addEventListener'));
  for(const enabled of [false,true]){
    const h=host(),calls=[],mounts=[],conversation={id:'native-thread',storage_owner:'native'};
    const route=vm.runInNewContext('let routeVersion=0;\n'+routes+'\nroute;',{
      main:h,location:{hash:'#brain-dump/native-thread/codex-task'},state:{nativeCapabilities:{development_handoffs:enabled,storage_owner:'native'}},
      api:async url=>{calls.push(url);return conversation;},document:{title:''},refreshData:async()=>{},setNavigation(){},e:String,$:()=>null,
      window:{ACCPosts:{release(){}},ACCDevelopmentHandoffs:{mount:async options=>{mounts.push(options);}},scrollTo(){}}});
    await route();
    if(enabled){assert.equal(mounts.length,1);assert.equal(mounts[0].conversation,conversation);assert.equal(mounts[0].ownerScope,'native');assert.deepEqual(calls,['/api/brain-dump/threads/native-thread']);}
    else{assert.equal(calls.length,0);assert.equal(mounts.length,0);assert.match(h.html,/separate activation/);}
  }
});
