import assert from "node:assert/strict";
import test from "node:test";
import { tempDb } from "./helpers";
import { listKnowledge, saveAllowlist, syncAllowlist } from "../lib/knowledge";
import { knowledgeIndex, knowledgePageCount } from "../lib/notion-tree";
import { getSetting } from "../lib/sql";
import { VOICE_PAGE_ID } from "../lib/seed";
import { applyOutliers, saveJournal } from "../lib/content";
import { useStudyExample } from "../lib/study-writer";
import { acceptWriteSample, cachedSample } from "../lib/write-sample";

test("approved knowledge traversal paginates, rechecks children, and publishes only complete snapshots", async () => {
  const db = tempDb();
  const root = VOICE_PAGE_ID;
  const uuid = (n: number) => "10000000-1234-1234-1234-" + String(n).padStart(12, "0");
  const child = uuid(2), database = uuid(3), entry = uuid(4), toggle = uuid(5);
  const sourceUrl = (id: string) => "https://www.notion.so/" + id.replaceAll("-", "");
  saveAllowlist(db, root);
  let revision = 1, fail = false, removed = false;
  const reads: string[] = [];
  const rich = (text: string) => [{ plain_text: text }];
  const page = (id: string, title: string) => ({
    id, url: sourceUrl(id), last_edited_time: String(id === child ? revision : 1),
    properties: { Name: { title: rich(title) } }
  });
  const paragraph = (text: string) => ({ type: "paragraph", paragraph: { rich_text: rich(text) } });
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input)), path = url.pathname.slice(3);
    reads.push(path);
    if (path === "/pages/" + root) return Response.json(page(root, "Voice"));
    if (path === "/pages/" + child) return Response.json(page(child, "Revision notes"));
    if (path === "/databases/" + database) return Response.json({ title: rich("Evidence log"), url: sourceUrl(database), data_sources: [{ id: uuid(6), name: "Entries" }] });
    if (path === "/data_sources/" + uuid(6) + "/query") {
      if (fail) return new Response("", { status: 503 });
      assert.equal(init?.method, "POST");
      const cursor = JSON.parse(String(init.body)).start_cursor;
      return Response.json(cursor ? { results: [], has_more: false } : {
        results: removed ? [] : [{
          ...page(entry, "Interview"),
          properties: { ...page(entry, "Interview").properties, "Evidence type": { select: { name: "Documented founder experience" } } }
        }],
        has_more: true, next_cursor: "second"
      });
    }
    let rows: unknown[];
    if (path === "/blocks/" + root + "/children") {
      if (!url.searchParams.has("start_cursor")) return Response.json({ results: [{ type: "toggle", id: toggle, has_children: true }], has_more: true, next_cursor: "next" });
      rows = [{ type: "child_database", id: database }];
    } else if (path === "/blocks/" + toggle + "/children") rows = [paragraph("Revision guidance"), { type: "child_page", id: child }];
    else if (path === "/blocks/" + child + "/children") rows = [paragraph("Revision technique " + revision)];
    else if (path === "/blocks/" + entry + "/children") rows = [paragraph("I recorded a revision interview.")];
    else throw Error("Unexpected fixture endpoint " + path);
    return Response.json({ results: rows });
  };
  const sync = () => syncAllowlist(db, { ACC_NOTION_TOKEN: "fixture" }, fetchImpl);
  assert.equal(await sync(), 3);
  assert.equal(knowledgePageCount(db), 3);
  const index = knowledgeIndex(db);
  assert.equal(index.graph[entry].parent, database);
  assert.equal(index.graph[database].parent, root);
  assert.equal(index.graph[child].url, sourceUrl(child));
  assert.equal(index.graph[child].role, "writing guidance");
  assert.equal(index.graph[entry].role, "documented founder experience");
  reads.length = 0;
  await sync();
  assert(!reads.some(path => path.startsWith("/blocks/")));
  const lastSuccess = getSetting(db, "notion_last_success");
  revision++; fail = true;
  await assert.rejects(sync(), /503/);
  assert.equal(getSetting(db, "notion_last_success"), lastSuccess);
  assert.equal(listKnowledge(db).find(p => p.notionId === child)?.body, "Revision technique 1");
  fail = false;
  await sync();
  assert.equal(listKnowledge(db).find(p => p.notionId === child)?.body, "Revision technique 2");
  const link = "https://x.com/thedankoe/status/849294";
  applyOutliers(db, [{ handle: "thedankoe", link, text: "Revision technique", format: "short post" }]);
  saveJournal(db, "I keep revision notes.");
  let requestId = "";
  const draft = await useStudyExample(db, { ACC_ROUTINE_WEBHOOK_URL: "https://fixture.invalid", ACC_ROUTINE_WEBHOOK_KEY: "fixture" }, async (_, init) => {
    const body = JSON.parse(String(init?.body));
    requestId = body.request_id;
    const selected = body.study_draft.notion_sources.find((s: { id: string }) => s.id === "notion:" + child);
    assert.equal(selected.role, "writing guidance");
    assert.equal(selected.url, sourceUrl(child));
    return new Response(null, { status: 202 });
  }, link);
  assert.ok(acceptWriteSample(db, { generated_at: "", request_id: requestId, pattern: "fixture", draft_format: "short_post", sample: "Revision takes practice.", sources: ["notion:" + child] }).matched);
  assert.deepEqual(cachedSample(db, "study-outline:" + draft)?.sources, ["Notion · Voice / Revision notes"]);
  const secondLink = link + "1";
  applyOutliers(db, [{ handle: "thedankoe", link: secondLink, text: "Revision technique", format: "short post" }]);
  const second = await useStudyExample(db, { ACC_ROUTINE_WEBHOOK_URL: "https://fixture.invalid", ACC_ROUTINE_WEBHOOK_KEY: "fixture" }, async (_, init) => {
    requestId = JSON.parse(String(init?.body)).request_id;
    return new Response(null, { status: 202 });
  }, secondLink);
  assert.equal(acceptWriteSample(db, {
    generated_at: "", request_id: requestId, pattern: "fixture", draft_format: "short_post",
    sample: "I grew my audience through revision.", sources: ["notion:" + child]
  }).matched, false);
  assert.equal(cachedSample(db, "study-outline:" + second), null);
  removed = true;
  await sync();
  assert(!knowledgeIndex(db).eligible(entry));
  saveAllowlist(db, uuid(9));
  assert(!knowledgeIndex(db).eligible(child));
});
