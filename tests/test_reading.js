"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm"),crypto=require("node:crypto");
const reading=require("../src/static/learn-reading.js");
const tick=()=>new Promise(setImmediate);
const decode=s=>s.replace(/&#39;/g,"'").replace(/&quot;/g,'"').replace(/&gt;/g,">").replace(/&lt;/g,"<").replace(/&amp;/g,"&").replace(/\r\n?/g,"\n");
function node(){
  const events={};return {value:"",checked:false,disabled:false,innerHTML:"",textContent:"",isConnected:true,attributes:{},
    addEventListener(name,fn){events[name]=fn;},fire(name){return events[name]?.({preventDefault(){}});},getAttribute(name){return this.attributes[name];}};
}
function host(){
  return {isConnected:true,nodes:{},questions:[],set innerHTML(html){
    this.html=html;this.nodes=Object.fromEntries([...html.matchAll(/\b(data-reading-[a-z-]+)(?=[\s=>])/g)].map(m=>["["+m[1]+"]",node()]));
    for(const m of html.matchAll(/<textarea[^>]*\b(data-reading-[a-z-]+)[^>]*>([\s\S]*?)<\/textarea>/g))this.nodes["["+m[1]+"]"].value=decode(m[2]);
    for(const m of html.matchAll(/<input\b([^>]+)>/g)){
      const key=m[1].match(/\b(data-reading-[a-z-]+)(?=[\s=>])/);if(!key)continue;
      const n=this.nodes["["+key[1]+"]"];n.checked=/\bchecked\b/.test(m[1]);
      const value=m[1].match(/\bvalue="([^"]*)"/);if(value)n.value=decode(value[1]);
    }
    this.questions=[...html.matchAll(/<button[^>]*data-reading-question="([^"]+)"[^>]*data-reading-resolved="([^"]+)"[^>]*>/g)].map(m=>{
      const n=node();n.attributes={"data-reading-question":m[1],"data-reading-resolved":m[2]};return n;
    });
  },get innerHTML(){return this.html;},querySelector(s){return this.nodes[s]||null;},querySelectorAll(s){
    if(s==="input,textarea,select,button")return [...Object.values(this.nodes),...this.questions];
    if(s==="[data-reading-question]")return this.questions;
    throw new Error(s);
  }};
}
function activity(){
  const positions=[0,1,2].map(i=>({id:"position-"+i,label:"Exact section "+(i+1),ordinal:i+1,excerpt:i?"":"Synthetic passage only.",read:false,discussed:false,last_event_id:null,read_revision:null}));
  return {id:"activity",source_id:"source",title:"My reading",revision:1,source:{id:"source",title:"My actual edition",reference:"https://example.invalid/edition",
    edition:"Edition one",catalog_complete:true,authorization:{revision:1,allowed:true}},positions,notes:[],unresolved_questions:[],history:[],
    last_confirmed_position:null,next_unread:positions[0],next_known_listed:positions[0],next_notice:"Next in your supplied complete catalog."};
}
function setup({onEvent,onRead,view=activity(),start=false,recommendation=null,storageMap=new Map()}={}){
  const h=host(),calls=[],navigation=[];let current=structuredClone(view),count=0;
  const request=async(url,options)=>{
    calls.push({url,options});
    if(!options)return onRead?onRead(current):structuredClone(current);
    const body=JSON.parse(options.body);
    if(url==="/api/learn/reading")return {activity:current,applied_revision:1};
    if(url.endsWith("/permission")){current.source.authorization={revision:current.source.authorization.revision+1,allowed:body.allowed};return current.source.authorization;}
    if(onEvent)return onEvent(body,current);
    current.revision++;
    const event={id:"event-"+current.revision,revision:current.revision,kind:body.kind,position_id:body.position?.id||null,
      target_event_id:body.target_event_id||body.question_id||null,saved_at:"2026-10-27T08:00:00Z",data:{...body}};
    current.history.push(event);
    if(body.kind==="progress"){
      const p=current.positions.find(p=>p.id===body.position.id);p.read=body.read||p.read;p.discussed=body.discussed||p.discussed;p.last_event_id=event.id;
      if(body.read)current.last_confirmed_position=p;
      current.next_unread=current.positions.find(p=>!p.read)||null;
    }
    if(body.kind==="note"){
      const note={...event,text:body.text,note_kind:body.note_kind,resolved:false};current.notes.push(note);
      if(body.note_kind==="question")current.unresolved_questions.push(note);
    }
    return {activity:structuredClone(current),applied_revision:current.revision,event_id:event.id};
  };
  const storage={getItem:k=>storageMap.get(k)||null,setItem:(k,v)=>storageMap.set(k,v)};
  const controller=reading.mount({host:h,activity:start?null:current,items:[],recommendation,request,
    navigate:p=>navigation.push(p),storage,hash:async v=>crypto.createHash("sha256").update(v).digest("hex"),identify:()=>"request-"+(++count)});
  const q=n=>h.querySelector("[data-reading-"+n+"]");
  return {h,calls,navigation,controller,q,storage,storageMap,remote:(change)=>change(current)};
}
test("opening and displaying a retained passage makes no request or completion claim",()=>{
  const s=setup();assert.equal(s.calls.length,0);
  assert.match(s.h.html,/No reading confirmed yet/);assert.match(s.q("passage").innerHTML,/Synthetic passage only/);
  assert.equal(s.q("read").checked,false);assert.equal(s.q("discussed").checked,false);
  s.q("position").value="position-2";s.q("position").fire("change");
  assert.equal(s.calls.length,0);assert.equal(s.controller.view().last_confirmed_position,null);
});
test("confirmation requires explicit reading or discussion and sends the retained position identity",async()=>{
  const s=setup();await s.q("confirm").fire("click");assert.equal(s.calls.length,0);
  s.q("discussed").checked=true;await s.q("confirm").fire("click");
  const body=JSON.parse(s.calls[0].options.body);
  assert.deepEqual(body.position,{id:"position-0",label:null});assert.equal(body.read,false);assert.equal(body.discussed,true);
  assert.equal(body.revision,1);assert.equal(body.authorization_revision,1);assert.equal(s.q("read").checked,false);
});
test("saving reading progress preserves unrelated unsaved note and correction text",async()=>{
  const s=setup();s.q("note").value="My unsaved personal question?";s.q("reason").value="An unsaved explanation.";
  s.q("read").checked=true;await s.q("confirm").fire("click");
  assert.equal(s.q("note").value,"My unsaved personal question?");assert.equal(s.q("reason").value,"An unsaved explanation.");
  assert.equal(s.controller.view().revision,2);assert.equal(s.q("read").checked,false);
});
test("notes are exact user words, separately typed and never mark a position read",async()=>{
  const s=setup();s.q("note-kind").value="reflection";const exact="  My reflection.\nStill uncertain. 😀";s.q("note").value=exact;
  await s.q("save-note").fire("click");
  const body=JSON.parse(s.calls[0].options.body);
  assert.equal(body.text,exact);assert.equal(body.kind,"note");assert.equal(body.note_kind,"reflection");
  assert.equal(s.controller.view().last_confirmed_position,null);assert.equal(s.q("note").value,"");
  assert.ok([...s.storageMap.keys()].every(k=>!k.includes("My reflection")&&/^acc-reading-v1:[0-9a-f]{64}$/.test(k)));
});
test("correction carries the exact old event, replacement flags and user reason",async()=>{
  const s=setup();s.q("read").checked=true;await s.q("confirm").fire("click");
  s.q("target").value="event-2";s.q("reason").value="I actually stopped earlier.";s.q("read").checked=false;s.q("discussed").checked=false;
  await s.q("correct").fire("click");
  const body=JSON.parse(s.calls.at(-1).options.body);
  assert.equal(body.kind,"correction");assert.equal(body.target_event_id,"event-2");assert.equal(body.reason,"I actually stopped earlier.");
  assert.equal(body.read,false);assert.equal(body.discussed,false);
});
test("stale save and failed reopen retain unsaved note text and old revision until deliberate successful reload",async()=>{
  let failRead=true;
  const s=setup({onEvent:async()=>{throw new Error("Reading history changed elsewhere.");},onRead:async a=>{if(failRead)throw new Error("Read unavailable");return structuredClone(a);}});
  s.q("note").value="Keep these unsaved words.";await s.q("save-note").fire("click");
  assert.equal(s.q("note").value,"Keep these unsaved words.");assert.equal(s.controller.view().revision,1);
  assert.equal(s.q("save-note").disabled,false);assert.match(s.q("message").textContent,/changed elsewhere/);
  await s.q("reload").fire("click");assert.equal(s.controller.view().revision,1);assert.equal(s.q("note").value,"Keep these unsaved words.");
  failRead=false;s.remote(a=>{a.revision=5;});await s.q("reload").fire("click");
  assert.equal(s.controller.view().revision,5);assert.equal(s.q("note").value,"Keep these unsaved words.");
});
test("pending saves lock fields, double clicks dispatch once, and a navigation lock survives the response",async()=>{
  let release;
  const s=setup({onEvent:(_body,a)=>new Promise(resolve=>{release=()=>resolve({activity:{...a,revision:2}});})});
  s.q("note").value="Saved words.";const pending=s.q("save-note").fire("click");await tick();
  await s.q("save-note").fire("click");assert.equal(s.calls.length,1);
  assert.equal(s.q("note").disabled,true);assert.equal(s.controller.pending(),true);
  s.controller.lock();release();await pending;
  assert.equal(s.q("note").disabled,true);assert.equal(s.q("save-note").disabled,true);
});
test("lost responses reuse the exact request ID and storage failure prevents a save",async()=>{
  const seen=[];
  const s=setup({onEvent:async body=>{seen.push(body.request_id);throw new Error("Lost response");}});
  s.q("note").value="Keep me.";await s.q("save-note").fire("click");await s.q("save-note").fire("click");
  assert.equal(seen.length,2);assert.equal(seen[0],seen[1]);assert.equal(s.q("note").value,"Keep me.");
  s.storage.getItem=()=>{throw new Error("Storage unavailable");};await s.q("save-note").fire("click");assert.equal(seen.length,2);
});
test("revoked source is read-only, and renewing local permission preserves unsaved form text",async()=>{
  const a=activity();a.source.authorization.allowed=false;
  const s=setup({view:a});assert.equal(s.q("save-note").disabled,true);assert.equal(s.q("confirm").disabled,true);
  s.q("note").value="My draft remains.";s.q("permission").checked=true;await s.q("authorize").fire("click");
  assert.equal(s.q("note").value,"My draft remains.");assert.equal(s.q("save-note").disabled,false);
  const body=JSON.parse(s.calls[0].options.body);assert.deepEqual({revision:body.revision,allowed:body.allowed},{revision:1,allowed:true});
});
test("source registration requires local consent and returns a link without automatic navigation or completion",async()=>{
  const s=setup({start:true});assert.equal(s.controller.dirty(),false);
  s.q("title").value="My book";s.q("reference").value="ISBN: synthetic";s.q("activity-title").value="My reading";
  s.q("catalog").value="Section A\nSection B";s.q("complete").checked=true;
  await s.h.querySelector("[data-reading-create]").fire("submit");assert.equal(s.calls.length,0);
  s.q("allow").checked=true;await s.h.querySelector("[data-reading-create]").fire("submit");
  const body=JSON.parse(s.calls[0].options.body);
  assert.equal(body.allow_local,true);assert.equal(body.source.type,"manual");assert.equal(body.catalog_complete,true);assert.equal(body.catalog.length,2);
  assert.equal(s.navigation.length,0);assert.match(s.q("message").innerHTML,/#learn\/reading\/activity/);
  assert.equal(s.controller.dirty(),false);s.q("title").value="New unsaved change";assert.equal(s.controller.dirty(),true);
});
test("a saved recommendation uses its real identity without retyping or overriding citation metadata",async()=>{
  const s=setup({start:true,recommendation:{id:"recommendation",source_title:"Retained exact source",publisher:"Publisher",source_url:"https://example.invalid/source"}});
  assert.equal(s.controller.dirty(),false);s.q("allow").checked=true;
  await s.h.querySelector("[data-reading-create]").fire("submit");
  const body=JSON.parse(s.calls[0].options.body);assert.deepEqual(body.source,{type:"recommendation",recommendation_id:"recommendation"});
  assert.equal(body.catalog_complete,false);assert.equal(body.catalog.length,0);
});
test("partial catalog and unstructured positions never display an invented successor",()=>{
  const a=activity();a.source.catalog_complete=false;a.next_unread=null;a.last_confirmed_position={...a.positions[2],label:"Chapter 3 verse 17"};
  a.next_notice="Exact next unread is unknown.";
  const html=reading.activityHtml(a);
  assert.match(html,/Unknown/);assert.doesNotMatch(html,/verse 18/);
  assert.match(html,/Next known listed position/);
});
test("source links, excerpts, notes and correction history are escaped; unsupported URL schemes stay plain text",()=>{
  const a=activity();a.source.reference="javascript:alert(1)";a.source.title="<img src=x onerror=bad()>";
  a.positions[0].excerpt="<script>bad()</script>";a.history=[{id:"event",revision:2,kind:"correction",position_id:"position-0",target_event_id:"prior",
    saved_at:"saved",data:{read:true,discussed:false,reason:"<img src=x>"}}];
  a.notes=[{id:"note",position_id:"position-0",note_kind:"note",text:"<script>note</script>",saved_at:"then"}];
  const html=reading.activityHtml(a);
  assert.doesNotMatch(html,/href="javascript:|<img src=x|<script>/);assert.match(html,/&lt;script&gt;/);
  assert.equal(reading.safeUrl("https://user:password@example.invalid"),null);
  assert.equal(reading.safeUrl("https://example.invalid/source"),"https://example.invalid/source");
});
test("actual app router opens and resumes the reading activity through GET only in LEARN",async()=>{
  const h=host(),a=activity(),calls=[],nav=[];
  const app=fs.readFileSync(require.resolve("../src/static/app.js"),"utf8");
  const routes=app.slice(app.indexOf("async function route("),app.indexOf('$("#export-button").addEventListener'));
  const location={hash:"#learn/reading/activity"};
  const request=async(url,options)=>{calls.push({url,options});assert.equal(options,undefined);return a;};
  const route=vm.runInNewContext("let routeVersion=0;\n"+routes+"\nroute;",{main:h,location,state:{sessions:[]},api:request,document:{title:""},
    refreshData:async()=>{},setNavigation:view=>nav.push(view),e:String,$:()=>null,
    window:{ACCPosts:{release(){}},ACCReading:reading,scrollTo(){}}});
  await route();
  assert.deepEqual(nav,["learn"]);assert.equal(calls.length,1);assert.match(calls[0].url,/api\/learn\/reading\/activity/);
  assert.match(h.html,/Where you left off/);assert.equal(reading.canLeave(),true);
});
test("existing LEARN cards keep recommendation discussion and add an explicit reading action",()=>{
  const app=fs.readFileSync(require.resolve("../src/static/app.js"),"utf8");
  const cards=app.slice(app.indexOf("function learnRecommendationCards("),app.indexOf("function learnRefreshButton("));
  const render=vm.runInNewContext(cards+"\nlearnRecommendationCards;",{e:v=>String(v)});
  const html=render([{id:"recommendation",title:"Title",source_title:"Source",source_url:"https://example.invalid",publisher:"Publisher"}]);
  assert.match(html,/#learn\/reading\/new\?recommendation=recommendation/);assert.match(html,/data-learn-discuss="recommendation"/);
});

test("a host without the reading module reports the integration dependency instead of pretending reading is available",async()=>{
  const h=host(),app=fs.readFileSync(require.resolve("../src/static/app.js"),"utf8");
  const routes=app.slice(app.indexOf("async function route("),app.indexOf('$("#export-button").addEventListener'));
  const route=vm.runInNewContext("let routeVersion=0;\n"+routes+"\nroute;",{main:h,location:{hash:"#learn/reading"},state:{sessions:[]},
    api:async()=>{throw new Error("No reading request should run without the module.");},document:{title:""},refreshData:async()=>{},setNavigation(){},e:String,$:()=>null,
    window:{ACCPosts:{release(){}},scrollTo(){}}});
  await route();assert.match(h.html,/Reading history is unavailable/);assert.match(h.html,/shared Brain Dump integration/);
});
