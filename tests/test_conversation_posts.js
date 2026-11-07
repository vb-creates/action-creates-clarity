"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const posts = require("../src/static/posts.js");
const conversationPosts = require("../src/static/conversation-posts.js");
const tick = () => new Promise(setImmediate);
const metadata = { id: "saved-conversation", title: "My <saved> words", date: "2026-10-22", kind: "brain_dump_v2" };
const locked = { ...metadata, permission: { revision: 0, content_allowed: 0 }, turns: [], temporary_voice: null, generation_enabled: false, notice: "Integration pending; no daily-plan workaround." };
const unlocked = { ...locked, source_hash:"a".repeat(64), permission: { revision: 1, content_allowed: 1 }, turns: [{ id: "my-turn", sequence: 1, text: "Maybe I will try it?", input_method: "voice", created_at: "original-time" }],
  temporary_voice: { notice: "Temporary only", guidance: "Keep my uncertainty and plain words." } };
const empty = { revision: 0, enabled: 0, text: "", conversation_id: null, usable: false };
function element() {
  const handlers = {};
  return { value: "", checked: false, disabled: false, textContent: "", isConnected: true,
    addEventListener(name, fn) { handlers[name] = fn; }, fire(name) { return handlers[name]?.({ preventDefault() {} }); } };
}
function host() {
  return { nodes: {}, html: "", set innerHTML(html) {
    Object.values(this.nodes).forEach((node) => { node.isConnected = false; });
    this.html = html;
    this.nodes = Object.fromEntries([...html.matchAll(/\b(data-(?:cvoice|voice)-[a-z-]+)(?=[\s>])/g)].map((m) => ["[" + m[1] + "]", element()]));
    const textarea = html.match(/<textarea[^>]*data-cvoice-text[^>]*>([\s\S]*?)<\/textarea>/);
    if (textarea) this.nodes["[data-cvoice-text]"].value = textarea[1];
  }, get innerHTML() { return this.html; }, querySelector(selector) { return this.nodes[selector] || null; } };
}
function reset() {
  globalThis.confirm = () => true;
  globalThis.history = { replaceState() {} };
  conversationPosts.canLeave();
}

test("catalog and source UI escape content, preserve three formats, and never imply generation is ready", () => {
  reset();
  const html = conversationPosts.sourceHtml(unlocked, empty, [metadata]);
  assert.match(html, /Your Writing Voice/);
  assert.match(html, /Long Post/); assert.match(html, /Newsletter/);
  assert.match(html, /My &lt;saved&gt; words/);
  assert.match(html, /original-time/); assert.match(html, /my-turn/);
  assert.match(html, /Maybe I will try it\?/);
  assert.match(html, /disabled>Generate from this Brain Dump/);
  assert.doesNotMatch(conversationPosts.sourceHtml(locked, empty, []), /Maybe I will try it/);
});

test("controller loads only selected-source metadata and requires a separate content permission POST", async () => {
  reset();
  const view = host(), calls = [];
  let current = locked;
  const request = async (url, options) => {
    calls.push({ url, options });
    if (url === "/api/posts/voice-preferences") return empty;
    if (url === "/api/posts/brain-dumps") return [metadata];
    if (url === "/api/brain-dump/threads/" + metadata.id) return {id:metadata.id,brain_dump:{version:2},
      posts_source_review:{source_hash:"a".repeat(64)},turns:unlocked.turns.map(t=>({...t,speaker:"user"}))};
    if (url.endsWith("/permission")) {
      assert.deepEqual(JSON.parse(options.body), { revision: 0, allow_content: true, reviewed_source_hash:"a".repeat(64) });
      current = unlocked;
    }
    return structuredClone(current);
  };
  await conversationPosts.mountSource({ host: view, id: metadata.id, request });
  assert.equal(calls.filter((call) => call.options).length, 0);
  view.querySelector("[data-cvoice-content]").checked = true;
  await view.querySelector("[data-cvoice-permission]").fire("click");
  assert.match(view.html, /Maybe I will try it/);
  assert.equal(calls.filter((call) => call.options).length, 1);
  assert.ok(calls.every((call) => !call.url.includes("writing-generation")));
});

test("style save requires opt-in, freezes pending controls and preserves edits after a failed response", async () => {
  reset();
  const view = host();
  let rejectSave, posts = 0;
  const request = async (url, options) => {
    if (url === "/api/posts/voice-preferences") {
      if (!options) return empty;
      posts++;
      return new Promise((_yes, no) => { rejectSave = no; });
    }
    return url.endsWith(metadata.id) ? structuredClone(unlocked) : [metadata];
  };
  await conversationPosts.mountSource({ host: view, id: metadata.id, request });
  const text = view.querySelector("[data-cvoice-text]"), save = view.querySelector("[data-cvoice-save]");
  text.value = "My explicitly corrected written preference.";
  await save.fire("click");
  assert.equal(posts, 0);
  view.querySelector("[data-cvoice-reuse]").checked = true;
  const pending = save.fire("click");
  await tick();
  assert.equal(text.disabled, true);
  assert.equal(save.disabled, true);
  globalThis.confirm = () => false;
  assert.equal(conversationPosts.canLeave(), false);
  rejectSave(new Error("Synthetic delayed failure; keep your text."));
  await pending;
  assert.equal(text.value, "My explicitly corrected written preference.");
  assert.equal(text.disabled, false);
  assert.match(view.querySelector("[data-cvoice-message]").textContent, /keep your text/);
  reset();
});

test("successful reviewed-style save and explicit reset submit exact revisioned permission scopes", async () => {
  reset();
  const view = host(), writes = [];
  let profile = empty;
  const request = async (url, options) => {
    if (url === "/api/posts/voice-preferences") {
      if (options) {
        const body = JSON.parse(options.body);
        writes.push(body);
        profile = { ...body, revision: body.revision + 1, usable: body.enabled };
      }
      return structuredClone(profile);
    }
    return url.endsWith(metadata.id) ? structuredClone(unlocked) : [metadata];
  };
  await conversationPosts.mountSource({ host: view, id: metadata.id, request });
  view.querySelector("[data-cvoice-text]").value = "Prefer my natural questions.";
  view.querySelector("[data-cvoice-reuse]").checked = true;
  await view.querySelector("[data-cvoice-save]").fire("click");
  assert.deepEqual(writes[0], { revision: 0, enabled: true, text: "Prefer my natural questions.", conversation_id: metadata.id, authorization_revision: 1 });
  assert.match(view.html, /Prefer my natural questions/);
  await view.querySelector("[data-cvoice-reset]").fire("click");
  assert.deepEqual(writes[1], { revision: 1, enabled: false, text: "", conversation_id: null, authorization_revision: null });
  reset();
});

function router(capabilities = null) {
  reset();
  const view = host(), calls = [];
  let release, delayed = false;
  const location = { hash: "#posts" };
  const app = fs.readFileSync(require.resolve("../src/static/app.js"), "utf8");
  const routeText = app.slice(app.indexOf("async function route("), app.indexOf('$("#export-button").addEventListener'));
  const api = async (url, options) => {
    calls.push({ url, options });
    assert.equal(options, undefined);
    if (url === "/api/posts/brain-dumps") return delayed ? new Promise((resolve) => { release = resolve; }) : [metadata];
    if (url === "/api/posts/voice-preferences") return empty;
    if (url === "/api/brain-dump/threads/" + metadata.id) return {id:metadata.id,brain_dump:{version:2},
      posts_source_review:{source_hash:"a".repeat(64)},turns:unlocked.turns.map(t=>({...t,speaker:"user"}))};
    if (url.endsWith(metadata.id)) return locked;
    throw new Error("Unexpected route " + url);
  };
  const route = vm.runInNewContext("let routeVersion=0;\n" + routeText + "\nroute;", {
    main: view, location, state: { sessions: [], nativeCapabilities: capabilities }, api, document: { title: "" },
    refreshData: async () => {}, setNavigation() {}, e: String, $: () => null,
    renderHistory() { view.innerHTML = "<h1>History destination</h1>"; },
    window: { ACCPosts: posts, ACCConversationPosts: conversationPosts, scrollTo() {} },
  });
  return { view, calls, location, route, delay() { delayed = true; }, release() { release([metadata]); } };
}

test("actual router opens native catalog and saved conversation without copying to daily-session storage or calling AI", async () => {
  const r = router();
  await r.route();
  assert.match(r.view.html, /From your saved Brain Dumps/);
  r.location.hash = "#posts/brain-dump/" + metadata.id;
  await r.route();
  assert.match(r.view.html, /Allow this saved conversation/);
  assert.ok(r.calls.every((c) => c.options === undefined && !c.url.startsWith("/api/sessions/")));
});

test("actual router ignores a delayed native catalog after navigating to another destination", async () => {
  const r = router();
  r.delay();
  const old = r.route();
  await tick();
  r.location.hash = "#history";
  await r.route();
  r.release();
  await old;
  assert.equal(r.view.html, "<h1>History destination</h1>");
});

test("accepted source-page navigation locks preference controls before a delayed destination can mount", async () => {
  reset();
  const view = host();
  const request = async (url) => url === "/api/posts/voice-preferences" ? empty : url.endsWith(metadata.id) ? structuredClone(unlocked) : [metadata];
  await conversationPosts.mountSource({ host: view, id: metadata.id, request });
  const text = view.querySelector("[data-cvoice-text]");
  text.value = "An unsaved deliberate edit.";
  assert.equal(conversationPosts.canLeave(), true);
  assert.equal(text.disabled, true);
  assert.equal(text.value, "An unsaved deliberate edit.");
});

test("actual router opens Long Post against the same real saved source with separate permission and no generation", async () => {
  const r = router();
  r.location.hash = "#posts/long/" + metadata.id;
  await r.route();
  assert.match(r.view.html, /voice-long-column/);
  const longColumn = r.view.html.slice(r.view.html.indexOf('aria-labelledby="voice-long-title"'));
  assert.match(longColumn, /Allow this saved conversation/);
  assert.match(r.view.html, /#posts\/brain-dump\//);
  assert.ok(r.calls.every(c => c.options === undefined && !c.url.startsWith("/api/sessions/")));
  reset();
});

test("native source review precedes permission and excludes assistant suggestions and voice inference",async()=>{
  reset();const view=host(),writes=[];
  const request=async(url,options)=>{
    if(options){writes.push(url);throw Error("No write should occur");}
    if(url==="/api/posts/voice-preferences")return empty;
    if(url==="/api/posts/brain-dumps")return [metadata];
    if(url==="/api/brain-dump/threads/"+metadata.id)return {id:metadata.id,brain_dump:{version:2},
      posts_source_review:{source_hash:"b".repeat(64)},turns:[
        {...unlocked.turns[0],speaker:"user",text:"My exact words before consent."},
        {id:"assistant-only",speaker:"assistant",input_method:"system",text:"ASSISTANT_SUGGESTION_EXCLUDED"}]};
    return structuredClone(locked);
  };
  await conversationPosts.mountSource({host:view,id:metadata.id,request});
  assert.match(view.html,/My exact words before consent/);
  assert.doesNotMatch(view.html,/ASSISTANT_SUGGESTION_EXCLUDED/);
  assert.doesNotMatch(view.html,/Keep my uncertainty and plain words/);
  assert.equal(view.querySelector("[data-cvoice-content]").checked,false);
  assert.equal(writes.length,0);
});
test("source correction between review and grant refreshes review and requires fresh explicit consent",async()=>{
  reset();const view=host(),grants=[];let changed=false;
  const request=async(url,options)=>{
    if(url==="/api/posts/voice-preferences")return empty;
    if(url==="/api/posts/brain-dumps")return [metadata];
    if(url==="/api/brain-dump/threads/"+metadata.id)return {id:metadata.id,brain_dump:{version:2},
      posts_source_review:{source_hash:(changed?"b":"a").repeat(64)},turns:[
        {...unlocked.turns[0],speaker:"user",text:changed?"My newer correction.":"My earlier thought."}]};
    if(options){grants.push(JSON.parse(options.body));changed=true;throw Error("User words changed after review.");}
    return structuredClone(locked);
  };
  await conversationPosts.mountSource({host:view,id:metadata.id,request});
  view.querySelector("[data-cvoice-content]").checked=true;
  await view.querySelector("[data-cvoice-permission]").fire("click");
  assert.equal(grants.length,1);assert.equal(grants[0].reviewed_source_hash,"a".repeat(64));
  assert.match(view.html,/My newer correction/);assert.doesNotMatch(view.html,/My earlier thought/);
  assert.equal(view.querySelector("[data-cvoice-content]").checked,false);
});


test("guarded home keeps three sections honest when long/news storage is not activated",async()=>{
  reset();const view=host(),calls=[];
  await conversationPosts.mountHome({host:view,sessions:[],capabilities:{owner_routing:true,long_storage:false,newsletter_storage:false},
    request:async url=>{calls.push(url);return [metadata];},navigate(){}});
  assert.match(view.html,/Long Post storage is not activated/);
  assert.match(view.html,/Newsletter storage is not activated/);
  assert.match(view.html,/#posts\/brain-dump\//);
  assert.doesNotMatch(view.html,/#posts\/long\//);
  assert.doesNotMatch(view.html,/#posts\/newsletter/);
  assert.deepEqual(calls,["/api/posts/brain-dumps"]);
});

test("actual guarded router opens long source review without mounting an uninstalled generator",async()=>{
  const r=router({owner_routing:true,writing_workspace:"full",long_storage:false,newsletter_storage:false});
  r.location.hash="#posts/long/"+metadata.id;await r.route();
  assert.match(r.view.html,/Long Post storage is not activated/);
  assert.match(r.view.html,/Allow this saved conversation/);
  assert.ok(r.calls.every(c=>!c.options&&!c.url.includes("long-posts")));
  reset();
});

test("long topic catalog excludes legacy daily conversations rather than pretending native integration",()=>{
  const html=conversationPosts.catalogHtml([metadata,{id:"legacy-only",kind:"daily",title:"Legacy thought"}],"long");
  assert.match(html,/saved-conversation/);assert.doesNotMatch(html,/legacy-only|Legacy thought/);
});
