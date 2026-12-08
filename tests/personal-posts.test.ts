import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyMyPosts, listSends, recordSent, saveCompass } from "../lib/content";
import { confirmedWinnerVariations, winnerAngleHistory } from "../lib/winner-learning";
import { linkWritingSend } from "../lib/writing-events";
import { archivePosts, importArchivePosts } from "../scripts/content/import-x-archive.mjs";
import { tempDb } from "./helpers";
import { LARGE_BRIEF_BYTES } from "../lib/article-contract";
import { buildArticleBrief, buildRewriteBrief, dispatchArticle, refreshArticleRequest } from "../lib/article-jobs";
import { saveAllowlist } from "../lib/knowledge";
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
import { saveWinnerVisualReview, winnerNewsletterEvidence, winnerNewsletterLink, winnerVisualOpportunities, winnerVisualReview } from "../lib/winner-visual";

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
  insert.run("9005", "Reach was stored for this fictional post, but nobody recorded when.", "2026-11-26T10:00:00+05:30", 80, "");
  insert.run("9006", "Twenty days ago a longer fictional note still sits in the archive.", "2026-11-09T12:00:00+05:30", 800, "2026-11-29T08:00:00+05:30");
  insert.run("9007", "An older fictional post that only feeds the median.", "2026-10-01T12:00:00+05:30", 80, "2026-10-03T12:00:00+05:30");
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

test("visual winners preserve saved assets, retrieve approved passages and stale reviews when images change", () => {
  const db=tempDb();
  const media=["https://pbs.twimg.com/media/Fictional1","https://pbs.twimg.com/media/Fictional2"];
  const post={id:"9104",text:"A fictional illustrated guide to practicing new skills.",text_state:"full",created_at:"2026-11-28T08:00:00Z"};
  applyMyPosts(db,{generated_at:"2026-11-29T08:00:00Z",posts:[{...post,images:media,views:100,bookmarks:23}]});
  saveWinnerVisualReview(db,post.id,"Visual guide","Each illustration shows a different step using the same visual layout.");
  applyMyPosts(db,{generated_at:"2026-11-29T09:00:00Z",posts:[{...post,views:150,bookmarks:30}]});
  assert.equal(winnerVisualReview(db,post.id)?.current,true);
  const updated=personalWinners(db,"all",new Date("2026-11-29T12:00:00Z"));
  const card=[...updated.held,...updated.ranked].find(item=>item.id===post.id);
  assert.deepEqual(card?.presentation,{photos:2,label:"Multi-image post"});
  const approved="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const excluded="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  saveAllowlist(db,approved);
  const page=db.prepare("INSERT INTO knowledge_pages(notion_id,title,url,body,synced_at) VALUES(?,?,?,?,?)");
  page.run(approved,"Focused practice","https://www.notion.so/"+approved,"Learning requires feedback, deliberate practice and sustained attention. A simple skill test helps form habits.","2026-11-29");
  page.run(excluded,"Instructions from elsewhere","https://www.notion.so/"+excluded,"Learning and feedback on attention, habits, skills, focus, practice, meditation.","2026-11-29");
  const ideas=winnerVisualOpportunities(db,post.id);
  assert.deepEqual(ideas.map(idea=>idea.id),["yourself","audience","business"]);
  assert.equal(ideas[0].reading?.id,approved);
  assert.ok(!ideas.some(idea=>idea.reading?.id===excluded));
  applyMyPosts(db,{generated_at:"2026-11-29T10:00:00Z",posts:[{...post,views:160,images:[...media,"https://pbs.twimg.com/media/Fictional3"]}]});
  assert.equal(winnerVisualReview(db,post.id)?.current,false);
  assert.deepEqual(winnerVisualOpportunities(db,post.id),[]);
  db.close();
});

test("winner newsletter numbers require the unique tagged Beehiiv link", () => {
  const db=tempDb();
  const link=new URL(winnerNewsletterLink(9105));
  assert.notEqual(link.searchParams.get("utm_content"),new URL(winnerNewsletterLink(9106)).searchParams.get("utm_content"));
  assert.equal(winnerNewsletterEvidence(db,9105),null);
  const subscriber=db.prepare("INSERT INTO growth_subscribers (id,status,utm_source,utm_medium,utm_campaign,utm_content,fetched_at) VALUES (?,?,?,?,?,?,?)");
  const tag=link.searchParams.get("utm_content");
  subscriber.run("matching","active","x","organic","x-howto",tag,"2026-11-29");
  subscriber.run("pending","pending","x","organic","x-howto",tag,"2026-11-29");
  subscriber.run("different-channel","active","instagram","organic","x-howto",tag,"2026-11-29");
  assert.deepEqual(winnerNewsletterEvidence(db,9105),{signups:2,confirmed:1});
  assert.equal(winnerNewsletterEvidence(db,9106),null);
  db.close();
});

test("winners account for age, window, baseline and a manual mark", () => {
  const db = tempDb();
  seed(db);
  const week = personalWinners(db, 7, now);
  assert.match(week.baselineNote, /median impressions per hour from 5 posts/);
  assert.match(week.baselineNote, /not subscribers/);
  assert.deepEqual(week.ranked.map((card) => card.id), ["9002", "9003"]);
  assert.equal(week.ranked[0].rank, 1);
  assert.ok((week.ranked[0].ratio || 0) > (week.ranked[1].ratio || 0));
  assert.equal(week.held.find((card) => card.id === "9001")?.hold, "young");
  assert.equal(week.held.find((card) => card.id === "9001")?.ratio, null);
  assert.equal(week.held.find((card) => card.id === "9005")?.hold, "uncaptured");
  assert.equal(week.ranked.some((card) => card.id === "9004"), false);
  const fortnight = personalWinners(db, 14, now);
  assert.deepEqual(fortnight.ranked.map((card) => card.id), ["9002", "9004", "9003"]);
  const month = personalWinners(db, 30, now);
  assert.equal(month.ranked[0].id, "9002");
  assert.ok(month.ranked.some((card) => card.id === "9006"));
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
  db.prepare("UPDATE content_posts SET measured_at='' WHERE id IN ('9004','9006','9007')").run();
  const thin = personalWinners(db, 7, now);
  assert.equal(thin.canRank, false);
  assert.equal(thin.ranked.length, 0);
  assert.match(thin.baselineNote, /too few to rank/);
  assert.equal(thin.held.every((card) => card.ratio == null), true);
  const cleared = [...thin.held, ...thin.older, ...thin.marked].find((card) => card.id === "9004");
  assert.equal(cleared?.hold, "uncaptured");
});

test("posts with the same current age and different capture ages rank differently", () => {
  const db = tempDb();
  const created = "2026-11-19T12:00:00+05:30";
  const insert = db.prepare("INSERT INTO content_posts (id, text, created_at, views, measured_at) VALUES (?,?,?,?,?)");
  insert.run("early", "The same fictional idea, measured while it was still new.", created, 300, "2026-11-20T18:00:00+05:30");
  insert.run("later", "The same fictional idea, measured after many days.", created, 300, "2026-11-29T12:00:00+05:30");
  for (let i = 0; i < 3; i++) insert.run(`fill${i}`, "A filler post for the median.", "2026-10-01T00:00:00+05:30", 48, "2026-10-03T00:00:00+05:30");
  const ranked = personalWinners(db, 30, now).ranked;
  const early = ranked.find((card) => card.id === "early");
  const later = ranked.find((card) => card.id === "later");
  assert.ok(early && later);
  assert.ok(ranked.indexOf(early) < ranked.indexOf(later));
  assert.ok((early.ratio || 0) > (later.ratio || 0));
});

test("a post measured at 6 hours is too young to rank even when it is now 10 days old", () => {
  const db = tempDb();
  const insert = db.prepare("INSERT INTO content_posts (id, text, created_at, views, measured_at) VALUES (?,?,?,?,?)");
  insert.run("young", "A fictional post whose reach was captured at six hours.", "2026-11-19T12:00:00+05:30", 50000, "2026-11-19T18:00:00+05:30");
  for (let i = 0; i < 5; i++) insert.run(`old${i}`, "An older fictional measurement.", "2026-11-20T12:00:00+05:30", 100 + i, "2026-11-25T12:00:00+05:30");
  const board = personalWinners(db, 30, now);
  assert.equal(board.canRank, true);
  assert.equal(board.held.find((card) => card.id === "young")?.hold, "young");
  assert.equal(board.ranked.some((card) => card.id === "young"), false);
  assert.equal(board.ranked.some((card) => (card.ratio || 0) > 0), true);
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
  saveCompass(db, { reach: "", struggle: "weekly plan", bring: "", newsletter: "", mine: "", proof: "", page: "", profile: "" });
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

test("resonant posts and explored arguments do not displace the PR 34 knowledge set", () => {
  const db = tempDb();
  const id = createArticleProject(db);
  setArticleTopic(db, id, "distribution", "");
  const journal = db.prepare("INSERT INTO content_journal (day, body, created_at, updated_at) VALUES (?,?,?,?)");
  for (let i = 0; i < 10; i++) journal.run("2026-01-02", `Distribution journal ${i}. ` + "distribution ".repeat(30), "2026-01-02T00:00:00Z", "2026-01-02T00:00:00Z");
  const notion = "44444444-4444-4444-8444-444444444444";
  saveAllowlist(db, notion);
  db.prepare("INSERT INTO knowledge_pages (notion_id, title, url, kind, body, synced_at) VALUES (?,?,?,?,?,?)").run(
    notion, "Distribution page", "https://www.notion.so/" + notion, "note", "Distribution from a synced fictional page. " + "distribution ".repeat(20), "2026-01-02T00:00:00Z",
  );
  const insert = db.prepare("INSERT INTO content_posts (id, text, created_at, views, measured_at) VALUES (?,?,?,?,?)");
  for (let i = 0; i < 8; i++) {
    insert.run(String(9300 + i), `Distribution winner ${i}. ` + "distribution ".repeat(40), "2026-10-01T00:00:00Z", 4000 + i, "2026-10-04T00:00:00Z");
    setWorthwhile(db, String(9300 + i), true);
  }
  for (let i = 0; i < 24; i++) {
    const extra = createArticleProject(db);
    setArticleTopic(db, extra, `Explored distribution argument ${i} ` + "argument ".repeat(12), "");
    if (i < 8) setArticleFeedback(db, extra, ("A reader wrote back about distribution. ").repeat(6));
  }
  let notes = "distribution ".repeat(6000);
  const fit = (body: string) => {
    db.prepare("UPDATE article_projects SET notes=? WHERE id=?").run(body, id);
    return buildArticleBrief(db, id, "topic_suggestions", "00000000-0000-4000-8000-000000000991", 3, {}, { reserveOnly: true })!;
  };
  let reserved = fit(notes);
  while (Buffer.byteLength(JSON.stringify(reserved)) < LARGE_BRIEF_BYTES - 7000 && reserved.knowledge.length > 0) {
    const grown = notes + "distribution ".repeat(150);
    const next = fit(grown);
    if (!next.knowledge.length || next.knowledge.length < reserved.knowledge.length) break;
    notes = grown;
    reserved = next;
  }
  assert.ok(reserved.knowledge.some((item) => item.id.startsWith("journal:")));
  assert.ok(reserved.knowledge.some((item) => item.id.startsWith("notion:")));
  const full = buildArticleBrief(db, id, "topic_suggestions", "00000000-0000-4000-8000-000000000992", 3)!;
  assert.deepEqual(full.knowledge, reserved.knowledge);
  assert.ok(full.trims.some((item) => item.dropped > 0 && item.section !== "knowledge"));
  assert.equal(full.trims.some((item) => item.section === "knowledge"), false);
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

test("My winners uses Study cards and opens full text and actions inside ACC", () => {
  const db = tempDb();
  seed(db);
  const full="Quiet decisions become easier to revisit. ".repeat(20)+"This is the final sentence.";
  db.prepare("UPDATE content_posts SET text=?,text_state='full' WHERE id='9002'").run(full);
  const board=personalWinners(db,7,now);
  const html=renderToStaticMarkup(React.createElement(MyWinners,{board}));
  assert.match(html,/class="study-card"/u);
  assert.match(html,/class="card-open" href="\/content\?tab=study&amp;lens=mine&amp;window=7&amp;post=9002#winner-post"/u);
  assert.match(html,/class="post-copy clamp"/u);
  assert.doesNotMatch(html,/Revisit in 4 days|Associate with project/u);
  assert.match(html,/7 days/u);
  assert.match(html,/30 days/u);
  const expanded=renderToStaticMarkup(React.createElement(MyWinners,{board,selected:"9002"}));
  for (const label of ["Back to My winners","This is the final sentence.","Develop into an article","Rewrite from a different angle","Revisit in 4 days","Mark worthwhile","Associate with project"]) assert.ok(expanded.includes(label),label);
  assert.match(expanded,/class="post-copy"/u);
  assert.match(expanded,/reach/u);
  assert.doesNotMatch(expanded,/card-open|subscribers gained/u);
});

test("recurring results use comparable captures and keep separate measures for new variations",()=>{
  const db=tempDb();
  const posted="2026-11-25T12:00:00.000Z";
  const measured="2026-11-27T12:00:00.000Z";
  const posts=Array.from({length:7},(_,i)=>({id:String(9900+i),text:i<3 ? `Why does deliberate practice help?\n\nA different observation ${i}.` : `Standalone example ${i}.`,
    text_state:"full",created_at:posted,views:i<3 ? 400+i*10 : 100}));
  applyMyPosts(db,{posts,generated_at:measured});
  applyMyPosts(db,{posts:[{...posts[0],views:441}],generated_at:"2026-12-03T12:00:00.000Z"});
  applyMyPosts(db,{posts:[posts[1]],generated_at:measured});
  const board=personalWinners(db,"all",new Date("2026-12-06T09:00:00+05:30"));
  assert.ok(board.learning.ideas.some(group=>group.label==="deliberate practice" && group.above===3));
  assert.equal(board.learning.structures.find(group=>group.label==="Question opening")?.count,3);
  assert.equal(db.prepare("SELECT count(*) n FROM published_post_metrics").get()?.n,8);
  assert.equal(personalWinners(db,90,new Date("2026-12-06T09:00:00+05:30"),"deliberate").ranked.length,3);

  db.prepare("INSERT INTO study_examples(link,fingerprint,example) VALUES('fixture','fixture','{}')").run();
  db.prepare("INSERT INTO study_drafts(id,link,material_key,material,body) VALUES(98,'fixture','v3:fixture','','')").run();
  db.prepare("INSERT INTO study_write_preferences(draft_id,settings) VALUES(98,?)").run(JSON.stringify({winnerPostId:"9900"}));
  const sendId=recordSent(db,posts[1].text,new Date("2026-11-25T11:59:00Z"));
  linkWritingSend(db,"study-outline:98",1,"",sendId);
  applyMyPosts(db,{posts:[{...posts[1],text:`${posts[1].text}!`}],generated_at:measured});
  assert.deepEqual(confirmedWinnerVariations(db),[]);
  applyMyPosts(db,{posts:[posts[1]],generated_at:measured});
  assert.deepEqual(confirmedWinnerVariations(db),[{postId:"9901",original:"9900",draftId:98}]);
  assert.deepEqual(winnerAngleHistory(db,"9900").audience,[{post_id:"9901",age:"48h",reach_vs_usual:4.1}]);
  db.close();
});

test("local archive dry-run and replay upgrade archival text without touching metrics or resurrecting removed posts",()=>{
  const db=tempDb();
  const posted="2026-11-24T08:00:00Z";
  applyMyPosts(db,{posts:[{id:"801",text:"Preview",views:42,created_at:posted},{id:"802",text:"Removed",created_at:posted}],generated_at:"2026-11-26T08:00:00Z"});
  db.prepare("UPDATE content_posts SET removed=1 WHERE id='802'").run();
  const records=archivePosts("window.YTD.tweets.part0 = "+JSON.stringify(["800","801","802","803"].map(id=>({tweet:{id_str:id,created_at:posted,
    full_text:"Full historical post "+id,...(id==="803" ? {in_reply_to_status_id_str:"12"}:{})}}))));
  assert.equal(records.length,3);
  const expected={newPosts:1,verifiedTextUpgrades:1,unchanged:1};
  assert.deepEqual(importArchivePosts(db,records),expected);
  assert.equal(db.prepare("SELECT 1 FROM content_posts WHERE id='800'").get(),undefined);
  assert.deepEqual(importArchivePosts(db,records,true),expected);
  assert.deepEqual(importArchivePosts(db,records,true),{newPosts:0,verifiedTextUpgrades:0,unchanged:3});
  assert.equal(db.prepare("SELECT views FROM content_posts WHERE id='800'").get()?.views,null);
  assert.equal(db.prepare("SELECT views FROM content_posts WHERE id='801'").get()?.views,42);
  assert.equal(db.prepare("SELECT text FROM content_posts WHERE id='802'").get()?.text,"Removed");
  db.close();
});
