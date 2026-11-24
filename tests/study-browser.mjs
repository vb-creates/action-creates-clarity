// Called by the isolated Journal browser harness with its disposable Chrome profile and database.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

export async function verifyStudy({ js, click, until, root, reload, requests }) {
  const dir = "data/import/feed";
  mkdirSync(dir, { recursive: true });
  const rows = ["thedankoe", "Tim_Denning", "AlexFinn", "other"].map((handle, i) => ({
    link: `https://x.com/${handle}/status/${201 + i}`, handle, text: `Fixture ${i}: why?\n1. Teaching point.`, name: handle,
    format: "short post", topic: "Understanding a failed save", views: 4, usual: 7
  }));
  writeFileSync(path.join(dir, "outliers.json"), JSON.stringify({ generated_at: new Date().toISOString(), rows }));
  const db = new DatabaseSync(path.join(root, "test.sqlite"));
  try {
    const field = 'document.querySelector("textarea[name=draft]")';
    const setBody = text => js(`Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(${field},${JSON.stringify(text)}); ${field}.dispatchEvent(new Event("input",{bubbles:true}))`);
    const hasBody = text => until(() => js(`${field}?.value.includes(${JSON.stringify(text)})`), text);
    await click("3 Write");
    await until(() => js(field + " != null"), "main Write editor");
    await setBody("Unsaved founder draft");
    await click("2 Study");
    await until(() => js('document.querySelectorAll(".study-card").length === 3'), "only three real-source fixture cards");
    assert.deepEqual((await js('[...document.querySelectorAll(".study-card")].map(c=>c.dataset.person)')).sort(), rows.slice(0,3).map(r=>r.handle).sort());
    const select = () => js('[...document.querySelectorAll("[data-person=AlexFinn] button")].find(b=>b.textContent==="Use this pattern").click()');
    await select();
    await until(() => js('(() => { const field = document.querySelector("textarea[name=draft]"); const rect = field?.getBoundingClientRect(); return field === document.activeElement && rect?.top < innerHeight && rect?.bottom > 0; })()'), "selected editor visible and focused");
    const deliveries = () => requests.filter(r => r.kind === "write_sample");
    const deliver = (request, sample) => writeFileSync(path.join(dir, "write_sample.json"), JSON.stringify({
      generated_at:new Date().toISOString(),request_id:request.request_id,pattern:request.pattern,
      draft_format:request.study_draft.format,sources:[request.study_draft.founder_sources[0].id],sample
    }));
    await until(() => deliveries().length === 1, "one mock writer request");
    assert.match(deliveries()[0].study_draft.founder_sources[0].text,/Retained after failed save/);
    deliver(deliveries()[0],"A save is only useful if the words survive a restart.");
    await hasBody("only useful if the words survive");
    assert.equal(await js('document.querySelector("a[href*=\'/AlexFinn/status/203\']") != null'), true);
    assert.equal(db.prepare("SELECT count(*) AS n FROM content_sample_requests").get().n, 0);
    const id = Number(await js('new URLSearchParams(location.search).get("outline")'));
    await setBody("Saved outline");
    await click("Save draft");
    await until(() => db.prepare("SELECT body FROM study_drafts WHERE id=?").get(id).body === "Saved outline", "explicit save");
    await click("Main draft");
    await hasBody("Unsaved founder draft");
    await click("2 Study");
    await until(() => js('!!document.querySelector("[data-person=AlexFinn]")'), "return to Study");
    await select();
    await hasBody("Saved outline");
    assert.equal(Number(await js('new URLSearchParams(location.search).get("outline")')), id);
    assert.equal(deliveries().length,1);
    await reload();
    await hasBody("Saved outline");
    await click("2 Study");
    await until(() => js('!!document.querySelector("[data-person=thedankoe]")'), "another Study example");
    await js('[...document.querySelectorAll("[data-person=thedankoe] button")].find(b=>b.textContent==="Use this pattern").click()');
    await until(() => js('location.search.includes("outline=") && !!document.querySelector("textarea[name=draft]")'), "separate draft pending");
    await setBody("Newer unsaved words");
    deliver(deliveries()[1],"Separate suggestion");
    await until(() => js('document.body.textContent.includes("Review sample")'), "late suggestion available");
    assert.equal(await js(field + ".value"), "Newer unsaved words");
    assert.equal(db.prepare("SELECT body FROM study_drafts WHERE id=?").get(id).body, "Saved outline");
    await js('[...document.querySelectorAll("summary")].find(el => el.textContent==="Review sample").click()');
    await click("Append sample to draft");
    await hasBody("Newer unsaved words\n\nSeparate suggestion");
    assert.equal(deliveries().length,2);
    console.log("PASS: creator-only cards, selected example, Journal outline, draft recovery, cached reuse and late sample opt-in.");
  } finally { db.close(); }
}
