"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
require("../src/static/native-writing.js");
require("../src/static/short-posts.js");
const long = require("../src/static/long-posts.js");
const posts = require("../src/static/posts.js");
const source = {id:"saved-v2",permission:{revision:3},turns:[
  {id:"message-a",sequence:1,text:"My sketch raised a question.\r\n😀",created_at:"then"},
  {id:"message-b",sequence:3,text:"One tester missed the save button.",created_at:"later"},
  {id:"message-c",sequence:4,text:"Maybe a smaller stopping point?",created_at:"latest"}
]};
const tick = () => new Promise(setImmediate);
function element() {
  const events = {};
  return {value:"",checked:false,disabled:false,innerHTML:"",textContent:"",selectionStart:0,selectionEnd:0,attributes:{},
    addEventListener(name,fn){events[name]=fn;},fire(name){return events[name]?.({preventDefault(){}});},
    setAttribute(k,v){this.attributes[k]=v;},getAttribute(k){return this.attributes[k];}};
}
function view() {
  const host = {isConnected:true,nodes:{},buttons:[],querySelector(s){return this.nodes[s];},
    querySelectorAll(s){
      if(s==="[data-long-whole]")return this.wholes;
      if(s==="[data-long-span]")return this.spans;
      if(s==="[data-long-material]")return this.materials;
      if(s==="[data-long-topic]")return this.buttons;
      if(s==="input,textarea,button")return [...Object.values(this.nodes),...this.wholes,...this.spans,...this.materials];
      throw new Error(s);
    },
    set innerHTML(html) {
      this.html=html;this.buttons=[];
      this.nodes=Object.fromEntries([...html.matchAll(/\b(data-long-[a-z-]+)(?=[\s=>])/g)].map(m=>["["+m[1]+"]",element()]));
      this.wholes=source.turns.map(element);this.spans=source.turns.map(element);this.materials=source.turns.map(element);
      Object.defineProperty(this.nodes["[data-long-topics]"],"innerHTML",{set:html=>{
        this.topicsHtml=html;
        this.buttons=[...html.matchAll(/data-long-topic="([^"]+)"/g)].map(m=>{const b=element();b.attributes["data-long-topic"]=m[1];return b;});
      },get:()=>this.topicsHtml || ""});
    },get innerHTML(){return this.html;}};
  return host;
}
function setup({generation,existing=[],storageMap=new Map(),availability={provider:"mock",available:true,notice:"Offline scripted, not AI."}}={}) {
  const host=view(),calls=[];let counter=0;
  const topics={id:"topic-batch",stage:"topics",provider:"mock",status:"complete",notice:"Scripted topics, NOT AI writing.",items:[],
    output:{topics:[{id:"sketch",title:"The sketch question",angle:"Sketching before coding",source_quote:"My sketch"},
      {id:"save",title:"Watching one tester",angle:"A usability observation",source_quote:"One tester"},
      {id:"uncertainty",title:"A smaller stopping point",angle:"An unanswered question",source_quote:"Maybe"}]}};
  const draft={id:"draft-batch",stage:"draft",provider:"mock",status:"complete",notice:"Scripted assembly, NOT AI writing.",selected_topic:topics.output.topics[1],
    items:[{draft_id:"long-draft",revision:1,text:"My original words."}]};
  topics.provider=availability.provider;draft.provider=availability.provider;
  const request=async(url,options)=>{
    calls.push({url,options});
    if(!options)return {availability,batches:existing};
    const input=JSON.parse(options.body);
    if(url.endsWith("/prepare"))return {...input,source:{...input.source,quote:"Only selected exact words."},
      selected_topic:input.stage==="draft"?topics.output.topics.find(t=>t.id===input.topic_id):null,guidance:"Derived only from selected user words.",
      context_sha256:input.stage==="topics"?"a".repeat(64):"b".repeat(64),
      evaluation:availability.provider==="ai"?{model:"gpt-6.1-sol",max_attempts:1,max_output_tokens:input.stage==="topics"?1200:4000,provider_request:{stage:input.stage,only_selected_words:true}}:null};
    if(generation)return generation(input,topics,draft);
    return input.stage==="topics"?topics:draft;
  };
  const storage={getItem:k=>storageMap.get(k)||null,setItem:(k,v)=>storageMap.set(k,v)};
  const controller=long.mount({host,source,preferences:{enabled:true,usable:true,revision:7},request,storage,
    identify:()=>"request-"+(++counter),hash:async()=>"c".repeat(64)});
  const q=name=>host.querySelector("[data-long-"+name+"]");
  async function review(){host.wholes[0].checked=true;host.wholes[0].fire("change");await q("prepare").fire("click");}
  async function generate(){q("consent").checked=true;q("consent").fire("change");await q("generate").fire("click");}
  return {host,calls,controller,q,review,generate,storage,topics,draft};
}
test("load and refresh fetch history only; a topic request needs selection, review and separate consent",async()=>{
  const s=setup();await s.controller.ready;
  assert.equal(s.calls.length,1);assert.equal(s.calls[0].options,undefined);
  assert.equal(s.q("generate").disabled,true);
  await s.q("prepare").fire("click");assert.match(s.q("message").textContent,/Select your actual words/);
  await s.review();
  assert.equal(s.q("generate").disabled,true);
  assert.match(s.q("review").innerHTML,/Only selected exact words/);
  await s.generate();
  const body=JSON.parse(s.calls.find(c=>c.url==="/api/long-posts").options.body);
  assert.equal(body.stage,"topics");assert.equal(body.topic_id,null);assert.equal(body.allow_external,false);
  assert.equal(s.host.buttons.length,3);
  assert.match(s.host.topicsHtml,/NOT AI topic discovery/);
});
test("choosing an angle cannot draft automatically and requires fresh exact topic-bound consent",async()=>{
  const s=setup();await s.controller.ready;await s.review();await s.generate();
  const before=s.calls.length;
  s.host.buttons[1].fire("click");
  assert.equal(s.calls.length,before);
  assert.equal(s.q("consent").checked,false);assert.equal(s.q("generate").disabled,true);
  await s.q("prepare").fire("click");
  const request=JSON.parse(s.calls.at(-1).options.body);
  assert.equal(request.stage,"draft");assert.equal(request.topic_batch_id,"topic-batch");assert.equal(request.topic_id,"save");
  assert.match(s.q("review").innerHTML,/Watching one tester/);
  await s.generate();
  assert.match(s.q("results").innerHTML,/#posts\/draft\/long-draft/);
  assert.match(s.q("results").innerHTML,/NOT AI writing/);
});
test("changes to selected spans, guide or approved profile clear topic choice and consent",async()=>{
  const s=setup();await s.controller.ready;await s.review();await s.generate();s.host.buttons[0].fire("click");
  await s.q("prepare").fire("click");s.q("consent").checked=true;
  s.q("guidance").value="Keep my question.";s.q("guidance").fire("input");
  assert.equal(s.host.buttons.length,0);assert.equal(s.q("consent").checked,false);
  s.host.materials[0].selectionStart=3;s.host.materials[0].selectionEnd=9;s.host.spans[0].fire("click");
  s.q("style").checked=true;s.q("style").fire("change");
  await s.q("prepare").fire("click");
  const body=JSON.parse(s.calls.at(-1).options.body);
  assert.equal(body.stage,"topics");assert.equal(body.source.preference_revision,7);
  assert.deepEqual(body.source.selections,[{turn_id:"message-a",start:3,end:9,expected_text_sha256:"c".repeat(64)}]);
});
test("delayed double-click dispatches once, pending guidance is locked and navigation lock survives response",async()=>{
  let release;
  const s=setup({generation:(_body,topics)=>new Promise(resolve=>{release=()=>resolve(topics);})});
  await s.controller.ready;await s.review();s.q("consent").checked=true;
  const pending=s.q("generate").fire("click");await tick();await s.q("generate").fire("click");
  assert.equal(s.calls.filter(c=>c.url==="/api/long-posts").length,1);
  assert.equal(s.q("guidance").disabled,true);assert.equal(s.controller.pending(),true);
  s.controller.lock();release();await pending;
  assert.equal(s.q("guidance").disabled,true);assert.equal(s.q("generate").disabled,true);
});
test("lost response preserves guidance and retries reuse the exact id; unavailable storage cannot POST",async()=>{
  const seen=[],storageMap=new Map();
  const s=setup({storageMap,generation:async body=>{seen.push(body.request_id);throw new Error("Lost response");}});
  await s.controller.ready;await s.review();await s.generate();await s.generate();
  assert.equal(seen.length,2);assert.equal(seen[0],seen[1]);
  assert.match(s.q("message").textContent,/Lost response/);
  s.storage.getItem=()=>{throw new Error("Storage blocked");};await s.generate();
  assert.equal(seen.length,2);assert.equal(s.q("guidance").disabled,false);
});
test("reopening saved topic choices restores exact selection without generation and still needs draft consent",async()=>{
  const seed=setup();
  seed.topics.request={source:{authorization_revision:3,preference_revision:null,selections:[{turn_id:"message-b",start:0,end:34,expected_text_sha256:"c".repeat(64)}]},guidance:"Keep uncertainty."};
  const s=setup({existing:[seed.topics]});await s.controller.ready;
  assert.equal(s.calls.length,1);assert.equal(s.host.buttons.length,3);
  assert.equal(s.q("guidance").value,"Keep uncertainty.");
  s.host.buttons[2].fire("click");
  assert.equal(s.calls.length,1);assert.equal(s.q("generate").disabled,true);
});
test("long results and evidence are escaped; Long Post format uses the accepted editor URL",()=>{
  const draft={id:"long-id",source_type:"brain_dump_conversation",conversation_id:"saved-v2",batch_id:"draft-batch",format:"long_post",
    text:"My source-supported long text.",revision:2,source_kind:"user_messages",source_quote:"<script>bad()</script>",
    source_snapshot:{selected_topic:{title:"<img src=x>"},post_evidence:[{id:"message-a",sequence:1,created_at:"original-time",quote:"Original."}]},
    candidate_text:"Original.",candidate_mode:"offline",candidate_rationale:"Mock preview — scripted excerpt, NOT AI-written.",origin:"candidate",created_at:"then",updated_at:"now"};
  const html=posts.editorHtml(draft);
  assert.match(html,/Long Post/);assert.match(html,/#posts\/long\/saved-v2/);
  assert.match(html,/message-a/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>/);
});

test("bounded AI topics and drafting show different caps and require separate exact transmission consent",async()=>{
  const s=setup({availability:{provider:"ai",available:true,notice:"Separately approved evaluation only.",stages:{topics:{available:true},draft:{available:true}}}});
  await s.controller.ready;await s.review();
  assert.match(s.q("review").innerHTML,/gpt-6.1-sol/);assert.match(s.q("review").innerHTML,/1200/);
  assert.match(s.q("review").innerHTML,/only_selected_words/);
  assert.equal(s.q("consent").checked,false);
  await s.generate();
  assert.equal(JSON.parse(s.calls.find(c=>c.url==="/api/long-posts").options.body).allow_external,true);
  s.host.buttons[1].fire("click");
  assert.equal(s.q("consent").checked,false);assert.equal(s.q("generate").disabled,true);
  await s.q("prepare").fire("click");
  assert.match(s.q("review").innerHTML,/4000/);
  await s.generate();
  assert.match(s.q("message").textContent,/attempt is spent/);
  assert.equal(s.q("generate").disabled,true);
});
