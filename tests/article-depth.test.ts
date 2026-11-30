import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { tempDb } from "./helpers";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HARD_BRIEF_BYTES, LIMITS } from "../lib/article-contract";
import { BRIEF_HARD_STOP, buildArticleBrief, dispatchArticle } from "../lib/article-jobs";
import {
  METHOD_REFERENCE_BYTES,
  VOICE_REFERENCE_BYTES,
  gapPlaceholders,
  interviewProgress,
  methodLine,
  numberedSections,
  outlineMoves,
  withAnswer,
  withSkip,
  writingMethodsText,
} from "../lib/article-reading";
import { VOICE_PAGE_ID, WRITING_PAGE_ID } from "../lib/seed";
import { setSetting } from "../lib/sql";
import { istDate, shiftDay } from "../lib/ist";
import {
  addArticleQuestions,
  addArticleVersion,
  articleView,
  claimArticleRequest,
  articlesReadyToWrite,
  createArticleProject,
  markArticleDeveloping,
  markArticleReady,
  morningArticle,
  openArticles,
  saveArticleAnswer,
  searchArticles,
  setArticleIntended,
  setArticleTopic,
  storeSynthesis,
  turnsOf,
} from "../lib/article-store";
import type { ArticleTurnView, ArticleView } from "../lib/article-status";
import { ArticleHistoryList } from "../components/article-history";
import { ArticlePrepPanel } from "../components/article-prep";
import { ArticleWritePanel } from "../components/article-write";

const EVIDENCE = "11111111-1111-4111-8111-111111111111";
const LIGHT = "33333333-3333-4333-8333-333333333333";
const QUIET = "66666666-6666-4666-8666-666666666666";
const LONG = "77777777-7777-4777-8777-777777777777";
const HOOK = "44444444-4444-4444-8444-444444444444";
const ALGO = "55555555-5555-4555-8555-555555555555";
const SHAPES = "88888888-8888-4888-8888-888888888888";
const QUIET_ID = `notion:${QUIET}`;
const LIGHT_ID = `notion:${LIGHT}`;

function node(id: string, title: string, role: string, root: string) {
  return { id, database: false, role, root, parent: root === id ? "" : root, title, url: "https://www.notion.so/" + id.replaceAll("-", ""), edited: "2026-11-01", children: [] as { id: string; database: boolean }[] };
}

function syncedDesk() {
  const db = tempDb();
  const graph: Record<string, ReturnType<typeof node>> = {};
  const add = (id: string, title: string, role: string, root: string) => { graph[id] = node(id, title, role, root); };
  add(EVIDENCE, "Weekly review note", "external knowledge", EVIDENCE);
  add(LIGHT, "Lighthouse checklist note", "external knowledge", EVIDENCE);
  add(QUIET, "Catalog tabs", "external knowledge", EVIDENCE);
  add(LONG, "Weekly review archive", "external knowledge", EVIDENCE);
  add(VOICE_PAGE_ID, "ACC — Founder X Writing Voice", "writing guidance", VOICE_PAGE_ID);
  add(WRITING_PAGE_ID, "ACC — Dan Koe Writing Intelligence & Methods", "writing guidance", WRITING_PAGE_ID);
  add(HOOK, "Hook Point", "writing guidance", WRITING_PAGE_ID);
  add(ALGO, "X-algorithm", "writing guidance", WRITING_PAGE_ID);
  add(SHAPES, "Sentence shapes", "writing guidance", WRITING_PAGE_ID);
  graph[EVIDENCE].children = [LIGHT, QUIET, LONG].map((id) => ({ id, database: false }));
  graph[WRITING_PAGE_ID].children = [HOOK, ALGO, SHAPES].map((id) => ({ id, database: false }));
  setSetting(db, "notion_allowlist", [EVIDENCE, VOICE_PAGE_ID, WRITING_PAGE_ID].join("\n"));
  setSetting(db, "notion_sync_graph_v1", JSON.stringify(graph));
  const insert = db.prepare("INSERT INTO knowledge_pages (notion_id, title, url, kind, body, synced_at) VALUES (?,?,?,?,?,?)");
  const page = (id: string, title: string, kind: string, body: string) => insert.run(id, title, "https://www.notion.so/" + id.replaceAll("-", ""), kind, body, "2026-11-01T00:00:00.000Z");
  page(EVIDENCE, "Weekly review note", "note", "A weekly review can stay under ten minutes when a fictional launch uses three lines.");
  page(LIGHT, "Lighthouse checklist note", "note", "The lighthouse checklist is one page and it names the next action.");
  page(QUIET, "Catalog tabs", "note", "Catalog of spare index tabs.");
  page(LONG, "Weekly review archive", "note", `weekly review ${"detail ".repeat(900)}`);
  page(HOOK, "Hook Point", "note", "Hook Point weekly review ".repeat(80));
  page(ALGO, "X-algorithm", "note", "X-algorithm weekly review ".repeat(80));
  page(SHAPES, "Sentence shapes", "note", "Sentence shapes for a weekly review. ".repeat(40));
  page(WRITING_PAGE_ID, "ACC — Dan Koe Writing Intelligence & Methods (ACTIVE · Nov 6, 2026)", "note", methodsBody());
  page(VOICE_PAGE_ID, "ACC — Founder X Writing Voice: Published Post & Edit Evidence — 6 Nov 2026", "voice", voiceBody());
  return db;
}

function methodsBody() {
  const pyramid = "Pyramid is for a stacked argument that the reader can climb one claim at a time and still see the point at the top of the stack without a slogan.";
  const bpas = "BPAS is for a belief that should change when the reader can name the old belief and the mechanism that makes it expensive to keep.";
  const apag = "APAG is for a full argument with a point, a reason, a proof and an action the reader can try on the same fictional morning.";
  return [
    "1. Scope of this writing desk",
    "This section names what the page covers. It is not a method rule.",
    "",
    "2. Hard limits",
    "No Dan impersonation.",
    "Do not manufacture a story to fill a template.",
    "Other guidance in this section stays secondary.",
    "",
    "3. APAG — a numbered method section",
    "The section title starts with a number, not the method name.",
    "",
    "4. Framework table",
    pyramid,
    bpas,
    apag,
    "Framework selection [A]: open question -> essay inquiry; practical -> problem/context/process; argument -> Pyramid or full APAG; explanation -> BPAS; author may write plainly.",
    "",
    "5. Examples that are not the decision rule",
    "Extra method note. ".repeat(400),
    "",
    "10. Draft steps",
    "Step 1 — Read the answers.",
    "Step 3 — Select ONE helpful method, or none: Use one method only when it helps the reader. If none helps, write plainly.",
    "",
    "12. Handbooks",
    "The primary strategy handbook is ACC_Master_Content_Strategy_and_Writing_System_Oct_27_2026.md.",
    "",
    "13. Maintenance and review",
    "Review this page when the method names change.",
    "",
    "November 7, 2026 — correction",
    "A dated correction block stays behind the decision rules.",
  ].join("\n");
}

function voiceBody() {
  return [
    "1. Published evidence",
    "A short post stays plain.",
    "",
    "2. Patterns",
    "- One-line posts stay literal.",
    "- Spoken-raw long form: full paragraphs, one argument, and a concrete detail from notes the founder actually recorded.",
    "- Long-post pattern: the piece does not sort the interview into categories.",
    "",
    "8. Voice-learning evidence and boundaries",
    "Boundaries: do not invent a metric. Long-form pieces keep the recorded wording.",
  ].join("\n");
}

function answerProject(db: ReturnType<typeof syncedDesk>) {
  const id = createArticleProject(db);
  setArticleTopic(db, id, "A short weekly review beats a perfect plan", "People stall when the review needs an hour.");
  const questions = [
    "What did the fictional launch change?",
    "What stays on Monday?",
    "What did you stop adding?",
    "What can a reader copy?",
    "What is still unfinished?",
    "Where does the time of day matter?",
  ];
  addArticleQuestions(db, id, questions, "");
  const asked = turnsOf(db, id).filter((turn) => turn.sourceType === "ai_question");
  const answers = [
    "The lighthouse checklist kept the fictional launch to three lines.",
    "Monday stays a single next action.",
    "I stopped adding a fourth line to the review.",
    "A reader can copy the three lines onto a card.",
    "The unfinished part is naming the reader change.",
    "The last answer is only about the time of day.",
  ];
  asked.forEach((question, index) => saveArticleAnswer(db, id, question.id, answers[index], ""));
  return id;
}

test("synthesis and draft briefs use every answer, keep craft out of knowledge, and stay under 70KB", (t) => {
  const db = syncedDesk();
  const prior = createArticleProject(db);
  setArticleTopic(db, prior, "An earlier fictional review", "");
  db.prepare("UPDATE article_projects SET status='posted', knowledge_json=? WHERE id=?").run(JSON.stringify({
    full_text: "Earlier piece.",
    central_argument: { text: "A published piece already said three lines are enough.", source: "founder_approved" },
    key_insights: [], personal_experiences: [], supporting_sources: [],
    reader_problem: { text: "", source: "ai_proposed" }, practical_implications: [],
  }), prior);
  const id = answerProject(db);
  const synthesis = buildArticleBrief(db, id, "article_synthesis", "00000000-0000-4000-8000-000000000901", 0);
  assert.ok(synthesis);
  const synthesisBytes = Buffer.byteLength(JSON.stringify(synthesis));
  assert.ok(synthesisBytes < 70_000, `synthetic synthesis brief is ${synthesisBytes} bytes`);
  assert.equal(LIMITS.knowledgeLarge, 20);
  assert.equal(LIMITS.excerptLarge, 1800);
  const knowledge = synthesis.knowledge as { id: string; label: string; text: string }[];
  assert.ok(knowledge.length <= 20);
  assert.ok(knowledge.every((item) => item.text.length <= 1800));
  assert.ok(knowledge.some((item) => item.id === LIGHT_ID));
  assert.equal(knowledge.some((item) => item.id === QUIET_ID), false);
  assert.equal(JSON.stringify(synthesis).includes("Hook Point"), false);
  assert.equal(JSON.stringify(synthesis).includes("X-algorithm"), false);
  assert.equal(JSON.stringify(synthesis).includes("Sentence shapes"), false);
  const reference = synthesis.method_reference as { writing_methods: string; voice_long_form: string; warnings: string[] };
  const methodsBytes = Buffer.byteLength(reference.writing_methods);
  const voiceBytes = Buffer.byteLength(reference.voice_long_form);
  assert.ok(methodsBytes > 0, `writing_methods ${methodsBytes} bytes`);
  assert.ok(voiceBytes > 0, `voice_long_form ${voiceBytes} bytes`);
  assert.match(reference.writing_methods, /Framework selection \[A\]:/);
  assert.match(reference.writing_methods, /Step 3 — Select ONE helpful method, or none:/);
  assert.match(reference.writing_methods, /No Dan impersonation/);
  assert.match(reference.writing_methods, /Do not manufacture a story/);
  assert.match(reference.writing_methods, /^Pyramid /m);
  assert.ok(reference.writing_methods.indexOf("Framework selection [A]:") < reference.writing_methods.indexOf("Extra method note"));
  assert.match(reference.voice_long_form, /Spoken-raw long form:/);
  assert.match(reference.voice_long_form, /Long-post pattern:/);
  assert.match(reference.voice_long_form, /Voice-learning evidence and boundaries/);
  assert.ok(methodsBytes <= METHOD_REFERENCE_BYTES);
  assert.ok(voiceBytes <= VOICE_REFERENCE_BYTES);
  t.diagnostic(`writing_methods ${methodsBytes} bytes; voice_long_form ${voiceBytes} bytes`);
  const trims = synthesis.trims as { section: string; kept: number; dropped: number }[];
  assert.ok(trims.some((item) => item.section === "method_reference" && item.dropped > 0));
  assert.equal(synthesis.content_strategy, null);
  assert.ok((synthesis.load_warnings as string[]).some((item) => item.startsWith("Master Content Strategy not loaded")));
  const development = synthesis.development_instructions as { advance_prior: string; contradiction: string; reader_transformation: string };
  assert.match(development.advance_prior, /by id only/);
  assert.match(development.contradiction, /contradiction or objection/);
  assert.match(development.reader_transformation, /before-belief -> after-understanding -> action/);
  assert.match(String(synthesis.reader_transformation), /before-belief -> after-understanding -> action/);
  const continuity = synthesis.narrative_continuity as { prior_articles: { id: number; central_argument: string }[]; explored_arguments: string[] };
  assert.equal(continuity.prior_articles[0].id, prior);
  assert.match(continuity.prior_articles[0].central_argument, /three lines are enough/);
  assert.ok(continuity.explored_arguments.length > 0);
  assert.equal("synthesis_context" in synthesis, false);
  const reserved = buildArticleBrief(db, id, "article_synthesis", "00000000-0000-4000-8000-000000000901", 0, {}, { reserveOnly: true });
  assert.ok(reserved);
  assert.deepEqual(synthesis.knowledge, reserved.knowledge);
  assert.deepEqual(synthesis.published, reserved.published);

  storeSynthesis(db, id, "00000000-0000-4000-8000-000000000902", {
    central_argument: "Three lines are enough. Method: APAG because the reader needs a process.",
    title_options: ["Three lines", "Stop at three"],
    reader_problem: "The review grows until the week is gone.",
    outline: ["Name the week [established]", "[personal] The Monday line", "Stop (hypothesis)"],
    emerging_arguments: ["Length stalls the review.", "[resource] A one-page checklist can be reused later."],
    personal_examples: ["A fictional launch kept three lines."],
    unresolved_questions: ["What does the reader do on Monday?"],
    gaps: ["No count of the short review yet."],
    knowledge_used: [QUIET_ID],
  });
  const draft = buildArticleBrief(db, id, "article_draft", "00000000-0000-4000-8000-000000000903", 0);
  assert.ok(draft);
  const draftBytes = Buffer.byteLength(JSON.stringify(draft));
  assert.ok(draftBytes < 70_000, `synthetic draft brief is ${draftBytes} bytes`);
  const draftKnowledge = draft.knowledge as { id: string }[];
  assert.equal(draftKnowledge[0].id, QUIET_ID);
  const context = draft.synthesis_context as {
    central_argument: string; outline: string[]; emerging_arguments: string[]; unresolved_questions: string[];
    knowledge_used: string[]; gaps: string[]; for_vb_only: string;
  };
  assert.match(context.central_argument, /Method: APAG/);
  assert.deepEqual(context.knowledge_used, [QUIET_ID]);
  assert.ok(context.unresolved_questions.length > 0);
  assert.match(context.for_vb_only, /for VB only/);
  assert.match(context.for_vb_only, /not draft material/);
  assert.ok(context.gaps.length > 0);
  const stored = db.prepare("SELECT synthesis_json, resource_insights FROM article_projects WHERE id=?").get(id) as { synthesis_json: string; resource_insights: string };
  assert.match(stored.synthesis_json, /\[resource\]/);
  assert.match(stored.resource_insights, /\[resource\] A one-page checklist/);
});

test("a pre-change article record loads and renders without being rewritten", () => {
  const db = tempDb();
  const stamp = "2026-11-01T00:00:00.000Z";
  const synthesis = JSON.stringify({
    central_argument: "A kept argument. Method: BPAS because a belief should change.",
    title_options: ["Kept title", "Other title"],
    reader_problem: "The week disappears.",
    outline: ["Name the week [established]", "Keep the line [hypothesis]"],
    emerging_arguments: ["[resource] A reusable fictional checklist."],
    personal_examples: ["A fictional launch."],
    unresolved_questions: ["What happens on Monday?"],
    gaps: ["No count yet."],
    knowledge_used: [],
  });
  const decisions = JSON.stringify([
    { key: "central_argument", state: "proposed", proposed: "A kept argument. Method: BPAS because a belief should change.", founder: "", challenge: "" },
    { key: "outline", state: "proposed", proposed: "Name the week [established]\nKeep the line [hypothesis]", founder: "", challenge: "" },
    { key: "reader_problem", state: "proposed", proposed: "The week disappears.", founder: "", challenge: "" },
  ]);
  const body = "The saved draft keeps [gap: the fictional count] in the sentence.";
  const id = Number(db.prepare(`INSERT INTO article_projects(topic,topic_why,status,preparation_date,intended_date,synthesis_json,decisions_json,created_at,updated_at)
    VALUES('A kept weekly review','','developing','2026-11-01','2026-11-02',?,? ,?,?)`).run(synthesis, decisions, stamp, stamp).lastInsertRowid);
  db.prepare("INSERT INTO article_turns(project_id,position,source_type,text,created_at,updated_at) VALUES(?,1,'founder_answer',?,?,?)")
    .run(id, "  The kept answer stays exact.  ", stamp, stamp);
  db.prepare("INSERT INTO article_versions(project_id,source_type,title,body,created_at) VALUES(?, 'ai_draft', 'Kept title', ?, ?)")
    .run(id, body, stamp);
  db.prepare("UPDATE article_projects SET current_version_id=? WHERE id=?").run(1, id);
  const before = db.prepare("SELECT topic, status, synthesis_json, decisions_json, knowledge_json, resource_insights, current_version_id FROM article_projects WHERE id=?").get(id);
  const versionBefore = db.prepare("SELECT body, meta_json FROM article_versions WHERE project_id=?").get(id);
  const view = articleView(db, id);
  const after = db.prepare("SELECT topic, status, synthesis_json, decisions_json, knowledge_json, resource_insights, current_version_id FROM article_projects WHERE id=?").get(id);
  const versionAfter = db.prepare("SELECT body, meta_json FROM article_versions WHERE project_id=?").get(id);
  assert.deepEqual(after, before);
  assert.deepEqual(versionAfter, versionBefore);
  assert.ok(view);
  assert.equal(view.topic, "A kept weekly review");
  assert.equal(view.status, "developing");
  assert.equal(view.versions[0].body, body);
  assert.equal(view.turns[0].text, "  The kept answer stays exact.  ");
  assert.equal(view.method?.name, "BPAS");
  assert.deepEqual(view.outlineMoves.map((move) => move.tag), ["established", "hypothesis"]);
  assert.deepEqual(view.resources, ["[resource] A reusable fictional checklist."]);
  assert.deepEqual(view.gapWarnings, ["[gap: the fictional count]"]);
  assert.equal(db.prepare("SELECT resource_insights FROM article_projects WHERE id=?").get(id)?.resource_insights, "[]");
  const found = searchArticles(db, "kept weekly");
  assert.equal(found.total, 1);
  assert.equal(found.items[0].topic, "A kept weekly review");
  const history = renderToStaticMarkup(createElement(ArticleHistoryList, { query: "kept weekly", total: found.total, items: found.items }));
  assert.match(history, /A kept weekly review/);
  assert.match(history, /Open the draft/);
  const html = renderToStaticMarkup(createElement(ArticleWritePanel, { view }));
  assert.match(html, /data-method="BPAS"/);
  assert.match(html, /data-outline-tag="established"/);
  assert.match(html, /data-outline-tag="hypothesis"/);
  assert.match(html, /Future resources/);
  assert.match(html, /A reusable fictional checklist/);
  assert.match(html, /data-gap-warning="true"/);
  assert.match(html, /\[gap: the fictional count\]/);
  assert.equal(gapPlaceholders("No [GAP: hidden] here.").length, 0);
});

test("storing a draft flags a gap placeholder and keeps the text", () => {
  const db = tempDb();
  const id = createArticleProject(db);
  setArticleTopic(db, id, "A short weekly review", "");
  const body = "Leave [gap: the fictional count] where it is.";
  const versionId = addArticleVersion(db, id, "ai_draft", "req-gap", "Three lines", body);
  const row = db.prepare("SELECT body, meta_json FROM article_versions WHERE id=?").get(versionId) as { body: string; meta_json: string };
  assert.equal(row.body, body);
  assert.match(row.meta_json, /gap_warnings/);
  assert.match(row.meta_json, /\[gap: the fictional count\]/);
  const view = articleView(db, id);
  assert.deepEqual(view?.gapWarnings, ["[gap: the fictional count]"]);
});

test("preparation progress updates from the saved answer without a reload", () => {
  const empty = (id: number, text = ""): ArticleTurnView => ({ id, sourceType: id % 2 ? "ai_question" : "founder_answer", text, skipped: false });
  const turns = [empty(1), empty(2), empty(3), empty(4), empty(5), empty(6), empty(7), empty(8), empty(9), empty(10)];
  const answers = ["One fictional line.", "Two fictional lines.", "Three fictional lines.", "Four fictional lines."];
  let current = turns;
  answers.forEach((text, index) => { current = withAnswer(current, index * 2 + 1, text); });
  const four = interviewProgress(current, 0, "preparing", false);
  assert.equal(four.answered, 4);
  assert.equal(four.showAsk, false);
  assert.equal(four.showBatch, false);
  const five = interviewProgress(withAnswer(current, 9, "Five fictional lines."), 0, "preparing", false);
  assert.equal(five.answered, 5);
  assert.equal(five.showAsk, true);
  assert.equal(five.showBatch, true);
  assert.equal(five.askLabel, "Ask 5 more questions");
  const skipped = interviewProgress(withSkip(current, 9), 0, "preparing", false);
  assert.equal(skipped.answered, 4);
  assert.equal(skipped.showAsk, true);
  assert.equal(skipped.showBatch, false);
  const view = {
    id: 1, topic: "A short weekly review", topicWhy: "", status: "preparing", preparationDate: "2026-11-01", intendedDate: "2026-11-02",
    instructions: "", notes: "", answered: 0, checkpoint: 0, showBatch: false, writerNote: "", turns: current, suggestions: [], pending: null,
    pieces: [], versions: [], currentVersionId: 0, approvedVersionId: 0, support: null, sendStatus: "", sendUrl: "", educationId: 0, feedback: "",
    proposedInsights: [], sourcePost: null, synthesisReady: false, method: null, outlineMoves: [], resources: [], gapWarnings: [], jobProgress: null,
  } satisfies ArticleView;
  const early = renderToStaticMarkup(createElement(ArticlePrepPanel, {
    view: { ...view, turns: current }, resumes: [], turns: current, onAnswer: () => undefined, onSkip: () => undefined,
  }));
  assert.match(early, /data-answered="4"/);
  assert.equal(early.includes("Ask 5 more questions"), false);
  const saved = withAnswer(current, 9, "Five fictional lines.");
  const later = renderToStaticMarkup(createElement(ArticlePrepPanel, {
    view, resumes: [], turns: saved, onAnswer: () => undefined, onSkip: () => undefined,
  }));
  assert.match(later, /data-answered="5"/);
  assert.match(later, /Ask 5 more questions/);
  assert.match(later, /Five answers are in/);
  const afterSkip = renderToStaticMarkup(createElement(ArticlePrepPanel, {
    view, resumes: [], turns: withSkip(current, 9), onAnswer: () => undefined, onSkip: () => undefined,
  }));
  assert.match(afterSkip, /data-answered="4"/);
  assert.match(afterSkip, /Ask 5 more questions/);
  assert.equal(afterSkip.includes("Five answers are in"), false);
});

test("generation progress sits with the button that was clicked", () => {
  const db = tempDb();
  const id = createArticleProject(db);
  setArticleTopic(db, id, "A short weekly review", "");
  addArticleQuestions(db, id, ["What stays fictional?"], "");
  const question = turnsOf(db, id).find((turn) => turn.sourceType === "ai_question")!;
  saveArticleAnswer(db, id, question.id, "The fictional line stays.", "");
  addArticleVersion(db, id, "ai_draft", "", "Three lines", "A fictional draft stays put.");
  const stamp = "2026-11-01T00:00:00.000Z";
  const insert = db.prepare("INSERT INTO article_requests(request_id,project_id,purpose,status,count_requested,created_at,updated_at,error_detail) VALUES(?,?,?,?,?,?,?,?)");
  function show(status: string, purpose: "interview_questions" | "article_synthesis" | "article_draft" | "article_revision" | "supporting_content") {
    db.prepare("DELETE FROM article_requests").run();
    insert.run(`req-${status}-${purpose}`, id, purpose, status, 5, stamp, stamp, "");
    return articleView(db, id)!;
  }
  const ack = renderToStaticMarkup(createElement(ArticlePrepPanel, {
    view: show("awaiting_acknowledgement", "interview_questions"), resumes: [], turns: articleView(db, id)!.turns, onAnswer: () => undefined, onSkip: () => undefined,
  }));
  const ackBlock = ack.split('data-generation-for="interview_questions"')[1];
  assert.match(ackBlock, /data-generation="interview_questions"/);
  assert.match(ackBlock, /No acknowledgement came back/);
  const waiting = renderToStaticMarkup(createElement(ArticlePrepPanel, {
    view: show("awaiting_response", "article_synthesis"), resumes: [], turns: articleView(db, id)!.turns, onAnswer: () => undefined, onSkip: () => undefined,
  }));
  const synth = waiting.split('data-generation-for="article_synthesis"')[1];
  assert.match(synth, /data-generation="article_synthesis"/);
  assert.match(synth, /Awaiting response/);
  const timedView = show("timed_out", "interview_questions");
  assert.equal(timedView.pending, null);
  const timed = renderToStaticMarkup(createElement(ArticlePrepPanel, {
    view: timedView, resumes: [], turns: timedView.turns, onAnswer: () => undefined, onSkip: () => undefined,
  }));
  const timedBlock = timed.split('data-generation-for="interview_questions"')[1];
  assert.match(timedBlock, /Timed out/);
  assert.match(timed, /Ask 5 more questions/);
  const draft = renderToStaticMarkup(createElement(ArticleWritePanel, { view: show("awaiting_response", "article_draft") }));
  assert.match(draft.split('data-generation-for="article_draft"')[1], /Awaiting response/);
  const revision = renderToStaticMarkup(createElement(ArticleWritePanel, { view: show("timed_out", "article_revision") }));
  assert.match(revision.split('data-generation-for="article_revision"')[1], /Timed out/);
  const supportView = show("awaiting_acknowledgement", "supporting_content");
  db.prepare("UPDATE article_projects SET status='approved', approved_version_id=current_version_id WHERE id=?").run(id);
  const supported = articleView(db, id)!;
  supported.jobProgress = supportView.jobProgress;
  supported.pending = supportView.pending;
  const support = renderToStaticMarkup(createElement(ArticleWritePanel, { view: supported }));
  assert.match(support.split('data-generation-for="supporting_content"')[1], /No acknowledgement came back/);
});

test("a finished preparation can be written before its intended date", async () => {
  const db = syncedDesk();
  const id = answerProject(db);
  const tomorrow = shiftDay(istDate(), 1);
  assert.equal(setArticleIntended(db, id, tomorrow), true);
  assert.equal(markArticleReady(db, id), true);
  storeSynthesis(db, id, "00000000-0000-4000-8000-000000000904", {
    central_argument: "Three lines are enough. Method: plain because the note should stay direct.",
    title_options: ["Three lines", "Stop"],
    reader_problem: "The review grows.",
    outline: ["Name the week", "Stop"],
    emerging_arguments: ["Length stalls the review."],
    personal_examples: ["A fictional launch."],
    unresolved_questions: [],
    gaps: [],
    knowledge_used: [],
  });
  const view = articleView(db, id)!;
  assert.equal(view.synthesisReady, true);
  assert.equal(view.intendedDate, tomorrow);
  assert.equal(morningArticle(db, istDate()), null);
  const ready = articlesReadyToWrite(openArticles(db));
  assert.equal(ready.some((item) => item.id === id), true);
  const html = renderToStaticMarkup(createElement(ArticlePrepPanel, {
    view, resumes: [], turns: view.turns, onAnswer: () => undefined, onSkip: () => undefined,
  }));
  assert.match(html, /data-preparation="ready"/);
  assert.match(html, /Ready to write/);
  assert.match(html, /Continue writing now/);
  assert.match(html, /interview and the synthesis are complete/);
  const write = renderToStaticMarkup(createElement(ArticleWritePanel, { view }));
  assert.match(write, /Generate a draft/);
  assert.match(write, /data-method="plain"/);
  const blocked = await dispatchArticle(db, {}, fetch, { projectId: id, purpose: "article_draft" });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.match(blocked.message, /not switched on/);
    assert.doesNotMatch(blocked.message, /date|tomorrow|morning/i);
  }
  assert.ok(buildArticleBrief(db, id, "article_draft", "00000000-0000-4000-8000-000000000905", 0));
  markArticleDeveloping(db, id);
  assert.equal(articleView(db, id)?.status, "developing");
});

test("plain numbered sections and markdown headings both yield the decision rules", () => {
  const plain = methodsBody();
  assert.ok(numberedSections(plain).some((section) => section.number === 4 && section.text.includes("Pyramid is for")));
  assert.ok(numberedSections(plain).some((section) => section.title.startsWith("November 7, 2026")));
  const markdown = plain.replace(/^4\. Framework table/m, "## 4. Framework table").replace(/^10\. Draft steps/m, "## 10. Draft steps");
  const packed = writingMethodsText(markdown);
  assert.match(packed.text, /Framework selection \[A\]:/);
  assert.match(packed.text, /Step 3 — Select ONE helpful method, or none:/);
  assert.match(packed.text, /No Dan impersonation/);
});

test("protected sections stay in a large brief and a hard stop sends nothing", async () => {
  const db = syncedDesk();
  for (let index = 0; index < 6; index += 1) {
    const prior = createArticleProject(db);
    setArticleTopic(db, prior, `Earlier fictional argument ${index}`, "");
    db.prepare("UPDATE article_projects SET status='posted', knowledge_json=?, updated_at=? WHERE id=?").run(JSON.stringify({
      full_text: "Earlier piece.",
      central_argument: { text: `Central ${index} stays specific.`, source: "founder_approved" },
      key_insights: [], personal_experiences: [], supporting_sources: [],
      reader_problem: { text: "", source: "ai_proposed" }, practical_implications: [],
    }), `2026-11-${String(index + 1).padStart(2, "0")}T00:00:00.000Z`, prior);
  }
  const id = answerProject(db);
  const last = turnsOf(db, id).filter((turn) => turn.sourceType === "founder_answer").at(-1)!;
  db.prepare("UPDATE article_turns SET text=? WHERE id=?").run(`${last.text}\n${"weekly review detail ".repeat(7400)}`, last.id);
  const large = buildArticleBrief(db, id, "article_synthesis", "00000000-0000-4000-8000-000000000951", 0);
  assert.ok(large);
  const largeBytes = Buffer.byteLength(JSON.stringify(large));
  assert.ok(largeBytes > 150_000 && largeBytes < HARD_BRIEF_BYTES, `large brief ${largeBytes}`);
  const prior = (large.narrative_continuity as { prior_articles: { central_argument: string }[] }).prior_articles;
  assert.equal(prior.length, 3);
  assert.match(prior.map((item) => item.central_argument).join(" "), /Central 5/);
  assert.match((large.method_reference as { writing_methods: string; voice_long_form: string }).writing_methods, /Framework selection \[A\]:/);
  assert.match((large.method_reference as { voice_long_form: string }).voice_long_form, /Spoken-raw long form:/);
  assert.match(String(large.reader_transformation), /before-belief/);
  assert.equal(large.content_strategy, null);
  const over = createArticleProject(db);
  setArticleTopic(db, over, "A short weekly review", "");
  addArticleQuestions(db, over, ["What is fictional?"], "");
  const question = turnsOf(db, over).find((turn) => turn.sourceType === "ai_question")!;
  const huge = `review ${"detail ".repeat(30000)}`;
  saveArticleAnswer(db, over, question.id, huge, "");
  assert.equal(buildArticleBrief(db, over, "article_synthesis", "00000000-0000-4000-8000-000000000952", 0), null);
  let calls = 0;
  const sent = await dispatchArticle(db, {
    ARTICLE_WORKFLOW: "1", ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook", ACC_ROUTINE_WEBHOOK_KEY: "fixture-key", ACC_NOTION_TOKEN: "fixture-notion",
  }, async () => { calls += 1; return new Response("not sent"); }, { projectId: over, purpose: "article_synthesis" });
  assert.equal(calls, 0);
  assert.equal(sent.ok, false);
  if (!sent.ok) assert.equal(sent.message, BRIEF_HARD_STOP);
  assert.equal(turnsOf(db, over).find((turn) => turn.sourceType === "founder_answer")?.text, huge);
});

test("a local strategy file and synced strategy pages fill the protected slots", () => {
  const db = syncedDesk();
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acc-strategy-")), "master-content-strategy.md");
  fs.writeFileSync(file, "1. Reader strategy\nA fictional reader wants one next action.\n\n2. Spare notes\nThis section is secondary.\n");
  setSetting(db, "content_strategy_path", file);
  const brain = "4118dd86-df1b-81f3-b12e-eacde5edf563";
  const map = "4168dd86-df1b-8184-bc4e-f71e6dec8412";
  const graph = JSON.parse(db.prepare("SELECT value FROM settings WHERE key='notion_sync_graph_v1'").get()?.value as string);
  for (const [id, title] of [[brain, "Strategy Brain"], [map, "Content Map v2 (ADOPTED)"]] as const) {
    graph[id] = { id, database: false, role: "external knowledge", root: id, parent: "", title, url: "https://www.notion.so/" + id.replaceAll("-", ""), edited: "2026-11-01", children: [] };
  }
  setSetting(db, "notion_sync_graph_v1", JSON.stringify(graph));
  setSetting(db, "notion_allowlist", [EVIDENCE, VOICE_PAGE_ID, WRITING_PAGE_ID, brain, map].join("\n"));
  db.prepare("INSERT INTO knowledge_pages (notion_id, title, url, kind, body, synced_at) VALUES (?,?,?,?,?,?)").run(
    "4118dd86-df1b-81f3-b12e-eacde5edf563", "Strategy Brain", "https://www.notion.so/4118dd86df1b81f3b12eeacde5edf563", "note",
    "1. Strategy brain fixture\nA fictional desk keeps one audience and does not invent a result.", "2026-11-01T00:00:00.000Z");
  db.prepare("INSERT INTO knowledge_pages (notion_id, title, url, kind, body, synced_at) VALUES (?,?,?,?,?,?)").run(
    "4168dd86-df1b-8184-bc4e-f71e6dec8412", "Content Map v2 (ADOPTED)", "https://www.notion.so/4168dd86df1b8184bc4ef71e6dec8412", "note",
    "1. Adopted map\nA fictional path runs from the interview to one article.", "2026-11-01T00:00:00.000Z");
  const id = answerProject(db);
  const brief = buildArticleBrief(db, id, "article_synthesis", "00000000-0000-4000-8000-000000000953", 0);
  assert.ok(brief);
  const strategy = brief.content_strategy as { source: string; text: string };
  assert.equal(strategy.source, "file");
  assert.match(strategy.text, /fictional reader wants one next action/);
  assert.equal((brief.load_warnings as string[]).some((item) => item.startsWith("Master Content Strategy not loaded")), false);
  const context = brief.strategy_context as { strategy_brain: string; content_map: string };
  assert.match(context.strategy_brain, /Strategy brain fixture/);
  assert.match(context.content_map, /Adopted map/);
});

test("regenerate builds a new version and leaves every earlier row intact", () => {
  const db = syncedDesk();
  const id = answerProject(db);
  const first = addArticleVersion(db, id, "ai_draft", "req-1", "One", "First fictional draft.");
  const second = addArticleVersion(db, id, "ai_draft", "req-2", "Two", "Second fictional draft.");
  addArticleVersion(db, id, "ai_draft", "req-3", "Two", "Revised fictional draft.", second, false);
  const turnsBefore = db.prepare("SELECT id, text, source_type FROM article_turns WHERE project_id=? ORDER BY id").all(id);
  const versionsBefore = db.prepare("SELECT id, body, source_type, parent_id FROM article_versions WHERE project_id=? ORDER BY id").all(id);
  assert.equal(versionsBefore.length, 3);
  const synthesis = buildArticleBrief(db, id, "article_synthesis", "00000000-0000-4000-8000-000000000954", 0);
  const draft = buildArticleBrief(db, id, "article_draft", "00000000-0000-4000-8000-000000000955", 0);
  assert.ok(synthesis && draft);
  storeSynthesis(db, id, "00000000-0000-4000-8000-000000000956", {
    central_argument: "A new synthesis leaves the old drafts in place.",
    title_options: ["New", "Also new"],
    reader_problem: "The old draft was a summary.",
    outline: ["Keep the old draft", "Add a new one"],
    emerging_arguments: [],
    personal_examples: [],
    unresolved_questions: [],
    gaps: [],
    knowledge_used: [],
  });
  addArticleVersion(db, id, "ai_draft", "req-4", "Three", "Third fictional draft.");
  const turnsAfter = db.prepare("SELECT id, text, source_type FROM article_turns WHERE project_id=? ORDER BY id").all(id);
  const versionsAfter = db.prepare("SELECT id, body, source_type, parent_id FROM article_versions WHERE project_id=? ORDER BY id").all(id);
  assert.deepEqual(turnsAfter, turnsBefore);
  for (const prior of versionsBefore) {
    assert.deepEqual(versionsAfter.find((row) => row.id === prior.id), prior);
  }
  assert.ok(versionsAfter.length > versionsBefore.length);
  assert.equal(versionsAfter.filter((row) => row.source_type === "ai_draft").length, 4);
  assert.equal(db.prepare("SELECT body FROM article_versions WHERE id=?").get(first)?.body, "First fictional draft.");
  const opened = claimArticleRequest(db, id, "article_synthesis", 0, "00000000-0000-4000-8000-000000000957");
  const again = claimArticleRequest(db, id, "article_draft", 0, "00000000-0000-4000-8000-000000000958");
  assert.equal(opened.fresh, true);
  assert.equal(again.fresh, false);
  assert.equal(again.request.requestId, opened.request.requestId);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM article_requests WHERE project_id=?").get(id)?.n, 1);
});

test("method, outline and resource markers parse without changing the contract strings", () => {
  assert.deepEqual(methodLine("Keep it short. Method: essay inquiry because the question is the piece."), { name: "essay inquiry", because: "the question is the piece" });
  assert.deepEqual(methodLine("Method: problem-context-process because the reader is stuck."), { name: "problem-context-process", because: "the reader is stuck" });
  assert.equal(methodLine("A kept argument with no method line."), null);
  assert.deepEqual(outlineMoves("Name the week [established]\n[personal] The Monday line\nStop (hypothesis)"), [
    { text: "Name the week", tag: "established" },
    { text: "The Monday line", tag: "personal" },
    { text: "Stop", tag: "hypothesis" },
  ]);
});
