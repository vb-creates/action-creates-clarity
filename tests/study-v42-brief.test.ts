import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { saveAllowlist } from "../lib/knowledge";
import { acceptStudyFeed } from "../lib/study-feed";
import { STUDY_CREATORS } from "../lib/study";
import { applyMyPosts } from "../lib/content";
import { CONTENT_MAP_PAGE_ID, STRATEGY_PAGE_ID, VOICE_PAGE_ID, WRITING_PAGE_ID } from "../lib/seed";
import { WRITE_PARENT } from "../lib/notion-write";
import { generateStudyDraft, openWinnerVariation, studyWriteNote, v42SourceTreatment } from "../lib/study-writer";
import { acceptWriteSample } from "../lib/write-sample";
import { parseWriteSample } from "../lib/feed-issues";
import { get, str } from "../lib/sql";
import { FOUNDER_EXPERIENCE_ROLE } from "../lib/founder-experience";
import { loadMasterStudyGuidance } from "../lib/study-master-guidance";
import { MASTER_STUDY_BRIEF_BYTES, masterContractId, masterFormatShape, masterStudyContract, PATTERN_FIRST_STUDY_CONTRACT, PATTERN_FIT_STUDY_CONTRACT, V42_STUDY_EVIDENCE_BYTES } from "../lib/study-master-contract";
import { tempDb } from "./helpers";
import { openDatabase } from "../lib/db";
import { ensureStudy } from "../lib/study";

const V42_SHA = "376c7e7751e585b1cc1cd1250b694b4912330c62db8d8a6b5529fb09b3de5d19";
const reflective = "I've been thinking about what it means to keep showing up for the work.";
const question = "What if the first line asked a smaller question?\n\nWhat would the reader need before they trusted the next sentence?";
const list = "16 books to reread when a draft goes quiet";
const product = "The $99 field guide\nYou get:\n- templates\n- office hours";
const link = "https://x.com/thedankoe/status/7654321";
const productLink = "https://x.com/AlexFinn/status/9990001";

function wire() {
  const db = tempDb();
  const ids = [STRATEGY_PAGE_ID, CONTENT_MAP_PAGE_ID, VOICE_PAGE_ID, WRITING_PAGE_ID];
  saveAllowlist(db, ids.join("\n"));
  const put = db.prepare("INSERT INTO knowledge_pages(notion_id,title,kind,body,synced_at) VALUES(?,?,'note',?,'2026-01-01')");
  for (const [index, id] of ids.entries()) put.run(id, "Synthetic document " + index, "Editorial references for the test " + index + ".");
  db.prepare("INSERT INTO study_requests(id,state) VALUES(?,'requested')").run("00419828-8eed-485b-b576-8a1fd8d1e012");
  assert.ok(acceptStudyFeed(db, {schema_version: 2, request_id: "00419828-8eed-485b-b576-8a1fd8d1e012", generated_at: "2026-12-01T00:00:00.000Z",
    creator_results: STUDY_CREATORS.map(handle => ({handle, status: "ok"})),
    rows: [
      {id: "7654321", link, handle: "thedankoe", format: "short_post", text_state: "full", text: "Why does the reader leave?", missing: [],
        created_at: "2026-12-01T00:00:00.000Z", longpost_rule: 2},
      {id: "9990001", link: productLink, handle: "AlexFinn", format: "short_post", text_state: "full", text: product, missing: [],
        created_at: "2026-12-08T00:00:00.000Z", longpost_rule: 2},
    ],
  }));
  const capture = {brief: "", dispatch: 0, pages: 0};
  const page = (id: string) => Response.json({id, public_url: null, archived: false, parent: {page_id: WRITE_PARENT}});
  const send: typeof fetch = async (url, init) => {
    if (String(url) === env.ACC_ROUTINE_WEBHOOK_URL) { capture.dispatch++; return new Response(null, {status: 202}); }
    const parsed = new URL(String(url));
    if (parsed.pathname.endsWith("/pages/" + WRITE_PARENT)) return page(WRITE_PARENT);
    if (parsed.pathname.endsWith("/pages")) return page(++capture.pages === 1 ? "65555555-aaaa-bbbb-cccc-111111111111" : "65555555-aaaa-bbbb-cccc-222222222222");
    for (const block of JSON.parse(String(init?.body)).children)
      for (const span of block.code.rich_text) capture.brief += span.text.content;
    return Response.json({});
  };
  return {db, send, capture};
}

const env = {STUDY_WRITE_V: "3", STUDY_WRITE_CONTROLS: "1", STUDY_WRITE_EDITORIAL: "1", STUDY_WRITE_NOTION: "1",
  STUDY_WRITE_MASTER_CONTENT: "1", STUDY_WRITE_ACC_CONTRACT: "1", STUDY_WRITE_V42: "1", ACC_STUDY_LEXICAL_EMBED: "1",
  ACC_ROUTINE_WEBHOOK_URL: "https://example.invalid/no-network", ACC_ROUTINE_WEBHOOK_KEY: "fixture", ACC_NOTION_TOKEN: "mock-notion"};

test("a reflective winner brief is founder-first and skips the product listicle", async () => {
  const {db, send, capture} = wire();
  applyMyPosts(db, {generated_at: "2026-12-08T01:00:00.000Z", baseline: 100, baseline_n: 6, posts: [
    {id: "4242", text: reflective, text_state: "full", created_at: "2026-12-01T00:00:00Z", views: 100},
    {id: "1101", text: question, text_state: "full", created_at: "2026-12-02T00:00:00Z", views: 110},
    {id: "3001", text: question, text_state: "full", created_at: "2026-12-03T00:00:00Z", views: 300},
    {id: "6100", text: list, text_state: "full", created_at: "2026-12-04T00:00:00Z", views: 6100},
  ]});
  const opened = openWinnerVariation(db, env, "4242");
  assert.ok(opened.id, opened.message);
  await generateStudyDraft(db, env, send, opened.id);
  assert.equal(capture.dispatch, 1, studyWriteNote(db, opened.id));
  const brief = JSON.parse(capture.brief);
  assert.equal(brief.writer_contract.id, "acc.study.writer.v4.2");
  assert.equal(brief.writer_contract.sha256, V42_SHA);
  assert.equal(Buffer.byteLength(brief.writer_contract.instructions), 17232);
  assert.equal(brief.idea_type, "reflective");
  assert.equal(brief.anchor_post, "post:4242");
  assert.equal(brief.creator_link, link);
  assert.equal(brief.pattern_candidates[0].id, "post:3001");
  assert.equal(brief.pattern_candidates[0].origin, "founder_winner");
  assert.equal(brief.pattern_candidates[0].structure_type, "question_series");
  assert.equal(brief.pattern_candidates[0].reach_vs_usual, 3);
  assert.match(brief.pattern_candidates[0].fit, /question_series fits a reflective idea/u);
  assert.equal(brief.pattern_candidates[0].outlier, false);
  assert.equal(brief.pattern_candidates[1].id, "post:6100");
  assert.equal(brief.pattern_candidates[1].structure_type, "observation_list");
  assert.equal(brief.pattern_candidates[1].reach_vs_usual, 61);
  assert.equal(brief.pattern_candidates[1].outlier, true);
  assert.equal(brief.pattern_candidates.some((row: {id: string}) => row.id === "post:1101"), false);
  assert.equal(brief.pattern_candidates.some((row: {structure_type: string}) => row.structure_type === "product_listicle"), false);
  assert.equal(brief.pattern_candidates.some((row: {id: string}) => row.id === "x:9990001"), false);
  assert.ok(brief.pattern_candidates.findIndex((row: {origin: string}) => row.origin === "creator") > 1);
  assert.match(brief.instructions, /chosen pattern candidate supplies structure/);
  assert.equal(typeof brief.knowledge_selection.retrieval.queries, "number");
  assert.equal(typeof brief.knowledge_selection.retrieval.threshold, "number");
  assert.equal(brief.knowledge_selection.retrieval.top_scores.length, 5);
  assert.ok(Buffer.byteLength(capture.brief) <= MASTER_STUDY_BRIEF_BYTES);
  assert.equal(V42_STUDY_EVIDENCE_BYTES, 12_000);
  db.close();
});

test("the v4.2 flag is the rollback to today's v4.1 short post", () => {
  assert.equal(masterContractId({}), PATTERN_FIRST_STUDY_CONTRACT);
  assert.equal(masterContractId({STUDY_WRITE_V42: "1"}), PATTERN_FIT_STUDY_CONTRACT);
  assert.match(masterFormatShape(PATTERN_FIRST_STUDY_CONTRACT).short_post, /one main point/);
  assert.doesNotMatch(masterFormatShape(PATTERN_FIRST_STUDY_CONTRACT).short_post, /connected sources/);
  assert.match(masterFormatShape(PATTERN_FIT_STUDY_CONTRACT).short_post, /Two or three connected sources may develop that point/);
});

test("a maximal v4.2 brief of evidence, candidates, guidance and instructions stays within 51000 bytes", () => {
  const contract = masterStudyContract(PATTERN_FIT_STUDY_CONTRACT);
  assert.equal(contract.sha256, V42_SHA);
  const evidence = "k".repeat(15_000);
  const candidates = Array.from({length: 8}, (_, index) => ({
    id: "post:" + (index + 1), structure_type: "perspective_shift", text: "p".repeat(700),
  }));
  const slot = (name: string) => ({text: "g".repeat(3_000)});
  const brief = {
    writer_contract: {id: contract.id, sha256: contract.sha256, instructions: contract.instructions},
    pattern_candidates: candidates,
    founder_sources: [{text: evidence}],
    guidance: {brand_strategy: slot("brand"), content_strategy: slot("content"), founder_voice: slot("voice"), writing_system: slot("writing")},
  };
  assert.equal(Buffer.byteLength(evidence), 15_000);
  assert.equal(candidates.length, 8);
  assert.ok(candidates.every(row => row.text.length === 700));
  for (const slot of Object.values(brief.guidance)) assert.equal(Buffer.byteLength(slot.text), 3_000);
  assert.equal(Buffer.byteLength(contract.instructions), 17_232);
  const bytes = Buffer.byteLength(JSON.stringify(brief));
  assert.ok(bytes <= MASTER_STUDY_BRIEF_BYTES, String(bytes));
});

test("saved creator pages and unlabelled transcripts are not founder knowledge under V4.2", () => {
  const saved = v42SourceTreatment(["RESOURCES", "Threads", "A clipped thread"], FOUNDER_EXPERIENCE_ROLE, "A creator's thread about attention.", true);
  assert.equal(saved.role, "external knowledge");
  assert.equal(saved.allowFounderExcerpt, false);
  const transcript = "Speakers are not labelled.\n\nI kept the workshop for six weeks.";
  const unlabelled = v42SourceTreatment(["Notes"], FOUNDER_EXPERIENCE_ROLE, transcript, true);
  assert.equal(unlabelled.role, "external knowledge");
  assert.equal(unlabelled.allowFounderExcerpt, false);
  const own = v42SourceTreatment(["Journal"], FOUNDER_EXPERIENCE_ROLE, "I kept the workshop for six weeks.", true);
  assert.equal(own.role, FOUNDER_EXPERIENCE_ROLE);
  assert.equal(v42SourceTreatment(["Notes"], FOUNDER_EXPERIENCE_ROLE, transcript, false).allowFounderExcerpt, true);
});

test("pickup reads v42Brief from the stored request and accepts a delivered V4.2 result", async () => {
  const {db, send} = wire();
  applyMyPosts(db, {generated_at: "2026-12-08T01:00:00.000Z", baseline: 100, baseline_n: 6, posts: [
    {id: "4242", text: reflective, text_state: "full", created_at: "2026-12-01T00:00:00Z", views: 100},
    {id: "3001", text: question, text_state: "full", created_at: "2026-12-02T00:00:00Z", views: 300},
  ]});
  const opened = openWinnerVariation(db, env, "4242");
  assert.ok(opened.id);
  await generateStudyDraft(db, env, send, opened.id);
  const stored = get(db, "SELECT request_id, sent FROM study_write_v3 ORDER BY rowid DESC LIMIT 1");
  const sent = JSON.parse(str(stored?.sent));
  assert.equal(sent.v42Brief.idea_type, "reflective");
  assert.ok(Array.isArray(sent.v42Brief.pattern_candidates) && sent.v42Brief.pattern_candidates.length > 0);
  const pattern = sent.v42Brief.pattern_candidates[0];
  const subjectId = sent.controls.subject.id;
  const sample = "A quiet practice can matter before a crowd learns its name. Ask what the quiet ones would need before the next piece goes out.";
  const line = String(pattern.text).split("\n").find((row: string) => row.trim()) || String(pattern.text);
  const creatorLine = Array.from(line).slice(0, 80).join("");
  const decision = {outcome: "pass", reason: "The argument uses the founder seed and the reasoning closes together."};
  const review = Object.fromEntries(["intent", "pattern", "intellectual_value", "synthesis", "originality", "voice", "evidence", "presentation", "instructions", "stopped", "responds"].map(key => [key, key === "responds" ? {outcome: "pass", reason: "The draft answers the subject with the founder's own practice."} : decision]));
  const moves = [{n: 1, job: "Open from the proven move", device: "Pattern opening", creator_line: creatorLine, draft_line: "A quiet practice can matter before a crowd learns its name."}];
  const delivery = {
    v: 3, status: "ok", controls_version: 1, request_id: str(stored?.request_id), generated_at: "2026-12-08T02:00:00.000Z",
    draft_format: sent.format, pattern: "Question", sample, sources: [subjectId],
    refs: [{id: "x:" + sent.post_id, label: "Creator example", url: "https://x.com/" + sent.creator + "/status/" + sent.post_id, use: "structure"}],
    claims: [], moves, dropped: [],
    context: {theme: "", topic: sent.knowledge_selection.topic, theme_source: sent.knowledge_selection.theme_source, notion_failed: []},
    insight: {insight: "One finding.", why_it_matters: "It changes the next step.", different: "It advances the idea.", by: [subjectId], steps: ["Explain the practice."], payoff: "A next step."},
    creator_idea: {idea: "A practice can matter before it is counted.", why_it_works: "It turns attention back to the work.", technique: "A question then a distinction.", own_angle: "The quiet reader is still part of the practice."},
    source_fit: [{id: subjectId, why: "The chosen subject addresses the practice."}],
    learning_review: {
      v: 1,
      editorial_id: sent.learning?.editorial?.[0] || null,
      argument_id: sent.learning?.arguments?.[0] || null,
      application: "Apply the saved correction in this draft.",
      new_perspective: "The quiet practice is the point of the piece.",
      draft_quote: "A quiet practice can matter before a crowd learns its name.",
    },
    pattern_ref: {id: pattern.id, origin: pattern.origin, structure_type: pattern.structure_type, idea_type: sent.v42Brief.idea_type, why: "This winner pattern fits the reflective idea because its opening move can be rewritten for the subject."},
    editorial: {...sent.controls.editorial, pattern: {opening: "A statement", sentence_form: "Direct", sequence: ["Explain"], essential: ["Clarity"], flexible: [], closing: "Implication", applications: [{n: 1, reason: "The opening move focuses the reader on the practice."}]}, review},
  };
  const parsed = parseWriteSample(JSON.stringify(delivery));
  assert.ok(parsed);
  const accepted = acceptWriteSample(db, parsed, false, true);
  assert.equal(accepted.matched, true, studyWriteNote(db, opened.id!));
  db.close();
});

test("the back-fill script stays dry-run until --apply", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-v42-"));
  const file = path.join(dir, "acc.sqlite");
  const setup = openDatabase(file);
  ensureStudy(setup);
  const id = "8981f205-1111-4111-8111-111111111111";
  const sent = {writer_contract: {id: "acc.study.writer.v4.2"}, idea_type: "reflective",
    pattern_candidates: [{id: "post:3001", origin: "founder_winner", structure_type: "question_series", text: "Keep this move.", rank: 1}]};
  setup.prepare("INSERT INTO study_write_v3(request_id, sent) VALUES(?,?)").run(id, JSON.stringify(sent));
  setup.close();
  const run = (extra: string[]) => spawnSync(process.execPath, ["scripts/run.js", "tsx", "scripts/backfill-v42-brief.ts", "--db", file, ...extra], {encoding: "utf8"});
  const dry = run([]);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /8981f205/);
  assert.match(dry.stdout, /dry-run 1/);
  const unchanged = openDatabase(file);
  assert.equal(JSON.parse(String(unchanged.prepare("SELECT sent FROM study_write_v3 WHERE request_id=?").get(id)?.sent)).v42Brief, undefined);
  unchanged.close();
  const applied = run(["--apply"]);
  assert.equal(applied.status, 0, applied.stderr);
  const updated = openDatabase(file);
  const stored = JSON.parse(String(updated.prepare("SELECT sent FROM study_write_v3 WHERE request_id=?").get(id)?.sent));
  updated.close();
  assert.equal(stored.v42Brief.idea_type, "reflective");
  assert.equal(stored.pattern_candidates[0].id, "post:3001");
});

test("v4.2 guidance excerpts stay within 3000 bytes", () => {
  const db = tempDb();
  const ids = [STRATEGY_PAGE_ID, CONTENT_MAP_PAGE_ID, VOICE_PAGE_ID, WRITING_PAGE_ID];
  saveAllowlist(db, ids.join("\n"));
  const body = Array.from({length: 40}, (_, index) => `## Section ${index}\nPractice note ${index} about attention and trust. `.repeat(8)).join("\n\n");
  const put = db.prepare("INSERT INTO knowledge_pages(notion_id,title,kind,body,synced_at) VALUES(?,?,'note',?,'2026-01-01')");
  for (const [index, id] of ids.entries()) put.run(id, "Large document " + index, body);
  const guidance = loadMasterStudyGuidance(db, "short_post", "attention trust", 3_000);
  assert.deepEqual(guidance.unavailable, []);
  for (const slot of [guidance.brand_strategy, guidance.content_strategy, guidance.founder_voice, guidance.writing_system]) {
    assert.ok(slot);
    assert.ok(Buffer.byteLength(slot.text) <= 3_000);
  }
  db.close();
});
