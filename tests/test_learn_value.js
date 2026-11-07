"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const learn=require("../src/static/contextual-learn.js");
const clone=structuredClone;
function host(){
  const h={isConnected:true,nodes:{},groups:{},querySelector(s){return this.nodes[s.match(/^\[data-value-([\w-]+)\]$/)?.[1]]||null;},
    querySelectorAll(s){if(s==="input,textarea,select,button")return Object.values(this.groups).flat();const m=s.match(/^\[data-value-([\w-]+)\](:checked)?$/);return m?(this.groups[m[1]]||[]).filter(n=>!m[2]||n.checked):[];},
    parse(html){for(const m of html.matchAll(/<(input|textarea|select|button|div|pre|p|details)[^>]*data-value-([\w-]+)(?:="([^"]*)")?[^>]*>/g)){
      const events={},n={value:"",checked:false,disabled:false,textContent:"",open:false,
        addEventListener(k,f){events[k]=f;},fire(k){return events[k]?.();},getAttribute:()=>m[3],querySelectorAll:s=>h.querySelectorAll(s)};
      Object.defineProperty(n,"innerHTML",{set(v){n.html=v;h.parse(v);},get(){return n.html||"";}});
      if(m[1]==="textarea")n.value=html.slice(m.index+m[0].length,html.indexOf("</textarea>",m.index));
      h.groups[m[2]]??=[];h.groups[m[2]].push(n);if(m[3]===undefined)h.nodes[m[2]]=n;
    }},set innerHTML(v){this.html=v;this.nodes={};this.groups={};this.parse(v);},get innerHTML(){return this.html;}};
  return h;
}
function state(){return {id:"activity",revision:1,current:{question:"My actual question?",known:"",next_step:""},original:{question:"My actual question?"},
  source_state:"current",source:{selector:{type:"direct"},turns:[]},permission:{revision:1},answers:[],
  availability:{answers:{version:1,enabled:false,provider:"disabled"}}};}
function completed(){return {id:"answer",status:"complete",usable:true,created_at:"2026-10-28",answer:{model:"synthetic-mock",knowledge_gap:"A synthetic gap, not real research.",
  explanation:[{text:"Useful synthetic explanation.",kind:"general_knowledge",citations:[]}],resources:[],applications:[],
  next_action:{text:"Try one concrete check.",kind:"inference",citations:[]},follow_up:"",sources:[],evidence_notice:"Fixture only."}};}
function fixture({saved=null,enabled=false,legacy=false,override}={}){
  let current=saved&&clone(saved),serial=0;const h=host(),calls=[],storage=new Map();
  globalThis.history={replaceState(_s,_t,path){calls.push({path});}};
  const request=async(url,options)=>{
    const data=options&&JSON.parse(options.body);calls.push({url,data});
    if(override){const value=await override(url,data);if(value!==undefined)return value;}
    if(url==="/api/learn/context"&&!options)return {activities:[],availability:legacy?{}:{answers:{version:1,enabled}}};
    if(url==="/api/learn/context/sources")return {brain_dumps:[{id:"source",title:"A selected source"}],projects:[]};
    if(url==="/api/learn/context/sources/brain_dump/source")return {turns:[{id:"turn",sequence:1,created_at:"then",text:"Exact selected words."}]};
    if(url.endsWith("/preview"))return {source_hash:"reviewed-words",turns:[{id:"turn",sequence:1,created_at:"then",text:"Exact selected words."}]};
    if(url==="/api/learn/context/ask"){current=state();current.current.question=data.question;return clone(current);}
    if(url.endsWith("/answer-prepare"))return {request_sha256:"exact-request",context:{question:current.current.question},model:"synthetic-mock",privacy:"Exact selected content only.",
      availability:{enabled,notice:enabled?"Approve this exact request.":"AI answers are disabled.",maximum_estimate_usd:.035}};
    if(url.endsWith("/answer")){current.revision+=2;current.answers=[completed()];return clone(current);}
    if(url.endsWith("/feedback")){current.revision++;current.answers[0].feedback={verdict:data.verdict};return clone(current);}
    if(url.includes("/activities/")&&!options)return clone(current);
    throw Error("Unexpected endpoint "+url);
  };
  const options={host:h,path:saved?"learn/context/activity/activity":"learn/context",request,navigate:async()=>{},hash:async s=>s,identify:()=>"id-"+(++serial),
    storage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},capabilities:{storage_owner:"native-later"}};
  return {h,calls,options,q:n=>h.querySelector("[data-value-"+n+"]")};
}

test("default question entry is one field; advanced context and old corrections remain optional",()=>{
  const html=learn.valueHtml(null,{brain_dumps:[],projects:[]},[],null);
  assert.equal((html.match(/<textarea/g)||[]).length,1);assert.doesNotMatch(html,/data-context-known|data-context-next_step|Save corrected question/);
  assert.match(html,/Ask ACC/);assert.match(html,/No prior private material/);
});

test("direct ask saves and prepares without source review or automatic provider calls",async()=>{
  const f=fixture();await learn.mountValue(f.options);f.q("question").value="A natural question?";await f.q("ask").fire("click");
  const ask=f.calls.find(c=>c.url==="/api/learn/context/ask");assert.deepEqual(ask.data.source,{type:"direct"});assert.equal(ask.data.allow_source,false);
  assert.equal(ask.data.reviewed_source_hash,null);assert.match(f.h.html,/no answer, research or learning value is claimed/);
  assert.ok(!f.calls.some(c=>c.url?.endsWith("/answer")||c.url?.endsWith("/preview")));assert.doesNotMatch(f.h.html,/Was this valuable/);
});

test("actual answer requires exact per-transmission consent then offers Valuable or Not valuable",async()=>{
  const f=fixture({enabled:true});await learn.mountValue(f.options);f.q("question").value="My question";await f.q("ask").fire("click");
  await f.q("send").fire("click");assert.ok(!f.calls.some(c=>c.url?.endsWith("/answer")));
  f.q("transmission").checked=true;await f.q("send").fire("click");
  const sent=f.calls.find(c=>c.url?.endsWith("/answer"));assert.equal(sent.data.request_sha256,"exact-request");assert.equal(sent.data.allow_external,true);
  assert.match(f.h.html,/Useful synthetic explanation/);assert.match(f.h.html,/Try one concrete check/);assert.match(f.h.html,/>Valuable<|>Not valuable</);
  const reject=f.h.groups.feedback.find(b=>b.getAttribute().endsWith("not_valuable"));await reject.fire("click");
  assert.equal(f.calls.find(c=>c.url?.endsWith("/feedback")).data.verdict,"not_valuable");
});

test("a private source cannot be used until its exact selected words are reviewed and permitted",async()=>{
  const f=fixture();await learn.mountValue(f.options);f.q("question").value="Help with these words";
  f.q("origin").value="brain_dump:source";await f.q("origin").fire("change");f.h.groups.turn[0].checked=true;
  await f.q("ask").fire("click");assert.ok(!f.calls.some(c=>c.url==="/api/learn/context/ask"));
  await f.q("review").fire("click");f.q("source-consent").checked=true;
  await f.h.groups.turn[0].fire("change");assert.equal(f.q("source-consent").checked,false);
  await f.q("review").fire("click");f.q("source-consent").checked=true;await f.q("ask").fire("click");
  const data=f.calls.find(c=>c.url==="/api/learn/context/ask").data;
  assert.deepEqual(data.source,{type:"brain_dump",id:"source",turn_ids:["turn"]});assert.equal(data.reviewed_source_hash,"reviewed-words");assert.equal(data.allow_source,true);
});

test("pending failed ask protects entered text and releases controls without losing it",async()=>{
  let reject;const f=fixture({override:async(url)=>url==="/api/learn/context/ask"?new Promise((_,no)=>{reject=no;}):undefined});
  const controller=await learn.mountValue(f.options);f.q("question").value="My unsaved question";
  const pending=f.q("ask").fire("click");await new Promise(setImmediate);
  assert.equal(f.q("question").disabled,true);assert.equal(controller.pending(),true);
  reject(Error("Synthetic connection failure"));await pending;
  assert.equal(f.q("question").value,"My unsaved question");assert.equal(f.q("question").disabled,false);
});

test("saved answers reopen as answers without generation or correction-form redirection",async()=>{
  const saved=state();saved.answers=[completed()];const f=fixture({saved});await learn.mountValue(f.options);
  assert.match(f.h.html,/Your learning answer/);assert.match(f.h.html,/Ask follow-up/);
  assert.ok(!f.calls.some(c=>c.data));assert.doesNotMatch(f.h.html,/Save corrected question/);
});

test("old guarded backend never exposes a nonworking ask or fabricated answer",async()=>{
  const f=fixture({legacy:true});await learn.mountValue(f.options);
  assert.match(f.h.html,/awaiting activation/);assert.doesNotMatch(f.h.html,/textarea|data-value-ask/);assert.ok(!f.calls.some(c=>c.data));
});

test("answer rendering escapes content and never makes unknown evidence links actionable",()=>{
  const item=completed();item.answer.knowledge_gap="<script>bad()</script>";item.answer.explanation[0].text="<img src=x onerror=bad()>";
  item.answer.resources=[{url:"javascript:bad()",why:"Unsafe"}];
  const html=learn.answerHtml(item);assert.doesNotMatch(html,/<script>|<img|href="javascript:/);assert.match(html,/&lt;script&gt;/);
});


test("a preparation failure displays the already-saved question rather than an empty intake",async()=>{
  const f=fixture({override:async url=>{if(url.endsWith("/answer-prepare"))throw Error("Synthetic preparation failure");}});
  await learn.mountValue(f.options);f.q("question").value="Keep this exact question visible";await f.q("ask").fire("click");
  assert.match(f.h.html,/Keep this exact question visible/);assert.match(f.q("message").textContent,/preparation failure/);
});

test("unpermitted owner and stale mounts perform no source rendering",async()=>{
  const f=fixture();await learn.mountValue({...f.options,capabilities:{owner_routing:true,contextual_learn:false}});
  assert.equal(f.calls.length,0);assert.match(f.h.html,/separately approved contextual LEARN/);
  const g=fixture({legacy:true});g.h.innerHTML="New owner content";await learn.mountValue({...g.options,isCurrent:()=>false});
  assert.equal(g.h.html,"New owner content");
});
