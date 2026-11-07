"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm");
const app = fs.readFileSync(require.resolve("../src/static/app.js"), "utf8");
const owners = fs.readFileSync(require.resolve("../src/static/storage-owners.js"), "utf8");
const key = "acc-explicit-storage-owner-v1", manifest = "a".repeat(64);
function savedOwner(owner) { return new Map([[key, JSON.stringify({ owner, manifest_sha256: manifest })]]); }
function fixture({ path = "#learn/context", data = savedOwner("early") } = {}) {
  const select = { value: "", disabled: false, addEventListener(_, handler) { this.change = handler; } };
  const error = { textContent: "" };
  const host = { hidden: true, set innerHTML(value) { select.value = value.match(/value="([^"]+)" selected/)?.[1] || ""; }, querySelector: q => q === "#storage-owner-select" ? select : error };
  const main = { innerHTML: "" }, calls = [], mounts = [], views = [];
  const learnLink = { href: "#learn", setAttribute(name, value) { this[name] = value; } };
  const location = { hash: path }, history = { replaceState(_state, _title, hash) { location.hash = hash; } };
  const storage = { getItem: k => data.get(k) || null, setItem: (k, v) => data.set(k, v) };
  const catalog = { default_selection: null, manifest_sha256: manifest, owners: [
    { id: "early", role: "native", label: "Native early" }, { id: "later", role: "native", label: "Native later" }
  ] };
  const ctx = { location, history, localStorage: storage, main, routeVersion: 0, state: {},
    document: { title: "", querySelector: q => q === '[data-nav="learn"]' ? learnLink : null }, e: String, scrollTo() {},
    $: q => q === "#storage-owner-controls" ? host : q === "#history-count" ? { textContent: "" } : null,
    setNavigation: view => views.push(view),
    renderLearn() { main.innerHTML = "LEARN history"; }, renderToday() { main.innerHTML = "Brain Dump home"; },
    ACCPosts: { release() {}, hasUnsavedChanges: () => false, isPending: () => false },
    ACCContextLearn: { canLeave: () => true, isDirty: () => false, isPending: () => false,
      async mountPage(options) { mounts.push({ path: options.path, owner: ctx.ACCStorageOwners.current(), scope: options.capabilities.storage_owner }); main.innerHTML = "Contextual LEARN: " + options.capabilities.storage_owner; } },
    fetch: async (url, options) => {
      const owner = options.headers["X-ACC-Storage-Owner"];
      calls.push({ url, owner, manifest: options.headers["X-ACC-Ownership-Manifest"] });
      let body;
      if (url === "/api/storage-owners") body = catalog;
      else {
        assert.ok(owner, "private requests require explicit owner");
        if (url === "/api/capabilities") body = { owner_routing: true, contextual_learn: owner === "later", contextual_learn_write: owner === "later", storage_owner: owner };
        else if (["/api/sessions", "/api/memory", "/api/learn"].includes(url)) body = [];
        else throw new Error("Unexpected request: " + url);
      }
      return { ok: true, json: async () => body };
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(owners, ctx);
  vm.runInContext(app.slice(app.indexOf("async function api("), app.indexOf("function toast(")) +
    app.slice(app.indexOf("async function refreshData("), app.indexOf("function setNavigation(")) +
    app.slice(app.indexOf("async function route("), app.indexOf('$("#export-button")')), ctx);
  return { ctx, main, select, data, calls, mounts, views, learnLink,
    async route(path) { if (path) location.hash = path; return ctx.route(); },
    async choose(owner) { select.value = owner; await select.change(); } };
}

test("actual router keeps LEARN open when switching early to later", async () => {
  const f = fixture({ path: "#learn" }); await f.route(); await f.choose("later");
  assert.equal(f.ctx.location.hash, "#learn/context"); assert.equal(f.main.innerHTML, "Contextual LEARN: later");
  assert.equal(f.ctx.ACCStorageOwners.current(), "later");
});

test("actual router enters contextual LEARN with later owner and retains it on return and refresh", async () => {
  const f = fixture(); await f.route(); await f.choose("later");
  assert.equal(f.ctx.location.hash, "#learn/context");
  assert.deepEqual(f.mounts, [{ path: "learn/context", owner: "later", scope: "later" }]);
  await f.route("#today"); await f.route("#learn/context");
  assert.equal(f.ctx.ACCStorageOwners.current(), "later");
  assert.equal(f.select.value, "later");
  const reload = fixture({ data: f.data, path: f.ctx.location.hash }); await reload.route();
  assert.equal(reload.select.value, "later"); assert.equal(reload.main.innerHTML, "Contextual LEARN: later");
  assert.ok(reload.calls.filter(c => c.url !== "/api/storage-owners").every(c => c.owner === "later" && c.manifest === manifest));
});

test("first contextual LEARN owner selection resumes requested route without stale rendering", async () => {
  const f = fixture({ data: new Map() });
  assert.equal(await f.route(), false); assert.match(f.main.innerHTML, /Choose your storage owner/);
  assert.deepEqual(f.calls.map(c => c.url), ["/api/storage-owners"]);
  await f.choose("later"); assert.equal(f.ctx.location.hash, "#learn/context");
  assert.equal(f.main.innerHTML, "Contextual LEARN: later");
});

test("first explicit selection preserves a contextual activity deep link", async () => {
  const f = fixture({ data: new Map(), path: "#learn/context/activity/saved-id" });
  await f.route(); await f.choose("later");
  assert.equal(f.ctx.location.hash, "#learn/context/activity/saved-id");
  assert.equal(f.mounts.at(-1).path, "learn/context/activity/saved-id");
});

test("switching owners from a contextual activity does not carry its record ID across owners", async () => {
  const f = fixture({ data: savedOwner("later"), path: "#learn/context/activity/later-only" });
  await f.route(); await f.choose("early");
  assert.equal(f.ctx.location.hash, "#learn/context");
  assert.match(f.main.innerHTML, /separately approved storage/);
  assert.equal(f.mounts.length, 1); assert.equal(f.ctx.ACCStorageOwners.current(), "early");
});

test("dirty contextual work prevents owner, route and saved choice from changing", async () => {
  const f = fixture({ data: savedOwner("later") }); await f.route();
  f.ctx.ACCContextLearn.isDirty = () => true;
  await f.choose("early");
  assert.equal(f.ctx.location.hash, "#learn/context"); assert.equal(f.select.value, "later");
  assert.equal(JSON.parse(f.data.get(key)).owner, "later");
  assert.equal(f.ctx.ACCStorageOwners.current(), "later");
});


test("LEARN sidebar enters contextual workspace only for an enabled owner", async () => {
  const f = fixture({ path: "#today" }); await f.route();
  assert.equal(f.learnLink.href, "#learn");
  await f.choose("later");
  assert.equal(f.learnLink.href, "#learn/context");
  await f.route(f.learnLink.href);
  assert.equal(f.main.innerHTML, "Contextual LEARN: later");
  await f.choose("early");
  assert.equal(f.learnLink.href, "#learn");
  assert.match(f.main.innerHTML, /separately approved storage/);
});
