import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import os from "node:os";
import path from "node:path";
import { openDatabase } from "../lib/db";
import { parseArticleDelivery } from "../lib/article-contract";
import { buildArticleBrief, buildProjectBrief, dispatchArticle } from "../lib/article-jobs";
import { retrieve, saveAllowlist } from "../lib/knowledge";
import { SEED_PAGES } from "../lib/seed";
import { PRIVATE_WRITE, WRITE_PARENT } from "../lib/notion-write";
import {
  activeEducation,
  articleKnowledge,
  confirmArticleKnowledge,
  createArticleProject,
  educationHistory,
  educationPrompt,
  postedEducationCount,
  mergeArticleKnowledge,
  recordArticleKnowledge,
  saveEducation,
  setArticleEducation,
  setArticleFeedback,
  setArticleTopic,
  approveArticle,
  addArticleVersion,
} from "../lib/article-store";

const env = {
  ARTICLE_WORKFLOW: "1",
  ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook",
  ACC_ROUTINE_WEBHOOK_KEY: "fixture-key",
  ACC_NOTION_TOKEN: "fixture-notion",
};

function database() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acc-edu-")), "acc.sqlite");
  return { file, db: openDatabase(file) };
}

test("an educational project can be edited, associated, and reopened", () => {
  const { db, file } = database();
  const first = saveEducation(db, 0, { title: "Short reviews", reader: "Someone who rewrites the plan", readerProblem: "The review takes the week.", transformation: "They stop at three lines.", asset: "a one-page sheet", areas: "weekly reviews", gaps: "What happens on Monday\nHow to tell a review is done", status: "exploring", active: true });
  const second = saveEducation(db, first, { title: "Short weekly reviews", reader: "Someone who rewrites the plan", readerProblem: "The review takes the week.", transformation: "They stop at three lines.", asset: "workbook", areas: "weekly reviews", gaps: "What happens on Monday", status: "exploring", active: true });
  assert.equal(second, first);
  assert.equal(educationHistory(db, first).length, 1);
  const other = saveEducation(db, 0, { title: "Another project", reader: "", readerProblem: "", transformation: "", asset: "course", areas: "", gaps: "", status: "paused", active: true });
  assert.equal(activeEducation(db)?.id, other);
  assert.equal(activeEducation(db)?.title, "Another project");
  const article = createArticleProject(db);
  setArticleTopic(db, article, "A short weekly review", "His own topic.");
  assert.equal(setArticleEducation(db, article, first), true);
  assert.equal(setArticleEducation(db, article, 0), true);
  assert.equal(setArticleEducation(db, article, first), true);
  db.close();
  const reopened = openDatabase(file);
  assert.equal(activeEducation(reopened)?.id, other);
  const linked = reopened.prepare("SELECT education_id, topic FROM article_projects WHERE id=?").get(article) as { education_id: number; topic: string };
  assert.equal(linked.education_id, first);
  assert.equal(linked.topic, "A short weekly review");
});

test("a first topic request retrieves project evidence before there is a topic or an interview", () => {
  // Same input shape as the Nov 30 request 3772a4c0. All content here is fictional.
  const { db } = database();
  const article = createArticleProject(db);
  const direction = saveEducation(db, 0, { title: "Build an email list", reader: "", readerProblem: "",
    transformation: "Acquire subscribers", areas: "distribution", gaps: "", asset: "", status: "exploring", active: true });
  const journal = db.prepare("INSERT INTO content_journal(day, body, created_at, updated_at) VALUES ('fixture', ?, '', ?)");
  journal.run("Unrelated introduction.\nEmail subscribers came from a distribution experiment.", "2025");
  for (let i = 0; i < 41; i++) journal.run("Woodworking and joinery.", "2026");
  const approved = "11111111-2222-4333-8444-555555555555";
  const unsynced = "22222222-2222-4333-8444-555555555555";
  const outside = "33333333-2222-4333-8444-555555555555";
  const seed = SEED_PAGES.find(p => p.kind === "strategy")!;
  saveAllowlist(db, [approved, unsynced, seed.notionId].join("\n"));
  const note = db.prepare("INSERT OR REPLACE INTO knowledge_pages(notion_id,title,url,kind,body,synced_at) VALUES (?,?,?,?,?,?)");
  for (const [id, stamp] of [[approved,"2026"], [unsynced,""], [outside,"2026"]]) {
    note.run(id, "Distribution", "https://www.notion.so/" + id, "note", "Email distribution helps acquire subscribers.", stamp);
  }
  note.run(seed.notionId, seed.title, seed.url, seed.kind, seed.body, "2026");
  const build = (topicMode: "broad" | "project" = "broad") =>
    buildArticleBrief(db, article, "topic_suggestions", "00000000-0000-4000-8000-000000000310", 3, { topicMode })!;
  for (const linked of [false, true]) {
    if (linked) setArticleEducation(db, article, direction);
    const brief = build("project");
    assert.equal(brief.topic, "");
    assert.deepEqual(brief.session, []);
    const sources = brief.knowledge;
    assert.ok(sources.some(p => p.id.startsWith("journal:") && p.text.startsWith("Email subscribers")));
    assert.deepEqual(sources.filter(p => p.id.startsWith("notion:")).map(p => p.id), ["notion:" + approved]);
    assert.equal(sources.some(p => p.text.includes("Woodworking")), false);
  }
  const broad = build();
  assert.equal(broad.education_active, null);
  assert.equal(broad.education_for_article, null);
  assert.ok(broad.knowledge.some(p => p.text.includes("Woodworking")));
  assert.deepEqual(broad.knowledge.filter(p => p.id.startsWith("notion:")).map(p => p.id), ["notion:" + approved]);
  setArticleTopic(db, article, "Woodworking joinery", "");
  const selected = build().knowledge;
  assert.ok(selected.some(p => p.text.includes("Woodworking")));
  setArticleTopic(db, article, "Astronomy", "");
  assert.ok(build().knowledge.some(p => p.id === "notion:" + approved), "a zero-overlap subject does not empty the broad corpus");
  assert.equal(db.prepare("SELECT count(*) n FROM article_requests").get()?.n, 0);
  db.close();
});

test("only deliberately project-led topics and existing interviews receive the active project direction", () => {
  const { db } = database();
  const article = createArticleProject(db);
  setArticleTopic(db, article, "A short weekly review", "");
  const plain = buildArticleBrief(db, article, "topic_suggestions", "00000000-0000-4000-8000-000000000301", 3);
  assert.equal(plain?.education_active, null);
  assert.equal("education_note" in (plain || {}), false);
  const project = saveEducation(db, 0, { title: "Short reviews", reader: "A planner", readerProblem: "The review takes the week.", transformation: "Stop at three lines.", asset: "sheet", areas: "reviews", gaps: "What happens on Monday", status: "exploring", active: true });
  setArticleEducation(db, article, project);
  setArticleFeedback(db, article, "A reader said the Monday line helped.");
  const broad = buildArticleBrief(db, article, "topic_suggestions", "00000000-0000-4000-8000-000000000302", 3)!;
  assert.deepEqual(broad.discovery?.project_gaps, [{id:"project:"+project,label:"Short reviews",text:"What happens on Monday",url:""}]);
  assert.equal(broad.education_active, null);
  assert.equal(broad.education_note, undefined);
  const topics = buildArticleBrief(db, article, "topic_suggestions", "00000000-0000-4000-8000-000000000302", 3, { topicMode: "project" })!;
  assert.ok(topics.education_active);
  assert.equal(topics.education_active.gaps.includes("Monday"), true);
  assert.equal(topics.education_for_article?.id, project);
  assert.match(topics.education_note || "", /curiosity/);
  assert.match(topics.education_note || "", /requested topics for the active project/);
  assert.equal(topics.education_active.transformation, "Stop at three lines.");
  const interview = buildArticleBrief(db, article, "interview_questions", "00000000-0000-4000-8000-000000000303", 1)!;
  assert.match(interview.education_note || "", /Do not force the project/);
  assert.match(interview.education_note || "", /framework/);
  setArticleTopic(db, article, "A topic he typed himself", "");
  assert.equal(db.prepare("SELECT topic FROM article_projects WHERE id=?").get(article)?.topic, "A topic he typed himself");
});

test("approved article knowledge is stored once and a project review runs only when asked", async () => {
  const { db } = database();
  const project = saveEducation(db, 0, { title: "Short reviews", reader: "A planner", readerProblem: "The review takes the week.", transformation: "Stop.", asset: "sheet", areas: "reviews", gaps: "Monday", status: "exploring", active: true });
  const article = createArticleProject(db);
  setArticleTopic(db, article, "A short weekly review", "");
  setArticleEducation(db, article, project);
  const version = addArticleVersion(db, article, "founder_edited_draft", "", "Three lines", "The approved article says the Monday line is the whole point.", 0, true);
  assert.equal(approveArticle(db, article, version), true);
  const stored = articleKnowledge(db, article);
  assert.equal(stored?.full_text.includes("Monday line"), true);
  assert.equal(stored?.education_id, project);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM article_requests").get()?.n, 0);
  mergeArticleKnowledge(db, article, { key_insights: ["A perfect plan is the stall."], practical_implications: ["Write the Monday line before opening the week."] });
  assert.equal(articleKnowledge(db, article)?.key_insights[0].source, "ai_proposed");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM article_projects WHERE knowledge_json != ''").get()?.n, 1);
  const found = retrieve(db, "Monday line whole point");
  assert.ok(found.some((hit) => hit.notionId === `article:${article}`));
  assert.equal(retrieve(db, "perfect plan is the stall").some((hit) => hit.excerpt.includes("perfect plan is the stall")), false);
  confirmArticleKnowledge(db, article);
  assert.equal(articleKnowledge(db, article)?.key_insights[0].source, "founder_approved");
  assert.equal(postedEducationCount(db, project), 0, "approval alone is not publication");
  assert.equal(educationPrompt(6), "Next: synthesis at about 7 articles.");
  assert.match(educationPrompt(7), /Synthesis review available.*15 articles/);
  assert.match(educationPrompt(14), /Next: asset readiness/);
  assert.match(educationPrompt(15), /Asset readiness review available/);

  let posts = 0;
  let pages = 20;
  const send: typeof fetch = async (url, init) => {
    const target = String(url);
    const method = init?.method || "GET";
    if (method === "GET" && target.endsWith(WRITE_PARENT)) return Response.json({ id: WRITE_PARENT, public_url: null, archived: false, in_trash: false, parent: {} });
    if (method === "POST" && target === "https://api.notion.com/v1/pages") {
      const id = `00000000-0000-4000-8000-${String(++pages).padStart(12, "0")}`;
      return Response.json({ id, public_url: null, archived: false, in_trash: false, parent: { page_id: WRITE_PARENT } });
    }
    if (method === "PATCH") return Response.json({});
    if (target === env.ACC_ROUTINE_WEBHOOK_URL) {
      posts += 1;
      const pointer = JSON.parse(String(init?.body));
      assert.equal(pointer.purpose, "project_synthesis");
      assert.equal(pointer.transport, PRIVATE_WRITE);
      const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/article/project-synthesis.json", import.meta.url), "utf8"));
      fixture.request_id = pointer.request_id;
      const parsed = parseArticleDelivery({ purpose: "project_synthesis", requestId: pointer.request_id, count: 0, raw: fixture, asked: [], passages: [], articleIds: [1, 2] });
      assert.equal(parsed.ok, true);
      return new Response("ok");
    }
    return new Response("missing", { status: 404 });
  };
  recordArticleKnowledge(db, article);
  assert.equal(posts, 0);
  const sent = await dispatchArticle(db, env, send, { projectId: 0, educationId: project, purpose: "project_synthesis" });
  assert.equal(sent.ok, true);
  assert.equal(posts, 1);
  const brief = buildProjectBrief(db, project, "00000000-0000-4000-8000-000000000399");
  assert.equal(brief?.articles[0].id, article);
  assert.equal(brief?.articles[0].full_text.includes("Monday line"), true);
});
