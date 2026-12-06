import { STUDY_CREATORS, openStudyDraft, studyDrafts, studyExamples, saveStudyDraft, preserveConflictingOutline } from "../lib/study";
import { addIdea, listIdeas } from "../lib/content";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { LIBRARY_ROWS } from "../lib/content-library";
import { linesForStep, noteLines, patternSteps } from "../lib/pattern-flow";
import { listKnowledge, refreshNotionNotes, saveAllowlist } from "../lib/knowledge";
import { VOICE_PAGE_ID } from "../lib/seed";
import { acceptWriteSample, cachedSample, saveSample, builtFrom, pendingSample, readSampleLive, requestWriteSample, SAMPLE_NOT_READY, SAMPLE_POST_FAILED, SAMPLE_SETUP, sampleKey, sampleNote } from "../lib/write-sample";
import { istStamp } from "../lib/ist";
import { clockLabel, statusText, SAMPLE_SLOW_SECONDS } from "../lib/sample-clock";
import { pullWriteSample } from "../lib/feed-issues";
import { agoLabel, applyMyPosts, applyOutliers, bestScores, draftOf, listOutliers, listSends, patternChoices, placeTheme, recordSent, saveCompass, saveDraft, saveJournal, saveLibraryPattern, saveWeekly, savedPosts, weekConversations, weeklyFacts, weeklyOf, weekStart } from "../lib/content";
import { XStudyCard } from "../components/x-post-card";
import { postIntent, replyIntent } from "../lib/xguard";
import { openDailyBatch, requestMyPosts, requestOutliers } from "../lib/network5";
import { setSetting } from "../lib/sql";
import { applyTrending, trendingBoard } from "../lib/content";
import { requestTrending } from "../lib/network5";
import { buildMyPosts } from "../scripts/content/my-posts.mjs";
import { qualifyOutliers } from "../scripts/content/outliers.mjs";
import { groupTrending } from "../scripts/content/trending.mjs";
import { tempDb } from "./helpers";
import { generateStudyDraft, studyWriteNote, useStudyExample } from "../lib/study-writer";

const writerEnv = {ACC_ROUTINE_WEBHOOK_URL:"https://writer.invalid", ACC_ROUTINE_WEBHOOK_KEY:"fixture"};

test("Study requests finished formats with attributed historical evidence and reopens the cached draft", async () => {
  const db = tempDb();
  const older = saveJournal(db,"I value permission to email readers more than a public follower count.",undefined,new Date("2025-01-02T12:00:00Z"));
  saveJournal(db,"I went grocery shopping today.");
  addIdea(db,"Email gives readers a way to reply directly.","you");
  const idea = listIdeas(db)[0];
  const page = "abcd1234-1234-1234-1234-123456789abc";
  saveAllowlist(db,page);
  const insert = db.prepare("INSERT INTO knowledge_pages(notion_id,title,url,kind,body,synced_at) VALUES(?,?,'','note',?,?)");
  insert.run(page,"Reader conversations","Ask email readers a question they can reply to.","2026-01-01");
  insert.run("unlisted","Private other page","Unlisted email material","2026-01-01");
  const formats = [
    ["short post","short_post","Followers show a count. Email invites a reply. Ask readers one question."],
    ["long post","long_post","A follower count tells me little.\n\nEmail opens a conversation when I ask a specific question.\n\nStart with one question readers can answer."],
    ["thread","thread","1. An audience count leaves a question unanswered.\n\n2. What would readers say back? Email gives them a place to reply."],
    ["article","article","Reach leaves a question unanswered.\n\n## Make room for replies\nAn email can end with a question.\n\n## Learn by listening\nRead the answers before planning the next issue.\n\nGive readers a reason to reply."],
    ["video","video_script","Scene: At a desk.\nDialogue: What can a follower count tell us?\nVisual: Sketch a reply arrow.\nDialogue: Give one reader a way to answer."],
  ];
  for (const [index,[tag,format,sample]] of formats.entries()) {
    const link = "https://x.com/thedankoe/status/" + (9300+index);
    applyOutliers(db,[{handle:"thedankoe",link,format:tag,text:"What makes email useful to readers?",hook:"A specific question"}]);
    let calls = 0;
    const send: typeof fetch = async (_, init) => {
      calls++;
      const body = JSON.parse(String(init?.body));
      assert.equal(body.kind,"write_sample");
      assert.equal(body.example,link);
      assert.equal(body.study_draft.format,format);
      assert.match(body.study_draft.observations,/specific question/);
      assert.match(body.study_draft.instructions,/Never invent/);
      if (format==="video_script") assert.match(body.study_draft.missing_evidence,/transcript/);
      assert.equal(body.study_draft.founder_sources[0].id,"idea:"+idea.id);
      assert(body.study_draft.founder_sources.some((source:{id:string})=>source.id==="journal:"+older));
      assert.deepEqual(body.study_draft.notion_sources.map((source:{id:string})=>source.id),["notion:"+page]);
      assert.doesNotMatch(JSON.stringify(body),/grocery|Unlisted email material/);
      return new Response(null,{status:202});
    };
    const [a,b] = await Promise.all([useStudyExample(db,writerEnv,send,link,idea.id),useStudyExample(db,writerEnv,send,link,idea.id)]);
    assert.equal(a,b);
    const pending = pendingSample(db);
    assert.ok(pending);
    const delivery = {generated_at:new Date().toISOString(),request_id:pending.requestId,pattern:pending.pattern,
      draft_format:format,sample,sources:["idea:"+idea.id,"journal:"+older,"notion:"+page]};
    assert.equal(acceptWriteSample(db,{...delivery,request_id:"wrong"}).matched,false);
    assert.equal(acceptWriteSample(db,delivery).matched,true);
    const result = cachedSample(db,"study-outline:"+a);
    assert.equal(result?.sample,sample);
    assert.deepEqual(result?.sources,[`Idea Bank #${idea.id}`,`Journal #${older} · 2025-01-02`,"Notion · Reader conversations"]);
    assert.equal(await useStudyExample(db,writerEnv,send,link,idea.id),a);
    await generateStudyDraft(db,writerEnv,send,a,true);
    assert.equal(calls,1);
  }
});

test("Study retries only explicitly and rejects legacy or unattributed replies without touching edits", async () => {
  const db = tempDb();
  const link = "https://x.com/AlexFinn/status/98760";
  applyOutliers(db,[{handle:"AlexFinn",link,format:"thread",text:"An email tutorial"}]);
  let calls = 0;
  const fail: typeof fetch = async () => { calls++; return new Response(null,{status:502}); };
  const send: typeof fetch = async () => { calls++; return new Response(null,{status:202}); };
  const id = await useStudyExample(db,writerEnv,fail,link);
  assert.equal(calls,0);
  assert.match(studyWriteNote(db,id),/No relevant/);
  const source = saveJournal(db,"Email questions invite replies");
  await generateStudyDraft(db,writerEnv,fail,id,true);
  assert.equal(calls,1);
  assert.match(studyWriteNote(db,id),/Failed/);
  assert.equal(sampleNote(db),"");
  await useStudyExample(db,writerEnv,send,link);
  assert.equal(calls,1);
  for (const invalid of [{sources:["journal:"+source]}, {draft_format:"article",sources:["journal:"+source]}, {draft_format:"thread",sources:["journal:unknown"]}]) {
    await generateStudyDraft(db,writerEnv,send,id,true);
    const data = {request_id:pendingSample(db)!.requestId,generated_at:"",pattern:"test",sample:"Unsupported response",...invalid};
    assert.equal(acceptWriteSample(db,data).matched,false);
    assert.equal(cachedSample(db,"study-outline:"+id),null);
    assert.match(studyWriteNote(db,id),/incompatible/);
  }
  await generateStudyDraft(db,writerEnv,send,id,true);
  assert.ok(saveStudyDraft(db,id,0,"My edited version"));
  const pending = pendingSample(db)!;
  assert.ok(acceptWriteSample(db,{request_id:pending.requestId,generated_at:"",pattern:pending.pattern,draft_format:"thread",
    sample:"1. Ask a real question.\n\n2. Leave a way to reply.",sources:["journal:"+source]}).matched);
  assert.equal(studyDrafts(db).find(d=>d.id===id)?.body,"My edited version");
  assert.equal(draftOf(db).draft,"");
});

test("pending Study drafts share one writer and a failed GitHub read can recover without another generation", async () => {
  const db = tempDb();
  const links = [98001,98002].map(id=>"https://x.com/AlexFinn/status/"+id);
  const journal = saveJournal(db,"My best email conversations start with a question.");
  applyOutliers(db, links.map(link=>({link,handle:"AlexFinn",format:"short post",text:"Start an email conversation"})));
  let posts = 0;
  const writer: typeof fetch = async () => { posts++; return new Response(null,{status:202}); };
  const first = await useStudyExample(db,writerEnv,writer,links[0]);
  const waiting = pendingSample(db)!;
  const other = await useStudyExample(db,writerEnv,writer,links[1]);
  assert.match(studyWriteNote(db,other),/Another Write/);
  assert.equal(posts,1);
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"acc-study-result-"));
  const env = {GITHUB_TOKEN:"fixture"};
  const offline = await readSampleLive(db,env,async()=>new Response(null,{status:503}),new Date(),root);
  assert.equal(offline.phase,"failed");
  assert.equal(pendingSample(db)?.requestId,waiting.requestId);
  const urls: string[] = [];
  const live = await readSampleLive(db,env,async (url)=>{
    urls.push(String(url));
    if (urls.length===1) return Response.json([],{headers:{link:'<next>; rel="next"'}});
    return Response.json([{title:"acc-feed/write_sample.json",body:JSON.stringify({
      request_id:waiting.requestId,pattern:waiting.pattern,generated_at:new Date().toISOString(),draft_format:"short_post",
      sample:"An email can start a conversation. End with a question a reader can answer.",sources:["journal:"+journal]
    })}]);
  }, new Date(),root);
  assert.equal(live.phase,"ready");
  assert.match(urls[1],/page=2$/);
  assert.equal(cachedSample(db,"study-outline:"+first)?.sample,live.sample);
  assert.equal(await useStudyExample(db,writerEnv,writer,links[1]),other);
  assert.equal(posts,1);
  await generateStudyDraft(db,writerEnv,writer,other,true);
  assert.equal(posts,2);
  assert.notEqual(pendingSample(db)?.requestId,waiting.requestId);
});

test("a known post date becomes a real age, and a blank date stays blank", () => {
  assert.equal(agoLabel("Nov 18, 2026, 02:17 IST", "2026-11-22"), "4d");
  assert.equal(agoLabel("2026-11-22T08:00:00+05:30", "2026-11-22"), "today");
  assert.equal(agoLabel("not a date", "2026-11-22"), "");
});

test("best is half reach and half replies, and a blank is not zero", () => {
  const scores = bestScores([
    { id: "a", views: 200, usual: 100, replies: 10, signups: null },
    { id: "b", views: 100, usual: 100, replies: 2, signups: null },
    { id: "c", views: null, usual: 100, replies: 10, signups: null },
  ]);
  assert.equal(scores.get("a"), 1);
  assert.equal(scores.get("b"), 0.35);
  assert.equal(scores.get("c"), 1);
  const withSignups = bestScores([
    { id: "a", views: 100, usual: 100, replies: 0, signups: 4 },
    { id: "b", views: 100, usual: 100, replies: 0, signups: 2 },
  ]);
  assert.ok((withSignups.get("a") || 0) > (withSignups.get("b") || 0));
});

test("the outlier script keeps creators at 3x and drops brands and short posts", () => {
  const rows = qualifyOutliers([
    { handle: "simonowens", views: 1957, usual: 216, user: { username: "simonowens" }, link: "https://x.com/simonowens/status/1" },
    { handle: "beehiiv", views: 17304, usual: 4098.5, user: { username: "beehiiv" }, link: "https://x.com/beehiiv/status/2" },
    { handle: "quiet", views: 200, usual: 100, user: { username: "quiet", account_type: "company" }, link: "https://x.com/quiet/status/3" },
    { handle: "small", views: 20, usual: 10, user: { username: "small" }, link: "https://x.com/small/status/4" },
  ]);
  assert.deepEqual(rows.map((row) => row.handle), ["simonowens"]);
});

test("the seeded library is the 8 creator rows, with Chase flagged and beehiiv gone", () => {
  const db = tempDb();
  const rows = listOutliers(db);
  assert.equal(rows.length, 8);
  assert.equal(rows.some((row) => row.handle === "beehiiv"), false);
  const chase = rows.find((row) => row.handle === "ecomchasedimond");
  const source = LIBRARY_ROWS.find((row) => row.handle === "ecomchasedimond");
  assert.equal(chase?.link, source?.link);
  assert.equal(chase?.usual, source?.usual);
  assert.equal(chase?.usualN, source?.usualN);
  assert.equal(chase?.usualRange, source?.usualRange);
  assert.equal(chase?.ratio, source?.ratio);
  assert.equal(chase?.hook, source?.hook);
  assert.equal(chase?.pattern, source?.pattern);
  assert.equal(chase?.hypothesis, source?.hypothesis);
  assert.equal(chase?.measuredAsOf, source?.measuredAsOf);
  assert.equal(chase?.flag, "");
  assert.equal(chase?.views, 603768);
  assert.equal(chase?.ratio, source?.ratio);
  assert.equal(chase?.replies, 97);
  assert.equal(chase?.reposts, 931);
  assert.equal(chase?.likes, 7773);
  assert.equal(chase?.bookmarks, 16466);
  assert.equal(chase?.images.length, 11);
  assert.equal(chase?.images.every((item) => item.type === "photo"), true);
  assert.equal(chase?.excerpt.includes("t.co"), false);
  assert.equal(chase?.excerpt.includes("…"), false);
  assert.match(chase?.avatar || "", /_400x400/);
  const tyler = rows.find((row) => row.link.endsWith("2123788839990735100"));
  assert.ok((tyler?.excerpt.length || 0) > 500);
  assert.equal(tyler?.excerpt.endsWith("…"), false);
  const video = rows.find((row) => row.link.endsWith("2120518450959491387"));
  assert.equal(video?.images[0]?.type, "video");
  assert.match(video?.images[0]?.preview || "", /pbs\.twimg\.com/);
  const harry = rows.find((row) => row.handle === "harrydry");
  assert.equal(harry?.quoteHandle, "david_perell");
  const simon = rows.find((row) => row.handle === "simonowens");
  assert.equal(simon?.usualNote, LIBRARY_ROWS[0].usualNote);
});

test("my_posts dedupes by id and the baseline is a number, not library rows", () => {
  const raw = [
    { id: "10", text: "A standalone post.", created_at: "2026-11-22T08:00:00Z", conversation_id: "10", public_metrics: { impression_count: 100, reply_count: 2, retweet_count: 1, like_count: 4 } },
    { id: "10", text: "A standalone post.", created_at: "2026-11-22T08:00:00Z", conversation_id: "10", public_metrics: { impression_count: 100, reply_count: 2, retweet_count: 1, like_count: 4 } },
    { id: "11", text: "A reply.", created_at: "2026-11-22T09:00:00Z", conversation_id: "9", in_reply_to_user_id: "5", public_metrics: { impression_count: 5, reply_count: 0, retweet_count: 0, like_count: 0 } },
  ];
  const baseline = [
    { id: "1", text: "Old.", created_at: "2026-11-20T08:00:00Z", conversation_id: "1", public_metrics: { impression_count: 40 } },
    { id: "2", text: "Older.", created_at: "2026-11-19T08:00:00Z", conversation_id: "2", public_metrics: { impression_count: 80 } },
  ];
  const built = buildMyPosts(raw, baseline);
  assert.equal(built.posts.length, 1);
  assert.equal(built.posts[0].id, "10");
  assert.equal(built.posts[0].views, 100);
  assert.equal(built.posts[0].replies, 2);
  assert.equal(built.baseline, 60);
  const db = tempDb();
  applyMyPosts(db, built);
  applyMyPosts(db, built);
  assert.equal(savedPosts(db).length, 1);
  assert.equal(listOutliers(db).some((row) => /\/status\/(1|2|10)$/.test(row.link)), false);
  assert.equal(listOutliers(db).length, 8);
  applyOutliers(db, [{ handle: "beehiiv", views: 100, usual: 10, user: { username: "beehiiv" }, link: "https://x.com/beehiiv/status/9" }]);
  assert.equal(listOutliers(db).some((row) => row.handle === "beehiiv"), false);
  applyOutliers(db, [{
    handle: "fixturecreator",
    name: "Fixture",
    views: 300,
    usual: 50,
    link: "https://x.com/fixturecreator/status/4242",
    excerpt: "Fixture post text.",
    posted: "Nov 22, 2026",
    images: ["https://example.test/one.png", "javascript:alert(1)"],
    user: { username: "fixturecreator" },
  }]);
  const fixture = listOutliers(db).find((row) => row.handle === "fixturecreator");
  assert.equal(fixture?.images[0]?.url, "https://example.test/one.png");
  assert.equal(fixture?.replies, null);
  assert.equal(fixture?.likes, null);
});

test("a new post opens intent/post?text and a reply keeps in_reply_to", () => {
  const fresh = postIntent("i kept learning because it felt safe.");
  assert.match(fresh, /^https:\/\/x\.com\/intent\/post\?text=/);
  assert.equal(fresh.includes("in_reply_to"), false);
  const reply = replyIntent("nice post", "2122685678039322942");
  assert.match(reply, /in_reply_to=2122685678039322942/);
  const page = fs.readFileSync("app/posts/page.tsx", "utf8");
  assert.match(page, /redirect\("\/content"\)/);
  const sidebar = fs.readFileSync("components/sidebar.tsx", "utf8");
  assert.match(sidebar, /href: "\/content", label: "Content"/);
  assert.equal(sidebar.includes('label: "Posts"'), false);
  const content = fs.readFileSync("app/content/page.tsx", "utf8");
  assert.match(content, /No topics in the stored creator examples/);
  assert.equal(content.includes("Naming the slow part of the build"), false);
  assert.match(fs.readFileSync("components/x-post-card.tsx", "utf8"), /how measured/);
  assert.match(content, /measured=/);
  assert.equal(content.includes("Get 5 new posts"), false);
  assert.equal(content.includes("5 for today"), false);
  assert.match(content, /No length limit|no length limit|no quota/);
  assert.match(content, /Pick a pattern/);
  assert.match(content, /className=\{on \? "pattern-card on" : "pattern-card"\}/);
  assert.match(content, /className="check-row"/);
  assert.match(content, /type="hidden" name="pattern"/);
  assert.equal(content.includes('<input name="pattern"'), false);
  assert.match(fs.readFileSync("components/x-post-card.tsx", "utf8"), /className="card-open"/);
  assert.match(fs.readFileSync("components/draft-box.tsx", "utf8"), /@VaibhavCreates/);
  assert.match(content, /Post on X/);
  assert.match(content, /sent to X, waiting for sync/);
  assert.match(content, /Profile, once/);
  assert.match(fs.readFileSync("components/draft-box.tsx", "utf8"), /postIntent/);
  assert.equal(content.includes("Original X post URL"), false);
  assert.equal(content.includes("Where the link appears"), false);
  assert.equal(content.includes("I posted it"), false);
  assert.equal(content.includes("Save and go to Share"), false);
  assert.equal(content.includes("nothing to share yet"), false);
  assert.match(content, /Nothing synced yet this week/);
  assert.match(content, /No theme set this week/);
  assert.equal(content.includes("Which assumptions were wrong"), false);
  assert.equal(content.includes("What will count as evidence"), false);
  assert.equal(content.includes("Next review date"), false);
  assert.equal(content.includes('<textarea name="reader"'), false);
  assert.equal(content.includes('<textarea name="thought"'), false);
  assert.match(content, /Tap a card to open its pattern in Write/);
  assert.match(content, /You can request a sample and choose whether to use it/);
  assert.match(content, /You edit and post every word yourself/);
  assert.equal(content.includes("You still write every word"), false);
  assert.equal(content.includes("You write every word"), false);
  assert.match(content, /open on X/);
  assert.match(content, /className="quote brief"/);
  assert.deepEqual(patternSteps("What I tried → evidence → result or limitation → next step"), ["What I tried", "evidence", "result or limitation", "next step"]);
  assert.deepEqual(patternSteps("Recognisable problem → one specific action → example"), ["Recognisable problem", "one specific action", "example"]);
  assert.deepEqual(linesForStep("evidence", [
    { source: "journal", title: "Journal", url: "", text: "I kept the evidence." },
    { source: "notion", title: "Build notes", url: "https://www.notion.so/build", text: "The evidence was the first paid offer." },
    { source: "journal", title: "Journal", url: "", text: "Nothing here." },
  ]).map((line) => line.source + ":" + line.text), [
    "journal:I kept the evidence.",
    "notion:The evidence was the first paid offer.",
  ]);
  assert.deepEqual(linesForStep("next step", [{ source: "journal", title: "Journal", url: "", text: "A next step in the notes." }]), []);
  assert.match(content, /optional-lines/);
  assert.match(content, /Optional lines/);
  assert.match(content, /No outline saved yet/);
  assert.match(fs.readFileSync("components/week-choices.tsx", "utf8"), /value="other"/);
});

test("weekly facts use this week's posts and leave a gap when nobody replied", () => {
  const db = tempDb();
  const today = "2026-11-22";
  assert.equal(weeklyFacts(db, today).empty, true);
  assert.equal(weeklyFacts(db, today).questions.length, 0);
  assert.deepEqual(weekConversations(db, today), []);
  applyMyPosts(db, { posts: [
    { id: "11", text: "A post that travelled.", created_at: "2026-11-20T08:00:00+05:30", views: 200, replies: 4, likes: 10 },
    { id: "12", text: "A post under the usual.", created_at: "2026-11-21T08:00:00+05:30", views: 20, replies: 0, likes: 1 },
    { id: "13", text: "Last month.", created_at: "2026-10-01T08:00:00+05:30", views: 999 },
  ]});
  db.prepare("UPDATE content_posts SET usual = ?, pattern = ? WHERE id = ?").run(50, "Show the work", "11");
  db.prepare("UPDATE content_posts SET usual = ? WHERE id = ?").run(50, "12");
  const facts = weeklyFacts(db, today);
  assert.deepEqual(facts.published.map((post) => post.id), ["11", "12"]);
  assert.equal(facts.attention[0].id, "11");
  assert.equal(facts.positive?.post.id, "11");
  assert.equal(facts.negative?.post.id, "12");
  assert.equal(facts.best?.id, "11");
  assert.deepEqual(facts.questions.map((question) => question.id), ["posted", "worked", "wrong", "surprised", "conversations", "test", "stop"]);
  const posted = facts.questions.find((question) => question.id === "posted");
  assert.deepEqual(posted?.options.map((option) => option.id), ["post:11", "post:12"]);
  assert.match(facts.questions.find((question) => question.id === "worked")?.options[0].label || "", /A post that travelled, 4× usual, 4 replies/);
  assert.match(facts.questions.find((question) => question.id === "wrong")?.options[0].label || "", /A post under the usual, 0\.4× usual, 0 replies/);
  assert.deepEqual(facts.questions.find((question) => question.id === "conversations")?.options.map((option) => option.id), ["post:11"]);
  assert.equal(facts.questions.some((question) => /Nia|reply first/.test(question.options.map((option) => option.label).join(" "))), false);
  assert.equal(facts.conversations.length, 0);
  const person = db.prepare("INSERT INTO people (name, handle, profile_url, created_at, updated_at) VALUES ('Nia', 'nia', 'https://x.com/nia', '', '')").run();
  db.prepare("INSERT INTO people_history (person_id, action, text, at) VALUES (?, 'they_replied', '', '2026-11-22T10:00:00+05:30')").run(Number(person.lastInsertRowid));
  db.prepare("INSERT INTO people (name, handle, profile_url, created_at, updated_at) VALUES ('Old', 'old', 'https://x.com/old', '', '')").run();
  const old = db.prepare("SELECT id FROM people WHERE handle = 'old'").get() as { id: number };
  db.prepare("INSERT INTO people_history (person_id, action, text, at) VALUES (?, 'they_replied', '', '2026-10-01T10:00:00+05:30')").run(old.id);
  assert.deepEqual(weekConversations(db, today).map((item) => item.handle), ["nia"]);
  const again = weeklyFacts(db, today);
  assert.equal(again.questions.some((question) => question.options.some((option) => /Nia|Old/.test(option.label))), false);
  saveWeekly(db, today, { answers: { wrong: "made-up", stop: "post:12" }, notes: { stop: "one sentence" } });
  assert.equal(weeklyOf(db, today).answers.wrong, undefined);
  assert.equal(weeklyOf(db, today).answers.stop, "post:12");
  assert.equal(weeklyOf(db, today).notes.stop, undefined);
  saveWeekly(db, today, { answers: { stop: "other" }, notes: { stop: "one sentence" } });
  assert.equal(weeklyOf(db, today).answers.stop, "other");
  assert.equal(weeklyOf(db, today).notes.stop, "one sentence");
});

test("weekly rules use stored history, compass, and theme, and skip a voice judgment", () => {
  const db = tempDb();
  const today = "2026-11-22";
  applyMyPosts(db, { posts: [
    { id: "21", text: "Older show the work.", created_at: "2026-10-01T08:00:00+05:30", views: 300, replies: 1 },
    { id: "22", text: "Later show the work.", created_at: "2026-10-08T08:00:00+05:30", views: 400, replies: 2 },
    { id: "11", text: "A post that travelled.", created_at: "2026-11-20T08:00:00+05:30", views: 200, replies: 4 },
    { id: "12", text: "A quiet note.", created_at: "2026-11-21T08:00:00+05:30", views: 20, replies: 0 },
  ]});
  db.prepare("UPDATE content_posts SET usual = 50, pattern = 'Show the work' WHERE id IN ('21', '22', '11')").run();
  db.prepare("UPDATE content_posts SET usual = 50 WHERE id = '12'").run();
  const plain = weeklyFacts(db, today, "");
  assert.equal(plain.questions.some((question) => question.options.some((option) => option.id.startsWith("compass:") || option.id.startsWith("theme:"))), false);
  saveCompass(db, { reach: "newsletter operators", struggle: "", bring: "", newsletter: "", mine: "my informal grammar", proof: "", page: "", profile: "" });
  const themed = weeklyFacts(db, today, "learning feels like progress");
  const wrong = themed.questions.find((question) => question.id === "wrong");
  assert.match(wrong?.options.find((option) => option.id === "avg:11")?.label || "", /A post that travelled, 4× usual, 4 replies, under the 7× average for Show the work/);
  assert.match(wrong?.options.find((option) => option.id === "compass:12")?.label || "", /A quiet note, 0\.4× usual, 0 replies, off Compass/);
  assert.match(wrong?.options.find((option) => option.id === "theme:12")?.label || "", /off this week's theme/);
  const test = themed.questions.find((question) => question.id === "test");
  assert.match(test?.options.find((option) => option.id === "streak:22")?.label || "", /Later show the work, 8× usual, 2 replies, Show the work won in 3 weeks/);
  assert.equal(test?.options.some((option) => /110/.test(option.label)), false);
  const voice = tempDb();
  applyMyPosts(voice, { posts: [{ id: "31", text: "A quiet note.", created_at: "2026-11-20T08:00:00+05:30", views: 20, replies: 0 }] });
  voice.prepare("UPDATE content_posts SET usual = 50 WHERE id = '31'").run();
  saveCompass(voice, { reach: "", struggle: "", bring: "", newsletter: "", mine: "my informal grammar", proof: "", page: "", profile: "" });
  assert.equal(weeklyFacts(voice, today, "").questions.some((question) => question.options.some((option) => option.id.startsWith("compass:"))), false);
});

test("a write sample is cached, and a new tap is the only second request", async () => {
  const db = tempDb();
  const link = listOutliers(db)[0].link;
  saveLibraryPattern(db, link);
  const pattern = "Show the work";
  const input = { pattern, example: link, journal_today: false, journal_id: 0 };
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (_url, init) => {
    calls.push(String(init?.body || ""));
    return new Response(JSON.stringify({ accepted: true, sample: "SAMPLE fixture.\n\n[gap: no result in the notes]" }));
  };
  const env = { ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook", ACC_ROUTINE_WEBHOOK_KEY: "secret-key" };
  const first = await requestWriteSample(db, env, fetchImpl, input);
  assert.equal(first.sent, true);
  assert.equal(first.cached, false);
  assert.equal(first.pending, true);
  assert.equal(first.sample, "");
  assert.equal(draftOf(db).draft, "");
  const body = JSON.parse(calls[0]) as {
    kind: string; request_id: string; pattern: string; example: string; journal_today: boolean; journal_id: number;
    journal_text: string; flow: string; example_text: string; again?: boolean;
    compass: { reader: string; struggle: string; proof: string; voice: string };
  };
  assert.equal(body.kind, "write_sample");
  assert.equal(body.pattern, pattern);
  assert.equal(body.example, link);
  assert.equal(body.journal_today, false);
  assert.equal(body.journal_id, 0);
  assert.equal(body.journal_text, "");
  assert.deepEqual(body.compass, { reader: "", struggle: "", proof: "", voice: "" });
  assert.equal(body.flow, "What I tried → evidence → result or limitation → next step");
  const storedExcerpt = (db.prepare("SELECT excerpt FROM content_outliers WHERE link = ?").get(link) as { excerpt: string }).excerpt;
  assert.equal(body.example_text, storedExcerpt.slice(0, 1500));
  assert.equal(body.again, undefined);
  assert.equal(body.request_id, pendingSample(db)?.requestId);
  assert.equal(calls[0].includes("secret-key"), false);
  const early = await requestWriteSample(db, env, fetchImpl, input);
  assert.equal(early.pending, true);
  assert.equal(calls.length, 1);
  const opened = acceptWriteSample(db, { generated_at: "2026-11-22T12:00:00Z", request_id: "other-id", pattern, sample: "WRONG fixture", sources: ["compass"] });
  assert.equal(opened.matched, false);
  assert.equal(opened.pending, true);
  assert.equal(sampleNote(db), "");
  const missed = acceptWriteSample(db, { generated_at: "2026-11-22T12:00:00Z", request_id: "other-id", pattern, sample: "WRONG fixture", sources: ["compass"] }, true);
  assert.equal(missed.matched, false);
  assert.equal(missed.pending, true);
  assert.equal(sampleNote(db), SAMPLE_NOT_READY);
  assert.equal(draftOf(db).draft, "");
  const sample = "SAMPLE fixture.\n\n[gap: no result in the notes]";
  const sources = ["journal:4", "notion:Strategy Brain", "compass", `post:${link}`];
  db.prepare("UPDATE content_draft SET draft=? WHERE id=1").run("My newer writing");
  const ready = acceptWriteSample(db, { generated_at: "2026-11-22T12:05:00Z", request_id: body.request_id, pattern, sample, sources });
  assert.equal(ready.matched, true);
  assert.equal(ready.pending, false);
  assert.equal(pendingSample(db), null);
  assert.equal(draftOf(db).draft, "My newer writing");
  assert.equal(cachedSample(db, sampleKey(input))?.sample, sample);
  assert.equal(builtFrom(sources), `Built from: Journal 4, Notion: Strategy Brain, Compass, ${link}`);
  const second = await requestWriteSample(db, env, fetchImpl, input);
  assert.equal(second.cached, true);
  assert.equal(second.sample, sample);
  assert.equal(draftOf(db).draft, "My newer writing");
  assert.equal(calls.length, 1);
  const third = await requestWriteSample(db, env, fetchImpl, input, true);
  assert.equal(third.sent, true);
  assert.equal(third.pending, true);
  assert.equal(JSON.parse(calls[1]).again, true);
  assert.notEqual(JSON.parse(calls[1]).request_id, body.request_id);
  const quiet = tempDb();
  const none = await requestWriteSample(quiet, {}, fetchImpl, input);
  assert.equal(none.sent, false);
  assert.equal(none.pending, false);
  assert.equal(none.sample, "");
  assert.equal(sampleNote(quiet), SAMPLE_SETUP);
  assert.equal(pendingSample(quiet), null);
  assert.equal(sampleNote(quiet).includes("secret-key"), false);
  const accepted = await requestWriteSample(tempDb(), env, async () => new Response("{}"), { ...input, example: "https://x.com/ada/status/1" });
  assert.equal(accepted.sample, "");
  assert.equal(accepted.pending, true);
});

test("a write sample issue is read only through the acc-feed fetch and must match request_id", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-feed-"));
  const sample = "SAMPLE fixture from the issue.\n\n[gap: no result stored]";
  let seenAuth = "";
  const issue = {
    generated_at: "2026-11-22T12:10:00Z",
    request_id: "req-fixture",
    pattern: "Show the work",
    sample,
    sources: ["journal:1", "compass"],
  };
  const fetchImpl: typeof fetch = async (url, init) => {
    assert.match(String(url), /labels=acc-feed/);
    seenAuth = String((init?.headers as { Authorization?: string } | undefined)?.Authorization || "");
    return new Response(JSON.stringify([{ title: "acc-feed/write_sample.json", body: JSON.stringify(issue) }]));
  };
  const pulled = await pullWriteSample({ env: { GITHUB_TOKEN: "fixture-token" }, root, fetchImpl, credential: () => "real-credential" });
  assert.equal(seenAuth, "Bearer fixture-token");
  assert.equal(seenAuth.includes("real-credential"), false);
  assert.equal(pulled.issue?.request_id, "req-fixture");
  assert.match(pulled.issue?.sample || "", /SAMPLE fixture from the issue/);
  const db = tempDb();
  saveLibraryPattern(db, listOutliers(db)[0].link);
  const sent = await requestWriteSample(db, { ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook", ACC_ROUTINE_WEBHOOK_KEY: "secret-key" }, async () => new Response("{}"), {
    pattern: "Show the work",
    example: listOutliers(db)[0].link,
    journal_today: false,
    journal_id: 0,
  });
  const opened = acceptWriteSample(db, { ...issue, request_id: "not-the-pending-one" });
  assert.equal(opened.pending, true);
  assert.equal(sampleNote(db), "");
  const wrong = acceptWriteSample(db, { ...issue, request_id: "not-the-pending-one" }, true);
  assert.equal(wrong.pending, true);
  assert.equal(sampleNote(db), SAMPLE_NOT_READY);
  const right = acceptWriteSample(db, { ...issue, request_id: sent.requestId });
  assert.equal(right.matched, true);
  assert.equal(draftOf(db).draft, "");
  assert.equal(db.prepare("SELECT sample FROM content_samples WHERE request_id=?").get(sent.requestId)?.sample, sample);
  const file = fs.readFileSync(path.join(root, "data", "import", "feed", "write_sample.json"), "utf8");
  assert.match(file, /req-fixture/);
  assert.equal(file.includes("fixture-token"), false);
});

test("a write sample webhook carries today's journal, compass, flow, and the example text", async () => {
  const db = tempDb();
  const link = listOutliers(db).find((row) => row.pattern === "Show the work")?.link || "";
  const longExcerpt = `${"Stored example post. ".repeat(80)}end`;
  const longJournal = `${"Today I kept the evidence. ".repeat(90)}end`;
  db.prepare("UPDATE content_outliers SET excerpt = ? WHERE link = ?").run(longExcerpt, link);
  saveLibraryPattern(db, link);
  saveCompass(db, { reach: "newsletter operators", struggle: "blank weeks", bring: "unused", newsletter: "", mine: "short and specific", proof: "the first paid offer", page: "", profile: "" });
  const journalId = saveJournal(db, longJournal);
  const calls: string[] = [];
  await requestWriteSample(db, { ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook", ACC_ROUTINE_WEBHOOK_KEY: "secret-key" }, async (_url, init) => {
    calls.push(String(init?.body || ""));
    return new Response("{}");
  }, { pattern: "Show the work", example: link, journal_today: true, journal_id: journalId });
  const body = JSON.parse(calls[0]) as {
    journal_id: number; journal_today: boolean; journal_text: string; example_text: string; flow: string; again?: boolean;
    compass: { reader: string; struggle: string; proof: string; voice: string };
  };
  assert.equal(body.journal_today, true);
  assert.equal(body.journal_id, journalId);
  assert.equal(body.journal_text, longJournal.slice(0, 2000));
  assert.equal(body.journal_text.length, 2000);
  assert.equal(body.example_text, longExcerpt.slice(0, 1500));
  assert.equal(body.example_text.length, 1500);
  assert.equal(body.flow, "What I tried → evidence → result or limitation → next step");
  assert.deepEqual(body.compass, { reader: "newsletter operators", struggle: "blank weeks", proof: "the first paid offer", voice: "short and specific" });
  assert.equal(body.again, undefined);
  assert.equal(calls[0].includes("secret-key"), false);
  assert.equal(calls[0].includes("unused"), false);
});

test("a write sample names a missing webhook, a failed post, and a failed GitHub read", async () => {
  const env = { ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook", ACC_ROUTINE_WEBHOOK_KEY: "secret-key" };
  const input = { pattern: "Show the work", example: "https://x.com/ada/status/1", journal_today: false, journal_id: 0 };
  let posts = 0;
  const refused = await requestWriteSample(tempDb(), env, async () => {
    posts += 1;
    return new Response("no", { status: 502 });
  }, input);
  assert.equal(refused.pending, false);
  assert.equal(posts, 1);
  const refusedDb = tempDb();
  await requestWriteSample(refusedDb, env, async () => new Response("no", { status: 502 }), input);
  assert.equal(sampleNote(refusedDb), SAMPLE_POST_FAILED);
  assert.equal(pendingSample(refusedDb), null);
  assert.equal(sampleNote(refusedDb).includes("secret-key"), false);
  const thrown = tempDb();
  await requestWriteSample(thrown, env, async () => { throw new Error("down"); }, input);
  assert.equal(sampleNote(thrown), SAMPLE_POST_FAILED);
  assert.equal(sampleNote(thrown).includes("down"), false);

  const now = new Date("2026-11-22T08:00:00Z");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-feed-"));
  const db = tempDb();
  const link = listOutliers(db)[0].link;
  saveLibraryPattern(db, link);
  const pattern = draftOf(db).pattern;
  const key = sampleKey({ pattern, example: link, journal_today: false, journal_id: 0 });
  db.prepare(`INSERT INTO content_sample_requests (id, request_id, cache_key, pattern, created_at) VALUES (1, ?, ?, ?, ?)`).run(
    "req-live", key, pattern, istStamp(new Date(now.getTime() - 12_000)),
  );
  let reads = 0;
  const missed = await readSampleLive(db, { GITHUB_TOKEN: "fixture-token" }, async (url) => {
    reads += 1;
    assert.match(String(url), /labels=acc-feed/);
    assert.equal(String(url).includes("example.test"), false);
    return new Response("[]");
  }, now, root, () => "");
  assert.equal(missed.phase, "sent");
  assert.equal(missed.elapsed, 12);
  assert.equal(statusText({ pending: true, elapsed: 12, note: "", ready: false }), "Sent to writer · 0:12");
  assert.equal(clockLabel(45), "0:45");
  assert.equal(statusText({ pending: true, elapsed: 45, note: "", ready: false }), "Writing your sample · 0:45");
  assert.equal(reads, 1);

  db.prepare("UPDATE content_sample_requests SET created_at = ? WHERE id = 1").run(istStamp(new Date(now.getTime() - 45_000)));
  const writing = await readSampleLive(db, { GITHUB_TOKEN: "fixture-token" }, async () => new Response(JSON.stringify([{
    title: "acc-feed/write_sample.json",
    body: JSON.stringify({ generated_at: "2026-11-22T08:00:00Z", request_id: "other", pattern, sample: "WRONG", sources: [] }),
  }])), now, root, () => "");
  assert.equal(writing.phase, "writing");
  assert.equal(writing.elapsed, 45);
  assert.equal(draftOf(db).draft, "");

  const ready = await readSampleLive(db, { GITHUB_TOKEN: "fixture-token" }, async () => new Response(JSON.stringify([{
    title: "acc-feed/write_sample.json",
    body: JSON.stringify({
      generated_at: "2026-11-22T08:00:00Z",
      request_id: "req-live",
      pattern,
      sample: "SAMPLE fixture ready.\n\n[gap: no result stored]",
      sources: ["journal:1", "compass"],
    }),
  }])), now, root, () => "");
  assert.equal(ready.phase, "ready");
  assert.equal(ready.sample, "SAMPLE fixture ready.\n\n[gap: no result stored]");
  assert.match(ready.sources, /Built from: Journal 1, Compass/);
  assert.equal(draftOf(db).draft, "");
  assert.equal(cachedSample(db, key)?.sample, ready.sample);
  assert.equal(pendingSample(db), null);
  assert.equal(statusText({ pending: false, elapsed: 0, note: "", ready: true }), "Sample ready to review");

  const blocked = tempDb();
  blocked.prepare(`INSERT INTO content_sample_requests (id, request_id, cache_key, pattern, created_at) VALUES (1, ?, ?, ?, ?)`).run(
    "req-block", key, pattern, istStamp(new Date(now.getTime() - 30_000)),
  );
  let blockedReads = 0;
  const failed = await readSampleLive(blocked, {}, async () => {
    blockedReads += 1;
    return new Response("no", { status: 500 });
  }, now, root, () => "");
  assert.equal(blockedReads, 0);
  assert.equal(failed.phase, "failed");
  assert.equal(failed.note, "Failed: GitHub token is not set. Nothing was fetched.");
  assert.equal(pendingSample(blocked), null);
  assert.equal(failed.note.includes("fixture-token"), false);

  const github = tempDb();
  github.prepare(`INSERT INTO content_sample_requests (id, request_id, cache_key, pattern, created_at) VALUES (1, ?, ?, ?, ?)`).run(
    "req-github", key, pattern, istStamp(new Date(now.getTime() - 30_000)),
  );
  const githubFail = await readSampleLive(github, { GITHUB_TOKEN: "fixture-token" }, async () => new Response("no", { status: 403 }), now, root, () => "");
  assert.equal(githubFail.note, "Failed: Couldn't check GitHub for results.");
  assert.equal(githubFail.note.includes("fixture-token"), false);

  const slowDb = tempDb();
  slowDb.prepare(`INSERT INTO content_sample_requests (id, request_id, cache_key, pattern, created_at) VALUES (1, ?, ?, ?, ?)`).run(
    "req-slow", key, pattern, istStamp(new Date(now.getTime() - (SAMPLE_SLOW_SECONDS + 1) * 1000)),
  );
  let slowReads = 0;
  const slow = await readSampleLive(slowDb, { GITHUB_TOKEN: "fixture-token" }, async () => {
    slowReads += 1;
    return new Response("[]");
  }, now, root, () => "");
  assert.equal(slowReads, 1);
  assert.equal(slow.phase, "slow");
  assert.equal(statusText({ pending: true, elapsed: SAMPLE_SLOW_SECONDS + 1, note: "", ready: false }), "Taking longer than usual");
  assert.equal(pendingSample(slowDb)?.requestId, "req-slow");
});

test("Notion refresh reuses fresh knowledge and checks again during the same day", async () => {
  const db = tempDb();
  saveAllowlist(db, VOICE_PAGE_ID);
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({
      properties: { Name: { title: [{ plain_text: "Fixture notes" }] } },
      url: "https://www.notion.so/fixture",
      results: [{ type: "paragraph", paragraph: { rich_text: [{ plain_text: "The evidence was a fixture line from Notion." }] } }],
    }));
  };
  const now=new Date("2026-11-22T03:00:00Z");
  const missing = await refreshNotionNotes(db, {}, fetchImpl, {now});
  assert.equal(missing.reason, "missing");
  assert.equal(calls, 0);
  const env = { ACC_NOTION_TOKEN: "fixture-token" };
  const first = await refreshNotionNotes(db, env, fetchImpl, {now});
  assert.equal(first.reason, "ok");
  assert.equal(calls, 2);
  const page = listKnowledge(db).find((item) => item.notionId === VOICE_PAGE_ID);
  assert.equal(page?.title, "Fixture notes");
  assert.ok(page?.syncedAt);
  const after = calls;
  const second = await refreshNotionNotes(db, env, fetchImpl, {now:new Date("2026-11-22T03:07:00Z")});
  assert.equal(second.reason, "cached");
  assert.equal(calls, after);
  assert.equal((await refreshNotionNotes(db,env,fetchImpl,{now:new Date("2026-11-22T03:11:00Z")})).reason,"ok");
  assert.equal(calls,after+2);
  const lines = noteLines(["I kept the evidence in the journal today."], listKnowledge(db).filter((item) => item.syncedAt).map((item) => ({ title: item.title, url: item.url, body: item.body })));
  assert.equal(lines.some((line) => line.source === "notion" && line.title === "Fixture notes"), true);
  assert.equal(lines.some((line) => line.source === "journal"), true);
});

test("a sent draft stays waiting until sync finds the real post", () => {
  const db = tempDb();
  recordSent(db, "i kept learning because it felt safe.", new Date("2026-11-22T12:00:00+05:30"));
  assert.equal(listSends(db)[0].status, "waiting");
  assert.equal(listSends(db)[0].url, "");
  applyMyPosts(db, { posts: [
    { id: "501", text: "A different post about shipping a product.", created_at: "2026-11-22T12:05:00+05:30" },
    { id: "500", text: "i kept learning because it felt safe.", created_at: "2026-11-21T08:00:00+05:30" },
  ]});
  assert.equal(listSends(db)[0].status, "waiting");
  assert.equal(listSends(db)[0].url, "");
  applyMyPosts(db, { posts: [
    { id: "502", text: "i kept learning because it felt safe.", created_at: "2026-11-22T12:04:00+05:30" },
  ]});
  const sent = listSends(db)[0];
  assert.equal(sent.status, "confirmed");
  assert.equal(sent.postId, "502");
  assert.equal(sent.url, "https://x.com/VaibhavCreates/status/502");
});

test("a study card links to the post, and the controls sit outside that link", () => {
  const html = renderToStaticMarkup(
    React.createElement(XStudyCard, {
      name: "Chase Dimond",
      handle: "ecomchasedimond",
      text: "x".repeat(400),
      ago: "4d",
      likes: 7,
      reposts: 2,
      badge: "110.41×",
      href: "https://x.com/ecomchasedimond/status/2122793870669062451",
    }, React.createElement(React.Fragment, null,
      React.createElement("button", { type: "submit" }, "Save"),
      React.createElement("button", { type: "submit" }, "Use this pattern"),
      React.createElement("a", { href: "/content?tab=repurpose" }, "Repurpose"),
      React.createElement("button", { type: "submit" }, "Remove"),
    )),
  );
  const start = html.indexOf('<a class="card-open"');
  const end = html.indexOf("</a>", start);
  const anchor = html.slice(start, end);
  assert.match(anchor, /href="https:\/\/x.com\/ecomchasedimond\/status\/2122793870669062451"/);
  assert.match(anchor, /target="_blank"/);
  assert.match(anchor, /rel="noopener noreferrer"/);
  assert.equal(anchor.includes("<button"), false);
  assert.equal(anchor.includes("Show more"), false);
  for (const label of ["Show more", "Save", "Use this pattern", "Repurpose", "Remove"]) {
    assert.ok(html.indexOf(label) > end, label);
  }
  assert.match(html, /aria-label="Open @ecomchasedimond on X"/);
});

test("pattern cards use stored patterns, and a tap fills the pattern without wiping his words", () => {
  const db = tempDb();
  applyMyPosts(db, { posts: [{ id: "77", text: "A real post with no pattern stored.", created_at: "2026-11-20T08:00:00+05:30", views: 10 }] });
  const before = patternChoices(db);
  assert.equal(before.some((item) => item.example.includes("no pattern")), false);
  assert.equal(before.length, 8);
  for (const choice of before) assert.ok(LIBRARY_ROWS.some((row) => row.pattern === choice.pattern));
  const lesson = before.find((item) => item.pattern === "Real experience → lesson");
  assert.equal(lesson?.how, "What happened → why it mattered → what changed");
  assert.match(lesson?.example || "", /weird quirk|newsletter/i);
  assert.match(lesson?.badge || "", /×$/);
  db.prepare("UPDATE content_posts SET pattern = ? WHERE id = ?").run("Show the work", "77");
  const next = patternChoices(db);
  assert.equal(next[0].postId, "77");
  assert.equal(next[0].pattern, "Show the work");
  assert.equal(next[0].how, "What I tried → evidence → result or limitation → next step");
  assert.equal(next[0].example, "A real post with no pattern stored.");
  saveDraft(db, { reader: "", thought: "his words", source: "", pattern: "", opening: "", draft: "his draft", learn: "", cta: "none" }, []);
  saveLibraryPattern(db, lesson?.link || "");
  const draft = draftOf(db);
  assert.equal(draft.pattern, "Real experience → lesson");
  assert.equal(draft.source, lesson?.link);
  assert.equal(draft.thought, "his words");
  assert.equal(draft.draft, "his draft");
});

test("weekly theme shows this week or the most recent one, and next week stays on Weekly", () => {
  assert.equal(weekStart("2026-11-22"), "2026-11-16");
  const current = placeTheme({ week_start: "2026-11-16", theme: "testing is progress" }, "2026-11-22");
  assert.equal(current.home, "testing is progress");
  assert.equal(current.missing, "");
  const recent = placeTheme({ week_start: "2026-11-09", theme: "last week" }, "2026-11-22");
  assert.equal(recent.home, "last week");
  const upcoming = placeTheme({ week_start: "2026-11-23", theme: "next" }, "2026-11-22");
  assert.equal(upcoming.home, "");
  assert.equal(upcoming.next, "next");
  assert.equal(upcoming.missing, "No theme set this week");
  assert.equal(placeTheme(null, "2026-11-22").missing, "No theme set this week");
});

test("first open asks for my posts, and Sync now and Find outliers send their own kinds", async () => {
  const db = tempDb();
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (_url, init) => {
    calls.push(String(init?.body || ""));
    return new Response("ok");
  };
  const env = { ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook", ACC_ROUTINE_WEBHOOK_KEY: "secret-key" };
  setSetting(db, "discovery_hold", "0");
  assert.equal((await openDailyBatch(db, env, fetchImpl, "2026-11-22")).sent, true);
  assert.equal((await requestMyPosts(db, env, fetchImpl)).sent, false);
  const requestedAt=db.prepare("SELECT value FROM settings WHERE key='my_posts_requested_at'").get()?.value;
  assert.equal(typeof requestedAt,"string");
  applyMyPosts(db,{generated_at:new Date(Date.parse(String(requestedAt))+1000).toISOString(),posts:[]});
  assert.equal((await requestMyPosts(db, env, fetchImpl)).sent, true);
  assert.equal((await requestOutliers(db, env, fetchImpl)).sent, true);
  assert.equal((await requestTrending(db, env, fetchImpl)).sent, true);
  assert.equal(calls[0], '{"kind":"network_batch","replies":true,"my_posts":true}');
  assert.equal(calls[0].includes("trending"), false);
  assert.equal(calls[1], '{"kind":"my_posts"}');
  const sent = JSON.parse(calls[2]);
  assert.deepEqual(sent,{kind:"outliers",schema_version:2,request_id:db.prepare("SELECT id FROM study_requests").get()?.id});
  assert.ok(typeof sent.request_id === "string");
  assert.match(sent.request_id,/^[a-f0-9-]{36}$/);
  assert.equal(calls[3], '{"kind":"trending"}');
  assert.equal(JSON.stringify(calls).includes("secret-key"), false);
});

test("trending keeps a label only when two real posts say that word", () => {
  const grouped = groupTrending([
    { id: "11", handle: "ada", text: "My newsletter grew after one useful letter.", views: 10 },
    { id: "12", handle: "beehiiv", text: "Our newsletter is the product.", views: 90, user: { username: "beehiiv" } },
    { id: "13", handle: "bea", text: "A weekly newsletter is the commitment.", views: 8 },
    { id: "14", handle: "cy", text: "One storytelling hook.", views: 3 },
    { id: "15", handle: "nope", text: "A newsletter.", link: "http://evil.test/newsletter" },
  ]);
  assert.deepEqual(grouped.topics.map((topic) => topic.label), ["Newsletters"]);
  assert.equal(grouped.topics[0].posts.length, 2);
  assert.match(grouped.topics[0].posts[0].why, /newsletter/i);
  assert.equal(grouped.topics[0].posts.some((post) => post.handle === "beehiiv"), false);
  const db = tempDb();
  assert.equal(trendingBoard(db).status, "");
  applyTrending(db, { generated_at: "2026-11-22T10:00:00Z", topics: [{ label: "Writing", posts: [{ id: "1", link: "https://x.com/cy/status/14", text: "One hook.", why: "The post says \"hook\"." }] }] });
  assert.equal(trendingBoard(db).status, "empty");
  assert.equal(trendingBoard(db).topics.length, 0);
});

test("Study indexes only verified creator links including below-baseline posts and keeps legacy rows", () => {
  const db = tempDb();
  const before = listOutliers(db);
  const rows = STUDY_CREATORS.map((handle, i) => ({
    handle, link: `https://x.com/${handle}/status/${100 + i}`, text: "Fixture opening?\nMy example.",
    views: 3, usual: 10, avatar: "https://example.test/face.jpg", likes: 0
  }));
  applyOutliers(db, [...rows, { ...rows[0], link: rows[1].link },
    { ...rows[0], handle: "other", link: "https://x.com/other/status/123" },
    { ...rows[0], link: "https://x.com/thedankoe/status/999", example: true }]);
  const examples = studyExamples(db);
  assert.deepEqual(examples.map(row => row.handle).sort(), [...STUDY_CREATORS].sort());
  assert(examples.every(row => row.ratio === 0.3 && row.likes === 0 && row.reposts === null && row.avatar.endsWith("face.jpg")));
  assert.deepEqual(listOutliers(db), before);
  assert(examples.every(row => row.format === "Short post" && !row.limitation && row.how.includes("Ask your question")));
});

test("Study opens the selected example locally with Journal or Idea Bank material and preserves both drafts", () => {
  const db = tempDb();
  saveDraft(db, { draft: "My existing main draft" }, []);
  saveJournal(db, "My own journal observation.");
  addIdea(db, "My separate idea.", "you", "");
  const link = "https://x.com/AlexFinn/status/121";
  const rows = [{ handle: "AlexFinn", link, text: "Creator wording?\n1. Evidence.\n2. Result." }];
  applyOutliers(db, rows);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error("Unexpected network request"); };
  try {
    const a = openStudyDraft(db, link);
    const b = openStudyDraft(db, link, listIdeas(db)[0].id);
    assert.notEqual(a, b);
    const [idea, journal] = studyDrafts(db);
    assert.equal(idea.example.link, link);
    assert.equal(idea.example.format, "Short post");
    assert.match(idea.body, /List your steps/);
    assert.match(idea.body, /My separate idea/);
    assert.match(journal.body, /My own journal observation/);
    assert.doesNotMatch(idea.body + journal.body, /Creator wording/);
    assert.equal(saveStudyDraft(db, a, 0, "Founder edit"), true);
    assert.equal(saveStudyDraft(db, a, 0, "Older tab"), false);
    const recovered = preserveConflictingOutline(db, a, "Older tab");
    assert.equal(studyDrafts(db).find(item => item.id === recovered)?.body, "Older tab");
    applyOutliers(db, rows);
    assert.equal(openStudyDraft(db, link), a);
    assert.equal(studyDrafts(db).find(item => item.id === a)?.body, "Founder edit");
    assert.equal(draftOf(db).draft, "My existing main draft");
    assert.equal(studyExamples(db).length, 1);
    assert.equal(pendingSample(db), null);
    assert.throws(() => openStudyDraft(db, link, 99999), /selected idea/);
    assert.throws(() => openStudyDraft(db, "https://x.com/other/status/1"), /unavailable/);
  } finally { globalThis.fetch = originalFetch; }
});

test("Study distinguishes complete long text from excerpts, links, image previews and video captions", () => {
  const db = tempDb();
  const rows = [{ text: "x".repeat(300) }, { excerpt: "Only the beginning" },
    { format: "thread", excerpt: "Part one" }, { format: "article", excerpt: "Read my article" },
    { images: ["https://example.test/image.jpg"] },
    { images: [{ type: "video", preview: "https://example.test/preview.jpg" }], text: "Video caption." }];
  applyOutliers(db, rows.map((row, index) => ({ ...row, handle: "AlexFinn", link: `https://x.com/AlexFinn/status/${index + 20}` })));
  const results = studyExamples(db);
  assert.deepEqual(results.map(row => row.format), ["Long post", "Text preview", "Thread", "Article", "Image post", "Video"]);
  assert.deepEqual(results.map(row => Boolean(row.limitation)), [false, true, true, true, true, true]);
  assert.match(results[5].limitation, /No transcript/);
  assert.match(results[3].limitation, /article body is missing/);
});

test("Study requires complete body evidence for articles and verified ordered self-posts for threads", () => {
  const db = tempDb();
  const link = "https://x.com/Tim_Denning/status/77";
  const root = { handle: "Tim_Denning", link, format: "thread", text: "Opening" };
  const parts = [{ link, text: "Opening" }, { link: "https://x.com/Tim_Denning/status/78", text: "Second point" }];
  applyOutliers(db, [{ ...root, thread_posts: parts, thread_complete: true }]);
  assert.equal(studyExamples(db)[0].evidence, "Opening\n\nSecond point");
  assert.equal(studyExamples(db)[0].limitation, "");
  applyOutliers(db, [{ ...root, thread_complete: true, thread_posts: [parts[0], { ...parts[1], link: "https://x.com/other/status/78" }] }]);
  assert.match(studyExamples(db)[0].limitation, /ordered thread is missing/);
  applyOutliers(db, [{ ...root, format: "article", article_complete: true, article_body: "Real supplied article body." }]);
  assert.equal(studyExamples(db)[0].evidence, "Real supplied article body.");
  assert.equal(studyExamples(db)[0].limitation, "");
});

test("regenerating a cached sample preserves the previous suggestion and its attribution", () => {
  const db = tempDb();
  saveSample(db, "cached", "Lesson", "Earlier sample", ["compass"], false, "older");
  saveSample(db, "cached", "Lesson", "Updated sample", ["journal:1"], false, "newer");
  assert.equal(cachedSample(db, "cached")?.sample, "Updated sample");
  const prior = db.prepare("SELECT sample,sources,request_id FROM content_sample_history WHERE cache_key=?").get("cached");
  assert.ok(prior);
  assert.equal(prior.sample, "Earlier sample");
  assert.equal(prior.sources, '["compass"]');
  assert.equal(prior.request_id, "older");
  assert.equal(draftOf(db).draft, "");
});

test("v2 GitHub delivery validates, correlates and merges without replacing founder writing", async () => {
  const { applyFeedIssues } = await import("../lib/feed-issues");
  const db=tempDb();
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"study-delivery-"));
  let requestId="";
  const request=async () => requestOutliers(db,{ACC_ROUTINE_WEBHOOK_URL:"https://example.test",ACC_ROUTINE_WEBHOOK_KEY:"fixture"},async (_,init)=>{
    requestId=JSON.parse(String(init?.body)).request_id;
    return new Response("accepted");
  });
  await request();
  const row={id:"123",handle:"AlexFinn",link:"https://x.com/AlexFinn/status/123",format:"short_post",created_at:"2026-11-20T12:00:00Z",
    text_state:"full",text:"Stored complete text",missing:[],likes:4,analysis:{basis:["post_text"],steps:["Opening","Example"]}};
  const results=STUDY_CREATORS.map(handle=>({handle,status:"ok"}));
  const envelope=()=>({schema_version:2,request_id:requestId,generated_at:"2026-11-23T12:00:00.000Z",creator_results:results,rows:[row]});
  const deliver=(body:object)=>applyFeedIssues([{title:"acc-feed/outliers.json",body:JSON.stringify(body)}],root,db).applied.length;
  const state=()=>db.prepare("SELECT state FROM study_requests WHERE id=?").get(requestId)?.state;
  assert.equal(state(),"requested");
  assert.equal(deliver({...envelope(),request_id:"00000000-0000-4000-8000-000000000001"}),0);
  assert.equal(state(),"requested");
  for (const invalid of [{fixture:true},{schema_version:3},{rows:[{...row,link:"https://x.com/other/status/123"}]},
    {rows:[{...row,likes:-1}]},{rows:[{...row,analysis:{basis:["transcript"],steps:["Hook"]}}]}]) {
    assert.equal(deliver({...envelope(),...invalid}),0);
    assert.equal(state(),"failed");
    assert.equal(studyExamples(db).length,0);
  }
  assert.equal(deliver(envelope()),1);
  assert.equal(state(),"imported");
  assert.equal(deliver(envelope()),0);
  const draft=openStudyDraft(db,row.link);
  assert(saveStudyDraft(db,draft,0,"My edited outline"));
  assert.equal(deliver({...envelope(),generated_at:"2026-11-23T12:05:00.000Z",creator_results:results.map(r=>r.handle==="thedankoe"?{...r,status:"error",error_code:"timeout"}:r),
    rows:[{...row,text:undefined,analysis:undefined,text_state:"excerpt",excerpt:"Stored",missing:["full_post_text"],likes:null}]}),1);
  assert.equal(state(),"partial");
  const [example]=studyExamples(db);
  assert.equal(example.text,row.text);
  assert.equal(example.likes,4);
  assert.deepEqual(example.how.split(" → "),row.analysis.steps);
  assert.equal(studyDrafts(db)[0].body,"My edited outline");
  const old=requestId;
  await request();
  assert.notEqual(old,requestId);
  assert.equal(deliver({...envelope(),rows:[]}),1);
  assert.equal(state(),"empty");
  assert.equal(studyExamples(db).length,1);
});

test("Study reports webhook failure and reads an older open issue using mocked GitHub pagination", async () => {
  const { pullAccFeed } = await import("../lib/feed-issues");
  const db = tempDb();
  const env = {ACC_ROUTINE_WEBHOOK_URL:"https://example.test",ACC_ROUTINE_WEBHOOK_KEY:"fixture"};
  assert.equal((await requestOutliers(db,env,async()=>new Response("",{status:503}))).sent,false);
  assert.equal(db.prepare("SELECT state FROM study_requests").get()?.state,"failed");
  await requestOutliers(db,env,async()=>new Response("accepted"));
  const id=db.prepare("SELECT id FROM study_requests WHERE state='requested'").get()?.id;
  const body={schema_version:2,request_id:id,generated_at:"2026-11-23T12:00:00.000Z",rows:[],
    creator_results:STUDY_CREATORS.map(handle=>({handle,status:"error",error_code:"timeline_unavailable"}))};
  const urls:string[]=[];
  const read=await pullAccFeed({db,root:fs.mkdtempSync(path.join(os.tmpdir(),"acc-study-pages-")),env:{GITHUB_TOKEN:"fixture"},fetchImpl:async url=>{
    urls.push(String(url));
    return urls.length===1 ? new Response("[]",{headers:{link:'<page2>; rel="next"'}})
      : new Response(JSON.stringify([{title:"acc-feed/outliers.json",body:JSON.stringify(body)}]));
  }});
  assert.deepEqual(read.applied,["acc-feed/outliers.json"]);
  assert.equal(urls.length,2);
  assert.match(urls[1],/page=2$/);
  assert.equal(db.prepare("SELECT state FROM study_requests WHERE id=?").get(id!)?.state,"failed");
});

test("research moves follow the clicked example, and outlines cite matching historical material", () => {
  const db=tempDb();
  const today="2026-11-23";
  saveJournal(db,"Current unrelated grocery note",undefined,new Date(today+"T10:00:00Z"));
  const older=saveJournal(db,"My sketch clarified the onboarding tutorial",undefined,new Date("2026-10-01T10:00:00Z"));
  addIdea(db,"Compare onboarding sketches","you","");
  const fixtures=[
    ["thedankoe","article","Onboarding matters because the first decision is difficult.","Lead and thesis","explain why it holds"],
    ["Tim_Denning","long_post","I learned to sketch onboarding.\n1. Start by listening.","Develop the reasoning","documented moment"],
    ["AlexFinn","thread","I tested an onboarding tutorial.","One supporting point per reply","demonstrate one step"],
    ["AlexFinn","video","Onboarding tutorial preview","Spoken walkthrough","Suggested scenes"],
    ["AlexFinn","short_post","Onboarding is a question of clarity.","Concrete takeaway",""]
  ];
  for (const [i,[handle,format,text,label,lesson]] of fixtures.entries()) {
    const link=`https://x.com/${handle}/status/${900+i}`;
    applyOutliers(db,[{handle,link,format,text}]);
    const id=openStudyDraft(db,link,0,today);
    const draft=studyDrafts(db).find(d=>d.id===id);
    assert.ok(draft);
    assert.ok(draft.body.includes(label));
    if (lesson) assert.ok(draft.body.includes(lesson));
    else assert.ok(!draft.body.includes("demonstrate one step"));
    assert.ok(draft.body.includes(`Journal #${older} · 2026-10-01`));
    assert.match(draft.body,/Idea Bank #\d+/);
    assert.doesNotMatch(draft.body,/grocery/);
    assert.match(draft.body,/\[VERIFICATION NEEDED\]/);
    if(format==="video") assert.match(draft.body,/No transcript/);
  }
});

test("a selected thread mirrors its visible list without borrowing the creator's claims",()=>{
  const db=tempDb();
  const link="https://x.com/Tim_Denning/status/701";
  applyOutliers(db,[{link,handle:"Tim_Denning",format:"thread",text:"1. Creator claim A\n2. Creator claim B\n3. Creator claim C"}]);
  const id=openStudyDraft(db,link);
  const draft=studyDrafts(db).find(item=>item.id===id);
  assert.ok(draft);
  assert.match(draft.body,/Reply 3\n/);
  assert.doesNotMatch(draft.body,/Reply 4|Creator claim/);
  assert.match(draft.body,/ordered thread is missing/);
  assert.match(draft.body,/\[VERIFICATION NEEDED\]/);
});

import { packV3, verifiedPost, founderPassages, type V3Input } from "../lib/study-v3";
import { acceptStudyFeed } from "../lib/study-feed";
import { parseWriteSample } from "../lib/feed-issues";
import { checkV3, type Details, type SentV3 } from "../lib/study-v3-result";
import { StudyWriteDetails } from "../components/study-write-details";

const v3env={...writerEnv,STUDY_WRITE_V:"3"};
const fixtureId="f9d87860-37c7-49ca-b9fa-94112f363c77";
const fixtureLink="https://x.com/thedankoe/status/1043";
function importFixture(db:ReturnType<typeof tempDb>,full=true) {
  db.prepare("INSERT OR IGNORE INTO study_requests(id,state) VALUES(?,'requested')").run(fixtureId);
  const row={id:"1043",handle:"thedankoe",link:fixtureLink,format:"short_post",created_at:"2026-11-23T13:00:00Z",
    ...(full?{text_state:"full",text:"Permission and email are useful.",missing:[]}:{text_state:"excerpt",excerpt:"Preview",missing:["full_post_text"]})};
  assert.equal(acceptStudyFeed(db,{schema_version:2,request_id:fixtureId,generated_at:"2026-11-23T14:00:00.000Z",
    creator_results:STUDY_CREATORS.map(handle=>({handle,status:"ok"})),rows:[row]}),true);
}
test("v3 measures UTF-8 JSON in contract order, trims at sentence boundaries and refuses overflow",()=>{
  const input:V3Input={format:"short_post",creator:"thedankoe",post_id:"1043",theme:"é".repeat(80),topic:"t".repeat(160),voice:"v".repeat(120),
    notion:[0,1,2].map(i=>({id:"notion:"+fixtureId.slice(0,-1)+i,r:"g"})),
    founder:[0,1,2].map(i=>({id:"journal:"+i,d:"2026-11-22",t:("“Email” gives readers a choice. ").repeat(26)}))};
  const packed=packV3(input,fixtureId,true);
  assert.ok(packed);
  assert.ok(Buffer.byteLength(packed.serialized)<=2048);
  assert.deepEqual(Object.keys(packed.body).slice(0,7),["kind","request_id","v","format","post_id","creator","again"]);
  assert.equal(Object.keys(packed.body).at(-1),"founder");
  assert.equal(packed.body.theme,undefined);
  assert.ok(packed.body.founder.some(s=>s.cut));
  for(const s of packed.body.founder.filter(s=>s.cut))assert.ok(s.t.endsWith(".")&&Buffer.byteLength(s.t)>=200);
  assert.equal(packV3({...input,founder:[{id:"journal:1",t:"💬".repeat(800)}]},fixtureId,false),null);
});
test("v3 ranks ten historical entries using topic and theme; selected idea goes first",()=>{
  const db=tempDb();
  const ids=Array.from({length:10},(_,i)=>saveJournal(db,i===2?"Community referrals build trust through personal recommendations.":"A walk after lunch",undefined,new Date(Date.UTC(2026,0,1+i))));
  addIdea(db,"Invite referrals","you");
  const idea=listIdeas(db)[0];
  const found=founderPassages(db,"community referrals trust recommendations",idea.id).map(n=>n.source);
  assert.equal(found[0].id,"idea:"+idea.id);
  assert.ok(found.some(s=>s.id==="journal:"+ids[2] && s.d==="2026-01-03"));
  assert.equal(found.some(s=>s.id==="journal:"+ids[9]),false);
});
test("v3 gates legacy content and refuses oversized local founder evidence before POST",async()=>{
  const db=tempDb();
  applyOutliers(db,[{link:fixtureLink,handle:"thedankoe",format:"short post",text:"Older complete-looking text"}]);
  importFixture(db,false);
  assert.equal(verifiedPost(db,fixtureLink),"");
  const never=async()=>{throw Error("Unexpected POST")};
  let count=0;
  const noPost:typeof fetch=async()=>{count++;return never()};
  const draft=await useStudyExample(db,v3env,noPost,fixtureLink);
  assert.match(studyWriteNote(db,draft),/verified full text/);
  const full=tempDb();importFixture(full);
  saveJournal(full,"email "+"💬".repeat(808));
  const large=await useStudyExample(full,v3env,noPost,fixtureLink);
  assert.match(studyWriteNote(full,large),/safe request size/);assert.equal(count,0);
});
test("Study versions keep separate drafts, pending IDs and attribution through rollback and retries",async()=>{
  const db=tempDb();importFixture(db);
  const journal=saveJournal(db,"Permission to send email matters.");
  const page="abcd1234-1234-1234-1234-123456789abc";
  saveAllowlist(db,page);
  const insert=db.prepare("INSERT INTO knowledge_pages(notion_id,title,url,kind,body,synced_at) VALUES(?,?,'','note',?,?)");
  insert.run(page,"Local title","Private email knowledge","2026-01-01");
  insert.run("unapproved","Other","Private email knowledge","2026-01-01");
  const bodies:string[]=[];
  const send:typeof fetch=async(_,init)=>{bodies.push(String(init?.body));return new Response(null,{status:202})};
  const old=await useStudyExample(db,writerEnv,send,fixtureLink);
  const initial=JSON.parse(bodies[0]);
  const newer=await useStudyExample(db,v3env,send,fixtureLink);
  assert.notEqual(newer,old);assert.equal(bodies.length,1);assert.equal(pendingSample(db)?.requestId,initial.request_id);
  assert.ok(acceptWriteSample(db,{generated_at:"",request_id:initial.request_id,pattern:"pattern",sample:"Original draft.",sources:["journal:"+journal],draft_format:"short_post"}).matched);
  await generateStudyDraft(db,v3env,send,newer,true);
  const request=JSON.parse(bodies[1]);
  assert.deepEqual(request.notion,[{id:"notion:"+page,r:"x"}]);
  assert.doesNotMatch(bodies[1],/Private email knowledge|study_draft|example_text|journal_text|"pattern"|"example"|"compass"|"flow"/);
  const reject=(id:string,code:string)=>parseWriteSample(JSON.stringify({request_id:id,generated_at:new Date().toISOString(),v:3,status:"rejected",error:{code,detail:"Detail"}}))!;
  assert.equal(acceptWriteSample(db,reject("different","invalid_request")).pending,true);
  assert.equal(await useStudyExample(db,writerEnv,send,fixtureLink),old);
  assert.equal(pendingSample(db)?.requestId,request.request_id);
  for(const [code,message] of [["spec_unavailable","Write spec"],["insight_repackaged","fresh angle"]]){
    const before=pendingSample(db)!.requestId;
    assert.equal(acceptWriteSample(db,reject(before,code)).pending,false);assert.match(studyWriteNote(db,newer),new RegExp(message));
    assert.equal(pendingSample(db),null);
    await generateStudyDraft(db,v3env,send,newer,true);assert.notEqual(pendingSample(db)?.requestId,before);
  }
  const id=pendingSample(db)!.requestId;
  const result={generated_at:new Date().toISOString(),request_id:id,v:3,status:"ok",draft_format:"short_post",pattern:"Question",sample:"Read by permission.",
    sources:["journal:"+journal],refs:[{id:"x:1043",label:"Creator move",url:fixtureLink,use:"structure"}],moves:[],claims:[],dropped:[],context:{theme:"",topic:"",theme_source:"none",notion_failed:["notion:"+page]}};
  assert.ok(acceptWriteSample(db,parseWriteSample(JSON.stringify(result))).matched);
  assert.deepEqual(JSON.parse(String(db.prepare("SELECT response FROM study_write_v3 WHERE request_id=?").get(id)?.response)),{
    ...result, acc_supplementary:{notes:["Moves omitted: structural move metadata was missing."], removed:{moves:[]}},
  });
  assert.equal(cachedSample(db,"study-outline:"+old)?.sample,"Original draft.");
  assert.equal(cachedSample(db,"study-outline:"+newer)?.sample,result.sample);
  await generateStudyDraft(db,v3env,send,newer,true,id);
  const fresh=pendingSample(db)!.requestId;
  assert.equal(JSON.parse(bodies.at(-1)!).again,true);
  assert.equal(acceptWriteSample(db,parseWriteSample(JSON.stringify({...result,request_id:fresh}))).matched,false);
  assert.match(studyWriteNote(db,newer),/repeated the previous insight/);
  assert.equal(cachedSample(db,"study-outline:"+newer)?.requestId,id);
  // Identical inputs across fresh databases, apart from the mandatory fresh UUID.
  const other=tempDb();importFixture(other);saveJournal(other,"Permission to send email matters.");
  saveAllowlist(other,page);other.prepare("INSERT INTO knowledge_pages(notion_id,title,url,kind,body,synced_at) VALUES(?,?,'','note',?,?)").run(page,"Local title","Private email knowledge","2026-01-01");
  await useStudyExample(other,{...writerEnv,STUDY_WRITE_V:"2"},send,fixtureLink);
  const last=bodies.at(-1)!;
  assert.equal(last.replace(JSON.parse(last).request_id,initial.request_id),bodies[0]);
});
test("Study repairs a stale route and never reuses another creator post's cached result", async () => {
  const db=tempDb();
  const links=["https://x.com/thedankoe/status/801","https://x.com/AlexFinn/status/802"];
  applyOutliers(db,links.map((link,i)=>({link,handle:i?"AlexFinn":"thedankoe",format:"short post",text:"Email conversations"})));
  const journal=saveJournal(db,"My best email conversations start with a question.");
  const send:typeof fetch=async()=>new Response(null,{status:202});
  const first=await useStudyExample(db,writerEnv,send,links[0]);
  const job=pendingSample(db)!;
  assert.ok(acceptWriteSample(db,{generated_at:"",request_id:job.requestId,pattern:"Question",sample:"First post only.",
    draft_format:"short_post",sources:["journal:"+journal]}).matched);
  const brokenKey="study-selection:"+links[1]+":0";
  db.prepare("INSERT INTO settings(key,value) VALUES(?,?)").run(brokenKey,String(first));
  const second=await useStudyExample(db,writerEnv,send,links[1]);
  assert.notEqual(first,second);
  assert.equal(db.prepare("SELECT link FROM study_drafts WHERE id=?").get(second)?.link,links[1]);
  assert.equal(db.prepare("SELECT value FROM settings WHERE key=?").get(brokenKey)?.value,String(second));
  db.prepare("UPDATE content_samples SET cache_key=? WHERE request_id=?").run("study-outline:"+second,job.requestId);
  assert.equal(cachedSample(db,"study-outline:"+second),null);
  assert.equal(db.prepare("SELECT sample FROM content_samples WHERE request_id=?").get(job.requestId)?.sample,"First post only.");
});

test("v3 structured result validates reference destinations, source IDs and evidence roles and renders the panel",()=>{
  const n="notion:"+fixtureId;
  const sent:SentV3={format:"short_post",creator:"thedankoe",post_id:"1043",founder:["journal:3","idea:2"],notion:[{id:n,r:"x"}]};
  const ref={id:n,label:"Writer fetched title",url:"https://app.notion.com/p/"+fixtureId.replaceAll("-",""),use:"background"};
  const result={generated_at:new Date().toISOString(),v:3,status:"ok",draft_format:"short_post",pattern:"Question",sample:"A draft.",sources:["journal:3"],refs:[ref],
    insight:{insight:"Angle",why_it_matters:"Reason",different:"Departure",by:["journal:3"]},
    context:{theme:"",topic:"Permission",theme_source:"none",notion_failed:[]},moves:[{n:1,job:"ask",device:"question",creator_line:"Why?",draft_line:"Who?"}],
    claims:[{text:"Framing",type:"framing",by:[]}],dropped:["Unsupported number"]};
  for(const patch of [{draft_format:"article"},{sources:[n]},{sources:["journal:99"]}])
    assert.equal(checkV3({...result,...patch},sent),"incompatible writer response");
  assert.match(checkV3({...result,refs:[{...ref,url:"javascript:alert(1)"}]},sent),/plain https URL/);
  assert.match(checkV3({...result,refs:[{...ref,url:"https://app.notion.com/p/unrelated"}]},sent),/Notion URL/);
  assert.match(checkV3({...result,refs:[{id:"post:123",label:"VB",use:"claim",url:"https://x.com/other/status/123"}]},sent),/VaibhavCreates\/status\/123/);
  assert.match(checkV3({...result,claims:[{type:"number",text:"10",by:[n]}]},sent),/external-knowledge/);
  assert.match(checkV3({...result,claims:[{type:"experience",text:"I built it",by:["idea:2"]}]},sent),/claims\[0\] \(experience\) by idea:2 is not supported/);
  const learning={id:"learning:8",label:"Learning",url:ref.url,use:"insight"};
  const interpretation={text:"A new synthesis",type:"interpretation",by:[learning.id,"journal:3"]};
  const synthesis={...result,refs:[learning],claims:[interpretation]};
  assert.equal(checkV3(synthesis,sent),"");
  for(const url of ["https://notion.so.example.com/"+fixtureId,"https://user@notion.so/"+fixtureId,"https://notion.so/login"])
    assert.match(checkV3({...synthesis,refs:[{...learning,url}]},sent),/Notion page URL|plain https URL/);
  assert.match(checkV3({...synthesis,claims:[{...interpretation,type:"number"}]},sent),/not supported/);
  assert.equal(checkV3(result,sent),"");assert.equal(checkV3({...result,insight:undefined},sent),"");
  const render=(value:Details)=>renderToStaticMarkup(React.createElement(StudyWriteDetails,{value,labels:{[n]:{label:"Local title"}}}));
  const html=render(result);
  assert.ok(html.indexOf("Angle")<html.indexOf("Context"));assert.ok(html.includes(ref.url)&&html.includes(ref.label));
  assert.match(render({...result,insight:undefined,refs:[],context:{...result.context,notion_failed:[n]}}),/Notion page not readable by the writer: Local title/);
});

test("long posts require evidence of the new retrieval rule",()=>{
  const db=tempDb(); importFixture(db);
  const raw={text:"x".repeat(250),text_state:"full",missing:[],verified_full:true};
  function verify(value:object){
    db.prepare("UPDATE study_sources SET raw=? WHERE link=?").run(JSON.stringify(value),fixtureLink);
    return verifiedPost(db,fixtureLink);
  }
  assert.equal(verify(raw),"");
  assert.equal(verify({...raw,text:"x".repeat(249)}).length,249);
  assert.equal(verify({...raw,longpost_rule:2}),raw.text);
  assert.equal(verify({...raw,text_state:"excerpt",longpost_rule:2}),"");
});

test("Study transport budgets the entire escaped UTF-8 request and preserves attribution", async () => {
  const { packStudyWrite, STUDY_WRITE_BYTES } = await import("../lib/study-write-transport");
  const text = 'Email "replies" 💬\n\\'.repeat(2000);
  const founders = ["journal:42","idea:13"].map(id => ({id,label:id,text}));
  const notion = {id:"notion:1",label:"Root / Notes",url:"https://notion.so/1",role:"external knowledge",text};
  const brief = {instructions:"Use the founder's words. Cite only supplied IDs.",format:"thread",creator:"AlexFinn",
    structure:"Problem then demonstration",missing_evidence:"Only the preview was available",
    observations:text,example_evidence:text,founder_sources:founders,notion_sources:[notion]};
  const envelope = {kind:"write_sample" as const, request_id:"2352caab-a1c3-4254-9605-8d1221d38a07",
    pattern:"Show the work",example:"https://x.com/AlexFinn/status/2",journal_today:false,journal_id:0,
    journal_text:"",compass:{voice:text},example_text:text,flow:text,again:true};
  const packed = packStudyWrite(envelope,brief);
  assert.ok(packed);
  const wire = Buffer.from(packed.serialized);
  assert.ok(wire.length <= STUDY_WRITE_BYTES);
  const body = JSON.parse(wire.toString("utf8"));
  assert.equal(body.request_id,envelope.request_id);
  assert.equal(body.study_draft.instructions,brief.instructions);
  assert.equal(body.study_draft.missing_evidence,brief.missing_evidence);
  assert.equal(body.again,true);
  assert.ok(wire.indexOf('"instructions"') < wire.indexOf('"founder_sources"'));
  assert.deepEqual(body.study_draft.founder_sources.map((s:{id:string})=>s.id),founders.map(s=>s.id));
  const passage = body.study_draft.notion_sources[0];
  assert.equal(passage.id,notion.id);
  assert.equal(passage.url,notion.url);
  assert.equal(passage.role,notion.role);
  assert.ok(passage.text.length && text.startsWith(passage.text) && passage.text.length < text.length);
  assert.equal(packStudyWrite(envelope,{...brief,instructions:text}),null);
});

test("acknowledgement timeout preserves the request for a late matching draft", async () => {
  const db = tempDb();
  const journal = saveJournal(db,"Email conversations start with a question");
  const link = "https://x.com/AlexFinn/status/9324";
  applyOutliers(db,[{handle:"AlexFinn",link,format:"short post",text:"Email conversations"}]);
  const id = await useStudyExample(db,writerEnv,async (_, init) => {
    assert.ok(init?.signal);
    throw new DOMException("deadline","TimeoutError");
  },link);
  assert.match(studyWriteNote(db,id),/timed out.*Load sample/);
  const pending = pendingSample(db)!;
  assert.ok(acceptWriteSample(db,{request_id:pending.requestId,generated_at:"",pattern:pending.pattern,
    sample:"Start a conversation with one question.",sources:["journal:"+journal],draft_format:"short_post"}).matched);
  assert.equal(studyWriteNote(db,id),"");
});

test("my-posts CLI keeps bundle expansions and classifies long post evidence", async () => {
  const { execFileSync } = await import("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),"acc-my-posts-"));
  const bundle = {data:[
    {id:"1",author_id:"7",text:"x".repeat(280),note_tweet:{text:"y".repeat(930)}},
    {id:"2",text:"z".repeat(280)}, {id:"3",text:"q".repeat(120)},
    {id:"4",author_id:"7",text:"Photo https://t.co/a",entities:{urls:[{url:"https://t.co/a",expanded_url:"https://x.com/V/status/4/photo/1"}]}}
  ],includes:{users:[{id:"7",username:"VaibhavCreates"}]}};
  const input=path.join(dir,"input.json"), output=path.join(dir,"out.json");
  fs.writeFileSync(input,JSON.stringify(bundle));
  for (const kept of [false,true]) {
    execFileSync(process.execPath,["scripts/content/my-posts.mjs","--posts",input,"--out",output,...(kept?["--note-post-kept"]:[])]);
    const {posts}=JSON.parse(fs.readFileSync(output,"utf8"));
    assert.equal(posts[0].text.length,930);
    assert.deepEqual(posts.map((p:{text_state:string})=>p.text_state),["full",kept?"full":"excerpt","full","full"]);
    assert.equal(posts[3].handle,"VaibhavCreates");
    assert.equal(posts[3].text,"Photo");
  }
  const db=tempDb();
  applyMyPosts(db,{posts:[{id:"42",text:"old"}]});
  assert.equal(savedPosts(db).find(p=>p.id==="42")?.textState,"unknown");
  applyMyPosts(db,{posts:[{id:"42",text:"complete",text_state:"full"}]});
  applyMyPosts(db,{posts:[{id:"42",text:"preview",text_state:"excerpt"}]});
  assert.equal(savedPosts(db).find(p=>p.id==="42")?.text,"complete");
});

test("an expired writer slot releases safely and routes a late result only to its own outline", async () => {
  const db = tempDb();
  const links = [3311,3312].map(id=>"https://x.com/AlexFinn/status/"+id);
  const source = saveJournal(db,"Writing a newsletter for email readers.");
  applyOutliers(db,links.map(link=>({link,handle:"AlexFinn",format:"short post",text:"Email readers"})));
  let sends = 0;
  const writer:typeof fetch = async (_,init) => {
    if (init?.method !== "POST") return Response.json([]);
    sends++; return new Response(null,{status:202});
  };
  const env = {...writerEnv,GITHUB_TOKEN:"fixture"};
  const first = await useStudyExample(db,env,writer,links[0]);
  const firstRequest = pendingSample(db)!;
  db.prepare("UPDATE content_sample_requests SET created_at=? WHERE request_id=?").run("2020-01-01T00:00:00Z",firstRequest.requestId);
  const second = await useStudyExample(db,env,writer,links[1]);
  const secondRequest = pendingSample(db)!;
  assert.equal(sends,2);
  assert.notEqual(first,second);
  assert.equal(secondRequest.cacheKey,"study-outline:"+second);
  const late = {generated_at:"",request_id:firstRequest.requestId,pattern:"first",draft_format:"short_post",sample:"First post only.",sources:["journal:"+source]};
  assert.deepEqual(acceptWriteSample(db,late),{matched:true,pending:true});
  assert.equal(pendingSample(db)?.requestId,secondRequest.requestId);
  assert.equal(cachedSample(db,firstRequest.cacheKey)?.requestId,firstRequest.requestId);
  assert.equal(cachedSample(db,secondRequest.cacheKey),null);
  assert.equal(acceptWriteSample(db,late).matched,false);
  assert.ok(acceptWriteSample(db,{...late,request_id:secondRequest.requestId,sample:"Second post only."}).matched);
  assert.equal(cachedSample(db,secondRequest.cacheKey)?.sample,"Second post only.");
  assert.equal(pendingSample(db),null);
});

test("a Study status poll reconciles a matching GitHub delivery after the three minute deadline",async()=>{
  const db=tempDb();
  const source=saveJournal(db,"Email readers choose their newsletters.");
  const link="https://x.com/AlexFinn/status/3301";
  applyOutliers(db,[{link,handle:"AlexFinn",format:"short post",text:"Email readers"}]);
  const id=await useStudyExample(db,writerEnv,async()=>new Response(null,{status:202}),link);
  const request=pendingSample(db)!;
  const body={request_id:request.requestId,pattern:request.pattern,draft_format:"short_post",
    sample:"Late post.",sources:["journal:"+source],generated_at:new Date().toISOString()};
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"acc-slow-study-"));
  const response=await readSampleLive(db,{GITHUB_TOKEN:"fixture"},async()=>Response.json([{title:"acc-feed/write_sample.json",body:JSON.stringify(body)}]),
      new Date(Date.parse(request.createdAt)+181000),root);
  assert.equal(response.phase,"ready");
  assert.equal(cachedSample(db,"study-outline:"+id)?.requestId,request.requestId);
  assert.equal(pendingSample(db),null);
});

test("Retry checks the original UUID; an explicitly released and superseded response remains history", async()=>{
  const {releaseWriteSlot,retryStudyStatus}=await import("../lib/write-sample");
  const db=tempDb();
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"acc-retry-preserve-"));
  const journal=saveJournal(db,"Email readers should have a choice.");
  const link="https://x.com/AlexFinn/status/3319";
  applyOutliers(db,[{link,handle:"AlexFinn",format:"short post",text:"Giving email readers a choice"}]);
  const env={...writerEnv,GITHUB_TOKEN:"fixture"};
  let posts=0;
  const writer:typeof fetch=async(_,init)=>{if(init?.method==="POST"){posts++;return new Response(null,{status:202});}return Response.json([]);};
  const id=await useStudyExample(db,env,writer,link);
  const original=pendingSample(db)!;
  assert.equal(releaseWriteSlot(db,"other","cancelled"),false);
  assert.equal(await retryStudyStatus(db,env,writer,original.requestId,root),"uncertain");
  assert.equal(posts,1);
  assert.equal(releaseWriteSlot(db,original.requestId,"Cancelled locally."),true);
  assert.equal(await retryStudyStatus(db,env,writer,original.requestId,root),"uncertain");
  await generateStudyDraft(db,env,writer,id,true);
  const replacement=pendingSample(db)!;
  assert.notEqual(replacement.requestId,original.requestId);
  assert.equal(posts,2);
  const issue={request_id:original.requestId,generated_at:"",pattern:original.pattern,draft_format:"short_post",sample:"Late original result.",sources:["journal:"+journal]};
  assert.ok(acceptWriteSample(db,issue).matched);
  assert.equal(pendingSample(db)?.requestId,replacement.requestId);
  assert.equal(cachedSample(db,replacement.cacheKey),null);
  assert.equal(db.prepare("SELECT sample FROM content_sample_history WHERE request_id=?").get(original.requestId)?.sample,issue.sample);
  const body={...issue,request_id:replacement.requestId,sample:"Correct replacement result."};
  assert.equal(await retryStudyStatus(db,env,async(_,init)=>{
    assert.notEqual(init?.method,"POST");
    return Response.json([{title:"acc-feed/write_sample.json",body:JSON.stringify(body)}]);
  },replacement.requestId,root),"ready");
  assert.equal(cachedSample(db,replacement.cacheKey)?.requestId,replacement.requestId);
  assert.equal(posts,2);
});

test("explicit writing preferences gate delivery, preserve instructions and enforce selected sources", async()=>{
  const {selectStudyDraft}=await import("../lib/study-writer");
  const {normalizePreferences}=await import("../lib/write-controls");
  const db=tempDb(); importFixture(db);
  addIdea(db,"Permission to email readers","you");
  const idea=listIdeas(db)[0];
  const page="abcd1234-1234-1234-1234-123456789abc";
  saveAllowlist(db,page);
  db.prepare("INSERT INTO knowledge_pages(notion_id,title,url,kind,body,synced_at) VALUES(?,?,'','note',?,?)")
    .run(page,"Reader research","Evidence belongs to that reader.","2026-01-01");
  const prefs=normalizePreferences({ideaId:idea.id,source:"notion",notionId:page,instructions:"  Make it shorter.\nKeep these words 💬  "});
  const id=selectStudyDraft(db,v3env,fixtureLink,prefs);
  const wires:string[]=[];
  const send:typeof fetch=async(_,init)=>{wires.push(String(init?.body));return new Response(null,{status:202})};
  await generateStudyDraft(db,v3env,send,id,true);
  assert.equal(wires.length,0); assert.match(studyWriteNote(db,id),/controls update/);
  const enabled={...v3env,STUDY_WRITE_CONTROLS:"1"};
  await generateStudyDraft(db,enabled,send,id,true);
  assert.equal(wires.length,1); const body=JSON.parse(wires[0]);
  assert.equal(body.controls.instructions,prefs.instructions); assert.equal(body.controls.idea,"idea:"+idea.id);
  assert.deepEqual(body.founder.map((s:{id:string})=>s.id),["idea:"+idea.id]);
  assert.deepEqual(body.notion,[{id:"notion:"+page,r:"x"}]);
  const noAck={generated_at:new Date().toISOString(),request_id:body.request_id,v:3,status:"ok",sample:"Test",sources:["idea:"+idea.id],pattern:"Question",draft_format:"short_post",moves:[],claims:[],dropped:[],refs:[],context:{theme:"",topic:"",theme_source:"none",notion_failed:[]}};
  assert.equal(acceptWriteSample(db,parseWriteSample(JSON.stringify(noAck))).matched,false);
  const large=selectStudyDraft(db,enabled,fixtureLink,{...prefs,instructions:"💬".repeat(600)});
  assert.notEqual(large,id); await generateStudyDraft(db,enabled,send,large,true);
  assert.equal(wires.length,1);assert.match(studyWriteNote(db,large),/2,048-byte limit/);
});

test("published-post scope admits only verified full posts and validates published attribution",async()=>{
  const {selectStudyDraft}=await import("../lib/study-writer");
  const {normalizePreferences}=await import("../lib/write-controls");
  const db=tempDb();importFixture(db);
  applyMyPosts(db,{posts:[{id:"803",text:"Permission to email",text_state:"full"},
    {id:"804",text:"Permission to email",text_state:"excerpt"}]});
  const enabled={...v3env,STUDY_WRITE_CONTROLS:"1"};
  const id=selectStudyDraft(db,enabled,fixtureLink,normalizePreferences({source:"posts"}));
  let wire="";
  await generateStudyDraft(db,enabled,async(_,init)=>{wire=String(init?.body);return new Response(null,{status:200})},id,true);
  const body=JSON.parse(wire);
  assert.deepEqual(body.founder,[]); assert.deepEqual(body.notion,[]);assert.deepEqual(body.controls.posts,["post:803"]);
  const reply={v:3,controls_version:1,generated_at:new Date().toISOString(),request_id:body.request_id,status:"ok",pattern:"Permission",draft_format:"short_post",sample:"Email starts with permission.",sources:["post:803"],moves:[],claims:[],refs:[{id:"post:803",label:"Source post",use:"claim",url:"https://x.com/VaibhavCreates/status/803"}],dropped:[],context:{theme:"",topic:"",theme_source:"none",notion_failed:[]}};
  assert.equal(acceptWriteSample(db,parseWriteSample(JSON.stringify(reply))).matched,true);
  assert.ok(cachedSample(db,"study-outline:"+id)?.sources.some(s=>s.includes("803")));
});
import { completeOutput } from "../lib/study-formats";
import { normalizePreferences, loadPreferences } from "../lib/write-controls";
import { selectStudyDraft } from "../lib/study-writer";

test("changing format, subject or negotiated protocol creates distinct drafts; conflict recovery preserves settings",()=>{
  const db=tempDb();importFixture(db);
  const enabled={...v3env,STUDY_WRITE_CONTROLS:"1"};
  const legacy=selectStudyDraft(db,v3env,fixtureLink,normalizePreferences());
  const standard=selectStudyDraft(db,enabled,fixtureLink,normalizePreferences());
  const settings=normalizePreferences({format:"article",source:"own",subject:"Reader choice",instructions:"Use a practical argument."});
  const article=selectStudyDraft(db,enabled,fixtureLink,settings);
  const video=selectStudyDraft(db,enabled,fixtureLink,{...settings,format:"video_script"});
  const other=selectStudyDraft(db,enabled,fixtureLink,{...settings,subject:"Distribution"});
  assert.equal(new Set([legacy,standard,article,video,other]).size,5);
  assert.equal(selectStudyDraft(db,enabled,fixtureLink,settings),article);
  const recovered=preserveConflictingOutline(db,article,"My conflicting edit");
  assert.deepEqual(loadPreferences(db,recovered),settings);
});

test("negotiated structured drafts require complete ordered format deliverables",()=>{
  assert.equal(completeOutput("article","## Title options\nOnly one"),false);
  assert.equal(completeOutput("thread","1. Begin.\n\n3. Skip."),false);
  assert.equal(completeOutput("thread","1. Begin.\n\n2. Develop.\n\n3. Conclude."),true);
  assert.equal(completeOutput("image_post","## Visual concept\nAn envelope\n## Image prompt\nA small sketch\n## Accompanying post"),false);
  assert.equal(completeOutput("video_script","A finished caption with no script."),false);
});
test("approved article covers are observed assets; a real transcript is usable without promoting a preview to full text",async()=>{
  const {limitedStudyBasis,usableCreatorText}=await import("../lib/study-v3");
  const db=tempDb();
  db.prepare("INSERT INTO study_requests(id,state) VALUES(?,'requested')").run(fixtureId);
  const base={id:"1043",handle:"thedankoe",link:fixtureLink,created_at:"2026-11-23T13:00:00Z",text_state:"excerpt",excerpt:"Preview"};
  const asset="https://example.invalid/cover.png";
  const article={...base,format:"article",article_title:"Reader choice",article_body:"An observed full body.",article_complete:true,
    images:[{type:"photo",url:asset}],article_cover_url:asset,missing:["full_post_text","image_analysis"]};
  const delivery=(rows:unknown[])=>({schema_version:2,request_id:fixtureId,generated_at:"2026-11-23T14:00:00.000Z",creator_results:STUDY_CREATORS.map(handle=>({handle,status:"ok"})),rows});
  assert.equal(acceptStudyFeed(db,delivery([{...article,article_cover_url:asset+"-other"}])),false);
  const video={...base,id:"1044",link:fixtureLink.replace("1043","1044"),format:"video",transcript:"Observed spoken directions.",missing:["full_post_text","video_asset","timed_video_analysis"]};
  assert.equal(acceptStudyFeed(db,delivery([article,video])),true);
  assert.equal(verifiedPost(db,fixtureLink),"");
  assert.equal(usableCreatorText(db,fixtureLink),article.article_body);
  assert.equal(usableCreatorText(db,video.link),video.transcript);
  assert.equal(limitedStudyBasis(db,video.link),"transcript");
});

test("final image cards validate fields, attribution and style and keep explanatory metadata out of editable copy", async()=>{
  const {writerSample}=await import("../lib/text-card");
  const sent:SentV3={format:"image_post",creator:"Tim_Denning",post_id:"904",founder:["idea:2"],notion:[],controls:{version:1,source:"idea",idea:"idea:2",output:"text_card"}};
  const raw={v:3,status:"ok",controls_version:1,request_id:fixtureId,generated_at:"2026-11-26T01:00:00Z",
    draft_format:"image_post",output_format:"image_post",image_kind:"text_card",caption:"Let readers reply.",card_headline:"Ask one question",
    card_body:"Make it easy to answer.",source_summary:"Explanation only",style:{theme:"dark_card",ratio:"4:5",align:"left",emphasis:"headline_bold"},
    sources:["idea:2"],refs:[],claims:[],pattern:"A question",moves:[],dropped:[],context:{theme:"",topic:"",theme_source:"none",notion_failed:[]}};
  assert.equal(checkV3(raw,sent),"");
  const {pattern,moves,dropped,context,...minimal}=raw;
  assert.equal(checkV3(minimal,sent),"");
  assert.equal(checkV3({...minimal,claims:undefined},sent),"incompatible writer response");
  assert.match(checkV3({v:3,status:"rejected",generated_at:raw.generated_at,error:{code:"constraints_conflict",detail:"Choose a supported source."}},sent),/constraints_conflict/);
  const issue=parseWriteSample(JSON.stringify(raw))!;
  assert.equal(issue.sample,writerSample(raw));
  assert.deepEqual(JSON.parse(issue.sample),{image_kind:"text_card",caption:raw.caption,card_headline:raw.card_headline,card_body:raw.card_body});
  assert.equal(issue.rawV3?.source_summary,"Explanation only");
  for (const invalid of [{caption:" "},{card_headline:null},{card_body:"## Visual concept\nDraw an envelope"},{card_body:"**Image prompt:** make a sketch"},
    {sources:["journal:3"]},{sample:"## How to design\nUse a marker."},{controls_version:0},{image_kind:"photo"},{style:{backgroundImage:"url(https://example.invalid/)"}}])
    assert.notEqual(checkV3({...raw,...invalid},sent),"");
  const legacy={...sent,controls:{version:1 as const,source:"idea" as const}};
  const old={...raw,image_kind:undefined,output_format:undefined,sample:"## Visual concept\nA sketch\n## Image prompt\nDraw a sketch\n## Accompanying post\nAsk one question."};
  assert.equal(checkV3(old,legacy),"");
  assert.notEqual(checkV3(old,sent),"");
  assert.notEqual(checkV3(raw,legacy),"");
  assert.equal(parseWriteSample(JSON.stringify(old))?.sample,old.sample);
});

test("a pending legacy image brief finishes on its original draft and alt-only changes cannot replace a finished card",async()=>{
  const {preferenceKey}=await import("../lib/write-controls");
  const db=tempDb();importFixture(db);
  const env={...v3env,STUDY_WRITE_CONTROLS:"1"};
  const prefs=normalizePreferences({format:"image_post",source:"own",subject:"Give readers a choice"});
  const legacyId=Number(db.prepare("INSERT INTO study_drafts(link,material_key,material,body) VALUES(?,?,?,?)")
    .run(fixtureLink,"v3:settings:controls1:"+preferenceKey(prefs),"","Edited legacy draft").lastInsertRowid);
  db.prepare("INSERT INTO study_write_preferences(draft_id,settings) VALUES(?,?)").run(legacyId,JSON.stringify(prefs));
  const sender:typeof fetch=async()=>new Response(null,{status:202});
  await generateStudyDraft(db,env,sender,legacyId);
  const legacy=pendingSample(db)!;
  const modern=selectStudyDraft(db,env,fixtureLink,prefs);
  assert.notEqual(modern,legacyId);
  const base={v:3,status:"ok",controls_version:1,draft_format:"image_post",generated_at:new Date().toISOString(),
    pattern:"A question",refs:[],moves:[],claims:[],dropped:[],context:{theme:"",topic:"",theme_source:"none",notion_failed:[]}};
  const accept=(raw:object)=>acceptWriteSample(db,parseWriteSample(JSON.stringify(raw))).matched;
  const sample="## Visual concept\nEnvelope\n## Image prompt\nSketch it\n## Accompanying post\nAsk one question.";
  assert(accept({...base,request_id:legacy.requestId,sources:["subject:"+legacyId],sample}));
  assert.equal(cachedSample(db,"study-outline:"+legacyId)?.sample,sample);
  assert.equal(cachedSample(db,"study-outline:"+modern),null);
  assert.equal(studyDrafts(db).find(d=>d.id===legacyId)?.body,"Edited legacy draft");
  await generateStudyDraft(db,env,sender,modern);
  const first=pendingSample(db)!;
  const card={...base,output_format:"image_post",image_kind:"text_card",caption:"Make space for a reply.",
    card_headline:"Start by listening",card_body:"Ask the reader one question.",sources:["subject:"+modern]};
  assert(accept({...card,request_id:first.requestId}));
  await generateStudyDraft(db,env,sender,modern,true,first.requestId);
  const next=pendingSample(db)!;
  assert(!accept({...card,request_id:next.requestId,alt_text:"White letters on black."}));
  assert.equal(cachedSample(db,first.cacheKey)?.requestId,first.requestId);
});
