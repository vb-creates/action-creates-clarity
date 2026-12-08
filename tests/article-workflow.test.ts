import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openDatabase, type DB } from "../lib/db";
import { applyTrending, listJournal, recordSent } from "../lib/content";
import { checkKnowledgeForTask, retrieve, saveAllowlist } from "../lib/knowledge";
import { VOICE_PAGE_ID, WRITING_PAGE_ID } from "../lib/seed";
import { requestWriteSample } from "../lib/write-sample";
import { PRIVATE_WRITE, WRITE_PARENT } from "../lib/notion-write";
import { parseArticleDelivery } from "../lib/article-contract";
import { buildArticleBrief, dispatchArticle, passagesFromBrief, refreshArticleRequest } from "../lib/article-jobs";
import { discoveryEvidence } from "../lib/article-discovery";
import {
  answeredCount,
  articleView,
  claimArticleRequest,
  createArticleProject,
  markArticleDeveloping,
  approveArticle,
  markArticleReady,
  morningArticle,
  saveArticleAnswer,
  saveArticleDecision,
  setArticleInstructions,
  setArticleIntended,
  setArticleTopic,
  storeSynthesis,
  turnsOf,
  saveEducation,
  updateArticleRequest,
} from "../lib/article-store";
import { istDate, shiftDay } from "../lib/ist";

const env = {
  ARTICLE_WORKFLOW: "1",
  ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook",
  ACC_ROUTINE_WEBHOOK_KEY: "fixture-key",
  ACC_NOTION_TOKEN: "fixture-notion",
};
const NOTION = "11111111-1111-4111-8111-111111111111";
const ORIGIN = "https://example.com/weekly-review";
const ANSWER = "I kept a three-line review for a fictional launch and stopped rewriting the plan.";

test("article creation waits for a fresh workspace snapshot and uses its new relevant note",async()=>{
  const {db}=database();
  const project=createArticleProject(db);
  const mock=writer({hold:true});
  saveAllowlist(db,"*");
  setArticleTopic(db,project,"Weekly review and the planning habit","");
  const input={projectId:project,purpose:"interview_questions" as const,count:5};
  const stale=await dispatchArticle(db,env,mock.send,input,new Date(),async()=>"Notion refresh failed. Nothing was sent.");
  assert.equal(stale.ok,false);
  assert.equal(mock.wires.length,0);
  const notion:typeof fetch=async input=>{
    const endpoint=new URL(String(input)).pathname;
    if (endpoint==="/v1/search") return Response.json({results:[{id:NOTION,object:"page",parent:{type:"workspace",workspace:true},title:[{plain_text:"Fresh weekly review notes"}],last_edited_time:new Date().toISOString()}]});
    assert.match(endpoint,/\/blocks\/.+\/children$/u);
    return Response.json({results:[{type:"paragraph",paragraph:{rich_text:[{plain_text:"A weekly review can surface one planning habit worth changing."}]}}]});
  };
  const sent=await dispatchArticle(db,env,mock.send,input,new Date(),()=>checkKnowledgeForTask(db,env,notion));
  assert.equal(sent.ok,true);
  assert.equal(mock.wires.length,1);
  assert.match(JSON.stringify(mock.briefs[0]),/weekly review can surface one planning habit/u);
  db.close();
});

function database() {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acc-article-")), "acc.sqlite");
  const db = openDatabase(file);
  db.prepare("INSERT INTO content_posts (id, text, created_at) VALUES (?,?,?)").run("1001", "A weekly review that tries to be perfect leaves the week empty.", "2026-11-20T00:00:00.000Z");
  db.prepare("INSERT INTO knowledge_pages (notion_id, title, url, kind, body, synced_at) VALUES (?,?,?,?,?,?)").run(
    NOTION, "Weekly review note", "https://www.notion.so/11111111111141118111111111111111", "note",
    `A weekly review can stay under ten minutes. ${ORIGIN}`, "",
  );
  db.prepare("INSERT INTO knowledge_pages (notion_id, title, url, kind, body, synced_at) VALUES (?,?,?,?,?,?)").run(
    "22222222-2222-4222-8222-222222222222", "Unrelated", "https://www.notion.so/22222222222242228222222222222222", "note",
    "Zebra habitats are not part of this writing desk.", "",
  );
  return { db, file };
}

type Page = { id: string; chunks: string[]; lines: string[] | null; pending: string };
function writer(mode: { hold?: boolean; topics?: (brief: Record<string, unknown>) => unknown[] } = {}) {
  const pages = new Map<string, Page>();
  let n = 10;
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
      return Response.json({
        results: lines.map((line) => ({ type: "paragraph", paragraph: { rich_text: [{ plain_text: line }] } })),
        has_more: false, next_cursor: null,
      });
    }
    if (target === env.ACC_ROUTINE_WEBHOOK_URL) {
      const raw = String(init?.body || "");
      wires.push(raw);
      assert.equal(raw.includes(env.ACC_ROUTINE_WEBHOOK_KEY), false);
      const pointer = JSON.parse(raw) as { request_id: string; purpose: string; brief_page_id: string; result_page_id: string; transport: string; kind: string; brief_sha256: string };
      assert.equal(pointer.kind, "write_sample");
      assert.equal(pointer.transport, PRIVATE_WRITE);
      const brief = JSON.parse(pages.get(pointer.brief_page_id)?.chunks.join("") || "");
      briefs.push(brief);
      const result = respond(brief, pointer.request_id);
      if (brief.job === "topic_suggestions" && mode.topics) Object.assign(result, { topics: mode.topics(brief) });
      const page = pages.get(pointer.result_page_id);
      if (page) {
        page.pending = JSON.stringify(result);
        if (!mode.hold) page.lines = fence(page.pending, pointer.request_id);
      }
      return new Response("accepted", { status: 200 });
    }
    return new Response("missing", { status: 404 });
  };
  return {
    send, wires, briefs, pages,
    deliver(requestId: string) {
      for (const page of pages.values()) {
        if (page.pending.includes(requestId)) page.lines = fence(page.pending, requestId);
      }
    },
  };
}

function respond(brief: Record<string, unknown>, requestId: string) {
  const base = { v: 1, job: brief.job, request_id: requestId, status: "ok", generated_at: "2026-11-29T04:00:00.000Z" };
  if (brief.job === "topic_suggestions") {
    const topics = brief.refine
      ? [{ title: "A shorter weekly review", why: "The refined angle stays with the same habit." }]
      : [
        { title: "A short weekly review beats a perfect plan", why: "People stall when the review needs an hour." },
        { title: "Stop rewriting the plan after three lines", why: "The extra lines rarely change the next action." },
        { title: "Let a reader see one unfinished week", why: "A public review is more useful than a private polish." },
      ];
    return { ...base, topics };
  }
  if (brief.job === "interview_questions") {
    const count = Number(brief.count);
    const asked = new Set((Array.isArray(brief.session) ? brief.session : []).flatMap((item) => {
      const row = item as { source_type?: string; text?: string };
      return row.source_type === "ai_question" && row.text ? [row.text] : [];
    }));
    const questions = Array.from({ length: count }, (_, index) => ({ text: `What is still unfinished about the weekly review? ${asked.size + index + 1}` }));
    return { ...base, questions };
  }
  if (brief.job === "article_synthesis") {
    return {
      ...base, central_argument: "A three-line review is enough to choose the next action.",
      title_options: ["Three lines, then stop", "The review that stays short"],
      reader_problem: "The review grows until the week is gone.",
      outline: ["Name the week", "Keep three lines", "Stop"],
      emerging_arguments: ["Length is the thing that stalls the review."],
      personal_examples: ["A fictional launch kept a three-line review."],
      unresolved_questions: ["What does the reader do on Monday?"],
      gaps: ["No measurement of the short review yet."],
      knowledge_used: Array.isArray(brief.knowledge) ? (brief.knowledge as { id: string }[]).slice(0, 1).map((item) => item.id) : [],
    };
  }
  if (brief.job === "article_draft" || brief.job === "article_revision") {
    const knowledge = (Array.isArray(brief.knowledge) ? brief.knowledge : []) as { id: string; url?: string; text?: string }[];
    const page = knowledge.find((item) => item.id === `notion:${NOTION}`);
    const refs = page ? [{ id: page.id, label: "Weekly review note", url: page.url, use: "background", origin_url: ORIGIN }] : [];
    const body = brief.job === "article_revision"
      ? "The revised draft keeps his three lines and drops the perfect plan.\n\nA weekly review can stay short."
      : "The first draft starts from his three-line review.\n\nA weekly review can stay short.";
    return { ...base, ...(brief.job === "article_draft" ? { title: "Three lines, then stop" } : { note: "Tightened the close." }), body, refs, claims: [] };
  }
  const words = Array.from({ length: 80 }, (_, index) => index % 8 === 0 ? "review" : "line").join(" ");
  return {
    ...base, script: words, x_caption: "A weekly review can stay at three lines.",
    cues: [{ at: "open", show: "The paragraph that names the three lines." }],
    posts: [
      { angle: "The stall", text: "A perfect weekly review is how the week disappears." },
      { angle: "The stop", text: "Three lines, then do the first one." },
    ],
  };
}

async function runJob(db: DB, mock: ReturnType<typeof writer>, projectId: number, purpose: "topic_suggestions" | "interview_questions" | "article_synthesis" | "article_draft" | "article_revision" | "supporting_content", count?: number) {
  const sent = await dispatchArticle(db, env, mock.send, { projectId, purpose, count });
  assert.equal(sent.ok, true);
  if (!sent.ok) return sent;
  const refreshed = await refreshArticleRequest(db, env, mock.send, sent.requestId);
  assert.equal(refreshed?.status, "completed");
  return sent;
}

const passage = [{
  id: "notion:11111111-1111-4111-8111-111111111111",
  label: "Weekly review note",
  role: "external knowledge",
  url: "https://www.notion.so/11111111111141118111111111111111",
  text: "A weekly review can stay under ten minutes. https://example.com/weekly-review",
}];

test("broad discovery rotates authorized knowledge, grounds public signals and keeps the project optional", () => {
  const {db}=database();
  const id=createArticleProject(db);
  const project=saveEducation(db,0,{title:"Newsletter distribution",transformation:"Find more subscribers",gaps:"How to invite readers",reader:"A publisher",readerProblem:"No signups",areas:"Distribution",asset:"",status:"exploring",active:true});
  const now=new Date("2026-12-02T00:00:00Z");
  const roots=Array.from({length:4},(_,i)=>`00000000-1111-4222-8333-${String(i+1).padStart(12,"0")}`);
  saveAllowlist(db,roots.join("\n"));
  const insert=db.prepare("INSERT INTO knowledge_pages(notion_id,title,url,kind,body,synced_at) VALUES(?,?,?,'note',?,?)");
  const graph:Record<string,unknown>={};
  const labels=["Ethics", "Psychology", "Contemplation", "Operations"];
  for(const [area,root] of roots.entries()) {
    graph[root]={id:root,root,parent:"",title:labels[area],database:true};
    for(let i=0;i<8;i++){
      const uuid=`00000000-8888-4222-8333-${String(20+area*10+i).padStart(12,"0")}`;
      graph[uuid]={id:uuid,root,parent:root,title:labels[area],role:"external knowledge"};
      insert.run(uuid,labels[area]+" "+i,"https://www.notion.so/"+uuid,`A fictional research note about ${labels[area]} and the ${i} comparison.`,"2026-11-24");
    }
  }
  db.prepare("INSERT INTO settings(key,value) VALUES('notion_sync_graph_v1',?)").run(JSON.stringify(graph));
  applyTrending(db,{generated_at:"2026-12-01T00:00:00Z",topics:[{label:"Learning in public",posts:[
    { id:"2001",link:"https://x.com/reader/status/2001",text:"A reader compared practice groups.",created_at:"2026-12-01T00:00:00Z",views:80 },
    { id:"2002",link:"https://x.com/reader/status/2002",text:"An old perspective.",created_at:"2026-11-01T00:00:00Z" },
  ]}]});
  db.prepare("INSERT INTO study_sources(id,link,stamp,raw) VALUES(?,?,?,?)").run("3001","https://x.com/thedankoe/status/3001","2026-11-30T00:00:00Z",
    JSON.stringify({handle:"thedankoe",text:"Learning changes the cost of deliberation.",created_at:"2026-11-29T00:00:00Z",likes:19}));
  const reply={post_id:"4001",in_reply_to_post_id:"1001",url:"https://x.com/reader/status/4001",created_at:"2026-12-01T00:00:00Z",
    text:"What changed when the team tried the same review on a missed deadline?"};
  const feeds={comments:[],replies:[reply,{...reply,post_id:"4002",url:"https://x.com/reader/status/4002",in_reply_to_post_id:"9999"},
    {...reply,post_id:"4003",url:"https://x.com/reader/status/4003",text:"Great post!"}]};
  const uuid="00000000-0000-4000-8000-000000000188";
  const make=(topicMode:"broad"|"project"="broad")=>buildArticleBrief(db,id,"topic_suggestions",uuid,3,{topicMode},{now,discoveryFeeds:feeds})!;
  const first=make();
  assert.equal(first.education_active,null);
  assert.equal(first.education_note,undefined);
  assert.equal(first.discovery?.mode,"broad");
  assert.equal(first.discovery?.project_gaps[0].id,"project:"+project);
  assert.equal(first.discovery?.trends.find(item=>item.id==="trend:2001")?.current,true);
  assert.equal(first.discovery?.trends.find(item=>item.id==="trend:2002")?.current,false);
  assert.equal(first.discovery?.creator_posts[0].metrics.likes,19);
  assert.equal(first.discovery?.creator_posts[0].metrics.views,undefined);
  assert.deepEqual(first.discovery?.audience_replies.map(item=>item.id),["reply:4001"]);
  assert.match(first.discovery?.audience_replies[0].post_excerpt || "",/weekly review/);
  assert.deepEqual(first.knowledge.slice(0,4).map(item=>item.label.split(" ")[0]),labels);
  assert.ok(first.knowledge.every(item=>item.id.startsWith("notion:")), "Journal is optional and unsynced pages are excluded");
  claimArticleRequest(db,id,"topic_suggestions",3,uuid);
  updateArticleRequest(db,uuid,{status:"completed",briefJson:JSON.stringify(first),resultJson:JSON.stringify({topics:[{
    title:"An earlier title",central_idea:"Trace the cost of taking another decision.",
  }]})});
  const next=make();
  assert.notDeepEqual(next.knowledge.map(item=>item.id),first.knowledge.map(item=>item.id));
  assert.deepEqual(next.avoid_arguments,["Trace the cost of taking another decision."]);
  const focused=make("project");
  assert.equal(focused.discovery?.mode,"project");
  assert.equal(focused.education_active?.transformation,"Find more subscribers");
  const topic={title:"A cost worth explaining",why:"The evidence supplies a case.",central_idea:"Trace the cost of taking another decision.",
    reader_change:"Recognize the decision as a cost.",unique_perspective:"Compare a documented trade-off.",basis:"demand_led",evidence_ids:["trend:2001"]};
  const raw={v:1,job:"topic_suggestions",status:"ok",request_id:uuid,generated_at:now.toISOString()};
  const parse=(item:object,avoidArguments?:string[])=>parseArticleDelivery({
    purpose:"topic_suggestions",count:1,requestId:uuid,raw:{...raw,topics:[item]},asked:[],passages:[],
    topicEvidence:discoveryEvidence(first,passagesFromBrief(first)),avoidArguments,
  });
  assert.equal(parse(topic).ok,true);
  assert.equal(parse({...topic,evidence_ids:["trend:2002"]}).ok,false);
  assert.equal(parse({...topic,evidence_ids:["trend:missing"]}).ok,false);
  assert.equal(parse({...topic,evidence_ids:["reply:4001"]}).ok,false);
  assert.equal(parse({...topic,basis:"audience_led",evidence_ids:["reply:4001"]}).ok,true);
  assert.equal(parse(topic,next.avoid_arguments).ok,false);
});

test("a rich recommendation is stored with excerpts and links from the exact mock delivery brief", async () => {
  const {db}=database();
  const id=createArticleProject(db);
  saveAllowlist(db,NOTION);
  db.prepare("UPDATE knowledge_pages SET synced_at=? WHERE notion_id=?").run("2026-11-27",NOTION);
  const mock=writer({topics:()=>[{
    title:"The overlooked cost of a second decision",why:"Week planning carries a repeated choice.",
    central_idea:"A shorter review can prevent reopening a settled choice.",reader_change:"Separate making a plan from relitigating one.",
    unique_perspective:"Use the note on short reviews to examine decision churn.",basis:"knowledge_led",
    evidence_ids:["notion:"+NOTION],url:"https://example.test/invented",
  }]});
  const noProject=await dispatchArticle(db,env,mock.send,{projectId:id,purpose:"topic_suggestions",topicMode:"project"});
  assert.equal(noProject.ok,false);
  assert.equal(mock.wires.length,0);
  const sent=await dispatchArticle(db,env,mock.send,{projectId:id,purpose:"topic_suggestions",refine:{title:"A shorter review",note:"Explore decision costs"}});
  assert.ok(sent.ok);
  assert.equal((await refreshArticleRequest(db,env,mock.send,sent.requestId))?.status,"completed");
  const saved=articleView(db,id)?.suggestions[0];
  assert.equal(saved?.basis,"knowledge_led");
  assert.equal(saved?.reader_change,"Separate making a plan from relitigating one.");
  assert.equal(saved?.evidence?.[0].url,passage[0].url);
  assert.equal(saved?.evidence?.[0].excerpt,passage[0].text);
  assert.ok(articleView(db,id)?.discoveryLimitations?.some(item=>item.includes("No recent verified trend")));
  assert.equal(mock.wires.length,1);
});

test("fixture envelopes match the article contract", () => {
  const read = (name: string) => JSON.parse(fs.readFileSync(new URL(`./fixtures/article/${name}`, import.meta.url), "utf8"));
  const topics = read("topic-suggestions.json");
  assert.equal(parseArticleDelivery({ purpose: "topic_suggestions", requestId: topics.request_id, count: 3, raw: topics, asked: [], passages: [] }).ok, true);
  const question = read("interview-questions.json");
  assert.equal(parseArticleDelivery({ purpose: "interview_questions", requestId: question.request_id, count: 1, raw: question, asked: [], passages: [] }).ok, true);
  const synthesis = read("synthesis.json");
  assert.equal(parseArticleDelivery({ purpose: "article_synthesis", requestId: synthesis.request_id, count: 0, raw: synthesis, asked: [], passages: passage }).ok, true);
  const draft = read("draft.json");
  assert.equal(parseArticleDelivery({ purpose: "article_draft", requestId: draft.request_id, count: 0, raw: draft, asked: [], passages: passage }).ok, true);
  const support = read("supporting.json");
  assert.equal(parseArticleDelivery({ purpose: "supporting_content", requestId: support.request_id, count: 0, raw: support, asked: [], passages: [] }).ok, true);
  const limited = read("usage-limit.json");
  const rejection = parseArticleDelivery({ purpose: "interview_questions", requestId: limited.request_id, count: 1, raw: limited, asked: [], passages: [] });
  assert.equal(rejection.ok, false);
  if (!rejection.ok) assert.equal(rejection.usageLimit, true);
  const vague = { ...limited, error: { code: "provider_down", detail: "no Grok Bot usage available" } };
  const other = parseArticleDelivery({ purpose: "interview_questions", requestId: vague.request_id, count: 1, raw: vague, asked: [], passages: [] });
  assert.equal(other.ok, false);
  if (!other.ok) assert.equal(other.usageLimit, false);
});

test("daily article flow keeps exact answers and recovers without a second run", async () => {
  const { db, file } = database();
  const mock = writer();
  const before = listJournal(db).length;
  const id = createArticleProject(db);
  await runJob(db, mock, id, "topic_suggestions");
  const topicBrief = mock.briefs.at(-1)!;
  assert.equal(topicBrief.job, "topic_suggestions");
  assert.ok(JSON.stringify(topicBrief.published).includes("post:1001"));
  assert.equal(JSON.stringify(topicBrief).includes("Zebra habitats"), false);
  assert.deepEqual(topicBrief.pillars, ["building yourself", "building your audience", "building your business"]);
  const suggestions = articleView(db, id)!.suggestions;
  assert.equal(suggestions.length, 3);
  setArticleTopic(db, id, suggestions[0].title, suggestions[0].why);
  await runJob(db, mock, id, "interview_questions", 5);
  const firstBrief = mock.briefs.at(-1)!;
  assert.equal(firstBrief.count, 5);
  assert.match(String(firstBrief.guidance), /five new questions/);
  const firstQuestions = turnsOf(db, id).filter((turn) => turn.sourceType === "ai_question");
  assert.equal(firstQuestions.length, 5);
  const saved = saveArticleAnswer(db, id, firstQuestions[0].id, `  ${ANSWER}  `, "");
  assert.equal(saved.ok, true);
  assert.equal(turnsOf(db, id).find((turn) => turn.sourceType === "founder_answer")?.text, `  ${ANSWER}  `);
  const conflict = saveArticleAnswer(db, id, firstQuestions[0].id, "replaced", "not the saved text");
  assert.equal(conflict.ok, false);
  assert.equal(turnsOf(db, id).find((turn) => turn.sourceType === "founder_answer")?.text, `  ${ANSWER}  `);
  const rest = ["The second answer stays specific.", "Monday stays small.", "I do not add a fourth line.", "The reader can copy the three lines."];
  rest.forEach((extra, index) => saveArticleAnswer(db, id, firstQuestions[index + 1].id, extra, ""));
  assert.equal(answeredCount(db, id), 5);
  assert.equal(articleView(db, id)?.showBatch, true);
  setArticleInstructions(db, id, "Challenge the Monday line.");
  const asked = new Set(firstQuestions.map((turn) => turn.text));
  await runJob(db, mock, id, "interview_questions", 5);
  const batch = mock.briefs.at(-1)!;
  assert.equal(batch.count, 5);
  assert.equal(batch.custom_instruction, "Challenge the Monday line.");
  assert.equal(JSON.stringify(batch.session).includes(`  ${ANSWER}  `), true);
  for (const extra of rest) assert.equal(JSON.stringify(batch.session).includes(extra), true);
  assert.equal(JSON.stringify(batch).includes("Zebra habitats"), false);
  assert.ok((batch.knowledge as { id: string }[]).some((item) => item.id === `notion:${NOTION}`));
  const added = turnsOf(db, id).filter((turn) => turn.sourceType === "ai_question" && !asked.has(turn.text));
  assert.equal(added.length, 5);
  assert.equal(new Set(turnsOf(db, id).filter((turn) => turn.sourceType === "ai_question").map((turn) => turn.text)).size, asked.size + 5);
  const openAnswers = turnsOf(db, id).filter((turn) => added.some((question) => question.position + 1 === turn.position) && turn.sourceType === "founder_answer" && !turn.text.trim());
  assert.equal(openAnswers.length, 5);
  assert.equal(markArticleReady(db, id), true);
  assert.equal(articleView(db, id)?.status, "ready");
  assert.equal(turnsOf(db, id).find((turn) => turn.sourceType === "founder_answer")?.text, `  ${ANSWER}  `);

  const wiresBeforeReject = mock.wires.length;
  const rejected = await dispatchArticle(db, env, mock.send, { projectId: id, purpose: "interview_questions", count: 1 });
  assert.equal(rejected.ok, true);
  if (!rejected.ok) return;
  const page = [...mock.pages.values()].find((item) => item.pending.includes(rejected.requestId));
  assert.ok(page);
  const repeated = turnsOf(db, id).find((turn) => turn.sourceType === "ai_question")!.text;
  page.lines = ["```json", JSON.stringify({ v: 1, job: "interview_questions", request_id: rejected.requestId, status: "ok", generated_at: "2026-11-29T04:00:00.000Z", questions: [{ text: repeated }] }), "```", `ACC COMPLETE ${rejected.requestId}`];
  const repeat = await refreshArticleRequest(db, env, mock.send, rejected.requestId);
  assert.equal(repeat?.status, "rejected");
  assert.equal(repeat?.errorCode, "repeated_question");
  assert.equal(turnsOf(db, id).filter((turn) => turn.sourceType === "ai_question" && turn.text === repeated).length, 1);
  assert.equal(mock.wires.length, wiresBeforeReject + 1);

  assert.equal(markArticleReady(db, id), true);
  const tomorrow = shiftDay(istDate(), 1);
  db.close();
  const reopened = openDatabase(file);
  assert.equal(listJournal(reopened).length, before);
  assert.equal(morningArticle(reopened, istDate()), null);
  assert.equal(morningArticle(reopened, tomorrow)?.id, id);
  assert.equal(morningArticle(reopened, shiftDay(tomorrow, 4))?.id, id);
  assert.equal(turnsOf(reopened, id).find((turn) => turn.sourceType === "founder_answer")?.text, `  ${ANSWER}  `);
  const found = retrieve(reopened, "three-line fictional launch");
  assert.ok(found.some((hit) => hit.notionId.startsWith(`answer:${id}:`)));

  const again = writer();
  await runJob(reopened, again, id, "article_synthesis");
  assert.equal(morningArticle(reopened, tomorrow)?.id, id);
  const view = articleView(reopened, id)!;
  assert.equal(view.pieces.find((piece) => piece.key === "central_argument")?.proposed, "A three-line review is enough to choose the next action.");
  assert.equal(turnsOf(reopened, id).find((turn) => turn.sourceType === "founder_answer")?.text, `  ${ANSWER}  `);
  saveArticleDecision(reopened, id, "central_argument", "edited", "Three lines are enough. The perfect plan is the stall.", "Too abstract.");
  const learned = reopened.prepare("SELECT action FROM writing_events WHERE scope=?").all(`article:${id}`) as { action: string }[];
  assert.ok(learned.some((event) => event.action === "saved"));
  await runJob(reopened, again, id, "article_draft");
  const drafted = articleView(reopened, id)!;
  const first = drafted.versions.find((version) => version.sourceType === "ai_draft")!;
  assert.equal(drafted.currentVersionId, first.id);
  await runJob(reopened, again, id, "article_revision");
  const revised = articleView(reopened, id)!;
  assert.equal(revised.currentVersionId, first.id);
  assert.equal(revised.versions.find((version) => version.id === first.id)?.body, first.body);
  assert.ok(revised.versions.some((version) => version.id !== first.id && version.body !== first.body));
  assert.equal(approveArticle(reopened, id, first.id), true);
  await runJob(reopened, again, id, "supporting_content");
  const ready = articleView(reopened, id)!;
  assert.ok(ready.support);
  assert.equal(ready.support?.posts.length, 2);
  assert.notEqual(ready.support?.posts[0].angle, ready.support?.posts[1].angle);
  const next = createArticleProject(reopened);
  setArticleTopic(reopened, next, "A different habit", "");
  assert.equal(morningArticle(reopened, tomorrow), null);
  markArticleDeveloping(reopened, id);
  setArticleIntended(reopened, next, tomorrow);
  assert.equal(markArticleReady(reopened, next), true);
  assert.equal(morningArticle(reopened, tomorrow)?.id, next);
});

test("a late result is recovered by request id and failures keep the latest answer", async () => {
  const { db } = database();
  const held = writer({ hold: true });
  const id = createArticleProject(db);
  setArticleTopic(db, id, "A short weekly review beats a perfect plan", "Worth a morning.");
  const first = await dispatchArticle(db, env, held.send, { projectId: id, purpose: "interview_questions", count: 1 });
  const second = await dispatchArticle(db, env, held.send, { projectId: id, purpose: "interview_questions", count: 1 });
  assert.equal(first.ok && second.ok, true);
  if (!first.ok || !second.ok) return;
  assert.equal(first.requestId, second.requestId);
  assert.equal(held.wires.length, 1);
  let state = await refreshArticleRequest(db, env, held.send, first.requestId);
  assert.equal(state?.status, "awaiting_response");
  held.deliver(first.requestId);
  state = await refreshArticleRequest(db, env, held.send, first.requestId);
  assert.equal(state?.status, "completed");
  assert.equal(held.wires.length, 1);
  const question = turnsOf(db, id).find((turn) => turn.sourceType === "ai_question")!;
  saveArticleAnswer(db, id, question.id, ANSWER, "");

  const limited = writer();
  const sent = await dispatchArticle(db, env, limited.send, { projectId: id, purpose: "interview_questions", count: 1 });
  assert.equal(sent.ok, true);
  if (!sent.ok) return;
  const page = [...limited.pages.values()].find((item) => item.pending.includes(sent.requestId));
  assert.ok(page);
  page.lines = ["```json", JSON.stringify({ v: 1, job: "interview_questions", request_id: sent.requestId, status: "rejected", generated_at: "2026-11-29T04:00:00.000Z", error: { code: "usage_limit", detail: "no Grok Bot usage available" } }), "```", `ACC COMPLETE ${sent.requestId}`];
  const usage = await refreshArticleRequest(db, env, limited.send, sent.requestId);
  assert.equal(usage?.status, "usage_limit");
  assert.equal(turnsOf(db, id).find((turn) => turn.sourceType === "founder_answer")?.text, ANSWER);

  const quiet = writer({ hold: true });
  const pending = await dispatchArticle(db, env, quiet.send, { projectId: id, purpose: "interview_questions", count: 1 });
  assert.equal(pending.ok, true);
  if (!pending.ok) return;
  db.prepare("UPDATE article_requests SET sent_at=? WHERE request_id=?").run("2020-01-01T00:00:00.000Z", pending.requestId);
  const timed = await refreshArticleRequest(db, env, quiet.send, pending.requestId, new Date("2020-01-01T00:20:00.000Z"));
  assert.equal(timed?.status, "timed_out");
  assert.notEqual(timed?.status, "usage_limit");
  assert.equal(turnsOf(db, id).find((turn) => turn.sourceType === "founder_answer")?.text, ANSWER);
  quiet.deliver(pending.requestId);
  const recovered = await refreshArticleRequest(db, env, quiet.send, pending.requestId, new Date("2020-01-01T00:21:00.000Z"));
  assert.equal(recovered?.status, "completed");
  assert.equal(quiet.wires.length, 1);
});

test("an open article request does not let Study send another writer run", async () => {
  const { db } = database();
  const mock = writer({ hold: true });
  const id = createArticleProject(db);
  setArticleTopic(db, id, "A short weekly review beats a perfect plan", "");
  await dispatchArticle(db, env, mock.send, { projectId: id, purpose: "interview_questions", count: 1 });
  let posts = 0;
  const sample = await requestWriteSample(db, env, async () => { posts += 1; return new Response("{}"); }, {
    pattern: "Show the work", example: "https://x.com/ada/status/1", journal_today: false, journal_id: 0,
  });
  assert.equal(posts, 0);
  assert.equal(sample.sent, false);
  assert.match(db.prepare("SELECT value FROM settings WHERE key='write_sample_note'").get()?.value as string, /article request/);
});

test("a bad quotation is rejected and an unsent workflow does not call the webhook", async () => {
  const { db } = database();
  const mock = writer();
  const id = createArticleProject(db);
  setArticleTopic(db, id, "A short weekly review beats a perfect plan", "");
  const sent = await dispatchArticle(db, env, mock.send, { projectId: id, purpose: "article_draft" });
  assert.equal(sent.ok, true);
  if (!sent.ok) return;
  const page = [...mock.pages.values()].find((item) => item.pending.includes(sent.requestId));
  assert.ok(page);
  const bad = { v: 1, job: "article_draft", request_id: sent.requestId, status: "ok", generated_at: "2026-11-29T04:00:00.000Z", title: "Bad quote", body: "He said it.", refs: [{ id: `notion:${NOTION}`, label: "Weekly review note", url: "https://www.notion.so/11111111111141118111111111111111", use: "background", origin_url: "https://example.com/not-in-the-brief" }], claims: [] };
  page.lines = ["```json", JSON.stringify(bad), "```", `ACC COMPLETE ${sent.requestId}`];
  const rejected = await refreshArticleRequest(db, env, mock.send, sent.requestId);
  assert.equal(rejected?.status, "rejected");
  assert.equal(rejected?.errorCode, "attribution");
  assert.equal(articleView(db, id)?.versions.length, 0);
  const off = await dispatchArticle(db, { ...env, ARTICLE_WORKFLOW: "0" }, mock.send, { projectId: id, purpose: "article_draft" });
  assert.equal(off.ok, false);
  assert.equal(mock.wires.length, 1);
  recordSent(db, "manual post stays on the existing path");
  assert.equal(db.prepare("SELECT status FROM content_sends WHERE text LIKE 'manual post%'").get()?.status, "waiting");
});

test("interview briefs keep the full answer when optional knowledge is large", () => {
  const { db } = database();
  const id = createArticleProject(db);
  setArticleTopic(db, id, "A short weekly review beats a perfect plan", "");
  const huge = "weekly review ".repeat(5000);
  db.prepare("UPDATE knowledge_pages SET body=? WHERE notion_id=?").run(huge + ORIGIN, NOTION);
  const brief = buildArticleBrief(db, id, "interview_questions", "00000000-0000-4000-8000-000000000777", 1);
  assert.ok(brief);
  assert.equal(JSON.stringify(brief).includes("Zebra habitats"), false);
  assert.ok(Buffer.byteLength(JSON.stringify(brief)) <= 180_000);
});


test("article drafting carries synthesis, method and voice without treating craft as factual evidence", () => {
  const {db}=database();
  const id=createArticleProject(db);
  setArticleTopic(db,id,"A weekly review that changes tomorrow's decision","");
  const requestId="00000000-0000-4000-8000-000000000789";
  const knowledgeId="notion:"+NOTION;
  saveAllowlist(db,[VOICE_PAGE_ID,WRITING_PAGE_ID,NOTION].join("\n"));
  const update=db.prepare(`INSERT INTO knowledge_pages(body,notion_id,title,url,kind,synced_at)
    VALUES(?,?,'Writing reference','','note','2026-11-20')
    ON CONFLICT(notion_id) DO UPDATE SET body=excluded.body,synced_at=excluded.synced_at`);
  update.run("1. Frameworks\nFramework selection [A]: Choose an inquiry for a genuine open question.\nStep 3 — Choose one method or plain.",WRITING_PAGE_ID);
  update.run("1. Voice-learning evidence and boundaries\nSpoken-raw long form: short paragraphs and actual inner thought.",VOICE_PAGE_ID);
  storeSynthesis(db,id,requestId,{
    central_argument:"Review a decision before choosing the next one.",
    reader_problem:"A review has become busywork.",
    title_options:["Review the decision","A review that changes the next step"],
    outline:["Recall the judgment","Explain what would change it"],
    emerging_arguments:[],personal_examples:[],unresolved_questions:["Did it work for another small team?"],
    gaps:["No measured time savings"],knowledge_used:[knowledgeId],
  });
  const brief=buildArticleBrief(db,id,"article_draft",requestId,1);
  assert.ok(brief);
  assert.match(brief.method_reference?.writing_methods || "",/genuine open question/);
  assert.match(brief.method_reference?.voice_long_form || "",/actual inner thought/);
  assert.match(brief.reader_transformation || "",/after-understanding/);
  assert.equal(brief.synthesis_context?.central_argument,"Review a decision before choosing the next one.");
  assert.deepEqual(brief.synthesis_context?.knowledge_used,[knowledgeId]);
  assert.match(brief.synthesis_context?.for_vb_only || "",/not draft material/);
  assert.equal(brief.knowledge[0]?.id,knowledgeId);
  assert.ok(!brief.knowledge.some(page=>[VOICE_PAGE_ID,WRITING_PAGE_ID].some(craft=>page.id.endsWith(craft))));
});
