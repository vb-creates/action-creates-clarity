"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const posts = require("../src/static/posts.js");

function node(value = "") {
  const events = {};
  return { value, textContent: "", disabled: false, hidden: true, selectionStart: 0, selectionEnd: 0, selected: false,
    addEventListener(type, handler) { events[type] = handler; },
    fire(type) { return events[type]?.({ preventDefault() {} }); },
    select() { this.selected = true; },
  };
}

function host() {
  return { nodes: {}, html: "", set innerHTML(html) {
    this.html = html;
    this.nodes = Object.fromEntries(Array.from(html.matchAll(/\b(data-writing-[a-z-]+)(?=[\s>])/g), (m) => [`[${m[1]}]`, node()]));
    for (const match of html.matchAll(/<textarea[^>]*\b(data-writing-[a-z-]+)[^>]*>([\s\S]*?)<\/textarea>/g)) {
      this.nodes[`[${match[1]}]`].value = match[2].replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&");
    }
    if (this.nodes["[data-writing-source]"]) this.nodes["[data-writing-source]"].value = "raw_session";
    if (this.nodes["[data-writing-format]"]) this.nodes["[data-writing-format]"].value = "x";
  }, querySelector(selector) { return this.nodes[selector]; } };
}

const original = { id: "draft-one", session_id: "session-one", format: "x", text: "Original saved text", revision: 1,
  source_kind: "raw_session", source_quote: "I shipped a tiny prototype.", candidate_text: null, candidate_mode: null, origin: "source_excerpt", created_at: "synthetic", updated_at: "synthetic" };

function editor(options = {}) {
  const view = host();
  let saved = structuredClone(options.draft || original);
  const calls = [], copied = [], navigation = [];
  const request = options.request || (async (url, requestOptions) => {
    calls.push({ url, options: requestOptions });
    if (!requestOptions) return structuredClone(saved);
    const data = JSON.parse(requestOptions.body);
    if (url.endsWith("/duplicate")) return { ...saved, id: "draft-copy", revision: 1 };
    saved = { ...saved, text: data.text, revision: saved.revision + 1 };
    return structuredClone(saved);
  });
  const controller = posts.mountEditor({ host: view, draft: structuredClone(saved), request, navigate: (hash) => navigation.push(hash), clipboard: options.clipboard || { writeText: async (text) => copied.push(text) } });
  const q = (selector) => view.querySelector(`[data-writing-${selector}]`);
  function type(text) { q("body").value = text; q("body").fire("input"); }
  return { controller, view, q, type, calls, copied, navigation, persisted: () => structuredClone(saved), remoteEdit: (text) => { saved = { ...saved, text, revision: saved.revision + 1 }; } };
}

test("edit/save/reopen/duplicate/copy workflow uses exact saved text", async () => {
  const f = editor();
  const exact = "  Prototype saved.\nNext: simplify. 😀\n";
  f.type(exact);
  assert.equal(f.q("copy").disabled, true);
  assert.equal(f.q("duplicate").disabled, true);
  await f.q("save").fire("click");
  assert.deepEqual(JSON.parse(f.calls[0].options.body), { text: exact, revision: 1 });
  assert.equal(f.controller.saved().text, exact);
  assert.equal(f.q("body").value, exact);
  assert.equal(f.q("status").textContent, "Saved · revision 2");
  const reopened = editor({ draft: f.persisted() });
  assert.equal(reopened.q("body").value, exact);
  await reopened.q("copy").fire("click");
  assert.deepEqual(reopened.copied, [exact]);
  assert.equal(reopened.calls[0].options, undefined); // Fetch authoritative saved text first.
  await reopened.q("duplicate").fire("click");
  assert.deepEqual(JSON.parse(reopened.calls[1].options.body), { revision: 2 });
  assert.deepEqual(reopened.navigation, ["posts/draft/draft-copy"]);
});

test("dirty text cannot be copied or duplicated, even by a dispatched click", async () => {
  const f = editor();
  f.type("Unsent edit");
  await f.q("copy").fire("click");
  await f.q("duplicate").fire("click");
  assert.equal(posts.hasUnsavedChanges(), true);
  assert.equal(f.calls.length, 0);
  assert.equal(f.copied.length, 0);
});

test("stale save keeps local text and old revision until deliberate reopen", async () => {
  const f = editor({ request: async (_, options) => {
    if (options) throw new Error("This draft changed elsewhere");
    return { ...original, text: "Other tab's saved edit", revision: 2 };
  } });
  f.type("Keep my local edit");
  await f.q("save").fire("click");
  assert.equal(f.q("body").value, "Keep my local edit");
  assert.equal(f.controller.saved().revision, 1);
  assert.match(f.q("error").textContent, /changed elsewhere/);
  assert.equal(f.q("copy").disabled, true);
  await f.q("reopen").fire("click");
  assert.equal(f.q("body").value, "Other tab's saved edit");
  assert.equal(f.controller.saved().revision, 2);
});

test("copy checks freshness and never copies another revision silently", async () => {
  const f = editor();
  f.remoteEdit("New remote version");
  await f.q("copy").fire("click");
  assert.equal(f.copied.length, 0);
  assert.match(f.q("error").textContent, /Reopen/);
  assert.equal(f.q("body").value, original.text);
});

test("clipboard failure exposes exactly the persisted text for manual copying", async () => {
  const f = editor({ clipboard: { writeText: async () => { throw new Error("Permission denied"); } } });
  await f.q("copy").fire("click");
  assert.equal(f.q("copy-fallback").hidden, false);
  assert.equal(f.q("saved-copy").value, original.text);
  assert.equal(f.q("saved-copy").selected, true);
  f.type("New edit");
  assert.equal(f.q("copy-fallback").hidden, true);
});

test("typing during a save preserves newer unsaved edits and prevents premature copying", async () => {
  let finish;
  const f = editor({ request: () => new Promise((resolve) => { finish = resolve; }) });
  f.type("Submitted edit");
  const saving = f.q("save").fire("click");
  assert.equal(posts.isPending(), true);
  f.type("Typed while saving");
  finish({ ...original, text: "Submitted edit", revision: 2 });
  await saving;
  assert.equal(f.q("body").value, "Typed while saving");
  assert.equal(f.controller.saved().text, "Submitted edit");
  assert.equal(f.controller.saved().revision, 2);
  assert.equal(f.q("copy").disabled, true);
});

test("format-specific counters handle URLs, non-BMP text, and boundary values", () => {
  const f = editor();
  f.type("😀".repeat(140));
  assert.equal(f.q("save").disabled, false);
  f.type("😀".repeat(141));
  assert.equal(f.q("save").disabled, true);
  assert.equal(posts.xLength("a".repeat(256) + " https://example.test/" + "a".repeat(1000)), 280);
  f.type("https://example.test/" + "a".repeat(10000));
  assert.equal(f.q("save").disabled, true);
  assert.match(f.q("count").textContent, /text also exceeds/);
  const journal = editor({ draft: { ...original, format: "builder_journal" } });
  journal.type("😀".repeat(10000));
  assert.equal(journal.q("save").disabled, false);
  journal.type("😀".repeat(10001));
  assert.equal(journal.q("save").disabled, true);
});

test("source selection creates only from selected user words or session candidate", async () => {
  const view = host();
  const session = { id: "session-one", title: "Synthetic", date: "2026-10-20", mode: "offline", raw_brain_dump: "I shipped. A tester helped.", clarification: { status: "answered", answer: "Next: simplify." }, posts: [{ id: "candidate-one", text: "Small feedback helps.", source_quote: "A tester helped." }] };
  const calls = [], navigation = [];
  posts.mountSession({ host: view, session, drafts: [], request: async (url, options) => { calls.push({ url, data: JSON.parse(options.body) }); return { id: "new-draft" }; }, navigate: (hash) => navigation.push(hash) });
  const q = (key) => view.querySelector(`[data-writing-${key}]`);
  q("material").selectionStart = 11;
  q("material").selectionEnd = session.raw_brain_dump.length;
  q("select").fire("click");
  q("format").value = "builder_journal";
  await q("create").fire("submit");
  assert.deepEqual(calls[0].data, { format: "builder_journal", source_kind: "raw_session", source_quote: "A tester helped." });
  q("source").value = "candidate-one";
  q("source").fire("change");
  await q("create").fire("submit");
  assert.deepEqual(calls[1].data, { format: "builder_journal", candidate_id: "candidate-one" });
  assert.equal(q("quote").value, "A tester helped.");
  assert.equal(q("select").disabled, true);
  q("source").value = "clarification";
  q("source").fire("change");
  q("whole").fire("click");
  await q("create").fire("submit");
  assert.deepEqual(calls[2].data, { format: "builder_journal", source_kind: "clarification", source_quote: "Next: simplify." });
  assert.equal(navigation.length, 3);
});

test("rendering escapes source, draft body, candidate and session titles", () => {
  const injected = '</textarea><img src=x onerror="alert(1)">';
  const html = posts.editorHtml({ ...original, text: injected, source_quote: injected, candidate_text: injected, candidate_rationale: injected });
  assert.equal(html.includes("<img"), false);
  assert.match(html, /&lt;\/textarea&gt;/);
  assert.equal(posts.indexHtml([{ id: "safe", title: injected }]).includes("<img"), false);
});

test("line-ending normalization preserves source offsets and exact saved copying", async () => {
  const source = "First.\r\nSecond.\rThird.";
  assert.equal(posts.sourceSlice(source, 7, 14), "Second.");
  assert.equal(posts.sourceSlice(source, 0, 14), "First.\r\nSecond.");
  const exact = "\nLeading newline.\r\nKeep original saved line endings.\r";
  const f = editor({ draft: { ...original, text: exact } });
  assert.equal(f.controller.dirty(), false);
  assert.equal(f.q("body").value, "\nLeading newline.\nKeep original saved line endings.\n");
  await f.q("copy").fire("click");
  assert.deepEqual(f.copied, [exact]);
});

for (const operation of ["duplicate", "reopen"]) {
  test(`${operation} pauses editing while delayed and resumes on success`, async () => {
    let finish;
    const f = editor({ request: () => new Promise((resolve) => { finish = resolve; }) });
    if (operation === "reopen") f.type("Explicitly replace this earlier edit");
    const pending = f.q(operation).fire("click");
    assert.equal(f.q("body").readOnly, true);
    assert.match(f.q("status").textContent, /Editing is paused/);
    assert.equal(f.q("save").disabled, true);
    assert.equal(f.q("duplicate").disabled, true);
    assert.equal(f.q("reopen").disabled, true);
    assert.equal(posts.isPending(), true);
    finish({ ...original, id: operation === "duplicate" ? "copy" : original.id, text: "Current saved version", revision: 2 });
    await pending;
    assert.equal(f.q("body").readOnly, false);
    assert.equal(posts.isPending(), false);
    if (operation === "duplicate") assert.deepEqual(f.navigation, ["posts/draft/copy"]);
    else assert.equal(f.q("body").value, "Current saved version");
  });

  test(`${operation} keeps late input when its delayed response arrives`, async () => {
    let finish;
    const f = editor({ request: () => new Promise((resolve) => { finish = resolve; }) });
    const pending = f.q(operation).fire("click");
    // Defensive regression: a late composition/input event can arrive despite readOnly.
    f.type("Words entered after the operation began");
    finish({ ...original, id: "copy", text: "Remote saved text", revision: 2 });
    await pending;
    assert.equal(f.q("body").value, "Words entered after the operation began");
    assert.equal(f.controller.saved().revision, 1);
    assert.equal(f.controller.saved().id, original.id);
    assert.deepEqual(f.navigation, []);
    assert.equal(f.q("body").readOnly, false);
    assert.match(f.q("feedback").textContent, /newer edits were kept/);
    assert.equal(f.q("copy").disabled, true);
    assert.equal(f.q("save").disabled, false);
  });

  test(`${operation} retains local text and unlocks editing after a delayed failure`, async () => {
    let fail;
    const f = editor({ request: () => new Promise((_, reject) => { fail = reject; }) });
    if (operation === "reopen") f.type("Earlier local edit");
    const pending = f.q(operation).fire("click");
    assert.equal(f.q("body").readOnly, true);
    f.type("Late words survive a failed request");
    fail(new Error("Synthetic delayed failure"));
    await pending;
    assert.equal(f.q("body").value, "Late words survive a failed request");
    assert.equal(f.controller.saved().revision, 1);
    assert.equal(f.q("body").readOnly, false);
    assert.equal(f.q("save").disabled, false);
    assert.match(f.q("error").textContent, /Synthetic delayed failure/);
    assert.deepEqual(f.navigation, []);
  });
}

test("mixed candidates use individual generation facts and retain escaped fallback rationale", () => {
  const view = host();
  const rationale = "Local length-safe fallback: synthetic <recovery> inside an AI session.";
  const session = { id: "synthetic", title: "Synthetic", mode: "ai", raw_brain_dump: "User source", posts: [
    { id: "recovered", text: "Recovered words", source_quote: "User source", generation_mode: "local_recovery", rationale },
    { id: "ai-candidate", text: "Generated words", source_quote: "User source", generation_mode: "ai", rationale: "Original AI rationale" },
    { id: "legacy", text: "Legacy words", source_quote: "User source", rationale: "No generation evidence" },
  ] };
  posts.mountSession({ host: view, session, drafts: [], request: async () => {}, navigate() {} });
  const choose = (id) => { view.querySelector("[data-writing-source]").value = id; view.querySelector("[data-writing-source]").fire("change"); return view.querySelector("[data-writing-origin]").textContent; };
  assert.match(choose("recovered"), /Local length-safe recovery/);
  assert.ok(choose("recovered").includes(rationale));
  assert.match(choose("ai-candidate"), /AI generated/);
  assert.match(choose("legacy"), /Generation mode unknown/);
  assert.doesNotMatch(choose("legacy"), /AI generated/);
  const html = posts.editorHtml({ ...original, origin: "candidate", candidate_text: "Recovered words", candidate_mode: "local_recovery", candidate_rationale: rationale });
  assert.match(html, /Local length-safe recovery/);
  assert.match(html, /synthetic &lt;recovery&gt;/);
  assert.doesNotMatch(html, /AI generated/);
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

async function routedEditor() {
  const view = host();
  const location = { hash: `#posts/draft/${original.id}` };
  const calls = [];
  let saved = structuredClone(original);
  const duplicate = { ...saved, id: "routed-copy", revision: 1 };
  const post = deferred();
  let navigation = null;
  const request = async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith("/duplicate")) return post.promise;
    if (url === "/api/sessions") return navigation ? navigation.refresh.promise : [];
    if (url === "/api/memory") return { person: [], business: [] };
    if (url === "/api/learn") return [];
    if (url.endsWith(`/${duplicate.id}`)) return navigation.draft.promise;
    if (options?.method === "PATCH") {
      const data = JSON.parse(options.body);
      assert.equal(data.revision, saved.revision);
      saved = { ...saved, text: data.text, revision: saved.revision + 1 };
    }
    return structuredClone(saved);
  };
  const historyCount = node();
  const app = fs.readFileSync(path.join(__dirname, "../src/static/app.js"), "utf8");
  // Execute production routing and data refresh, mocking only network/DOM surfaces.
  // A stub navigation callback would miss the POST-success -> destination-mount gap.
  const refreshSource = app.slice(app.indexOf("async function refreshData() {"), app.indexOf("function setNavigation("));
  const routeSource = app.slice(app.indexOf("async function route("), app.indexOf('$("#export-button").addEventListener'));
  assert.ok(refreshSource.includes("await Promise.all"));
  assert.ok(routeSource.includes("window.ACCPosts.mountEditor"));
  const route = vm.runInNewContext(`let routeVersion = 0;\n${refreshSource}\n${routeSource}\nroute;`, {
    main: view, location, document: { title: "" }, state: {}, api: request,
    navigator: { clipboard: { writeText: async () => {} } },
    window: { ACCPosts: posts, scrollTo() {}, history: { pushState(_state, _title, hash) { location.hash = hash; } } },
    setNavigation() {}, $: (selector) => selector === "#history-count" ? historyCount : null,
  });
  await route();
  const q = (key) => view.querySelector(`[data-writing-${key}]`);
  return { view, location, calls, post, duplicate, q, saved: () => saved,
    beginNavigation() { navigation = { refresh: deferred(), draft: deferred() }; return navigation; },
    type(text) { q("body").value = text; q("body").fire("input"); },
  };
}

test("actual router keeps the original editor protected after POST through both navigation fetch stages", async () => {
  const f = await routedEditor();
  const oldBody = f.q("body");
  const gates = f.beginNavigation();
  const pending = f.q("duplicate").fire("click");
  f.post.resolve(f.duplicate);
  await nextTurn();
  assert.equal(oldBody.readOnly, true); // The old implementation unlocked here.
  assert.equal(posts.isPending(), true);
  assert.equal(f.q("duplicate").disabled, true);
  assert.match(f.q("status").textContent, /Opening saved duplicate/);
  assert.equal(f.location.hash, `#posts/draft/${original.id}`);
  await f.q("duplicate").fire("click");
  assert.equal(f.calls.filter((c) => c.url.endsWith("/duplicate")).length, 1);
  gates.refresh.resolve([]);
  await nextTurn();
  assert.equal(f.q("body"), oldBody);
  assert.equal(oldBody.readOnly, true);
  assert.equal(posts.isPending(), true);
  gates.draft.resolve(f.duplicate);
  await pending;
  assert.notEqual(f.q("body"), oldBody);
  assert.equal(f.q("body").value, original.text);
  assert.equal(f.q("body").readOnly, false);
  assert.equal(posts.isPending(), false);
  assert.equal(f.location.hash, "#posts/draft/routed-copy");
});

test("actual router cancels replacement if late input arrives during destination loading", async () => {
  const f = await routedEditor();
  const oldBody = f.q("body");
  const gates = f.beginNavigation();
  const pending = f.q("duplicate").fire("click");
  f.post.resolve(f.duplicate);
  await nextTurn();
  gates.refresh.resolve([]);
  await nextTurn();
  f.type("Late input while the destination is loading");
  gates.draft.resolve(f.duplicate);
  await pending;
  assert.equal(f.q("body"), oldBody);
  assert.equal(f.q("body").value, "Late input while the destination is loading");
  assert.equal(f.q("body").readOnly, false);
  assert.equal(posts.hasUnsavedChanges(), true);
  assert.equal(f.location.hash, `#posts/draft/${original.id}`);
  assert.match(f.q("feedback").textContent, /newer edits were kept/);
});

for (const stage of ["refresh", "draft"]) {
  test(`actual router preserves the editor after ${stage} navigation failure and retries the same saved duplicate`, async () => {
    const f = await routedEditor();
    const oldBody = f.q("body");
    const gates = f.beginNavigation();
    const pending = f.q("duplicate").fire("click");
    f.post.resolve(f.duplicate);
    await nextTurn();
    if (stage === "draft") { gates.refresh.resolve([]); await nextTurn(); }
    f.type("Late text survives failed navigation");
    gates[stage].reject(new Error(`Synthetic ${stage} load failure`));
    await pending;
    assert.equal(f.q("body"), oldBody);
    assert.equal(oldBody.value, "Late text survives failed navigation");
    assert.equal(oldBody.readOnly, false);
    assert.equal(posts.isPending(), false);
    assert.equal(f.location.hash, `#posts/draft/${original.id}`);
    assert.match(f.q("error").textContent, /saved duplicate could not be opened/);
    assert.equal(f.q("duplicate").textContent, "Retry opening saved duplicate");
    assert.equal(f.q("duplicate").disabled, true); // Save the preserved local edits first.
    await f.q("save").fire("click");
    assert.equal(f.saved().text, "Late text survives failed navigation");
    const retryGates = f.beginNavigation();
    const retry = f.q("duplicate").fire("click");
    await nextTurn();
    assert.equal(oldBody.readOnly, true);
    retryGates.refresh.resolve([]);
    await nextTurn();
    assert.equal(oldBody.readOnly, true);
    retryGates.draft.resolve(f.duplicate);
    await retry;
    assert.equal(f.location.hash, "#posts/draft/routed-copy");
    assert.equal(f.q("body").readOnly, false);
    assert.equal(f.q("body").value, original.text); // Original saved snapshot, without another POST.
    assert.equal(f.calls.filter((c) => c.url.endsWith("/duplicate")).length, 1);
    assert.equal(f.saved().text, "Late text survives failed navigation");
  });
}

test("Long Post editor accepts 20000 characters independently of X and copies exact saved text", async () => {
  const draft = {...original, format:"long_post", text:"My original long post."};
  const f = editor({draft});
  const exact = "a".repeat(12000) + "\nPersonal ending.";
  f.type(exact);
  assert.equal(f.q("save").disabled,false);
  assert.match(f.q("count").textContent,/20,000/);
  await f.q("save").fire("click");
  await f.q("copy").fire("click");
  assert.equal(f.copied[0],exact);
  f.type("a".repeat(20001));
  assert.equal(f.q("save").disabled,true);
});

test("Newsletter editor keeps its 40000-character limit and copies only the exact saved revision",async()=>{
  const f=editor({draft:{...original,format:"newsletter",text:"Saved issue."}});
  const text="x".repeat(30000)+"\nMy original conclusion?";
  f.type(text);assert.equal(f.q("save").disabled,false);assert.match(f.q("count").textContent,/40,000/);
  await f.q("save").fire("click");await f.q("copy").fire("click");assert.equal(f.copied[0],text);
  f.type("x".repeat(40001));assert.equal(f.q("save").disabled,true);
});
