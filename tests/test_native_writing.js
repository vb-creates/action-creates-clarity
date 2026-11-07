"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const native = require("../src/static/native-writing.js");
require("../src/static/short-posts.js");
const posts = require("../src/static/posts.js");
const tick = () => new Promise(setImmediate);
const source = { id: "saved-brain-dump", permission: { revision: 3 }, turns: [
  { id: "user-1", sequence: 1, text: "\nMy first source words.\r\n😀", input_method: "voice", created_at: "one" },
  { id: "user-2", sequence: 3, text: "My second distinct observation.", created_at: "two" },
  { id: "user-3", sequence: 4, text: "Maybe a smaller next experiment?", created_at: "three" },
] };
const context = { source: { type: "brain_dump_conversation", conversation_id: source.id, quote: "Reviewed exact words." },
  guidance: "Guidance actually assembled by the server.", context_sha256: "b".repeat(64) };
const batch = { id: "native-request", provider: "mock", status: "complete", notice: "Offline scripted check, not AI writing.",
  source: context.source, guidance: context.guidance, items: [{ draft_id: "native-draft", revision: 1, text: "Saved offline words." }] };
function node() {
  const events = {};
  return { value: "", checked: false, disabled: false, innerHTML: "", textContent: "", open: false, hidden: false, selectionStart: 0, selectionEnd: 0,
    addEventListener(event, handler) { events[event] = handler; }, fire(event) { return events[event]?.({ preventDefault() {} }); } };
}
function host() {
  return { isConnected: true, nodes: {}, set innerHTML(value) {
    this.html = value;
    this.nodes = Object.fromEntries([...value.matchAll(/\b(data-native-[a-z-]+)(?=[\s=>])/g)].map(match => ["[" + match[1] + "]", node()]));
    this.whole = source.turns.map(node); this.material = source.turns.map(node); this.spans = source.turns.map(node);
  }, get innerHTML() { return this.html; }, querySelector(selector) { return this.nodes[selector]; },
  querySelectorAll(selector) {
    if (selector === "[data-native-whole]") return this.whole;
    if (selector === "[data-native-material]") return this.material;
    if (selector === "[data-native-span]") return this.spans;
    if (selector === "input,textarea,button") return [...Object.values(this.nodes), ...this.whole, ...this.material, ...this.spans];
    throw new Error(selector);
  } };
}
function setup({ storageMap = new Map(), generation = async () => batch } = {}) {
  const view = host(), calls = [];
  let counter = 0;
  const request = async (url, options) => {
    calls.push({url,options});
    if (!options) return { availability: { available: true, provider: "mock" }, batches: [] };
    if (url.endsWith("/prepare-writing")) return structuredClone(context);
    if (url === "/api/writing-generation") return generation(JSON.parse(options.body));
    throw new Error(url);
  };
  const storage = { getItem: key => storageMap.get(key) || null, setItem: (key,value) => storageMap.set(key,value), removeItem: key => storageMap.delete(key) };
  const controller = native.mount({ host: view, source, preferences: { enabled: true, usable: true, revision: 7 }, request, storage,
    hash: async () => "a".repeat(64), identify: () => "native-request-" + (++counter) });
  const q = name => view.querySelector("[data-native-" + name + "]");
  async function review() {
    view.whole[0].checked = true; view.whole[0].fire("change");
    await q("prepare").fire("click");
  }
  return { view, controller, calls, q, review, storage, storageMap };
}

test("source loading never generates or prepares; offsets preserve Unicode, CRLF and initial newlines", async () => {
  const s = setup(); await s.controller.ready;
  assert.equal(s.calls.length, 1); assert.equal(s.calls[0].options, undefined);
  assert.equal(s.view.material[0].value, "\nMy first source words.\n😀");
  assert.deepEqual(native.span("A\r\n😀B", 2, 4), { start: 3, end: 4 });
  assert.equal(s.q("generate").disabled, true);
  assert.equal(s.q("consent").disabled, true);
});

test("review sends only explicitly selected spans and opted-in profile revision; changing guidance clears consent", async () => {
  const s = setup(); await s.controller.ready;
  s.q("style").checked = true;
  s.view.material[0].selectionStart = 1; s.view.material[0].selectionEnd = 3;
  s.view.spans[0].fire("click");
  await s.q("prepare").fire("click");
  const data = JSON.parse(s.calls.find(call => call.url.endsWith("/prepare-writing")).options.body);
  assert.deepEqual(data.source.selections, [{turn_id:"user-1",start:1,end:3,expected_text_sha256:"a".repeat(64)}]);
  assert.equal(data.source.preference_revision, 7);
  assert.equal(data.source.authorization_revision, 3);
  assert.match(s.q("review").innerHTML, /Guidance actually assembled/);
  assert.equal(s.q("generate").disabled, true);
  s.q("consent").checked = true; s.q("consent").fire("change");
  assert.equal(s.q("generate").disabled, false);
  s.q("guidance").value = "Keep my question.";
  s.q("guidance").fire("input");
  assert.equal(s.q("consent").checked, false);
  assert.equal(s.q("generate").disabled, true);
});

test("delayed double-clicks issue one POST and offline consent never grants external transmission", async () => {
  let release, received;
  const s = setup({ generation: body => { received = body; return new Promise(resolve => { release = resolve; }); } });
  await s.controller.ready; await s.review();
  s.q("consent").checked = true; s.q("consent").fire("change");
  const pending = s.q("generate").fire("click");
  await tick();
  await s.q("generate").fire("click");
  assert.equal(s.calls.filter(call => call.url === "/api/writing-generation").length, 1);
  assert.equal(received.allow_external, false);
  assert.equal(s.q("guidance").disabled, true);
  assert.equal(s.controller.pending(), true);
  release(batch); await pending;
  assert.match(s.q("mock-results").innerHTML, /not AI writing/);
  assert.match(s.q("mock-results").innerHTML, /#posts\/draft\/native-draft/);
  assert.doesNotMatch(s.q("mock-results").innerHTML, /#session\/undefined/);
});

test("lost responses retry the same ID after remount; explicit new attempts need new consent", async () => {
  const storageMap = new Map(), seen = [];
  const first = setup({storageMap,generation: async data => { seen.push(data.request_id); throw new Error("Lost response"); }});
  await first.controller.ready; await first.review();
  first.q("consent").checked = true; await first.q("generate").fire("click");
  assert.match(first.q("message").textContent,/Lost response/);
  const second = setup({storageMap,generation: async data => { seen.push(data.request_id); return batch; }});
  await second.controller.ready;
  assert.equal(seen.length,1);
  await second.review(); second.q("consent").checked = true; await second.q("generate").fire("click");
  assert.equal(seen[0],seen[1]);
  second.q("new").fire("click");
  assert.equal(second.q("consent").checked,false);
  assert.equal(second.q("generate").disabled,true);
});

test("navigation lock survives delayed responses and storage failure prevents any generation POST", async () => {
  let release;
  const s = setup({ generation: () => new Promise(resolve => { release = resolve; }) });
  await s.controller.ready; await s.review();
  s.q("consent").checked = true;
  const pending = s.q("generate").fire("click");
  await tick(); s.controller.lock(); release(batch); await pending;
  assert.equal(s.q("guidance").disabled,true);
  assert.equal(s.q("generate").disabled,true);
  const blocked = setup(); await blocked.controller.ready; await blocked.review();
  blocked.storage.getItem = () => { throw new Error("Storage unavailable"); };
  blocked.q("consent").checked = true; await blocked.q("generate").fire("click");
  assert.equal(blocked.calls.filter(call => call.url === "/api/writing-generation").length,0);
  assert.match(blocked.q("message").textContent,/Storage unavailable/);
});

test("native editor provenance uses real conversation and message identities, including a duplicate", () => {
  const draft = { id:"saved-native", source_type:"brain_dump_conversation", conversation_id:source.id, session_id:null,
    format:"x", text:"Saved.", revision:2, source_quote:"Original.", source_kind:"user_messages", origin:"candidate",
    candidate_id:null, candidate_mode:"offline", candidate_text:"Original.", candidate_rationale:"Mock preview — scripted excerpt, NOT AI-written.",
    duplicated_from:"first-native",duplicated_revision:2,created_at:"then",updated_at:"now",
    source_snapshot:{post_evidence:[{id:"user-1",sequence:1,created_at:"original-time",input_method:"voice",start:0,end:9,quote:"Original."}]} };
  const html = posts.editorHtml(draft);
  assert.match(html,/#posts\/brain-dump\/saved-brain-dump/);
  assert.match(html,/user-1/); assert.match(html,/original-time/);
  assert.match(html,/#posts\/draft\/first-native/);
  assert.doesNotMatch(html,/#session\/null|#posts\/session\/null/);
});

test("real evaluation review binds displayed model, exact payload and limits before its single external consent", async () => {
  const view = host(), calls = [], storageMap = new Map();
  const terms = {model:"gpt-6.1-sol",max_attempts:1,max_output_tokens:2400,request_estimate_ceiling_usd:.05,
    provider_request:{model:"gpt-6.1-sol",input:[{role:"user",content:"<selected words only>"}]}};
  const reviewed = {...structuredClone(context), evaluation:terms};
  const aiBatch = {...structuredClone(batch), provider:"ai",model:terms.model,notice:"AI drafts saved.",
    evaluation:{status:"validated_response",model:terms.model,returned_model:terms.model,policy:terms,
      usage:{input_tokens:1000,output_tokens:300,estimated_cost_usd:.005}}};
  const request = async (url, options) => {
    calls.push({url,options});
    if (!options) return {availability:{available:true,provider:"ai",evaluation:terms,notice:"One explicitly authorized request."},batches:[]};
    if (url.endsWith("/prepare-writing")) return reviewed;
    if (url === "/api/writing-generation") return aiBatch;
    throw new Error(url);
  };
  const controller=native.mount({host:view,source,preferences:{enabled:false},request,
    storage:{getItem:k=>storageMap.get(k),setItem:(k,v)=>storageMap.set(k,v),removeItem:k=>storageMap.delete(k)},
    hash:async()=>"a".repeat(64),identify:()=>"one-ai-request"});
  const q=name=>view.querySelector("[data-native-"+name+"]");
  await controller.ready;
  assert.equal(calls.length,1);
  view.whole[0].checked=true; view.whole[0].fire("change");
  await q("prepare").fire("click");
  assert.match(q("review").innerHTML,/gpt-6.1-sol/);
  assert.match(q("review").innerHTML,/2400 output tokens/);
  assert.match(q("review").innerHTML,/Exact provider payload/);
  assert.match(q("review").innerHTML,/&lt;selected words only&gt;/);
  assert.doesNotMatch(q("review").innerHTML,/<selected words only>/);
  assert.match(q("consent-label").textContent,/one reviewed request/);
  assert.equal(q("generate").disabled,true);
  q("consent").checked=true; q("consent").fire("change");
  await q("generate").fire("click");
  const sent=JSON.parse(calls.find(c=>c.url==="/api/writing-generation").options.body);
  assert.equal(sent.allow_external,true);
  assert.equal(sent.context_sha256,context.context_sha256);
  assert.equal(q("generate").disabled,true);
  assert.match(q("message").textContent,/attempt is spent/);
});

test("evaluation usage is escaped and unknown usage never appears as a zero-cost success", () => {
  const html=native.evaluationHtml({status:"failed",returned_model:"<unsafe>",policy:{model:"gpt-6.1-sol",max_attempts:1,max_output_tokens:2400},
    usage:{input_tokens:null,output_tokens:null,estimated_cost_usd:null}});
  assert.match(html,/&lt;unsafe&gt;/);
  assert.match(html,/unknown input \/ unknown output/);
  assert.match(html,/Estimated cost: unknown/);
  assert.doesNotMatch(html,/\$0(?:\D|$)/);
});
