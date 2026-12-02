import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { STUDY_CREATORS, saveStudyDraft } from "../lib/study";
import { acceptStudyFeed } from "../lib/study-feed";
import { saveAllowlist } from "../lib/knowledge";
import { saveJournal } from "../lib/content";
import { selectStudyDraft, generateStudyDraft, studyWriteNote } from "../lib/study-writer";
import { normalizePreferences } from "../lib/write-controls";
import { acceptWriteSample, cachedSample, pendingSample } from "../lib/write-sample";
import { parseWriteSample } from "../lib/feed-issues";
import { notionResultJson } from "../lib/notion-write";
import { checkV3, contextFromBrief, type Details } from "../lib/study-v3-result";
import { StudyWriteDetails } from "../components/study-write-details";
import { tempDb } from "./helpers";

const page = "11111111-2222-4333-8444-555555555555";
const notionId = "notion:" + page;
const notionUrl = "https://www.notion.so/" + page.replaceAll("-", "");
const origin = "https://x.com/someone/status/200";
const passage = `An author, in a book, wrote this. ${origin}`;
const pattern = {opening: "Direct question", sentence_form: "Commands", sequence: ["Ask", "Listen"], closing: "An implication", essential: ["Order"], flexible: []};
const review = Object.fromEntries(["intent", "pattern", "intellectual_value", "synthesis", "originality", "voice", "evidence", "presentation", "instructions"].map(key => [key, "pass"]));
const editorial = {v: 1, scope: "root", evidence_rev: "00419828-8eed-485b-b576-8a1fd8d1e012", pattern, review};
const learning = {
  v: 1,
  editorial: [{id: "review:1", signal: "rejected", reason: "Synthetic rejection."}],
  arguments: [{id: "draft:1", state: "explored", text: "An earlier explored angle.", source_ids: ["journal:1"]}],
  audience: [],
};
function brief(extra: Record<string, unknown> = {}) {
  return {
    kind: "write_sample", transport: "notion_write_v1", v: 3, request_id: "00000000-0000-4000-8000-0000000000d1",
    creator: "Tim_Denning", post_id: "100", format: "short_post",
    controls: {version: 1, source: "all", editorial},
    founder_sources: [{id: "journal:1", label: "Journal", text: "Synthetic founder note."}, {id: "journal:2", label: "Journal", text: "Another synthetic note."}],
    notion_sources: [
      {id: notionId, label: "External page", url: notionUrl, role: "external knowledge", text: passage},
      {id: "notion:66666666-7777-4888-8999-aaaaaaaaaaaa", label: "Founder page", url: "https://www.notion.so/66666666777748888999aaaaaaaaaaaa", role: "documented founder experience", text: "Synthetic founder experience."},
    ],
    posts: [{id: "post:123", text: "Synthetic published post."}],
    writing_learning: learning,
    media_basis: ["post_text"],
    ...extra,
  };
}
const creator = {id: "x:100", label: "Creator example", url: "https://x.com/Tim_Denning/status/100", use: "structure"};
const voice = {id: "voice-guide:2026-11-24", label: "Voice guide", use: "voice"};
const external = {id: notionId, label: "An author, a book", url: notionUrl, use: "background", origin_url: origin};
function envelope(overrides: Record<string, unknown> = {}) {
  return {
    v: 3, status: "ok", controls_version: 1, request_id: "00000000-0000-4000-8000-0000000000d1",
    generated_at: "2026-11-28T00:00:00.000Z", draft_format: "short_post", pattern: "Question",
    sample: "A new sentence quotes an author and then makes a distinct point.",
    sources: ["journal:1"], refs: [creator, voice],
    moves: [{n: 1, job: "ask", device: "question", creator_line: "Why?", draft_line: "Who?"}],
    claims: [{text: "A synthetic reading.", type: "interpretation", by: ["journal:1"]}],
    dropped: [], context: {theme: "", topic: "Synthetic", theme_source: "none", notion_failed: []},
    insight: {insight: "A distinct angle.", why_it_matters: "It changes the next step.", different: "It is not the earlier angle.", by: ["journal:1"], steps: ["Ask", "Listen"], payoff: "A next step."},
    editorial, learning_review: {v: 1, editorial_id: "review:1", argument_id: "draft:1", application: "Kept the question.", new_perspective: "A different mechanism.", draft_quote: "A new sentence"},
    ...overrides,
  };
}
function fences(json: string) {
  const parts = [json.slice(0, 40), json.slice(40)];
  return parts.map(part => "```json\n" + part + "\n```").join("\n") + "\nACC COMPLETE 00000000-0000-4000-8000-0000000000d1\n";
}

test("synthetic jobs with the stored result shapes pass or fail through the real parser", () => {
  const sent = contextFromBrief(brief());
  assert.equal(sent.notion.find(item => item.id === notionId)?.text, passage);
  assert.deepEqual(sent.learning?.editorial, ["review:1"]);
  assert.equal(sent.founder.includes("journal:1") && sent.notion.some(item => item.r === "f"), true);
  const plain = envelope();
  assert.equal(checkV3(plain, sent), "");
  const rejected = envelope({
    refs: [creator, {id: "x:200", label: "Quoted post", url: origin, use: "context"}, {...external, origin_url: undefined}, voice],
    claims: [{text: "An author stated a fact.", type: "fact", by: [notionId]}, {text: "A synthetic reading.", type: "interpretation", by: ["journal:1"]}],
  });
  delete (rejected.refs[2] as {origin_url?: string}).origin_url;
  const reason = checkV3(rejected, sent);
  assert.match(reason, /ref x:200: x: is reserved for the selected creator example \(x:100\)/);
  assert.match(reason, /claims\[0\] \(fact\) by notion:11111111-2222-4333-8444-555555555555 is not supported: material from an external-knowledge/);
  const corrected = envelope({
    sources: ["journal:1", notionId],
    refs: [creator, external, voice],
    claims: [{text: "An author, in a book, said it.", type: "framing", by: [notionId]}, {text: "A synthetic reading.", type: "interpretation", by: ["journal:1"]}],
  });
  assert.equal(checkV3(corrected, sent), "");
  const withoutOrigin = {...external};
  delete (withoutOrigin as {origin_url?: string}).origin_url;
  assert.equal(checkV3({...corrected, refs: [creator, withoutOrigin, voice]}, sent), "");
  const {learning_review: _review, ...notes} = envelope({refs: [creator, voice, {id: "creator-notes:thedankoe", label: "Creator notes", use: "context"}], sources: ["journal:1", "journal:2"]});
  assert.equal(checkV3(notes, contextFromBrief(brief({writing_learning: undefined}))), "");
  const cardBrief = brief({format: "image_post", writing_learning: undefined, controls: {version: 1, source: "all", editorial, output: "text_card"}});
  const card = {
    v: 3, status: "ok", controls_version: 1, request_id: brief().request_id, generated_at: plain.generated_at,
    draft_format: "image_post", output_format: "image_post", image_kind: "text_card",
    caption: "Ask one question.", card_headline: "Ask first.", card_body: "The reply decides the next issue.",
    sources: ["journal:1"], refs: [creator, voice], claims: [], pattern: "Question",
    moves: [], dropped: [], context: {theme: "", topic: "", theme_source: "none", notion_failed: []},
    insight: plain.insight, editorial,
  };
  assert.equal(checkV3(card, contextFromBrief(cardBrief)), "");
  const payload = fences(JSON.stringify(corrected));
  const parsed = notionResultJson(payload, String(brief().request_id));
  assert.equal(parsed, JSON.stringify(corrected));
  const issue = parseWriteSample(parsed || "");
  assert.equal(issue?.rawV3 && checkV3(issue.rawV3, sent), "");
});

test("outline 29 quotation attribution binds the visible words, claim, post and author", () => {
  // Minimized from the rejected delivery; no founder writing or private page IDs.
  const words = "Code is cheap now. Attention isn't.";
  const url = "https://x.com/DealsDhamaka/status/2120210523237318955";
  const other = "https://x.com/Other/status/222";
  const source = (text: string) => contextFromBrief(brief({
    writing_learning: undefined,
    notion_sources: [{id: notionId, role: "external knowledge", text}],
  }));
  const sent = source(`${other} 'Another post.' 25 views. ${url} '${words}' 40 views.`);
  const reference = {...external, label: "@DealsDhamaka, original post", origin_url: url};
  const claim = {type: "framing", by: [notionId], text: `@DealsDhamaka posted the sentence '${words}'`};
  const sample = `A sentence from @DealsDhamaka:\n\n“${words}”`;
  const result = envelope({sample, refs: [creator, reference], claims: [claim], sources: ["journal:1", notionId]});
  assert.equal(checkV3(result, sent), "");
  assert.equal(checkV3(result, source(`“${words}”\n${url}`)), "");
  const bad = /quotation or credited author/;
  assert.equal(checkV3({...result, sample: sample + ' The word “rent” is mine.'}, sent), "");
  assert.match(checkV3({...result, sample: sample + `\n@Wrong said: “${words}”`}, sent), bad);
  assert.match(checkV3({...result, sample: sample.replace("cheap", "free")}, sent), bad);
  assert.match(checkV3({...result, sample: sample.replace("cheap", "free"), claims: [{...claim, text: claim.text.replace("cheap", "free")}]}, sent), bad);
  assert.match(checkV3({...result, sample: sample.replace("@DealsDhamaka", "@Wrong")}, sent), bad);
  assert.match(checkV3({...result, sample: `“${words}” — @Wrong`}, sent), bad);
  assert.match(checkV3({...result, claims: [{...claim, text: claim.text.replace("@DealsDhamaka", "@Wrong")}]}, sent), bad);
  assert.match(checkV3({...result, refs: [creator, {...reference, label: "@Wrong"}]}, sent), bad);
  assert.match(checkV3(result, source(`${url} 'Different words.' 20 views. ${other} '${words}'`)), bad);
  assert.match(checkV3({...result, claims: [{...claim, type: "fact"}]}, sent), /not supported/);
  const {origin_url: _origin, ...pageRef} = reference;
  assert.equal(checkV3({...result, refs: [creator, pageRef]}, sent), "");
  assert.match(checkV3({...result, refs: [creator, pageRef], sample: sample.replace("cheap", "free")}, sent), bad);
});

test("an accepted result is stored and the references panel shows the original URL", async () => {
  const db = tempDb();
  const link = "https://x.com/thedankoe/status/1043";
  db.prepare("INSERT INTO study_requests(id,state) VALUES(?,'requested')").run("f9d87860-37c7-49ca-b9fa-94112f363c77");
  assert.equal(acceptStudyFeed(db, {
    schema_version: 2, request_id: "f9d87860-37c7-49ca-b9fa-94112f363c77", generated_at: "2026-11-23T14:00:00.000Z",
    creator_results: STUDY_CREATORS.map(handle => ({handle, status: "ok"})),
    rows: [{id: "1043", handle: "thedankoe", link, format: "short_post", created_at: "2026-11-23T13:00:00Z", text_state: "full", text: "Permission and email are useful.", missing: []}],
  }), true);
  saveAllowlist(db, page);
  saveJournal(db, "Permission and email are useful when a journal records them.");
  db.prepare("INSERT INTO knowledge_pages(notion_id,title,url,kind,body,synced_at) VALUES(?,?,?,?,?,?)")
    .run(page, "External notes", notionUrl, "note", "Permission and email. " + passage, "2026-01-01");
  const env = {ACC_ROUTINE_WEBHOOK_URL: "https://writer.invalid", ACC_ROUTINE_WEBHOOK_KEY: "fixture", STUDY_WRITE_V: "3", STUDY_WRITE_CONTROLS: "1"};
  const id = selectStudyDraft(db, env, link, normalizePreferences({source: "auto"}));
  await generateStudyDraft(db, env, async () => new Response(null, {status: 202}), id);
  const requestId = pendingSample(db)!.requestId;
  const storedSent = JSON.parse(String(db.prepare("SELECT sent FROM study_write_v3 WHERE request_id=?").get(requestId)?.sent));
  const journal = storedSent.founder.find((item: string) => item.startsWith("journal:"));
  const delivery = {
    v: 3, status: "ok", controls_version: 1, request_id: requestId, generated_at: "2026-11-28T00:00:00.000Z",
    draft_format: "short_post", pattern: "Question", sample: "First saved draft.",
    sources: [journal, notionId],
    refs: [
      {id: "x:1043", label: "Creator example", url: "https://x.com/thedankoe/status/1043", use: "structure"},
      {id: notionId, label: "An author, a book", url: notionUrl, use: "background", origin_url: origin},
    ],
    moves: [], claims: [{text: "An author said it.", type: "framing", by: [notionId]}], dropped: [],
    context: {theme: "", topic: "", theme_source: "none", notion_failed: []},
  };
  assert.equal(acceptWriteSample(db, parseWriteSample(JSON.stringify(delivery))).matched, true);
  const response = JSON.parse(String(db.prepare("SELECT response FROM study_write_v3 WHERE request_id=?").get(requestId)?.response));
  const html = renderToStaticMarkup(React.createElement(StudyWriteDetails, {value: response as Details, labels: {[notionId]: {label: "External notes"}}}));
  assert.ok(html.includes(`href="${notionUrl}"`));
  assert.ok(html.includes(`href="${origin}"`));
  assert.ok(html.includes("An author, a book"));
  assert.equal(cachedSample(db, "study-outline:" + id)?.sample, "First saved draft.");
  saveStudyDraft(db, id, 0, "Keeper draft");

  await generateStudyDraft(db, env, async () => new Response(null, {status: 202}), id, true, requestId);
  const nextId = pendingSample(db)!.requestId;
  const rejected = {...delivery, request_id: nextId, sample: "A later rejected draft.", insight: {insight: "Another angle.", why_it_matters: "Reason.", different: "Different.", by: [journal]},
    refs: [...delivery.refs, {id: "x:200", label: "Quoted post", url: origin, use: "context"}],
    claims: [{text: "The author proved it.", type: "fact", by: [notionId]}]};
  assert.equal(acceptWriteSample(db, parseWriteSample(JSON.stringify(rejected))).matched, false);
  const note = studyWriteNote(db, id);
  assert.match(note, /Failed: ref x:200: x: is reserved for the selected creator example \(x:1043\)/);
  assert.match(note, /claims\[0\] \(fact\)/);
  assert.match(note, /attributed as framing/);
  assert.equal(cachedSample(db, "study-outline:" + id)?.sample, "First saved draft.");
  assert.equal(db.prepare("SELECT body FROM study_drafts WHERE id=?").get(id)?.body, "Keeper draft");
});
