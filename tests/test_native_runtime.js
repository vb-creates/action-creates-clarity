"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const core=require("../src/static/brain-dump.js"),native=require("../src/static/native-brain-dump.js");
const tick=()=>new Promise(setImmediate);
test('daily context has one-time Notion connection and automatic memory without per-message consent controls',async()=>{
  const ai={billing:'chatgpt_subscription',experience:'daily',available:true,model:'gpt-6.1-sol',remaining:9,native_memory:true,
    subscription:{ready:true,quota:{state:'available',windows:[]}},notion_context:{available:false,notice:'Connect Notion once.'}};
  const f=setup({nativeAI:ai,read:async()=>({status:ai,preview:null}),post:async(url)=>{
    assert.equal(url,'/api/project-context/notion');return {auth_url:'https://mcp.notion.com/authorize?state=synthetic'};
  }});
  await tick();f.type('Keep this draft.');
  assert.match(f.h.html,/relevant saved conversations/);
  assert.equal(f.q('native-ai-consent'),null);
  assert.equal(f.calls.filter(c=>c.options).length,0);
  await f.q('native-notion-connect').fire('click');
  assert.match(f.h.html,/Sign in to Notion once/);
  assert.equal(f.q('conversation-text').value,'Keep this draft.');
  assert.equal(f.calls.filter(c=>c.options).length,1);
  assert.equal(f.calls.filter(c=>/\/ai\/(send|prepare)$/.test(c.url)).length,0);
});
let serial=0;
test('read-only project context uses the existing optional panel without automatic source collection',async()=>{
  const ai={billing:'chatgpt_subscription',experience:'daily',available:true,model:'gpt-6.1-sol',remaining:9,
    subscription:{ready:true,quota:{state:'available',windows:[]}},
    workspace_context:{available:true,notice:'Read-only code and documentation available.'}};
  const f=setup({nativeAI:ai,read:async()=>({status:ai,preview:null}),post:async(url,data)=>{
    assert.equal(url,'/api/project-context/workspace');assert.deepEqual(data,{action:'disconnect'});return {revoked:true};
  }});
  await tick();assert.match(f.h.html,/ACC project view/);assert.equal(f.calls.filter(c=>c.options).length,0);
  await f.q('native-workspace-revoke').fire('click');
  assert.equal(f.calls.filter(c=>c.options).length,1);
  assert.equal(f.calls.filter(c=>/\/ai\/(send|prepare)$/.test(c.url)).length,0);
});
test('saved subscription token counts are disclosed without treating them as a balance',()=>{
  const view=conversation();view.turns=[{id:'reply',sequence:1,speaker:'assistant',text:'Saved reply.',created_at:'2026-10-31T00:00:00Z',
    api_usage:{billing:'chatgpt_subscription',input_tokens:1200,output_tokens:80,total_tokens:1280}}];
  const ai={billing:'chatgpt_subscription',experience:'daily',available:true,model:'gpt-6.1-sol',remaining:9,
    subscription:{ready:true,quota:{state:'available',windows:[]}}};
  const f=setup({view,nativeAI:ai});
  assert.match(f.h.html,/1200 input; 80 output; 1280 total/);
  assert.match(f.h.html,/not your remaining subscription allowance/);
});
const decode=s=>s.replace(/&#39;/g,"'").replace(/&quot;/g,'"').replace(/&gt;/g,">").replace(/&lt;/g,"<").replace(/&amp;/g,"&");
function node(tag="button"){
  const events={};return {tag,value:"",disabled:false,textContent:"",innerHTML:"",isConnected:true,
    addEventListener(name,fn){events[name]=fn;},fire(name,event={}){return events[name]?.({preventDefault(){},...event});}};
}
function host(){
  return {nodes:{},html:"",isConnected:true,
    parse(html){
      for(const m of html.matchAll(/<(button|textarea|input|form|p|div|section|span|h1)\b([^>]*\bid="([^"]+)"[^>]*)>/g)){
        const n=node(m[1]);n.insertAdjacentHTML=(_where,extra)=>{this.html+=extra;this.parse(extra);};n.disabled=/\bdisabled\b/.test(m[2]);this.nodes["#"+m[3]]=n;
      }
      for(const m of html.matchAll(/<textarea[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/textarea>/g))this.nodes["#"+m[1]].value=decode(m[2]);
    },set innerHTML(html){this.html=html;this.nodes={};this.parse(html);},get innerHTML(){return this.html;},
    insertAdjacentHTML(_where,html){this.html+=html;this.parse(html);},
    querySelector(s){return this.nodes[s]||null;},
    querySelectorAll(s){if(s==="input,textarea,select,button")return Object.values(this.nodes).filter(n=>["input","textarea","select","button"].includes(n.tag));throw new Error(s);}};
}
function storage(){
  const values=new Map();return {get length(){return values.size;},key(i){return [...values.keys()][i];},
    getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)};
}
function conversation(id="native-"+(++serial)){
  return {id,title:"My <native> conversation",date:"2026-10-27",purpose:"daily_brain_dump",status:"active",
    brain_dump:{version:2,paused_at:null},turns:[],discoveries:[],storage_owner:"synthetic-owner"};
}
function setup({post,navigate=async()=>true,view=conversation(),read,store=storage(),ownerScope="",nativeAI=null,developmentHandoffs=false}={}){
  const h=host(),calls=[];let saved=structuredClone(view);
  const request=async(url,options)=>{
    calls.push({url,options});if(!options)return read?read(url):structuredClone(saved);
    if(post)return post(url,JSON.parse(options.body),value=>{saved=value;});
    const data=JSON.parse(options.body);
    if(url.endsWith("/turns")){
      const fresh=structuredClone(saved);
      fresh.turns.push({id:"user-"+fresh.turns.length,conversation_id:fresh.id,sequence:fresh.turns.length+1,speaker:"user",text:data.text,input_method:"text",created_at:"2026-10-27T00:00:00Z"});
      saved=fresh;return {conversation:structuredClone(saved),response:{ready_to_finalize:false}};
    }
    saved.brain_dump.paused_at=url.endsWith("/pause")?"2026-10-27":null;return structuredClone(saved);
  };
  const controller=native.mount({host:h,conversation:view,request,navigate,storage:store,ownerScope,nativeAI,developmentHandoffs});
  return {h,calls,request,controller,store,q:s=>h.querySelector("#"+s),type(text){this.q("conversation-text").value=text;this.q("conversation-text").fire("input");}};
}
test("native renderer is actual V2 and mounting never submits or generates",()=>{
  const f=setup();assert.equal(f.calls.length,0);assert.match(f.h.html,/My &lt;native&gt; conversation/);
  assert.match(f.h.html,/AI replies are unavailable offline/);assert.equal(core.apiBase(f.controller.view()),"/api/brain-dump/threads/"+f.controller.view().id);
});

test('development task entry requires the explicit server capability and never submits on mount',()=>{
  const disabled=setup();assert.doesNotMatch(disabled.h.html,/Prepare a Codex task/);
  const enabled=setup({developmentHandoffs:true});assert.match(enabled.h.html,/Prepare a Codex task/);
  assert.equal(enabled.calls.length,0);
});
test('Enter sends once; Shift+Enter and composing text do not submit',async()=>{
  const f=setup();f.type('One intentional message.');
  await f.q('conversation-text').fire('keydown',{key:'Enter',shiftKey:true});
  await f.q('conversation-text').fire('keydown',{key:'Enter',isComposing:true});
  assert.equal(f.calls.filter(call=>call.options).length,0);
  await f.q('conversation-text').fire('keydown',{key:'Enter'});
  assert.equal(f.calls.filter(call=>call.options).length,1);
  assert.equal(f.controller.view().turns[0].text,'One intentional message.');
});
test('a resolved subscription limit clears the old warning without submitting the retained draft',async()=>{
  let refreshed=false;
  const limited={billing:'chatgpt_subscription',experience:'daily',available:false,model:'gpt-6.1-sol',remaining:9991,
    subscription:{ready:false,limit_reached:true,notice:'Usage limit reached. Review ChatGPT usage settings.',quota:{state:'limit_reached',windows:[]}}};
  const fresh={...limited,available:true,subscription:{ready:true,limit_reached:false,quota:{state:'available',windows:[]}}};
  const f=setup({nativeAI:limited,read:async url=>url.endsWith('/ai')?{status:refreshed?fresh:limited,preview:null}:conversation(),
    post:async url=>{assert.equal(url,'/api/brain-dump/ai/subscription');return {};}});
  await tick();f.type('Keep my unsent words.');await f.q('conversation-form').fire('submit');
  assert.match(f.q('conversation-error').textContent,/ChatGPT\/Codex subscription allowance/);
  assert.equal(f.q('conversation-text').value,'Keep my unsent words.');
  refreshed=true;await f.q('native-subscription-refresh').fire('click');
  assert.match(f.q('conversation-error').textContent,/available again/);
  assert.equal(f.q('conversation-text').value,'Keep my unsent words.');
  assert.equal(f.calls.filter(call=>/\/ai\/(prepare|send)$/.test(call.url)).length,0);
});
test("sending retains exact text and late typing while a delayed response is pending",async()=>{
  let release;const wait=new Promise(r=>release=r);
  const f=setup({post:async(url,data,save)=>{await wait;const v=structuredClone(f.controller.view());v.turns.push({id:"saved",conversation_id:v.id,sequence:1,speaker:"user",input_method:"text",text:data.text});save(v);return {conversation:v};}});
  f.type("  Exact submitted words.\nStill uncertain.");const sending=f.q("conversation-form").fire("submit");
  assert.equal(f.q("conversation-text").disabled,false);assert.equal(f.q('brain-dump-send-text').disabled,true);
  f.type("Late words must stay");release();await sending;
  assert.equal(f.controller.view().turns[0].text,"  Exact submitted words.\nStill uncertain.");
  assert.equal(f.q("conversation-text").value,"Late words must stay");assert.equal(f.q("conversation-text").disabled,false);
});
test("failed reply delivery confirms the saved turn without automatically posting twice",async()=>{
  let commits=0;const f=setup({post:async(url,data,save)=>{commits++;const v=structuredClone(f.controller.view());v.turns.push({id:"confirmed",conversation_id:v.id,sequence:1,speaker:"user",input_method:"text",text:data.text});save(v);throw new Error("Lost response");}});
  f.type("My saved words.");await f.q("conversation-form").fire("submit");
  assert.equal(commits,1);assert.equal(f.q("conversation-text").value,"");assert.match(f.q("conversation-error").textContent,/confirmed saved/);
});
test("ambiguous failed response preserves browser recovery and performs no automatic resend",async()=>{
  const f=setup({post:async()=>{throw new Error("Connection failed");},read:async()=>{throw new Error("Still unavailable");}});
  f.type("Keep this exact unsent thought.");await f.q("conversation-form").fire("submit");
  assert.equal(f.calls.filter(c=>c.options).length,1);
  assert.equal(core.pendingSubmissions(f.store,f.controller.view().id)[0].text,"Keep this exact unsent thought.");
  assert.equal(f.q("conversation-text").value,"Keep this exact unsent thought.");assert.equal(f.q("conversation-text").disabled,false);assert.equal(f.q('brain-dump-send-text').disabled,true);
});
test("pause failure unlocks and preserves unsent writing",async()=>{
  const f=setup({post:async()=>{throw new Error("Pause failed");}});
  f.type("Keep my unsent browser draft.");await f.q("brain-dump-pause").fire("click");
  assert.equal(f.q("conversation-text").value,"Keep my unsent browser draft.");assert.equal(f.q("conversation-text").disabled,false);
});
test("successful pause keeps old textarea locked through delayed destination navigation",async()=>{
  let release;const waiting=new Promise(r=>release=r);
  const f=setup({navigate:async()=>waiting});
  f.type("Unsent draft before leaving.");const pausing=f.q("brain-dump-pause").fire("click");await tick();
  assert.equal(f.q("conversation-text").disabled,true);assert.equal(f.controller.pending(),true);
  release(true);await pausing;
  assert.equal(f.store.getItem("acc-conversation-draft-v1:"+f.controller.view().id),"Unsent draft before leaving.");
});
test("failed navigation after pause retains draft and permits explicit reopen",async()=>{
  const f=setup({navigate:async()=>{throw new Error("Navigation failed");}});
  f.type("My draft survives navigation failure.");await f.q("brain-dump-pause").fire("click");
  assert.match(f.h.html,/unsent draft in this browser/);assert.equal(f.store.getItem("acc-conversation-draft-v1:"+f.controller.view().id),"My draft survives navigation failure.");assert.equal(f.controller.pending(),false);
  await f.q("brain-dump-reopen").fire("click");assert.equal(f.q("conversation-text").value,"My draft survives navigation failure.");
});
test("browser refresh remounts exact stored draft without creating a new conversation",()=>{
  const f=setup();f.type("  Exact browser draft.\nNo made-up memory.");
  delete require.cache[require.resolve("../src/static/native-brain-dump.js")];
  const fresh=require("../src/static/native-brain-dump.js"),h=host(),calls=[];
  fresh.mount({host:h,conversation:f.controller.view(),storage:f.store,request:async(...a)=>{calls.push(a);},navigate:async()=>true});
  assert.equal(h.querySelector("#conversation-text").value,"  Exact browser draft.\nNo made-up memory.");assert.equal(calls.length,0);
});
test("actual ACC router mounts native continuation via native endpoint",async()=>{
  const h=host(),view=conversation(),calls=[],app=fs.readFileSync(require.resolve("../src/static/app.js"),"utf8");
  const routes=app.slice(app.indexOf("async function route("),app.indexOf('$("#export-button").addEventListener'));
  const location={hash:"#brain-dump/"+view.id};
  const route=vm.runInNewContext("let routeVersion=0;\n"+routes+"\nroute;",{main:h,location,
    state:{sessions:[],nativeCapabilities:{native_brain_dump:true,native_same_store_writing:true}},
    api:async(url)=>{calls.push(url);return view;},document:{title:""},refreshData:async()=>{},setNavigation(){},e:String,$:()=>null,
    history:{replaceState(){}},window:{ACCNativeBrainDump:native,ACCPosts:{release(){}},scrollTo(){}}});
  assert.equal(await route(),true);assert.deepEqual(calls,["/api/brain-dump/threads/"+view.id]);
  assert.match(h.html,/Your next written thought/);
});
test("actual router refuses navigation while a native save is pending",async()=>{
  let release;const waiting=new Promise(r=>release=r);
  const f=setup({post:async(_url,data)=>{await waiting;const v=conversation(f.controller.view().id);v.turns=[{id:"saved",conversation_id:v.id,sequence:1,speaker:"user",input_method:"text",text:data.text}];return {conversation:v};}});
  f.type("Wait for my save.");const pending=f.q("conversation-form").fire("submit");
  const app=fs.readFileSync(require.resolve("../src/static/app.js"),"utf8");
  const routes=app.slice(app.indexOf("async function route("),app.indexOf('$("#export-button").addEventListener'));
  let reads=0;
  const route=vm.runInNewContext("let routeVersion=0;\n"+routes+"\nroute;",{location:{hash:"#posts"},
    refreshData:async()=>{reads++;},window:{ACCNativeBrainDump:native}});
  assert.equal(await route(),false);assert.equal(reads,0);release();await pending;
});

test("browser storage failure blocks Save and leave without discarding unsent words",async()=>{
  const store={length:0,key(){return null;},getItem(){return null;},setItem(){throw new Error("Storage denied");},removeItem(){}};
  const f=setup({store});f.type("These words cannot be discarded.");
  await f.q("brain-dump-pause").fire("click");
  assert.equal(f.calls.length,0);assert.equal(f.q("conversation-text").value,"These words cannot be discarded.");
  assert.equal(f.controller.canLeave(),false);assert.equal(f.controller.pending(),false);
});

test("thinking recovery is never automatic and cancellation requires confirmation",async()=>{
  const view=conversation();view.status="thinking";view.response_attempt_id="attempt-one";
  view.turns=[{id:"user-one",conversation_id:view.id,sequence:1,speaker:"user",input_method:"text",text:"Saved pending words."}];
  const f=setup({view});assert.equal(f.calls.length,0);
  const previous=globalThis.confirm;globalThis.confirm=()=>false;
  try{await f.q("native-recover").fire("click");assert.equal(f.calls.length,0);}finally{globalThis.confirm=previous;}
});
test("explicit recovery sends only displayed attempt/message IDs and never retries automatically",async()=>{
  const view=conversation();view.status="thinking";view.response_attempt_id="attempt-one";
  view.turns=[{id:"user-one",conversation_id:view.id,sequence:1,speaker:"user",input_method:"text",text:"Keep my saved message."}];
  let payload;
  const f=setup({view,post:async(url,data,save)=>{assert.match(url,/\/recover$/);payload=data;const v=structuredClone(view);v.status="response_failed";v.response_attempt_id=null;save(v);return v;}});
  const previous=globalThis.confirm;globalThis.confirm=()=>true;
  try{await f.q("native-recover").fire("click");}finally{globalThis.confirm=previous;}
  assert.deepEqual(payload,{attempt_id:"attempt-one",user_turn_id:"user-one"});
  assert.equal(f.calls.length,1);assert.deepEqual(f.controller.view().turns,view.turns);
  assert.match(f.q("conversation-error").textContent,/nothing was resent/);assert.ok(f.q("conversation-retry"));
});
test("owner-scoped browser drafts never cross equal conversation IDs and leave legacy copies untouched",async()=>{
  const shared=storage(),id="same-id-different-owners";
  shared.setItem("acc-conversation-draft-v1:"+id,"Unscoped legacy draft retained.");
  const early=setup({view:{...conversation(id),storage_owner:"early"},ownerScope:"early",store:shared});
  assert.equal(early.q("conversation-text").value,"");early.type("Only the early owner's unsent words.");
  await early.q("brain-dump-pause").fire("click");
  const later=setup({view:{...conversation(id),storage_owner:"later"},ownerScope:"later",store:shared});
  assert.equal(later.q("conversation-text").value,"");
  const reopened=setup({view:{...conversation(id),storage_owner:"early"},ownerScope:"early",store:shared});
  assert.equal(reopened.q("conversation-text").value,"Only the early owner's unsent words.");
  assert.equal(shared.getItem("acc-conversation-draft-v1:"+id),"Unscoped legacy draft retained.");
});

const aiAllowance={available:true,model:"gpt-6.1-sol",remaining:4};
function aiPreview(view,text="Actual selected words."){
  const v=structuredClone(view);
  if(!v.turns.length)v.turns.push({id:"user-ai",conversation_id:v.id,sequence:1,speaker:"user",text,input_method:"text",created_at:"2026-10-27T00:00:00Z"});
  v.status="thinking";
  return {ticket:{id:"ticket-ai",request_sha256:"a".repeat(64)},conversation:v,model:"gpt-6.1-sol",maximum_estimate_usd:.23648,
    context:{recent_turns:v.turns.map(t=>({...t,turn_id:t.id,text_start:0,text_end:t.text.length})),historical_user_statements:[],
      context_limits:{older_turns_omitted:0}}};
}
test("armed native UI loads authorization status only and preserves text typed during delayed GET",async()=>{
  let release;const waiting=new Promise(r=>release=r);
  const f=setup({nativeAI:aiAllowance,read:async()=>{await waiting;return {status:aiAllowance,preview:null};}});
  f.type("Unsent real thought.");release();await tick();
  assert.equal(f.q("conversation-text").value,"Unsent real thought.");
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].options,undefined);
  assert.equal(f.q("native-ai-consent"),null);
});
test("AI preparation saves first, requires separate consent, and retains late text through provider wait",async()=>{
  let pending,release;const waiting=new Promise(r=>release=r),initial=conversation();
  const f=setup({nativeAI:aiAllowance,view:initial,
    read:async url=>url.endsWith("/ai")?{status:aiAllowance,preview:pending||null}:pending?.conversation||initial,
    post:async(url,data,save)=>{
      if(url.endsWith("/prepare")){pending=aiPreview(initial,data.text);save(pending.conversation);return pending;}
      if(url.endsWith("/send")){await waiting;const v=structuredClone(pending.conversation);v.status="active";v.turns.push({id:"assistant",speaker:"assistant",text:"A grounded reply."});save(v);pending=null;return {conversation:v,mode:"ai",model:"gpt-6.1-sol"};}
      throw Error("Unexpected action");
    }});
  await tick();f.type("My actual thought.");
  await f.q("conversation-form").fire("submit");
  assert.equal(f.calls.filter(c=>c.options).length,1);
  assert.equal(f.calls.find(c=>c.options).url.endsWith("/prepare"),true);
  await f.q("native-ai-send").fire("click");
  assert.equal(f.calls.filter(c=>c.url.endsWith("/send")).length,0);
  f.q("native-ai-consent").checked=true;
  const sending=f.q("native-ai-send").fire("click");
  assert.equal(f.q("conversation-text").disabled,false);assert.equal(f.q('brain-dump-send-text').disabled,true);
  f.type("Late unsent continuation.");
  release();await sending;
  assert.equal(f.q("conversation-text").value,"Late unsent continuation.");
  const sent=f.calls.find(c=>c.url.endsWith("/send"));
  assert.equal(JSON.parse(sent.options.body).consent,true);
  assert.equal(JSON.parse(sent.options.body).request_sha256,"a".repeat(64));
});
test("reopening a prepared AI request never sends and renders selected text escaped",async()=>{
  const view=conversation(),preview=aiPreview(view,"<img src=x onerror=alert(1)>");
  const f=setup({nativeAI:aiAllowance,view:preview.conversation,read:async()=>({status:aiAllowance,preview})});
  await tick();
  assert.equal(f.calls.filter(c=>c.options).length,0);
  assert.match(f.h.html,/Exact selected conversation messages/);
  assert.equal(f.h.html.includes("<img src=x"),false);
  assert.doesNotMatch(f.h.html,/id="native-ai-consent"[^>]*\bchecked\b/);
});
test("failed AI withdrawal keeps unsent text and never retries or generates",async()=>{
  const view=conversation(),preview=aiPreview(view);
  const f=setup({nativeAI:aiAllowance,view:preview.conversation,
    read:async()=>({status:aiAllowance,preview}),post:async()=>{throw Error("Withdrawal unavailable");}});
  await tick();f.type("Keep my unsent correction.");
  await f.q("native-ai-revoke").fire("click");
  assert.equal(f.q("conversation-text").value,"Keep my unsent correction.");
  assert.equal(f.calls.filter(c=>c.options).length,1);
  assert.equal(f.calls.filter(c=>c.url.endsWith("/send")).length,0);
});



test('Copy writes the exact response text without submitting a request',async()=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'navigator');let copied;
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{clipboard:{writeText:async text=>{copied=text;}}}});
  try{
    const view=conversation();view.turns=[{id:'a',speaker:'assistant',text:'Exact <reply>\nsecond line.'}];
    const f=setup({view});await f.q('acc-copy-turn-0').fire('click');
    assert.equal(copied,view.turns[0].text);assert.equal(f.calls.length,0);
  }finally{if(original)Object.defineProperty(globalThis,'navigator',original);else delete globalThis.navigator;}
});


test('pasted screenshot stays a local draft across remount and can be removed without sending',async()=>{
  const oldDocument=globalThis.document,oldBitmap=globalThis.createImageBitmap;
  const data='data:image/jpeg;base64,'+Buffer.from([255,216,255,...Array(20).fill(0),255,217]).toString('base64');
  globalThis.createImageBitmap=async()=>({width:100,height:50,close(){}});
  globalThis.document={createElement:()=>({getContext:()=>({fillRect(){},drawImage(){}}),toDataURL:()=>data})};
  try{
    const ai={billing:'chatgpt_subscription',experience:'daily',available:true,image_attachments:true,subscription:{ready:true,quota:{windows:[]}}};
    const view=conversation(),store=storage(),read=async()=>({status:ai});
    const f=setup({view,store,nativeAI:ai,read});f.type('Inspect my screenshot.');
    await f.q('acc-image-picker').fire('change',{target:{files:[{name:'Screenshot.png',type:'image/png',size:100}]}});
    assert.match(f.h.html,/Remove screenshot/);assert.equal(f.calls.filter(c=>c.options).length,0);
    const reopened=setup({view,store,nativeAI:ai,read});
    assert.match(reopened.h.html,/Remove screenshot/);assert.equal(reopened.q('conversation-text').value,'Inspect my screenshot.');
    reopened.q('acc-remove-image-0').fire('click');assert.doesNotMatch(reopened.h.html,/Remove screenshot/);
    assert.equal(reopened.calls.filter(c=>c.options).length,0);
  }finally{globalThis.document=oldDocument;globalThis.createImageBitmap=oldBitmap;}
});
