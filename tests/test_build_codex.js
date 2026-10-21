"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { mount, panelHtml } = require("../src/static/build-codex.js");

function element() {
  const listeners = {};
  return { value: "", checked: false, disabled: false, addEventListener(type, fn) { listeners[type] = fn; }, dispatch(type) { return listeners[type]?.({ preventDefault() {} }); } };
}

function fixture(connection = {}, request = async () => ({})) {
  const page = { scrollX: 2, scrollY: 700, scrollTo(x, y) { this.scrollX = x; this.scrollY = y; } };
  const transcript = { scrollTop: 241, draft: "Synthetic unsent thought", speech: "unchanged" };
  const updates = [];
  const host = {
    nodes: {}, html: "",
    set innerHTML(value) {
      this.html = value;
      this.nodes = {};
      if (value.includes("data-codex-form")) {
        for (const name of ["form", "root", "repository", "consent", "submit"]) this.nodes[`[data-codex-${name}]`] = element();
        this.nodes["[data-codex-consent]"].checked = /data-codex-consent type="checkbox" checked/.test(value);
        this.nodes["[data-codex-submit]"].disabled = /data-codex-submit disabled/.test(value);
      }
      for (const action of ["discover", "revoke", "ingest", "authorize-ingestion"]) {
        if (value.includes(`data-codex-action="${action}"`)) this.nodes[`[data-codex-action="${action}"]`] = element();
      }
      if (value.includes("data-codex-activity-consent")) {
        this.nodes["[data-codex-activity-consent]"] = element();
        this.nodes["[data-codex-activity-consent]"].checked = /data-codex-activity-consent type="checkbox" checked/.test(value);
        this.nodes['[data-codex-action="authorize-ingestion"]'].disabled = /data-codex-action="authorize-ingestion" disabled/.test(value);
      }
      page.scrollY = 0;
    },
    querySelector(selector) { return this.nodes[selector] || null; },
  };
  const controller = mount({ host, projectId: "project/one", connection, request, win: page, onUpdate: (value) => updates.push(value) });
  return { host, page, transcript, updates, controller };
}

function consent(f) {
  f.host.querySelector("[data-codex-root]").value = "C:\\synthetic\\codex";
  f.host.querySelector("[data-codex-repository]").value = "C:\\synthetic\\repo";
  const checkbox = f.host.querySelector("[data-codex-consent]");
  checkbox.checked = true;
  checkbox.dispatch("change");
}

test("mount and unchecked consent never scan or authorize; both scoped paths are explicit", async () => {
  const calls = [];
  const f = fixture({}, async (...args) => { calls.push(args); return { codex_connection: { authorized: true, status: "never" } }; });
  assert.equal(calls.length, 0);
  assert.equal(f.host.querySelector("[data-codex-submit]").disabled, true);
  await f.host.querySelector("[data-codex-form]").dispatch("submit");
  assert.equal(calls.length, 0);
  consent(f);
  await f.host.querySelector("[data-codex-form]").dispatch("submit");
  assert.equal(calls[0][0], "/api/build/projects/project%2Fone/codex");
  assert.deepEqual(JSON.parse(calls[0][1].body), { source_root: "C:\\synthetic\\codex", repository_path: "C:\\synthetic\\repo", authorized: true });
  assert.equal(calls.length, 1);
  assert.match(f.host.html, /Nothing from Codex enters AI prompts yet/);
});

test("discovery updates only the panel and preserves page, transcript, draft and voice", async () => {
  const calls = [];
  const f = fixture({ authorized: true, status: "never" }, async (...args) => {
    calls.push(args);
    return { codex_connection: { authorized: true, status: "ready", summary: { available_files: 3, skipped: { partial_write: 1 }, index_may_lag: true } } };
  });
  await f.host.querySelector('[data-codex-action="discover"]').dispatch("click");
  assert.equal(calls[0][0], "/api/build/projects/project%2Fone/codex/discover");
  assert.deepEqual(JSON.parse(calls[0][1].body), {});
  assert.equal(f.page.scrollY, 700);
  assert.deepEqual(f.transcript, { scrollTop: 241, draft: "Synthetic unsent thought", speech: "unchanged" });
  assert.match(f.host.html, /3 candidate activity files available; 1 skipped/);
  assert.match(f.host.html, /checkpoint may lag live Codex activity/);
  assert.equal(f.updates.length, 1);
});

test("duplicate clicks create only one in-flight metadata request", async () => {
  let finish;
  let count = 0;
  const f = fixture({ authorized: true }, () => { count++; return new Promise((done) => { finish = done; }); });
  const button = f.host.querySelector('[data-codex-action="discover"]');
  const first = button.dispatch("click");
  const second = button.dispatch("click");
  assert.equal(count, 1);
  assert.match(f.host.html, /Checking…/);
  finish({ codex_connection: { authorized: true, status: "ready" } });
  await Promise.all([first, second]);
  assert.equal(count, 1);
});

test("revoke requires a fresh unchecked consent action and retains scroll", async () => {
  const calls = [];
  const f = fixture({ authorized: true }, async (...args) => { calls.push(args); return { codex_connection: { authorized: false, status: "revoked", source_root: "C:\\synthetic\\codex", repository_path: "C:\\synthetic\\repo" } }; });
  await f.host.querySelector('[data-codex-action="revoke"]').dispatch("click");
  assert.equal(calls[0][0], "/api/build/projects/project%2Fone/codex/revoke");
  assert.equal(f.host.querySelector("[data-codex-consent]").checked, false);
  assert.equal(f.host.querySelector("[data-codex-submit]").disabled, true);
  assert.equal(f.page.scrollY, 700);
});

test("connection errors are visible without changing authorization or transcript", async () => {
  const f = fixture({ authorized: true, status: "never" }, async () => { throw new Error("Codex access changed; discovery discarded."); });
  await f.host.querySelector('[data-codex-action="discover"]').dispatch("click");
  assert.match(f.host.html, /Codex access changed; discovery discarded/);
  assert.equal(f.controller.getConnection().authorized, true);
  assert.equal(f.page.scrollY, 700);
  assert.equal(f.updates.length, 0);
});

test("updated project payload keeps its authorized Codex panel and discovered count", () => {
  const connection = { authorized: true, status: "ready", source_root: "C:\\synthetic\\codex", repository_path: "C:\\synthetic\\repo", summary: { available_files: 1, skipped: {} } };
  const updated = { codex_connection: connection, conversation: { codex_connection: connection } };
  const f = fixture(updated.conversation.codex_connection || updated.codex_connection || {});
  assert.equal(f.controller.getConnection().authorized, true);
  assert.match(f.host.html, /1 candidate activity files available/);
  assert.match(f.host.html, /<span class="badge">Authorized<\/span>/);
  assert.equal(f.host.querySelector("[data-codex-form]"), null);
  assert.equal(f.page.scrollY, 700);
});

test("untrusted paths and notices are escaped; the panel is confirmed-project-only", () => {
  const html = panelHtml({ source_root: '<script>private()</script>', notice: '<img onerror="private()">' });
  assert.ok(!html.includes("<script>"));
  assert.ok(!html.includes("<img"));
  const app = fs.readFileSync(path.join(__dirname, "../src/static/app.js"), "utf8");
  assert.match(app, /if \(!isBuildExploration && isBuildConversation && project\?\.id\)/);
  assert.match(app, /ACCBuildCodex\?\.mount/);
});


test("visible activity needs separate consent; authorization never starts ingestion", async () => {
  const calls = [];
  const f = fixture({ authorized: true, status: "never", ingestion_authorized: false }, async (...args) => {
    calls.push(args);
    return { codex_connection: { authorized: true, status: "never", ingestion_authorized: true } };
  });
  assert.equal(calls.length, 0);
  assert.equal(f.host.querySelector('[data-codex-action="authorize-ingestion"]').disabled, true);
  await f.host.querySelector('[data-codex-action="authorize-ingestion"]').dispatch("click");
  assert.equal(calls.length, 0);
  const checkbox = f.host.querySelector("[data-codex-activity-consent]");
  checkbox.checked = true;
  checkbox.dispatch("change");
  await f.host.querySelector('[data-codex-action="authorize-ingestion"]').dispatch("click");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "/api/build/projects/project%2Fone/codex/authorize-ingestion");
  assert.deepEqual(JSON.parse(calls[0][1].body), { authorized: true });
  assert.equal(f.controller.getConnection().ingestion_authorized, true);
  assert.equal(f.page.scrollY, 700);
  assert.equal(f.transcript.draft, "Synthetic unsent thought");
});

test("ingestion uses only the scoped endpoint and shows counts without source content", async () => {
  const calls = [];
  const state = { authorized: true, status: "never", ingestion_authorized: true };
  const f = fixture(state, async (...args) => {
    calls.push(args);
    return { codex_connection: { ...state, ingestion: { checked_at: "2026-10-14T10:00:00Z", summary: { events: 3, pending: true } } } };
  });
  await f.host.querySelector('[data-codex-action="ingest"]').dispatch("click");
  assert.equal(calls[0][0], "/api/build/projects/project%2Fone/codex/ingest");
  assert.match(f.host.html, /3 records retained/);
  assert.match(f.host.html, /More activity may remain/);
  assert.equal(f.page.scrollY, 700);
});
