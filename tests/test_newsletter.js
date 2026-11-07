"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
require("../src/static/native-writing.js");require("../src/static/short-posts.js");
const posts=require("../src/static/posts.js"),news=require("../src/static/newsletter.js");
const tick=()=>new Promise(setImmediate);
function node(){
  const events={};return {value:"",checked:false,disabled:false,innerHTML:"",textContent:"",attributes:{},selectionStart:0,selectionEnd:0,isConnected:true,
    addEventListener(k,fn){events[k]=fn;},fire(k){return events[k]?.({preventDefault(){}});},
    setAttribute(k,v){this.attributes[k]=v;},getAttribute(k){return this.attributes[k];},select(){}};
}
function host(){
  const view={isConnected:true,nodes:{},groups:{},querySelector(s){return this.nodes[s]||null;},
    querySelectorAll(s){
      if(s==="input,textarea,button")return [...Object.values(this.nodes),...Object.values(this.groups).flat()];
      const m=s.match(/^\[data-news-([a-z-]+)\]$/);if(m)return this.groups[m[1]]||[];
      throw new Error(s);
    },set innerHTML(html){
      this.html=html;this.nodes={};this.groups={};
      for(const m of html.matchAll(/\b(data-(?:news|writing)-[a-z-]+)(?=[\s=>])/g))this.nodes["["+m[1]+"]"]=node();
      this.parse(html);
      for(const name of ["selected","topics","history"]){
        const target=this.nodes["[data-news-"+name+"]"];if(!target)continue;
        Object.defineProperty(target,"innerHTML",{set:text=>{target.html=text;this.parse(text,name);},get:()=>target.html||""});
      }
      if(this.nodes["[data-news-workspace]"])this.nodes["[data-news-workspace]"]=host();
      for(const m of html.matchAll(/<textarea[^>]*\b(data-writing-[a-z-]+)[^>]*>([\s\S]*?)<\/textarea>/g)){
        this.nodes["["+m[1]+"]"].value=m[2];
      }
    },get innerHTML(){return this.html;},parse(html,section){
      const names=section==="selected"?["turn","span","material"]:section==="topics"?["topic"]:section==="history"?["resume"]:["source"];
      for(const name of names){
        this.groups[name]=[...html.matchAll(new RegExp('data-news-'+name+'="([^"]+)"',"g"))].map(m=>{const n=node();n.attributes["data-news-"+name]=m[1];return n;});
      }
    }};
  return view;
}
function setup({ready=true,count=3,provider="mock",generation,storageMap=new Map(),existing=[]}={}){
  const catalog=Array.from({length:3},(_,i)=>({id:"brain-"+i,title:"Saved thought "+i,date:"2026-10-2"+i,eligible:i<count,reason:i<count?"Authorized":"Writing permission required."}));
  let state={catalog,eligible_count:count,cycle_due:ready,ready:ready&&count>=3,due_at:"2026-10-23T08:00:00Z",cycle_key:"cycle-one",
    notice:ready&&count>=3?"Ready to select at least three.":"Not ready: "+count+"/3 eligible Brain Dumps. Cycle not due.",
    cycle_policy:"Oldest eligible saved source + 72 hours, then successful issue + 72 hours. No scheduling.",
    availability:{provider,available:true,notice:provider==="mock"?"Scripted offline, not AI.":"Fake HTTPS test only."},batches:structuredClone(existing)};
  const sources=Object.fromEntries(catalog.map(s=>[s.id,{...s,permission:{revision:1,content_allowed:true},needs_reauthorization:false,turns:[
    {id:s.id+"-message",sequence:1,created_at:"original-time",input_method:"voice",text:"A\r\n😀 My exact saved words from "+s.id},
    {id:s.id+"-second",sequence:3,created_at:"later-time",text:"My unanswered question from "+s.id}
  ]}]));
  const evidence=catalog.map(s=>({conversation_id:s.id,turn_id:s.id+"-message",quote:"My exact saved words"}));
  const topics={id:"topic-batch",stage:"topics",provider,status:"complete",notice:"Topics saved.",cycle_key:"cycle-one",items:[],
    output:{outline:["Connect the real observations."],questions:[],topics:[
      {id:"topic-a",title:"What the sketches reveal",angle:"An unresolved design question",evidence},
      {id:"topic-b",title:"Watching a tester",angle:"Different observation",evidence},
      {id:"topic-c",title:"Choosing a stopping point",angle:"A separate experiment",evidence}]}};
  const issue={id:"issue-batch",stage:"draft",provider,status:"complete",notice:"Issue saved.",cycle_key:"cycle-one",
    selected_topic:topics.output.topics[1],output:{outline:["Observe, then question."],questions:[]},items:[{draft_id:"newsletter-draft",revision:1,text:"My original wording."}]};
  const view=host(),calls=[];let counter=0;
  const request=async(url,options)=>{
    calls.push({url,options});
    if(url==="/api/newsletter"&&!options)return structuredClone(state);
    if(!options&&url.startsWith("/api/posts/brain-dumps/"))return structuredClone(sources[url.split("/").at(-1)]);
    if(!options&&url==="/api/posts/voice-preferences")return {enabled:true,usable:true,revision:7};
    const data=JSON.parse(options.body);
    if(url==="/api/newsletter/prepare")return {...data,sources:data.sources.map(s=>({...s,quote:"Selected original words only."})),guidance:"Guidance from selected user messages only.",
      selected_topic:data.stage==="draft"?topics.output.topics.find(t=>t.id===data.topic_id):null,context_sha256:(data.stage==="topics"?"a":"b").repeat(64),
      evaluation:provider==="ai"?{model:"gpt-6.1-sol",max_attempts:1,max_output_tokens:data.stage==="topics"?1800:6000,provider_request:{stage:data.stage,selected_only:true}}:null};
    if(url==="/api/newsletter"){
      const batch=generation?await generation(data,topics,issue):structuredClone(data.stage==="topics"?topics:issue);
      batch.request=data;state.batches.unshift(batch);
      if(batch.stage==="draft"&&batch.status==="complete"){state.ready=false;state.cycle_due=false;state.cycle_key="next-cycle";state.notice="Next three-day cycle is not due.";}
      return batch;
    }
    throw new Error(url);
  };
  const storage={getItem:k=>storageMap.get(k)||null,setItem:(k,v)=>storageMap.set(k,v)};
  const controller=news.mount({host:view,state,preferences:{enabled:true,usable:true,revision:7},request,storage,hash:async()=>"c".repeat(64),identify:()=>"request-"+(++counter)});
  const q=name=>view.querySelector("[data-news-"+name+"]");
  async function select(number=3){
    for(let i=0;i<number;i++){const c=view.groups.source[i];c.checked=true;await c.fire("change");}
    view.groups.turn.forEach(c=>{c.checked=true;c.fire("change");});
  }
  async function review(){await q("prepare").fire("click");}
  async function generate(){q("consent").checked=true;q("consent").fire("change");await q("generate").fire("click");}
  return {view,calls,controller,q,select,review,generate,request,topics,issue,storage,sources,getState:()=>state};
}
test("not-ready states show count and due conditions, never fetching transcripts or generating on load",()=>{
  const s=setup({ready:false,count:2});
  assert.equal(s.calls.length,0);assert.match(s.view.html,/2\/3/);
  assert.equal(s.q("prepare").disabled,true);assert.equal(s.q("generate").disabled,true);
  assert.equal(s.view.groups.source[2].disabled,true);
  assert.match(news.statusHtml({notice:"Need more sources",eligible_count:1,cycle_due:true,cycle_policy:"No scheduler"}),/1\/3/);
});
test("selecting saved sources fetches only those original records and requires user words in each distinct conversation",async()=>{
  const s=setup();await s.select(1);
  assert.equal(s.calls.length,1);assert.match(s.calls[0].url,/brain-0$/);
  assert.equal(s.q("prepare").disabled,true);
  await s.review();assert.match(s.q("message").textContent,/three distinct/);
  await s.select(3);await s.review();
  const data=JSON.parse(s.calls.at(-1).options.body);
  assert.equal(data.sources.length,3);assert.equal(new Set(data.sources.map(v=>v.conversation_id)).size,3);
  assert.ok(data.sources.every(v=>v.selections.length===2&&v.preference_revision===null));
  assert.ok(data.sources.every(v=>v.selections.every(t=>t.expected_text_sha256==="c".repeat(64))));
});
test("three topics, deliberate selection and separate consent produce one issue then update readiness",async()=>{
  const s=setup();await s.select();await s.review();
  assert.equal(s.q("generate").disabled,true);assert.match(s.q("review").innerHTML,/Selected original words only/);
  await s.generate();assert.equal(s.view.groups.topic.length,3);
  const count=s.calls.length;s.view.groups.topic[1].fire("click");
  assert.equal(s.calls.length,count);assert.equal(s.q("consent").checked,false);
  assert.equal(s.q("generate").disabled,true);
  await s.review();assert.match(s.q("review").innerHTML,/Watching a tester/);
  const data=JSON.parse(s.calls.at(-1).options.body);
  assert.equal(data.stage,"draft");assert.equal(data.topic_batch_id,"topic-batch");assert.equal(data.topic_id,"topic-b");
  await s.generate();
  const sent=s.calls.filter(c=>c.url==="/api/newsletter"&&c.options).map(c=>JSON.parse(c.options.body));
  assert.equal(sent.length,2);assert.ok(sent.every(v=>v.allow_external===false));
  assert.match(s.q("result").innerHTML,/#posts\/draft\/newsletter-draft/);
  assert.match(s.q("result").innerHTML,/NOT AI writing/);
  assert.equal(s.q("prepare").disabled,true);assert.match(s.q("status").innerHTML,/not due/);
});
test("changing guidance, spans or style invalidates topic choice and generation consent",async()=>{
  const s=setup();await s.select();await s.review();await s.generate();s.view.groups.topic[0].fire("click");await s.review();
  s.q("consent").checked=true;s.q("guidance").value="Keep my uncertainty.";s.q("guidance").fire("input");
  assert.equal(s.q("consent").checked,false);assert.equal(s.view.groups.topic.length,0);
  s.q("style").checked=true;s.q("style").fire("change");
  const area=s.view.groups.material[0];area.selectionStart=2;area.selectionEnd=4;
  s.view.groups.span[0].fire("click");await s.review();
  const data=JSON.parse(s.calls.at(-1).options.body);
  assert.equal(data.stage,"topics");assert.equal(data.preference_revision,7);
  assert.equal(data.sources[0].selections.find(v=>v.turn_id==="brain-0-message").start,3);
});
test("delayed generation double-click dispatches once and navigation locks survive success",async()=>{
  let release;
  const s=setup({generation:(_data,topics)=>new Promise(resolve=>{release=()=>resolve(structuredClone(topics));})});
  await s.select();await s.review();s.q("consent").checked=true;
  const pending=s.q("generate").fire("click");await tick();await s.q("generate").fire("click");
  assert.equal(s.calls.filter(c=>c.url==="/api/newsletter"&&c.options).length,1);
  assert.equal(s.q("guidance").disabled,true);assert.equal(s.controller.pending(),true);
  s.controller.lock();release();await pending;
  assert.equal(s.q("guidance").disabled,true);assert.equal(s.q("generate").disabled,true);
});
test("lost responses preserve guidance and stable attempt identity, storage failure cannot POST",async()=>{
  const seen=[];
  const s=setup({generation:async data=>{seen.push(data.request_id);throw new Error("Lost response");}});
  await s.select();s.q("guidance").value="My exact preference.";await s.review();await s.generate();await s.generate();
  assert.equal(seen.length,2);assert.equal(seen[0],seen[1]);assert.equal(s.q("guidance").value,"My exact preference.");
  s.storage.getItem=()=>{throw new Error("Storage blocked");};await s.generate();assert.equal(seen.length,2);
  assert.equal(s.q("guidance").disabled,false);
});
test("insufficient output keeps a supported outline and follow-up questions with no saved issue link",async()=>{
  const s=setup({generation:async()=>({id:"insufficient",stage:"topics",provider:"mock",status:"insufficient",notice:"Not enough material.",items:[],
    output:{outline:["A tentative connection <script>"],questions:["What changed, if anything?"]}})});
  await s.select();await s.review();await s.generate();
  assert.match(s.q("result").innerHTML,/Tentative outline/);assert.match(s.q("result").innerHTML,/Optional questions/);
  assert.match(s.q("result").innerHTML,/&lt;script&gt;/);assert.doesNotMatch(s.q("result").innerHTML,/#posts\/draft\//);
  assert.equal(s.getState().ready,true);
});
test("saved topic resume uses real source ids without generation and checks current permission revisions",async()=>{
  const seed=setup();await seed.select();await seed.review();await seed.generate();
  const batch=structuredClone(seed.getState().batches[0]);
  const s=setup({existing:[batch]});assert.equal(s.calls.length,0);
  await s.view.groups.resume[0].fire("click");
  assert.equal(s.calls.length,3);assert.ok(s.calls.every(c=>!c.options));
  assert.equal(s.view.groups.topic.length,3);assert.equal(s.q("generate").disabled,true);
});
test("provider request review shows distinct topic/draft caps and separate external transmission consent",async()=>{
  const s=setup({provider:"ai"});await s.select();await s.review();
  assert.match(s.q("review").innerHTML,/1800/);assert.match(s.q("review").innerHTML,/selected_only/);
  await s.generate();s.view.groups.topic[2].fire("click");
  assert.equal(s.q("consent").checked,false);await s.review();assert.match(s.q("review").innerHTML,/6000/);
  await s.generate();
  assert.ok(s.calls.filter(c=>c.url==="/api/newsletter"&&c.options).every(c=>JSON.parse(c.options.body).allow_external===true));
});
test("Newsletter editor renders each original conversation and message attribution without fake daily links",()=>{
  const draft={id:"issue",format:"newsletter",source_type:"brain_dump_collection",batch_id:"batch",text:"My long issue.",revision:2,origin:"candidate",
    source_kind:"user_messages",source_quote:"Original words.",candidate_text:"Original.",candidate_mode:"offline",
    candidate_rationale:"Mock preview — scripted excerpt, NOT AI-written.",created_at:"then",updated_at:"now",
    source_snapshot:{sources:[0,1,2].map(i=>({conversation_id:"brain-"+i,authorization_revision:1})),post_evidence:[
      {conversation_id:"brain-0",id:"message-1",sequence:1,created_at:"original-time",input_method:"voice",start:0,end:9,quote:"Original."}]}};
  const html=posts.editorHtml(draft);
  assert.match(html,/#posts\/newsletter/);for(let i=0;i<3;i++)assert.match(html,new RegExp("#posts/brain-dump/brain-"+i));
  assert.match(html,/message-1/);assert.match(html,/original-time/);assert.doesNotMatch(html,/session\/null|session\/undefined/);
});
test("actual router opens the Newsletter inside the third product column with read-only readiness",async()=>{
  const s=setup();
  const main=host(),location={hash:"#posts/newsletter"};
  const app=fs.readFileSync(require.resolve("../src/static/app.js"),"utf8");
  const routes=app.slice(app.indexOf("async function route("),app.indexOf('$("#export-button").addEventListener'));
  const route=vm.runInNewContext("let routeVersion=0;\n"+routes+"\nroute;",{
    main,location,api:s.request,state:{sessions:[]},document:{title:""},refreshData:async()=>{},setNavigation(){},e:String,$:()=>null,
    window:{ACCPosts:posts,ACCNewsletter:news,scrollTo(){}}
  });
  await route();
  assert.match(main.html,/voice-news-column/);assert.match(main.html,/data-news-workspace/);
  assert.ok(s.calls.every(c=>!c.options));
  assert.equal(news.isPending(),false);assert.equal(news.canLeave(),true);
});

test("revoked or failed source loading reverts its selection without granting generation",async()=>{
  const s=setup();s.sources["brain-0"].permission.content_allowed=false;
  const control=s.view.groups.source[0];control.checked=true;await control.fire("change");
  assert.equal(control.checked,false);assert.equal(s.q("prepare").disabled,true);
  assert.match(s.q("message").textContent,/permission/);
});

test("guarded uninstalled Newsletter shows activation boundary without reading sources or pretending zero eligibility",async()=>{
  globalThis.ACCConversationPosts=require("../src/static/conversation-posts.js");
  const view=host(),calls=[];
  await news.mountPage({host:view,capabilities:{owner_routing:true,newsletter_storage:false},
    request:async url=>{calls.push(url);throw Error("No data should be read");}});
  assert.match(view.html,/Newsletter storage is not activated/);
  assert.match(view.html,/Eligibility has not been checked/);
  assert.doesNotMatch(view.html,/Not ready: 0\/3|data-news-generate/);
  assert.deepEqual(calls,[]);
});
