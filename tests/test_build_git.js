"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { mount, panelHtml } = require("../src/static/build-git.js");

function element(value = "") {
  const listeners = {};
  return { value, checked: false, disabled: false, addEventListener(type, handler) { listeners[type] = handler; }, dispatch(type) { return listeners[type]?.({ preventDefault() {} }); } };
}

function fixture(connection = {}, request = async () => ({})) {
  const transcript = { scrollTop: 241, draft: "My unsent project thought", speech: "unchanged" };
  const page = { scrollX: 2, scrollY: 700, scrollTo(x, y) { this.scrollX = x; this.scrollY = y; } };
  const updates = [];
  const host = {
    nodes: {}, html: "",
    set innerHTML(value) {
      this.html = value;
      this.nodes = {};
      if (value.includes("data-git-form")) {
        this.nodes["[data-git-form]"] = element();
        this.nodes["[data-git-path]"] = element();
        this.nodes["[data-git-consent]"] = element();
        this.nodes["[data-git-consent]"].checked = /data-git-consent type="checkbox" checked/.test(value);
        this.nodes["[data-git-submit]"] = element();
        this.nodes["[data-git-submit]"].disabled = /data-git-submit disabled/.test(value);
      }
      for (const action of ["capture", "revoke"]) {
        if (value.includes(`data-git-action="${action}"`)) this.nodes[`[data-git-action="${action}"]`] = element();
      }
      // Removing/replacing this panel can cause browser page reflow. The controller must restore it.
      page.scrollY = 0;
    },
    querySelector(selector) { return this.nodes[selector] || null; },
  };
  const controller = mount({ host, projectId: "project/one", connection, request, win: page, onUpdate: (value) => updates.push(value) });
  return { host, page, transcript, updates, controller };
}

function consent(f, repositoryPath) {
  f.host.querySelector("[data-git-path]").value = repositoryPath;
  const checkbox = f.host.querySelector("[data-git-consent]");
  checkbox.checked = true;
  checkbox.dispatch("change");
}

test("connection requires explicit unchecked consent and never posts during mount", async () => {
  const calls = [];
  const f = fixture({}, async (...args) => { calls.push(args); return { git_connection: { authorized: true, connected: true, status: "ready" } }; });
  assert.equal(f.host.querySelector("[data-git-consent]").checked, false);
  assert.equal(f.host.querySelector("[data-git-submit]").disabled, true);
  assert.match(f.host.html, /tracked-file paths and change metadata/);
  assert.match(f.host.html, /Source contents and diffs are never accessed/);
  assert.match(f.host.html, /In live AI mode, a bounded Git metadata summary is used/);
  assert.match(f.host.html, /Git evidence cannot prove a feature works or tests passed/);
  f.host.querySelector("[data-git-path]").value = "C:\\synthetic\\repo";
  await f.host.querySelector("[data-git-form]").dispatch("submit");
  assert.equal(calls.length, 0);
  consent(f, "C:\\synthetic\\repo");
  assert.equal(f.host.querySelector("[data-git-submit]").disabled, false);
  await f.host.querySelector("[data-git-form]").dispatch("submit");
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "/api/build/projects/project%2Fone/repository");
  assert.deepEqual(JSON.parse(calls[0][1].body), { repository_path: "C:\\synthetic\\repo", authorized: true });
  assert.equal(f.controller.getConnection().status, "ready");
});

test("authorizing updates only repository panel and preserves scroll, transcript, draft and speech", async () => {
  const f = fixture({}, async () => ({ git_connection: { authorized: true, connected: true, status: "ready", repository_path: "C:\\synthetic\\repo", last_success_at: "2026-10-13T10:00:00Z", last_attempt_at: "2026-10-13T10:00:00Z", last_capture_at: "2026-10-13T09:58:00Z" } }));
  const transcript = f.transcript;
  consent(f, "C:\\synthetic\\repo");
  await f.host.querySelector("[data-git-form]").dispatch("submit");
  assert.equal(f.page.scrollY, 700);
  assert.equal(f.page.scrollX, 2);
  assert.equal(f.transcript, transcript);
  assert.deepEqual(f.transcript, { scrollTop: 241, draft: "My unsent project thought", speech: "unchanged" });
  assert.match(f.host.html, /Last successful check/);
  assert.match(f.host.html, /Evidence captured/);
  assert.equal(f.updates.length, 1);
});

test("duplicate authorize clicks share one in-flight request and show loading", async () => {
  let resolve;
  let count = 0;
  const f = fixture({}, () => { count++; return new Promise((done) => { resolve = done; }); });
  consent(f, "C:\\synthetic\\repo");
  const form = f.host.querySelector("[data-git-form]");
  const first = form.dispatch("submit");
  const second = form.dispatch("submit");
  assert.equal(count, 1);
  assert.match(f.host.html, /Connecting…/);
  assert.equal(f.host.querySelector("[data-git-submit]").disabled, true);
  resolve({ git_connection: { authorized: true, connected: true, status: "ready" } });
  await Promise.all([first, second]);
  assert.equal(count, 1);
});

test("check failure is shown while preserving authorization and prior capture", async () => {
  const f = fixture({ authorized: true, status: "ready", last_success_at: "2026-10-12T10:00:00Z" }, async () => ({ git_connection: { authorized: true, status: "failed", stale: true, last_success_at: "2026-10-12T10:00:00Z", notice: "The authorized repository is unavailable." } }));
  await f.host.querySelector('[data-git-action="capture"]').dispatch("click");
  assert.match(f.host.html, /Check failed/);
  assert.match(f.host.html, /2026-10-12T10:00:00Z/);
  assert.match(f.host.html, /The authorized repository is unavailable/);
  assert.equal(f.page.scrollY, 700);
  assert.ok(f.host.querySelector('[data-git-action="revoke"]'));
});

test("revoke uses the selected project only and requires renewed explicit authorization", async () => {
  const calls = [];
  const f = fixture({ authorized: true, connected: true, status: "ready" }, async (...args) => { calls.push(args); return { git_connection: { authorized: false, connected: true, status: "revoked" } }; });
  await f.host.querySelector('[data-git-action="revoke"]').dispatch("click");
  assert.equal(calls[0][0], "/api/build/projects/project%2Fone/repository/revoke");
  assert.deepEqual(JSON.parse(calls[0][1].body), {});
  assert.match(f.host.html, /Access revoked/);
  assert.equal(f.host.querySelector("[data-git-consent]").checked, false);
  assert.equal(f.host.querySelector("[data-git-submit]").disabled, true);
});

test("request errors and untrusted provider text remain escaped and local", async () => {
  const f = fixture({ authorized: true, status: "ready" }, async () => { throw new Error('Cannot check <script>unsafe</script>'); });
  await f.host.querySelector('[data-git-action="capture"]').dispatch("click");
  assert.match(f.host.html, /Cannot check &lt;script&gt;unsafe&lt;\/script&gt;/);
  assert.doesNotMatch(f.host.html, /<script>/);
  assert.equal(f.controller.getConnection().status, "ready");
  assert.equal(f.page.scrollY, 700);
  const html = panelHtml({ authorized: true, repository_path: '<img src=x onerror="alert(1)">', notice: "<b>unsafe</b>" });
  assert.doesNotMatch(html, /<img|<b>/);
});

test("repository controls exist only in a confirmed project and use in-place module updates", () => {
  const script = fs.readFileSync(path.join(__dirname, "../src/static/app.js"), "utf8");
  const index = fs.readFileSync(path.join(__dirname, "../src/static/index.html"), "utf8");
  assert.match(script, /if \(!isBuildExploration && isBuildConversation && project\?\.id\)/);
  assert.match(script, /conversation\.git_connection \|\| project\.git_connection/);
  assert.match(index, /src="\/build-git\.js"/);
  assert.equal(mount({ host: {}, projectId: "", request() { throw new Error("must not request"); } }), null);
});
