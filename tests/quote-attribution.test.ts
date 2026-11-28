import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { STUDY_CREATORS } from "../lib/study";
import { acceptStudyFeed } from "../lib/study-feed";
import { saveAllowlist } from "../lib/knowledge";
import { selectStudyDraft, generateStudyDraft } from "../lib/study-writer";
import { normalizePreferences } from "../lib/write-controls";
import { acceptWriteSample, pendingSample } from "../lib/write-sample";
import { parseWriteSample } from "../lib/feed-issues";
import { checkV3, type Details, type SentV3 } from "../lib/study-v3-result";
import { StudyWriteDetails } from "../components/study-write-details";
import { tempDb } from "./helpers";

const page = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const notionId = "notion:" + page;
const notionUrl = "https://www.notion.so/" + page.replaceAll("-", "");
const origin = "https://x.com/naval/status/1234567890";
const passage = `Naval Ravikant, quoted post. Specific knowledge is leverage. ${origin}`;
const sent: SentV3 = {
  format: "short_post", creator: "thedankoe", post_id: "1043", founder: ["journal:3"],
  notion: [{id: notionId, r: "x", text: passage}],
};
const quote = {
  id: notionId, label: "Naval Ravikant, quoted post", url: notionUrl, use: "background", origin_url: origin,
};
const base = {
  generated_at: "2026-11-27T00:00:00.000Z", v: 3, status: "ok", draft_format: "short_post", pattern: "Question",
  sample: "A draft that attributes the quotation.", sources: ["journal:3"], refs: [quote],
  insight: {insight: "Angle", why_it_matters: "Reason", different: "Departure", by: ["journal:3"]},
  context: {theme: "", topic: "Leverage", theme_source: "none", notion_failed: []},
  moves: [{n: 1, job: "ask", device: "question", creator_line: "Why?", draft_line: "Who?"}],
  claims: [{text: "Naval treats specific knowledge as leverage.", type: "framing", by: [notionId]}],
  dropped: [],
};

test("a notion ref keeps a third-party quotation URL when that URL is in the brief", () => {
  assert.equal(checkV3(base, sent), "");
  const {origin_url: _kept, ...withoutOrigin} = quote;
  assert.equal(checkV3({...base, refs: [withoutOrigin]}, sent), "");
  const bounded = `See (${origin}).`;
  assert.equal(checkV3(base, {...sent, notion: [{id: notionId, r: "x", text: bounded}]}), "");
  const creator = {id: "x:1043", label: "Creator move", url: "https://x.com/thedankoe/status/1043", use: "structure"};
  assert.equal(checkV3({...base, refs: [quote, creator]}, sent), "");
});

test("an original URL missing from the source passage fails", () => {
  const missing = "https://x.com/naval/status/000";
  assert.match(checkV3({...base, refs: [{...quote, origin_url: missing}]}, sent), /occur verbatim/);
  assert.match(checkV3({...base, refs: [{...quote, origin_url: origin + "/"}]}, sent), /occur verbatim/);
  assert.match(checkV3({...base, refs: [{...quote, origin_url: "https://x.com/naval/status/123"}]}, sent), /occur verbatim/);
  assert.match(checkV3({...base, refs: [{...quote, origin_url: "https://example.com/a"}]}, {...sent, notion: [{id: notionId, r: "x", text: "Notes https://example.com/a.b today."}]}), /occur verbatim/);
  assert.match(checkV3(base, {...sent, notion: [{id: notionId, r: "x"}]}), /occur verbatim/);
  for (const origin_url of ["http://x.com/naval/status/1234567890", "https://user:pass@x.com/naval/status/1234567890", ""])
    assert.match(checkV3({...base, refs: [{...quote, origin_url}]}, sent), /plain https URL/);
  assert.match(checkV3({...base, refs: [{...quote, origin_url: "https://x.com:443/naval/status/1234567890"}]}, sent), /occur verbatim/);
});

test("an extra x ref for a post other than the selected example still fails", () => {
  const extra = {id: "x:999", label: "Quoted post", url: origin, use: "context"};
  assert.match(checkV3({...base, refs: [quote, extra]}, sent), /x:999: x: is reserved for the selected creator example \(x:1043\)/);
  const selected = {id: "x:1043", label: "Creator move", url: "https://x.com/thedankoe/status/1043", use: "structure", origin_url: origin};
  assert.match(checkV3({...base, refs: [selected]}, sent), /origin_url is only allowed on a notion: ref/);
});

test("a fact or interpretation on an external-knowledge page still fails", () => {
  for (const type of ["fact", "interpretation"])
    assert.match(checkV3({...base, claims: [{text: "The audience doubled.", type, by: [notionId]}]}, sent), new RegExp(`claims\\[0\\] \\(${type}\\) by ${notionId} is not supported: material from an external-knowledge`));
  assert.match(checkV3({...base, refs: [{...quote, use: "claim"}]}, sent), /use claim needs a documented founder experience page/);
});

test("a documented founder page can still support a claim, with or without a verified original URL", () => {
  const founder = {...sent, notion: [{id: notionId, r: "f", text: `I shipped the first paid offer. ${origin}`}]};
  const claim = {...quote, use: "claim"};
  const fact = {text: "I shipped the first paid offer.", type: "fact", by: [notionId]};
  assert.equal(checkV3({...base, refs: [claim], claims: [fact]}, founder), "");
  const {origin_url: _origin, ...withoutOrigin} = claim;
  assert.equal(checkV3({...base, refs: [withoutOrigin], claims: [fact]}, {...sent, notion: [{id: notionId, r: "f"}]}), "");
});

test("existing v3 result fixtures validate unchanged", () => {
  const fixtureId = "f9d87860-37c7-49ca-b9fa-94112f363c77";
  const n = "notion:" + fixtureId;
  const prior: SentV3 = {format: "short_post", creator: "thedankoe", post_id: "1043", founder: ["journal:3", "idea:2"], notion: [{id: n, r: "x"}]};
  const ref = {id: n, label: "Writer fetched title", url: "https://app.notion.com/p/" + fixtureId.replaceAll("-", ""), use: "background"};
  const result = {
    generated_at: "2026-11-27T00:00:00.000Z", v: 3, status: "ok", draft_format: "short_post", pattern: "Question", sample: "A draft.",
    sources: ["journal:3"], refs: [ref],
    insight: {insight: "Angle", why_it_matters: "Reason", different: "Departure", by: ["journal:3"]},
    context: {theme: "", topic: "Permission", theme_source: "none", notion_failed: []},
    moves: [{n: 1, job: "ask", device: "question", creator_line: "Why?", draft_line: "Who?"}],
    claims: [{text: "Framing", type: "framing", by: []}], dropped: ["Unsupported number"],
  };
  assert.equal(checkV3(result, prior), "");
  assert.equal(checkV3({...result, insight: undefined}, prior), "");
  assert.match(checkV3({...result, refs: [{...ref, url: "https://app.notion.com/p/unrelated"}]}, prior), /Notion URL/);
});

test("the references panel keeps the Notion URL and shows the original URL", () => {
  const html = renderToStaticMarkup(React.createElement(StudyWriteDetails, {
    value: base as Details, labels: {[notionId]: {label: "Local title"}},
  }));
  assert.ok(html.includes(notionUrl));
  assert.ok(html.includes(quote.label));
  assert.ok(html.includes(`href="${origin}"`));
  assert.ok(html.includes(origin));
  const plain = renderToStaticMarkup(React.createElement(StudyWriteDetails, {
    value: {...base, refs: [{id: notionId, label: quote.label, url: notionUrl, use: "background"}]} as Details,
    labels: {},
  }));
  assert.equal(plain.includes(origin), false);
  assert.ok(plain.includes(notionUrl));
});

test("a generated request stores the brief passage for the check and leaves the webhook unchanged", async () => {
  const db = tempDb();
  const fixtureId = "f9d87860-37c7-49ca-b9fa-94112f363c77";
  const link = "https://x.com/thedankoe/status/1043";
  db.prepare("INSERT INTO study_requests(id,state) VALUES(?,'requested')").run(fixtureId);
  assert.equal(acceptStudyFeed(db, {
    schema_version: 2, request_id: fixtureId, generated_at: "2026-11-23T14:00:00.000Z",
    creator_results: STUDY_CREATORS.map(handle => ({handle, status: "ok"})),
    rows: [{id: "1043", handle: "thedankoe", link, format: "short_post", created_at: "2026-11-23T13:00:00Z", text_state: "full", text: "Permission and email are useful.", missing: []}],
  }), true);
  saveAllowlist(db, page);
  db.prepare("INSERT INTO knowledge_pages(notion_id,title,url,kind,body,synced_at) VALUES(?,?,?,?,?,?)")
    .run(page, "Naval notes", notionUrl, "note", passage, "2026-01-01");
  const env = {ACC_ROUTINE_WEBHOOK_URL: "https://writer.invalid", ACC_ROUTINE_WEBHOOK_KEY: "fixture", STUDY_WRITE_V: "3", STUDY_WRITE_CONTROLS: "1"};
  const id = selectStudyDraft(db, env, link, normalizePreferences({source: "notion", notionId: page}));
  let wire = "";
  await generateStudyDraft(db, env, async (_url, init) => {
    wire = String(init?.body);
    return new Response(null, {status: 202});
  }, id);
  const body = JSON.parse(wire);
  assert.deepEqual(body.notion, [{id: notionId, r: "x"}]);
  assert.equal(wire.includes(origin), false);
  const requestId = pendingSample(db)!.requestId;
  const stored = JSON.parse(String(db.prepare("SELECT sent FROM study_write_v3 WHERE request_id=?").get(requestId)?.sent));
  assert.equal(stored.notion[0].text, passage);
  const delivery = {...base, request_id: requestId, sources: [notionId], controls_version: 1,
    insight: {...base.insight, by: [notionId]},
    claims: [{text: "Naval treats specific knowledge as leverage.", type: "framing", by: [notionId]}]};
  assert.equal(checkV3(delivery, stored), "");
  assert.match(checkV3({...delivery, refs: [{...quote, origin_url: "https://example.com/not-in-the-page"}]}, stored), /occur verbatim/);
  assert.equal(acceptWriteSample(db, parseWriteSample(JSON.stringify(delivery))).matched, true);
});
