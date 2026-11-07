"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const ui = require("../src/static/short-posts.js");
global.ACCPosts = require("../src/static/posts.js");

class Control {
  constructor() { this.value = ""; this.checked = false; this.disabled = false; this.readOnly = false; this.textContent = ""; this.innerHTML = ""; this.handlers = {}; this.open = false; this.hidden = false; this.isConnected = true; this.selectionStart = 0; this.selectionEnd = 0; }
  addEventListener(name, fn) { this.handlers[name] = fn; }
  async fire(name) { return this.handlers[name]?.({ preventDefault() {} }); }
}
const session = { id: "session", raw_brain_dump: "First idea.\r\nSecond idea.\r\nThird idea.", clarification: { status: "answered", answer: "My answer." }, posts: [{ text: "AI text is not a user source." }] };
function harness({ storage, responder, availability = true, onSaved, provider = "ai", batches = [] } = {}) {
  const controls = new Map();
  const host = { querySelector(selector) { if (!controls.has(selector)) controls.set(selector, new Control()); return controls.get(selector); } };
  const calls = [];
  const memory = storage || { data: {}, getItem(key) { return this.data[key] || null; }, setItem(key, value) { this.data[key] = value; }, removeItem(key) { delete this.data[key]; } };
  const batch = { id: "saved-batch", status: "complete", provider, model: provider === "mock" ? "scripted-preview" : "test-model", prompt_version: "short-posts-v1", notice: "Mock only; not AI writing.", source: { type: "daily_session", kind: "raw_session", session_id: "session", quote: session.raw_brain_dump }, guidance: "", items: [{ draft_id: "draft", text: "Saved words.", revision: 1 }] };
  let counter = 0;
  const request = async (url, options) => {
    calls.push({ url, options });
    if (!options) return { availability: { available: availability, provider, notice: availability ? "Available" : "Offline" }, batches };
    return responder ? responder(url, options, batch) : batch;
  };
  const mounted = ui.mount({ host, session, request, storage: memory, identify: () => "request-" + (++counter), digest: async (value) => JSON.stringify(value), onSaved });
  return { controls, q: (name) => host.querySelector(`[data-short-${name}]`), calls, storage: memory, mounted, batch };
}
async function authorize(h) {
  await h.mounted.ready;
  await h.q("whole").fire("click");
  h.q("permission").checked = true;
  await h.q("permission").fire("change");
}

test("mount and saved-result loading never generate; candidates are not user sources", async () => {
  const h = harness(); await h.mounted.ready;
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0].options, undefined);
  assert.equal(h.q("generate").disabled, true);
  assert.deepEqual(ui.sources(session).map((s) => s.kind), ["raw_session", "clarification"]);
});

test("separate permission is required and changing selection or guidance clears it", async () => {
  const h = harness(); await h.mounted.ready;
  await h.q("whole").fire("click");
  await h.q("form").fire("submit");
  assert.equal(h.calls.length, 1);
  h.q("permission").checked = true; await h.q("permission").fire("change");
  assert.equal(h.q("generate").disabled, false);
  h.q("guidance").value = "Keep my wording."; await h.q("guidance").fire("input");
  assert.equal(h.q("permission").checked, false);
  await h.q("form").fire("submit"); assert.equal(h.calls.length, 1);
  await authorize(h); await h.q("form").fire("submit");
  const payload = JSON.parse(h.calls[1].options.body);
  assert.equal(payload.allow_external, true); assert.equal(payload.source.quote, session.raw_brain_dump);
  assert.equal(payload.guidance, "Keep my wording.");
  assert.deepEqual(Object.keys(payload).sort(), ["allow_external", "guidance", "request_id", "source"]);
});

test("selected source offsets preserve CRLF and are scoped to the user-selected material", async () => {
  const h = harness(); await h.mounted.ready;
  h.q("material").selectionStart = 12; h.q("material").selectionEnd = 24;
  await h.q("select").fire("click");
  assert.equal(h.q("quote").value, "Second idea.");
  h.q("permission").checked = true; await h.q("form").fire("submit");
  assert.equal(JSON.parse(h.calls[1].options.body).source.quote, "Second idea.");
});

test("double clicks while delayed generation is pending issue only one POST", async () => {
  let release;
  const h = harness({ responder: () => new Promise((resolve) => { release = resolve; }) });
  await authorize(h);
  const first = h.q("form").fire("submit");
  await new Promise(setImmediate);
  assert.equal(h.q("guidance").readOnly, true); assert.equal(h.q("source").disabled, true);
  await h.q("form").fire("submit");
  assert.equal(h.calls.filter((c) => c.options).length, 1);
  release(h.batch); await first;
  assert.equal(h.q("guidance").readOnly, false);
  assert.match(h.q("results").innerHTML, /AI-generated draft/);
});

test("lost responses and browser remount retry the exact durable request ID", async () => {
  const h = harness({ responder: () => { throw new Error("Response lost after save"); } });
  await authorize(h); await h.q("form").fire("submit");
  const first = JSON.parse(h.calls[1].options.body);
  const reopened = harness({ storage: h.storage });
  await authorize(reopened); await reopened.q("form").fire("submit");
  assert.equal(JSON.parse(reopened.calls[1].options.body).request_id, first.request_id);
  assert.match(h.q("error").textContent, /same saved request/);
});

test("an explicit separate attempt clears request identity and requires fresh permission", async () => {
  const h = harness(); await authorize(h); await h.q("form").fire("submit");
  const first = JSON.parse(h.calls[1].options.body).request_id;
  await h.q("new").fire("click");
  assert.equal(h.q("permission").checked, false);
  await h.q("form").fire("submit"); assert.equal(h.calls.length, 2);
  h.q("permission").checked = true; await h.q("form").fire("submit");
  assert.notEqual(JSON.parse(h.calls[2].options.body).request_id, first);
});

test("offline and storage failures cannot invoke generation", async () => {
  const offline = harness({ availability: false }); await authorize(offline);
  await offline.q("form").fire("submit"); assert.equal(offline.calls.length, 1);
  const h = harness({ storage: { getItem() { throw new Error("Storage blocked"); } } });
  await authorize(h); await h.q("form").fire("submit");
  assert.equal(h.calls.length, 1); assert.equal(h.q("guidance").readOnly, false);
  assert.match(h.q("error").textContent, /Storage blocked/);
});

test("saved batch cards escape content and preserve separate existing editor links", () => {
  const h = harness();
  h.batch.provider = "mock";
  h.batch.items[0].text = "<script>bad()</script>";
  h.batch.guidance = "<img src=x onerror=bad()>";
  const html = ui.batchesHtml([h.batch]);
  assert.ok(!html.includes("<script>")); assert.ok(!html.includes("<img"));
  assert.match(html, /#posts\/draft\/draft/);
  assert.match(html, /Scripted demo/);
});

test("returning to an earlier selection reuses its ID after an intervening batch", async () => {
  const h = harness(); await authorize(h);
  await h.q("form").fire("submit");
  const first = JSON.parse(h.calls[1].options.body).request_id;
  h.q("guidance").value = "Another style preference."; await h.q("guidance").fire("input");
  h.q("permission").checked = true; await h.q("form").fire("submit");
  assert.notEqual(JSON.parse(h.calls[2].options.body).request_id, first);
  h.q("guidance").value = ""; await h.q("guidance").fire("input");
  h.q("permission").checked = true; await h.q("form").fire("submit");
  assert.equal(JSON.parse(h.calls[3].options.body).request_id, first);
});

test("complete batches refresh the saved-writing list and list failures do not hide saved results", async () => {
  let refreshes = 0;
  const h = harness({ onSaved: async () => { refreshes += 1; throw new Error("List refresh failed"); } });
  await authorize(h); await h.q("form").fire("submit");
  assert.equal(refreshes, 1);
  assert.equal(h.q("status").textContent, "Your short posts");
  assert.match(h.q("results").innerHTML, /#posts\/draft\/draft/);
  assert.match(h.q("error").textContent, /Drafts saved/);
});

test("normal AI action cannot call a scripted provider; developer check requires explicit permission", async () => {
  const h = harness({ provider: "mock" });
  await h.mounted.ready;
  await h.q("mock").fire("click");
  assert.equal(h.calls.length, 1);
  await authorize(h);
  assert.equal(h.q("generate").disabled, true);
  await h.q("form").fire("submit");
  assert.equal(h.calls.length, 1);
  await h.q("mock").fire("click");
  assert.equal(h.calls.length, 2);
  assert.doesNotMatch(h.q("results").innerHTML, /Saved words/);
  assert.match(h.q("mock-results").innerHTML, /Saved words/);
  assert.equal(h.q("developer").open, true);
  assert.match(h.q("status").textContent, /no AI writing/);
});

test("saved mock results load only into a closed developer area, alongside a separate AI review", async () => {
  const proto = harness().batch;
  const mock = { ...proto, provider: "mock", items: [{ draft_id: "mock", revision: 1, text: "Scripted-only words" }] };
  const real = { ...proto, provider: "ai", items: [{ draft_id: "real", revision: 2, text: "Actual mocked AI result" }] };
  const h = harness({ batches: [mock, real] }); await h.mounted.ready;
  assert.equal(h.calls.length, 1);
  assert.equal(h.q("developer").open, false);
  assert.doesNotMatch(h.q("results").innerHTML, /Scripted-only words/);
  assert.match(h.q("results").innerHTML, /Actual mocked AI result/);
  assert.match(h.q("mock-results").innerHTML, /Scripted-only words/);
});

test("honest status presentation distinguishes AI, mock, local recovery, offline, failure and insufficient material", () => {
  const sample = harness().batch;
  for (const [provider, label] of [["ai", /AI-generated draft/], ["mock", /not AI writing/], ["offline", /Local excerpt/], ["local_recovery", /Local recovery/], ["unexpected", /Generation not recorded/]]) {
    const html = ui.batchesHtml([{ ...sample, provider }]);
    assert.match(html, label);
    if (provider !== "ai") assert.doesNotMatch(html, /AI-generated draft/);
  }
  for (const [status, label] of [["failed", /Couldn’t create posts/], ["insufficient", /More source material needed/], ["unavailable", /AI writing is unavailable/], ["pending", /isn’t finished/], ["unexpected", /Couldn’t read this result/]]) {
    const html = ui.batchesHtml([{ ...sample, status }]);
    assert.match(html, label);
    assert.doesNotMatch(html, /Edit, save or copy/);
  }
  assert.equal(ui.draftKind({ candidate_mode: "local_recovery", session_mode: "ai" }), "local_recovery");
  assert.equal(ui.draftKind({ candidate_mode: "unknown", session_mode: "ai" }), "unknown");
});

test("provenance shows the recorded model and never promotes per-candidate local recovery to AI", async () => {
  const target = new Control();
  const host = { querySelector: () => target };
  const batch = { ...harness().batch, provider: "ai", model: "recorded-model", items: [{ candidate_id: "candidate" }] };
  await ui.mountProvenance({ host, draft: { session_id: "session", candidate_id: "candidate", candidate_mode: "ai" }, request: async () => ({ batches: [batch] }) });
  assert.match(target.innerHTML, /OpenAI · recorded-model/);
  await ui.mountProvenance({ host, draft: { session_id: "session", candidate_id: "candidate", candidate_mode: "local_recovery" }, request: async () => ({ batches: [batch] }) });
  assert.match(target.innerHTML, /Local recovery/);
  assert.doesNotMatch(target.innerHTML, /AI-generated/);
});

test("late provenance metadata cannot change a detached editor", async () => {
  let resolve;
  const target = new Control();
  const promise = ui.mountProvenance({ host: { querySelector: () => target }, draft: { candidate_id: "candidate", session_id: "session" }, request: () => new Promise((yes) => { resolve = yes; }) });
  await new Promise(setImmediate);
  target.isConnected = false;
  resolve({ batches: [{ ...harness().batch, items: [{ candidate_id: "candidate" }] }] });
  await promise;
  assert.equal(target.innerHTML, "");
});
