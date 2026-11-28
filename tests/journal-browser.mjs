/* Run against an isolated production build. Uses a fresh Chrome profile and SQLite file. */
import { verifyV3 } from "./study-v3-browser.mjs";
const mediaOnly=process.argv.includes("--study-media");
const editorial=process.argv.includes("--editorial-card");
const cardOnly=editorial || process.argv.includes("--study-card");
const controls=cardOnly || mediaOnly || process.argv.includes("--study-controls");
const v3=controls || process.argv.includes("--study-v3");
import { verifyStudy } from "./study-browser.mjs";
import assert from "node:assert/strict";
import { verifyNavigation } from "./navigation-browser.mjs";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import net from "node:net";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";

assert(!readdirSync(".").some(n => n.startsWith(".env") && n !== ".env.example"), "Use an isolated source copy without environment files");
assert(!existsSync("data/acc.sqlite"), "Use a disposable build directory");
const root = mkdtempSync(path.join(os.tmpdir(), "acc-journal-browser-"));
const chrome = process.argv[2];
assert(chrome && existsSync(chrome), "Pass the Chrome or Edge executable path");
const server = net.createServer().listen(0, "127.0.0.1");
await once(server, "listening");
const port = server.address().port;
await new Promise(resolve => server.close(resolve));
const origin = `http://127.0.0.1:${port}`;
async function until(fn, label) {
  const start = Date.now();
  while (Date.now() - start < 30000) {
    try { const value = await fn(); if (value) return value; } catch { /* transition */ }
    await pause(100);
  }
  throw new Error("Timed out: " + label);
}
let app, browser, socket;
const requests = [];
const writer = createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  requests.push(JSON.parse(body));
  res.writeHead(202).end();
}).listen(0, "127.0.0.1");
await once(writer, "listening");
async function boot() {
  const env = { PATH: path.dirname(process.execPath), TEMP: root, TMP: root,
    STUDY_WRITE_EDITORIAL:editorial?"1":"0", STUDY_WRITE_V:v3?"3":"2", STUDY_WRITE_CONTROLS:controls?"1":"0", SystemRoot: process.env.SystemRoot, ACC_SYNC: "off", ACC_DB_PATH: path.join(root, "test.sqlite"), NEXT_TELEMETRY_DISABLED: "1",
    ACC_ROUTINE_WEBHOOK_URL: `http://127.0.0.1:${writer.address().port}`, ACC_ROUTINE_WEBHOOK_KEY: "fixture" };
  app = spawn(process.execPath, ["node_modules/next/dist/bin/next", v3 && !controls?"dev":"start", "-H", "127.0.0.1", "-p", String(port)],
    { env, windowsHide: true, stdio: "ignore" });
  await until(async () => (await fetch(origin + "/api/journal")).ok, "isolated ACC startup");
}
try {
  await boot();
  browser = spawn(chrome, ["--headless=new", "--disable-background-networking", "--no-first-run", "--disable-sync",
    "--remote-debugging-port=0", "--user-data-dir=" + root, "about:blank"], { windowsHide: true, stdio: "ignore" });
  const devPort = await until(() => readFileSync(path.join(root, "DevToolsActivePort"), "utf8").split(/\r?\n/)[0], "disposable browser startup");
  const tabs = await (await fetch(`http://127.0.0.1:${devPort}/json/list`)).json();
  socket = new WebSocket(tabs.find(t => t.type === "page").webSocketDebuggerUrl);
  await once(socket, "open");
  let next = 0;
  const callbacks = new Map();
  socket.onmessage = ({data}) => {
    const r = JSON.parse(data);
    if (callbacks.has(r.id)) { callbacks.get(r.id)(r); callbacks.delete(r.id); }
  };
  async function call(method, params) {
    const id = ++next;
    const result = new Promise(resolve => callbacks.set(id, resolve));
    socket.send(JSON.stringify({ id, method, params }));
    const r = await result;
    if (r.error) throw new Error(r.error.message);
    return r.result;
  }
  async function js(expression) {
    const r = await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  const area = 'document.querySelector("textarea[aria-label^=What]")';
  const ready = () => until(() => js(`${area} && !${area}.disabled`), "Journal editor");
  const saved = () => until(() => js('document.querySelector("[role=status]")?.textContent === "Saved"'), "SQLite acknowledgement");
  const type = async value => {
    await js(`Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(${area},${JSON.stringify(value)}); ${area}.dispatchEvent(new Event("input",{bubbles:true}))`);
  };
  const click = text => until(() => js(`(() => {
    const el = [...document.querySelectorAll("button,a")].find(el=>el.textContent.trim() === ${JSON.stringify(text)});
    if (!el || el.disabled) return false;
    el.click(); return true;
  })()`), "click " + text);
  const open = async () => { await call("Page.navigate", {url: origin + "/content?tab=journal"}); await ready(); };
  async function restartAtCurrentPage() {
    const url=await js("location.href");
    assert.equal(new URL(url).origin,origin);
    await call("Page.navigate",{url:"about:blank"});
    const exited=once(app,"exit");
    app.kill();
    await exited;
    await boot();
    await call("Page.navigate",{url});
    await until(()=>js('!!document.querySelector("textarea[name=draft],textarea[name=caption]")'),"restored Write editor");
  }
  async function editDraft(value) {
    await js('document.querySelector("textarea[name=draft]").focus(); document.querySelector("textarea[name=draft]").select()');
    await call("Input.insertText",{text:value});
  }
  const resize=width=>call("Emulation.setDeviceMetricsOverride",{width,height:800,deviceScaleFactor:1,mobile:false});
  if (v3) await verifyV3({js,click,until,root,requests,open,controls,mediaOnly,cardOnly,editorial,restart:restartAtCurrentPage,resize,editDraft});
  else {
  await open(); await type("First browser entry"); await saved();
  await type("First browser entry continued"); await click("Write");
  await until(() => js('location.search.includes("tab=write") && !!document.querySelector("h1")'), "Write navigation");
  await click("Journal"); await ready();
  assert.equal(await js(area + ".value"), "First browser entry continued");
  async function reload() {
    const previous = await js("performance.timeOrigin");
    await call("Page.reload", {});
    await until(() => js(`performance.timeOrigin !== ${previous} && document.readyState === "complete"`), "new document after reload");
  }
  await reload(); await ready();
  assert.equal(await js(area + ".value"), "First browser entry continued");
  await click("New entry"); await until(() => js(area + '.value === ""'), "separate entry");
  await type("Second browser entry"); await saved();
  const read = () => fetch(origin + "/api/journal").then(r => r.json());
  assert.equal((await read()).length, 2);
  await js('[...document.querySelectorAll("aside button")].find(el=>el.textContent.includes("First browser entry")).click()');
  await type("Edited past entry"); await saved();
  await js('window.realFetch = window.fetch; window.fetch = (u,i) => u === "/api/journal" && i?.method === "POST" ? Promise.resolve(new Response("",{status:500})) : window.realFetch(u,i)');
  await type("Retained after failed save");
  await until(() => js('document.querySelector("[role=status]").textContent === "Save failed"'), "failure status");
  assert((await read()).some(r => r.body === "Edited past entry"));
  await js('window.fetch = window.realFetch'); await click("Retry save"); await saved();
  const exited = once(app, "exit"); app.kill(); await exited; await boot();
  await open();
  assert.equal(await js(area + ".value"), "Retained after failed save");
  assert.deepEqual((await read()).map(r => r.body).sort(), ["Retained after failed save", "Second browser entry"]);
  console.log("PASS: autosave, rapid navigation, reload, separate entries, past editing, failed save/retry and ACC restart.");
  await verifyStudy({ js, click, until, root, reload, requests });
  await verifyNavigation({ root, js, click, until, resize, navigate: pathname => call("Page.navigate", {url: origin + pathname}) });
  }
} finally {
  socket?.close(); browser?.kill(); app?.kill();
  writer.close();
}
