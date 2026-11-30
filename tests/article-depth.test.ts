import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { tempDb } from "./helpers";
import { LIMITS } from "../lib/article-contract";
import { buildArticleBrief, dispatchArticle } from "../lib/article-jobs";
import {
  METHOD_REFERENCE_BYTES,
  gapPlaceholders,
  interviewProgress,
  methodLine,
  outlineMoves,
  withAnswer,
  withSkip,
} from "../lib/article-reading";
import { VOICE_PAGE_ID, WRITING_PAGE_ID } from "../lib/seed";
import { setSetting } from "../lib/sql";
import { istDate, shiftDay } from "../lib/ist";
import {
  addArticleQuestions,
  addArticleVersion,
  articleView,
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
  page(WRITING_PAGE_ID, "ACC — Dan Koe Writing Intelligence & Methods", "note", [
    "# Method selection",
    "Choose APAG when the reader needs a process.",
    "Choose BPAS when a belief should change.",
    "Choose Pyramid when the argument stacks.",
    "Choose essay inquiry when the question is the piece.",
    "Choose problem-context-process when the reader is stuck.",
    "Choose plain when the note should stay direct.",
    "Extra method note. ".repeat(250),
    "",
    "# Hook Point",
    "Do not treat this craft note as evidence.",
  ].join("\n"));
  page(VOICE_PAGE_ID, "ACC — Founder X Writing Voice", "voice", [
    "# Short posts",
    "Keep a short post to one point.",
    "",
    "# Long-form",
    "A long-form piece uses full paragraphs and one argument. It does not sort the interview into categories.",
  ].join("\n"));
  return db;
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

test("synthesis and draft briefs use every answer, keep craft out of knowledge, and stay under 70KB", () => {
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
  assert.equal(JSON.stringify(synthesis).includes("Do not treat this craft note"), false);
  const reference = synthesis.method_reference as { writing_methods: string; voice_long_form: string };
  assert.match(reference.writing_methods, /Choose APAG/);
  assert.match(reference.voice_long_form, /full paragraphs/);
  assert.ok(Buffer.byteLength(reference.writing_methods) + Buffer.byteLength(reference.voice_long_form) <= METHOD_REFERENCE_BYTES);
  const trims = synthesis.trims as { section: string; kept: number; dropped: number }[];
  assert.ok(trims.some((item) => item.section === "method_reference" && item.dropped > 0));
  assert.equal(synthesis.reader_transformation, "State what the reader will understand or do differently after this piece. The article has to make that change. A categorised summary of the interview is not the article.");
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
