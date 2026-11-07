"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const posts = require("../src/static/posts.js");
require("../src/static/short-posts.js");

function node() {
  const handlers = {};
  return { value: "", textContent: "", innerHTML: "", checked: false, hidden: false, disabled: false, open: false, isConnected: true,
    addEventListener(name, fn) { handlers[name] = fn; }, fire(name) { return handlers[name]?.({ preventDefault() {} }); }, select() {} };
}
function host() {
  return { nodes: {}, html: "", set innerHTML(html) {
    Object.values(this.nodes).forEach((entry) => { entry.isConnected = false; });
    this.html = html;
    this.nodes = Object.fromEntries(Array.from(html.matchAll(/\b(data-(?:writing|voice|short)-[a-z-]+)(?=[\s>])/g), (m) => [`[${m[1]}]`, node()]));
  }, querySelector(selector) { return this.nodes[selector] || null; } };
}
const source = { id: "session-one", title: "My explicitly selected thought", date: "2026-10-21", raw_brain_dump: "My own words.", posts: [] };
const draft = { id: "draft-old", session_id: source.id, format: "x", text: "Unchanged old words", revision: 2, source_kind: "raw_session", source_quote: source.raw_brain_dump, candidate_id: null, candidate_text: null, candidate_mode: null, origin: "source_excerpt", created_at: "synthetic", updated_at: "synthetic" };
const nextTurn = () => new Promise(setImmediate);

function router() {
  const view = host(), location = { _hash: "#posts", get hash() { return this._hash; }, set hash(value) { this._hash = value.startsWith("#") ? value : "#" + value; } }, calls = [], historyCount = node();
  let holdHistory = false, release;
  const request = async (url, options) => {
    calls.push({ url, options });
    assert.equal(options, undefined, "Opening a writing page must never POST generation");
    if (url === "/api/sessions") return [source];
    if (url === "/api/memory") return { person: [], business: [] };
    if (url === "/api/learn") return [];
    if (url.endsWith("/writing-generations")) return { availability: { available: false, provider: "offline" }, batches: [] };
    if (url === "/api/sessions/session-one/writing") return holdHistory ? new Promise((yes) => { release = yes; }) : [draft];
    if (url === "/api/sessions/session-one") return source;
    if (url === "/api/writing/draft-old") return draft;
    throw new Error("Unexpected route: " + url);
  };
  const app = fs.readFileSync(path.join(__dirname, "../src/static/app.js"), "utf8");
  const refresh = app.slice(app.indexOf("async function refreshData() {"), app.indexOf("function setNavigation("));
  const routes = app.slice(app.indexOf("async function route("), app.indexOf('$("#export-button").addEventListener'));
  const route = vm.runInNewContext(`let routeVersion = 0;\n${refresh}\n${routes}\nroute;`, {
    main: view, location, document: { title: "" }, state: {}, api: request,
    navigator: { clipboard: { writeText: async () => {} } },
    window: { ACCPosts: posts, scrollTo() {}, history: { pushState(_a, _b, hash) { location.hash = hash; } } },
    setNavigation() {}, e: (value) => String(value), $: (selector) => selector === "#history-count" ? historyCount : null,
  });
  return { view, location, route, calls, hold() { holdHistory = true; }, release() { holdHistory = false; release([draft]); } };
}

test("primary and selected-source pages lead with all three writing formats, not old drafts", () => {
  for (const html of [posts.indexHtml([source]), posts.sessionHtml(source, [draft])]) {
    assert.match(html, /<h1>Your Writing Voice<\/h1>/);
    assert.match(html, /Short Posts/); assert.match(html, /Long Post/); assert.match(html, /Newsletter/);
    assert.match(html, /TOPIC → DRAFT/); assert.match(html, /THREE SOURCES/);
    assert.match(html, /three distinct, authorized Brain Dumps/);
    const planned = [...html.matchAll(/<section class="voice-column voice-planned"[\s\S]*?<\/section>/g)];
    assert.equal(planned.length, 0);
    planned.forEach((section) => assert.doesNotMatch(section[0], /<button|<input|<select/));
    assert.doesNotMatch(html, /Unchanged old words/);
    assert.doesNotMatch(html, /<h1>Write from this session/);
  }
  const session = posts.sessionHtml(source, [draft]);
  assert.ok(session.indexOf('class="voice-columns"') < session.indexOf('class="voice-manual"'));
  assert.doesNotMatch(session.match(/<details class="voice-manual"[^>]*>/)[0], /\bopen\b/);
});

test("history retains every saved URL and keeps scripted records in a collapsed developer archive", () => {
  const mock = { ...draft, id: "mock-old", candidate_rationale: "Mock preview — scripted excerpt, NOT AI-written. Fixture", candidate_mode: "offline", origin: "candidate", text: "Scripted-only history" };
  const html = posts.historyHtml([{ ...source, drafts: [draft, mock] }]);
  assert.match(html, /#posts\/draft\/draft-old/); assert.match(html, /#posts\/draft\/mock-old/);
  assert.ok(html.indexOf("Unchanged old words") < html.indexOf('class="voice-developer"'));
  assert.ok(html.indexOf("Scripted-only history") > html.indexOf('class="voice-developer"'));
  assert.doesNotMatch(html.match(/<details class="voice-developer"[^>]*>/)[0], /\bopen\b/);
});

test("actual router opens the primary workspace and requires explicit source choice without generation", async () => {
  const h = router(); await h.route();
  assert.match(h.view.html, /<h1>Your Writing Voice/);
  const form = h.view.querySelector("[data-voice-source-form]");
  await form.fire("submit"); assert.equal(h.location.hash, "#posts");
  h.view.querySelector("[data-voice-session]").value = source.id;
  await form.fire("submit");
  assert.equal(h.location.hash, "#posts/session/session-one");
  await h.route(); await nextTurn();
  assert.match(h.view.html, /data-short-permission/);
  assert.equal(h.view.querySelector("[data-short-permission]").checked, false);
  assert.equal(h.view.querySelector("[data-short-generate]").disabled, true);
  assert.equal(h.calls.some((call) => call.url === "/api/writing-generation"), false);
});

test("actual router opens read-only history and preserves a direct accepted editor URL", async () => {
  const h = router(); h.location.hash = "#posts/history"; await h.route();
  assert.match(h.view.html, /<h1>Drafts &amp; History/);
  assert.match(h.view.html, /#posts\/draft\/draft-old/);
  h.location.hash = "#posts/draft/draft-old"; await h.route();
  assert.equal(h.view.querySelector("[data-writing-body]").value, draft.text);
  assert.match(h.view.html, /revision 2/);
  assert.equal(h.calls.some((call) => call.options), false);
});

test("delayed history responses cannot replace a newer primary workspace route", async () => {
  const h = router(); await h.route();
  h.hold(); h.location.hash = "#posts/history";
  const loading = h.route(); await nextTurn();
  h.location.hash = "#posts"; await h.route();
  h.release(); await loading;
  assert.match(h.view.html, /<h1>Your Writing Voice/);
  assert.doesNotMatch(h.view.html, /<h1>Drafts &amp; History/);
});


test("scripted editor provenance cannot be mistaken for AI or unlabeled offline generation", () => {
  const mock = { ...draft, origin: "candidate", candidate_mode: "offline", candidate_rationale: "Mock preview — scripted excerpt, NOT AI-written. Fixture" };
  const html = posts.editorHtml(mock);
  assert.match(html, /Scripted demo · not AI writing/);
  assert.match(html, /No AI writing was used/);
  assert.doesNotMatch(html, /Offline local generation/);
});
