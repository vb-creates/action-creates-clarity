import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyMyPosts, listSends } from "../lib/content";
import { tempDb } from "./helpers";
import { buildArticleBrief, buildRewriteBrief, dispatchArticle, refreshArticleRequest } from "../lib/article-jobs";
import { articleView, saveEducation, setArticleFeedback, setArticleTopic, createArticleProject } from "../lib/article-store";
import { saveDirection } from "../lib/onboarding";
import { PRIVATE_WRITE, WRITE_PARENT } from "../lib/notion-write";
import { MyWinners } from "../components/my-winners";
import {
  developPost,
  linkPostEducation,
  personalWinners,
  resonantForBrief,
  setRevisit,
  setWorthwhile,
} from "../lib/personal-posts";
import { getSetting, setSetting } from "../lib/sql";

const now = new Date("2026-11-29T12:00:00+05:30");
const env = {
  ARTICLE_WORKFLOW: "1",
  ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook",
  ACC_ROUTINE_WEBHOOK_KEY: "fixture-key",
  ACC_NOTION_TOKEN: "fixture-notion",
};

function seed(db: ReturnType<typeof tempDb>) {
  setSetting(db, "content_usual_views", "100");
  setSetting(db, "content_usual_n", "8");
  setSetting(db, "content_metrics_at", "2026-11-29T08:00:00+05:30");
  const insert = db.prepare("INSERT INTO content_posts (id, text, created_at, views, measured_at) VALUES (?,?,?,?,?)");
  insert.run("9001", "A one-hour note about shipping a fictional checklist.", "2026-11-29T11:00:00+05:30", 9000, "2026-11-29T11:30:00+05:30");
  insert.run("9002", "A perfect weekly plan keeps the week from starting.", "2026-11-26T12:00:00+05:30", 400, "2026-11-29T08:00:00+05:30");
  insert.run("9003", "A short note that stayed under the usual line.", "2026-11-26T11:00:00+05:30", 40, "2026-11-29T08:00:00+05:30");
  insert.run("9004", "Ten days ago a distribution note found a wider room.", "2026-11-19T12:00:00+05:30", 250, "2026-11-29T08:00:00+05:30");
  insert.run("9005", "A measured gap: this fictional post has no reach yet.", "2026-11-26T10:00:00+05:30", null, "");
  insert.run("9006", "Twenty days ago a longer fictional note still sits in the archive.", "2026-11-09T12:00:00+05:30", 800, "2026-11-29T08:00:00+05:30");
}

test("my_posts stores the measurement time and the baseline sample size", () => {
  const db = tempDb();
  applyMyPosts(db, {
    generated_at: "2026-11-29T08:00:00.000Z",
    baseline: 80,
    baseline_n: 6,
    posts: [{ id: "9100", text: "A synthetic synced post about a Monday line.", created_at: "2026-11-28T08:00:00+05:30", views: 120 }],
  });
  assert.equal(getSetting(db, "content_usual_views"), "80");
  assert.equal(getSetting(db, "content_usual_n"), "6");
  assert.equal(getSetting(db, "content_metrics_at"), "2026-11-29T08:00:00.000Z");
  const row = db.prepare("SELECT measured_at, views FROM content_posts WHERE id=?").get("9100") as { measured_at: string; views: number };
  assert.equal(row.measured_at, "2026-11-29T08:00:00.000Z");
  assert.equal(row.views, 120);
});

test("winners account for age, window, baseline and a manual mark", () => {
  const db = tempDb();
  seed(db);
  const week = personalWinners(db, 7, now);
  assert.match(week.baselineNote, /median of 8 posts/);
  assert.match(week.baselineNote, /not subscribers/);
  assert.deepEqual(week.ranked.map((card) => card.id), ["9002", "9003"]);
  assert.equal(week.ranked[0].rank, 1);
  assert.equal(week.ranked[0].ratio, 4);
  assert.match(week.held.find((card) => card.id === "9001")?.hold || "", /young/);
  assert.equal(week.held.find((card) => card.id === "9001")?.ratio, null);
  assert.equal(week.held.find((card) => card.id === "9005")?.hold, "unmeasured");
  assert.equal(week.ranked.some((card) => card.id === "9004"), false);
  const fortnight = personalWinners(db, 14, now);
  assert.deepEqual(fortnight.ranked.map((card) => card.id), ["9002", "9004", "9003"]);
  const month = personalWinners(db, 30, now);
  assert.equal(month.ranked[0].id, "9006");
  assert.equal(setWorthwhile(db, "9003", true, now), true);
  assert.equal(personalWinners(db, 7, now).ranked.find((card) => card.id === "9003")?.worthwhile, true);
  assert.equal(setWorthwhile(db, "9006", true, now), true);
  assert.equal(personalWinners(db, 7, now).marked.some((card) => card.id === "9006"), true);
  assert.equal(setRevisit(db, "9002", "2026-12-03", now), true);
  assert.equal(personalWinners(db, 7, now).due.some((card) => card.id === "9002"), false);
  assert.equal(setRevisit(db, "9002", "2026-11-29", now), true);
  const due = personalWinners(db, 7, now);
  assert.equal(due.due.some((card) => card.id === "9002"), true);
  assert.equal(due.ranked.some((card) => card.id === "9002"), false);
  setSetting(db, "content_usual_n", "2");
  const thin = personalWinners(db, 7, now);
  assert.equal(thin.canRank, false);
  assert.equal(thin.ranked.length, 0);
  assert.match(thin.baselineNote, /too few to rank/);
  assert.equal(thin.held.every((card) => card.ratio == null), true);
  db.prepare("DELETE FROM settings WHERE key=?").run("content_usual_n");
  assert.match(personalWinners(db, 7, now).baselineNote, /not recorded/);
  db.prepare("DELETE FROM settings WHERE key=?").run("content_usual_views");
  assert.match(personalWinners(db, 7, now).baselineNote, /not stored yet/);
});

test("a personal post can become one article, a project link and a due revisit without a writer call", () => {
  const db = tempDb();
  seed(db);
  const project = saveEducation(db, 0, {
    title: "Short reviews", reader: "A planner", readerProblem: "The review takes the week.",
    transformation: "Stop at three lines.", asset: "a one-page sheet", areas: "reviews", gaps: "Monday",
    status: "exploring", active: true,
  });
  assert.equal(linkPostEducation(db, "9002", project), true);
  const first = developPost(db, "9002", now);
  const second = developPost(db, "9002", now);
  assert.equal(second, first);
  const view = articleView(db, first);
  assert.equal(view?.sourcePost?.id, "9002");
  assert.equal(view?.sourcePost?.text, "A perfect weekly plan keeps the week from starting.");
  assert.equal(view?.educationId, project);
  assert.equal(view?.topic, "");
  const row = db.prepare("SELECT source_post_id, education_id FROM article_projects WHERE id=?").get(first) as { source_post_id: string; education_id: number };
  assert.equal(row.source_post_id, "9002");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM article_requests").get()?.n, 0);
  assert.equal(listSends(db).length, 0);
});

test("topic suggestions see interests, resonant posts, explored arguments and feedback", () => {
  const db = tempDb();
  seed(db);
  setWorthwhile(db, "9003", true, now);
  saveDirection(db, { interests: ["distribution"] });
  db.prepare("INSERT INTO content_journal (day, body, created_at, updated_at) VALUES (?,?,?,?)").run(
    "2026-11-20", "The perfect weekly plan sat unfinished while the fictional list stayed empty.", "2026-11-20T00:00:00+05:30", "2026-11-20T00:00:00+05:30",
  );
  const prior = createArticleProject(db, now);
  setArticleTopic(db, prior, "Stop adding a fourth line", "");
  setArticleFeedback(db, prior, "A reader said the Monday line helped.");
  const next = createArticleProject(db, now);
  const brief = buildArticleBrief(db, next, "topic_suggestions", "00000000-0000-4000-8000-000000000901", 3);
  assert.ok(brief);
  const posts = brief.resonant_posts ?? [];
  const explored = brief.explored_arguments ?? [];
  const feedback = brief.audience_feedback ?? [];
  assert.deepEqual(brief.interests, ["distribution"]);
  assert.equal(posts.some((post) => post.id === "post:9002" && post.why === "above_usual_reach"), true);
  assert.equal(posts.some((post) => post.id === "post:9003" && post.marked), true);
  assert.equal(posts.some((post) => post.id === "post:9001"), false);
  assert.equal(explored.includes("Stop adding a fourth line"), true);
  assert.equal(feedback.includes("A reader said the Monday line helped."), true);
  assert.match(brief.guidance, /not subscribers/);
  assert.equal(brief.knowledge.some((item) => item.id.startsWith("journal:")), true);
  const developed = developPost(db, "9002", now);
  const sourced = buildArticleBrief(db, developed, "interview_questions", "00000000-0000-4000-8000-000000000902", 5);
  assert.ok(sourced?.source_post);
  assert.equal(sourced.source_post.id, "post:9002");
  assert.match(sourced.guidance, /five new questions/);
  assert.match(sourced.source_post.text, /perfect weekly plan/);
});

type Page = { id: string; chunks: string[]; lines: string[] | null; pending: string };

function writer(copy = false) {
  const pages = new Map<string, Page>();
  let n = 20;
  const wires: string[] = [];
  const briefs: Record<string, unknown>[] = [];
  const nid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const fence = (json: string, id: string) => ["```json", json, "```", `ACC COMPLETE ${id}`];
  const send: typeof fetch = async (url, init) => {
    const target = String(url);
    const method = init?.method || "GET";
    if (method === "GET" && target.startsWith("https://api.notion.com/v1/pages/")) {
      const id = target.slice("https://api.notion.com/v1/pages/".length);
      if (id === WRITE_PARENT) return Response.json({ id, public_url: null, archived: false, in_trash: false, parent: {} });
      if (!pages.has(id)) return new Response("missing", { status: 404 });
      return Response.json({ id, public_url: null, archived: false, in_trash: false, parent: { page_id: WRITE_PARENT } });
    }
    if (method === "POST" && target === "https://api.notion.com/v1/pages") {
      const id = nid();
      pages.set(id, { id, chunks: [], lines: null, pending: "" });
      return Response.json({ id, public_url: null, archived: false, in_trash: false, parent: { page_id: WRITE_PARENT } });
    }
    if (method === "PATCH" && target.includes("/blocks/") && target.endsWith("/children")) {
      const id = target.split("/blocks/")[1].replace("/children", "");
      const body = JSON.parse(String(init?.body || "{}")) as { children: { code?: { rich_text: { text: { content: string } }[] } }[] };
      pages.get(id)?.chunks.push((body.children[0].code?.rich_text || []).map((span) => span.text.content).join(""));
      return Response.json({});
    }
    if (method === "GET" && target.includes("/blocks/") && target.includes("/children")) {
      const id = target.split("/blocks/")[1].split("/children")[0];
      const lines = pages.get(id)?.lines || [];
      return Response.json({ results: lines.map((line) => ({ type: "paragraph", paragraph: { rich_text: [{ plain_text: line }] } })), has_more: false, next_cursor: null });
    }
    if (target === env.ACC_ROUTINE_WEBHOOK_URL) {
      const raw = String(init?.body || "");
      wires.push(raw);
      assert.equal(raw.includes(env.ACC_ROUTINE_WEBHOOK_KEY), false);
      const pointer = JSON.parse(raw) as { request_id: string; purpose: string; brief_page_id: string; result_page_id: string; transport: string; kind: string };
      assert.equal(pointer.kind, "write_sample");
      assert.equal(pointer.transport, PRIVATE_WRITE);
      assert.equal(pointer.purpose, "post_rewrite");
      const brief = JSON.parse(pages.get(pointer.brief_page_id)?.chunks.join("") || "");
      briefs.push(brief);
      const text = copy
        ? "A perfect weekly plan keeps the week from starting."
        : "The Monday action is the whole review. The plan can wait until that one line is done.";
      const result = { v: 1, job: "post_rewrite", request_id: pointer.request_id, status: "ok", generated_at: "2026-11-29T04:00:00.000Z", post: { angle: copy ? "Same words" : "A Monday action", text } };
      const page = pages.get(pointer.result_page_id);
      if (page) page.lines = fence(JSON.stringify(result), pointer.request_id);
      return new Response("accepted", { status: 200 });
    }
    return new Response("missing", { status: 404 });
  };
  return { send, wires, briefs };
}

test("a rewrite is a clicked post_rewrite and a paraphrase is kept off the record", async () => {
  const db = tempDb();
  seed(db);
  const fresh = writer(false);
  const built = buildRewriteBrief(db, "9002", "00000000-0000-4000-8000-000000000903");
  assert.equal(built?.job, "post_rewrite");
  assert.equal(built?.source_post.id, "post:9002");
  const sent = await dispatchArticle(db, env, fresh.send, { projectId: 0, purpose: "post_rewrite", postId: "9002" });
  assert.equal(sent.ok, true);
  if (!sent.ok) return;
  const done = await refreshArticleRequest(db, env, fresh.send, sent.requestId);
  assert.equal(done?.status, "completed");
  const saved = db.prepare("SELECT angle, text FROM personal_rewrites WHERE post_id=?").get("9002") as { angle: string; text: string };
  assert.equal(saved.angle, "A Monday action");
  assert.match(saved.text, /Monday action/);
  assert.equal(listSends(db).length, 0);
  assert.equal(JSON.stringify(fresh.briefs[0]).includes("subscribers gained"), false);
  const copy = writer(true);
  const again = await dispatchArticle(db, env, copy.send, { projectId: 0, purpose: "post_rewrite", postId: "9002" });
  assert.equal(again.ok, true);
  if (!again.ok) return;
  const rejected = await refreshArticleRequest(db, env, copy.send, again.requestId);
  assert.equal(rejected?.status, "rejected");
  assert.equal(rejected?.errorCode, "paraphrase");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM personal_rewrites").get()?.n, 1);
  assert.equal(listSends(db).length, 0);
  const resonant = resonantForBrief(db, now);
  assert.equal(resonant.some((post) => post.id === "post:9002"), true);
});

test("my winners render the reach labels and the four actions", () => {
  const db = tempDb();
  seed(db);
  const html = renderToStaticMarkup(React.createElement(MyWinners, { board: personalWinners(db, 7, now) }));
  for (const label of ["7 days", "30 days", "Develop into an article", "Rewrite from a different angle", "Revisit in 4 days", "Mark worthwhile", "Associate with project", "Too new to compare", "4×"]) {
    assert.equal(html.includes(label), true, label);
  }
  assert.equal(html.includes("subscribers gained"), false);
  assert.match(html, /9002/);
  assert.match(html, /reach/);
});
