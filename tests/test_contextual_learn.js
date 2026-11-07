"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const learn=require("../src/static/contextual-learn.js");
const tick=()=>new Promise(setImmediate);
function host(){
  const view={isConnected:true,nodes:{},groups:{},html:"",querySelector(s){const m=s.match(/^\[data-context-([a-z_-]+)\]$/);return m?this.nodes[m[1]]||null:null;},
    querySelectorAll(s){if(s==="input,textarea,select,button")return Object.values(this.groups).flat();const m=s.match(/^\[data-context-([a-z_-]+)\](:checked)?$/);return m?(this.groups[m[1]]||[]).filter(n=>!m[2]||n.checked):[];},
    parse(html){
      const decode=s=>s.replaceAll("&lt;","<").replaceAll("&gt;",">").replaceAll("&quot;",'"').replaceAll("&#39;","'").replaceAll("&amp;","&");
      for(const m of html.matchAll(/<(input|textarea|select|button|div|pre|p)[^>]*data-context-([a-z_-]+)(?:="([^"]*)")?[^>]*>/g)){
        const events={},attrs={};if(m[3]!==undefined)attrs["data-context-"+m[2]]=decode(m[3]);
        const n={value:"",checked:false,disabled:false,textContent:"",attributes:attrs,isConnected:true,
          addEventListener(k,f){events[k]=f;},fire(k){return events[k]?.({preventDefault(){}});},getAttribute(k){return attrs[k];},
          querySelectorAll:s=>view.querySelectorAll(s)};
        if(m[1]==="textarea"){const start=m.index+m[0].length,end=html.indexOf("</textarea>",start);n.value=decode(html.slice(start,end));}
        Object.defineProperty(n,"innerHTML",{set(v){n.html=v;view.parse(v);},get(){return n.html||"";}});
        view.groups[m[2]]??=[];view.groups[m[2]].push(n);if(m[3]===undefined)view.nodes[m[2]]=n;
      }
    },set innerHTML(v){this.html=v;this.nodes={};this.groups={};this.parse(v);},get innerHTML(){return this.html;}};
  return view;
}
const fixtureState=()=>({id:"activity",revision:1,original:{question:"My original question?",known:"Some knowledge",next_step:"Test one uncertainty"},
 current:{question:"My original question?",known:"Some knowledge",next_step:"Test one uncertainty"},permission:{revision:1,allowed:1},source_state:"current",
 source:{selector:{type:"direct"},turns:[]},choices:{},events:[],runs:[],availability:{provider:"offline",notice:"External research disabled"}});
function setup({state=null,override,storageFailure=false}={}){
  const view=host(),calls=[],map=new Map();let serial=0;
  const request=async(url,options)=>{
    calls.push({url,options});if(override){const value=await override(url,options);if(value!==undefined)return value;}
    if(url==="/api/learn/context"&&!options)return {activities:[],availability:{provider:"offline"}};
    if(url==="/api/learn/context/sources")return {brain_dumps:[],projects:[]};
    if(url==="/api/learn/context/references")return [];
    if(url.includes("/activities/")&&!options)return structuredClone(state||fixtureState());
    const data=JSON.parse(options.body);
    if(url.endsWith("/preview"))return {selector:data.source,source_hash:"review-hash",turns:[]};
    if(url==="/api/learn/context")return {id:"saved-activity"};
    if(url.endsWith("/prepare"))return {context:{question:state.current.question,source:{turns:[]}},request_sha256:"exact-hash"};
    if(url.endsWith("/research"))return {id:data.id,status:"unavailable",notice:"No research",result:null};
    if(url.endsWith("/events")){state={...state,revision:state.revision+1};if(data.kind==="amend")state.current=data.payload;return state;}
    throw Error(url);
  };
  const options={host:view,path:state?"learn/context/activity/activity":"learn/context",request,navigate:async path=>{calls.push({navigate:path});},
    storage:{getItem:k=>map.get(k)||null,setItem:(k,v)=>{if(storageFailure)throw Error("Storage unavailable");map.set(k,v);}},
    hash:async text=>"hash-"+text,identify:()=>"request-"+(++serial)};
  return {view,calls,request,options,q:n=>view.querySelector("[data-context-"+n+"]")};
}
function reset(){globalThis.confirm=()=>true;globalThis.history={replaceState(){}};learn.canLeave();}

test("inactive owner reports the real storage boundary without reading any source",async()=>{
  reset();const t=setup();await learn.mount({...t.options,capabilities:{owner_routing:true,contextual_learn:false}});
  assert.match(t.view.html,/separately approved contextual LEARN storage/);assert.equal(t.calls.length,0);
});
test("start requires exact preview and separate local consent; no generation happens on load",async()=>{
  reset();const t=setup();await learn.mount(t.options);
  t.q("question").value="What should I learn?";t.q("known").value="I can build";t.q("next_step").value="Check one problem";
  await t.q("create").fire("click");assert.equal(t.calls.filter(c=>c.options).length,0);
  await t.q("preview").fire("click");assert.equal(t.calls.filter(c=>c.url==="/api/learn/context"&&c.options).length,0);
  t.q("consent").checked=true;await t.q("create").fire("click");
  const payload=JSON.parse(t.calls.find(c=>c.url==="/api/learn/context"&&c.options).options.body);
  assert.equal(payload.allow_local,true);assert.equal(payload.reviewed_source_hash,"review-hash");
  assert.deepEqual(payload.source,{type:"direct"});assert.equal(payload.question,"What should I learn?");
  assert.ok(t.calls.some(c=>c.navigate==="learn/context/activity/saved-activity"));
  assert.ok(t.calls.every(c=>!c.url?.endsWith("/research")));
});
test("failed delayed preview freezes late typing and preserves original unsaved input",async()=>{
  reset();let reject;const t=setup({override:async(url)=>url.endsWith("/preview")?new Promise((_,no)=>{reject=no;}):undefined});
  const controller=await learn.mount(t.options);t.q("question").value="My unsaved exact question";
  const pending=t.q("preview").fire("click");await tick();assert.equal(t.q("question").disabled,true);assert.equal(controller.pending(),true);
  reject(Error("Offline preview failure"));await pending;assert.equal(t.q("question").value,"My unsaved exact question");assert.equal(t.q("question").disabled,false);
});
test("request storage failure prevents creation and retains the founder's text",async()=>{
  reset();const t=setup({storageFailure:true});await learn.mount(t.options);t.q("question").value="My real question";
  await t.q("preview").fire("click");t.q("consent").checked=true;await t.q("create").fire("click");
  assert.equal(t.calls.filter(c=>c.url==="/api/learn/context"&&c.options).length,0);assert.equal(t.q("question").value,"My real question");assert.match(t.q("message").textContent,/Storage unavailable/);
});
test("research is deliberate, exact-request reviewed and local only; changed knowledge invalidates consent",async()=>{
  reset();const t=setup({state:fixtureState()});await learn.mount(t.options);
  await t.q("research").fire("click");assert.ok(t.calls.every(c=>!c.url.endsWith("/research")));
  await t.q("prepare").fire("click");t.q("research-consent").checked=true;
  t.q("known").value="A correction";t.q("known").fire("input");assert.equal(t.q("research-consent").checked,false);
  await t.q("amend").fire("click");await t.q("prepare").fire("click");t.q("research-consent").checked=true;await t.q("research").fire("click");
  const payload=JSON.parse(t.calls.find(c=>c.url.endsWith("/research")).options.body);
  assert.equal(payload.allow_external,false);assert.equal(payload.request_sha256,"exact-hash");
});
test("saving question corrections retains an unsaved note instead of marking it read",async()=>{
  reset();const t=setup({state:fixtureState()});await learn.mount(t.options);
  t.q("note").value="My unresolved reflection";t.q("question").value="My corrected question?";
  await t.q("amend").fire("click");assert.equal(t.q("note").value,"My unresolved reflection");
  const payload=JSON.parse(t.calls.find(c=>c.url.endsWith("/events")).options.body);
  assert.equal(payload.kind,"amend");assert.equal(payload.payload.question,"My corrected question?");
  assert.ok(t.calls.every(c=>!c.url.startsWith("/api/learn/reading")));
});
test("resource and opportunity rendering escapes content and labels mock evidence without income guarantees",()=>{
  const result={gaps:[{question:"A <question>",why_now:"An uncertainty"}],sources:[{id:"s",title:"<source>",url:"javascript:alert(1)",publisher:"Fixture",verification:"primary_evidence",retrieved_at:"mock"}],resources:[{id:"r",source_id:"s",format:"paper",gap_ids:["g"],why_now:"Read if useful"}],opportunities:[],research_status:"mock"};
  const html=learn.resultHtml({id:"run",provider:"mock",notice:"Not actual research",result});
  assert.match(html,/MOCK research fixture/);assert.match(html,/No real-world business or earnings evidence/);assert.match(html,/&lt;question&gt;/);
  assert.doesNotMatch(html,/href="javascript:/);assert.match(html,/income guarantees/);
});
test("saved reference uses the existing reading route and never synthesizes a fake recommendation",()=>{
  const result={gaps:[],sources:[{id:"s",title:"Known reference",url:"https://example.invalid",publisher:"Saved",verification:"saved_reference",retrieved_at:"not checked"}],resources:[{id:"r",source_id:"s",format:"book",gap_ids:[],why_now:"Selected by user",legacy_recommendation_id:"original-id"}],opportunities:[]};
  assert.match(learn.resultHtml({id:"run",provider:"offline",notice:"Unavailable",result}),/#learn\/reading\?recommendation=original-id/);
});
function router(capabilities){
  reset();const view=host(),calls=[],location={hash:"#learn/context"};
  const text=fs.readFileSync(require.resolve("../src/static/app.js"),"utf8");
  const routeText=text.slice(text.indexOf("async function route("),text.indexOf('$("#export-button").addEventListener'));
  const request=async(url)=>{calls.push(url);if(url==="/api/learn/context")return {activities:[],availability:{provider:"offline"}};if(url.endsWith("/sources"))return {brain_dumps:[],projects:[]};throw Error(url);};
  const route=vm.runInNewContext("let routeVersion=0;"+routeText+";route;",{main:view,location,state:{nativeCapabilities:capabilities,sessions:[]},api:request,
    document:{title:""},refreshData:async()=>{},setNavigation(){},e:String,$:()=>null,
    window:{ACCContextLearn:learn,ACCPosts:{release(){}},scrollTo(){}},renderLearn(){view.innerHTML="Existing learning history";}});
  return {route,view,calls,location};
}
test("actual router keeps unactivated private LEARN honest without touching old history or generating",async()=>{
  const t=router({owner_routing:true,contextual_learn:false,contextual_learn_write:false});await t.route();
  assert.match(t.view.html,/separately approved storage/);assert.equal(t.calls.length,0);
});
test("actual installed router opens both contextual LEARN parts in the existing app, with GETs only",async()=>{
  const t=router({owner_routing:true,contextual_learn:true,contextual_learn_write:true,storage_owner:"synthetic"});await t.route();
  assert.match(t.view.html,/Learn from your current direction/);assert.match(t.view.html,/real-world possibilities/);
  assert.deepEqual(t.calls,["/api/learn/context","/api/learn/context/sources"]);
  reset();
});

test("failed saved-activity navigation preserves typed text, unlocks safely and retries the same durable identity",async()=>{
  reset();const t=setup();let attempts=0;t.options.navigate=async()=>{attempts++;if(attempts===1)throw Error("Delayed navigation failed");};
  await learn.mountPage(t.options);t.q("question").value="My saved authentic question";
  await t.q("preview").fire("click");t.q("consent").checked=true;
  await t.q("create").fire("click");assert.equal(t.q("question").value,"My saved authentic question");assert.equal(t.q("question").disabled,false);
  await t.q("create").fire("click");
  const payloads=t.calls.filter(c=>c.url==="/api/learn/context"&&c.options).map(c=>JSON.parse(c.options.body));
  assert.equal(payloads.length,2);assert.equal(payloads[0].id,payloads[1].id);assert.equal(attempts,2);
});

test("a delayed obsolete mount cannot clear a newer learning activity's unsaved-navigation guard",async()=>{
  reset();let oldCurrent=true,release;
  const old=setup({override:async url=>url==="/api/learn/context"?new Promise(resolve=>{release=resolve;}):undefined});
  const pending=learn.mountPage({...old.options,isCurrent:()=>oldCurrent});await tick();oldCurrent=false;
  const newer=setup({state:fixtureState()});await learn.mountPage(newer.options);newer.q("note").value="My unsaved new reflection";
  release({activities:[]});await pending;globalThis.confirm=()=>false;
  assert.equal(learn.isDirty(),true);assert.equal(learn.canLeave(),false);
  globalThis.confirm=()=>true;learn.canLeave();
});

test("saved references do not offer reading activation through a missing private-owner contract",()=>{
  const result={gaps:[],sources:[{id:"s",title:"Known reference",url:"https://example.invalid",publisher:"Saved",verification:"saved_reference",retrieved_at:"not checked"}],resources:[{id:"r",source_id:"s",format:"book",gap_ids:[],why_now:"Selected",legacy_recommendation_id:"original-id"}],opportunities:[]};
  const html=learn.resultHtml({id:"run",provider:"offline",notice:"Unavailable",result},{},{owner_routing:true,reading:false});
  assert.doesNotMatch(html,/#learn\/reading\?recommendation=/);assert.match(html,/No progress is inferred/);
});
