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
import { acceptWriteSample, builtFrom, pendingSample, readSampleLive, requestWriteSample, SAMPLE_NOT_READY, SAMPLE_POST_FAILED, SAMPLE_SETUP, sampleKey, sampleNote } from "../lib/write-sample";
import { istStamp } from "../lib/ist";
import { clockLabel, statusText } from "../lib/sample-clock";
import { pullWriteSample } from "../lib/feed-issues";
import { agoLabel, applyMyPosts, applyOutliers, bestScores, draftOf, listOutliers, listSends, patternChoices, placeTheme, recordSent, saveCompass, saveDraft, saveJournal, saveLibraryPattern, saveWeekly, savedPosts, weekConversations, weeklyFacts, weeklyOf, weekStart } from "../lib/content";
import { XStudyCard } from "../components/x-post-card";
import { postIntent, replyIntent } from "../lib/xguard";
import { openDailyBatch, requestMyPosts, requestOutliers } from "../lib/network5";
import { applyTrending, trendingBoard } from "../lib/content";
import { requestTrending } from "../lib/network5";
import { buildMyPosts } from "../scripts/content/my-posts.mjs";
import { qualifyOutliers } from "../scripts/content/outliers.mjs";
import { groupTrending } from "../scripts/content/trending.mjs";
import { tempDb } from "./helpers";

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
  assert.match(content, /No trending topics yet\. Tap to find/);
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
  assert.match(content, /Tap a card for a sample post you edit/);
  assert.match(content, /ACC gives a sample. You edit every line before posting/);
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
  const env = { ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook", ACC_ROUTINE_WEBHOOK_KEY: "secret-key" } as NodeJS.ProcessEnv;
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
  const ready = acceptWriteSample(db, { generated_at: "2026-11-22T12:05:00Z", request_id: body.request_id, pattern, sample, sources });
  assert.equal(ready.matched, true);
  assert.equal(ready.pending, false);
  assert.equal(pendingSample(db), null);
  assert.equal(draftOf(db).draft, sample);
  assert.equal(builtFrom(sources), `Built from: Journal 4, Notion: Strategy Brain, Compass, ${link}`);
  const second = await requestWriteSample(db, env, fetchImpl, input);
  assert.equal(second.cached, true);
  assert.equal(second.sample, sample);
  assert.equal(calls.length, 1);
  const third = await requestWriteSample(db, env, fetchImpl, input, true);
  assert.equal(third.sent, true);
  assert.equal(third.pending, true);
  assert.equal(JSON.parse(calls[1]).again, true);
  assert.notEqual(JSON.parse(calls[1]).request_id, body.request_id);
  const quiet = tempDb();
  const none = await requestWriteSample(quiet, {} as NodeJS.ProcessEnv, fetchImpl, input);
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
  const pulled = await pullWriteSample({ env: { GITHUB_TOKEN: "fixture-token" } as NodeJS.ProcessEnv, root, fetchImpl, credential: () => "real-credential" });
  assert.equal(seenAuth, "Bearer fixture-token");
  assert.equal(seenAuth.includes("real-credential"), false);
  assert.equal(pulled.issue?.request_id, "req-fixture");
  assert.match(pulled.issue?.sample || "", /SAMPLE fixture from the issue/);
  const db = tempDb();
  saveLibraryPattern(db, listOutliers(db)[0].link);
  const sent = await requestWriteSample(db, { ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook", ACC_ROUTINE_WEBHOOK_KEY: "secret-key" } as NodeJS.ProcessEnv, async () => new Response("{}"), {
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
  assert.equal(draftOf(db).draft, sample);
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
  await requestWriteSample(db, { ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook", ACC_ROUTINE_WEBHOOK_KEY: "secret-key" } as NodeJS.ProcessEnv, async (_url, init) => {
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
  const env = { ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook", ACC_ROUTINE_WEBHOOK_KEY: "secret-key" } as NodeJS.ProcessEnv;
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
  const missed = await readSampleLive(db, { GITHUB_TOKEN: "fixture-token" } as NodeJS.ProcessEnv, async (url) => {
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
  const writing = await readSampleLive(db, { GITHUB_TOKEN: "fixture-token" } as NodeJS.ProcessEnv, async () => new Response(JSON.stringify([{
    title: "acc-feed/write_sample.json",
    body: JSON.stringify({ generated_at: "2026-11-22T08:00:00Z", request_id: "other", pattern, sample: "WRONG", sources: [] }),
  }])), now, root, () => "");
  assert.equal(writing.phase, "writing");
  assert.equal(writing.elapsed, 45);
  assert.equal(draftOf(db).draft, "");

  const ready = await readSampleLive(db, { GITHUB_TOKEN: "fixture-token" } as NodeJS.ProcessEnv, async () => new Response(JSON.stringify([{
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
  assert.equal(draftOf(db).draft, ready.sample);
  assert.equal(pendingSample(db), null);
  assert.equal(statusText({ pending: false, elapsed: 0, note: "", ready: true }), "Ready, loading it in");

  const blocked = tempDb();
  blocked.prepare(`INSERT INTO content_sample_requests (id, request_id, cache_key, pattern, created_at) VALUES (1, ?, ?, ?, ?)`).run(
    "req-block", key, pattern, istStamp(new Date(now.getTime() - 30_000)),
  );
  let blockedReads = 0;
  const failed = await readSampleLive(blocked, {} as NodeJS.ProcessEnv, async () => {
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
  const githubFail = await readSampleLive(github, { GITHUB_TOKEN: "fixture-token" } as NodeJS.ProcessEnv, async () => new Response("no", { status: 403 }), now, root, () => "");
  assert.equal(githubFail.note, "Failed: Couldn't check GitHub for results.");
  assert.equal(githubFail.note.includes("fixture-token"), false);

  const slowDb = tempDb();
  slowDb.prepare(`INSERT INTO content_sample_requests (id, request_id, cache_key, pattern, created_at) VALUES (1, ?, ?, ?, ?)`).run(
    "req-slow", key, pattern, istStamp(new Date(now.getTime() - 181_000)),
  );
  let slowReads = 0;
  const slow = await readSampleLive(slowDb, { GITHUB_TOKEN: "fixture-token" } as NodeJS.ProcessEnv, async () => {
    slowReads += 1;
    return new Response("[]");
  }, now, root, () => "");
  assert.equal(slowReads, 0);
  assert.equal(slow.phase, "slow");
  assert.equal(statusText({ pending: true, elapsed: 181, note: "", ready: false }), "Taking longer than usual");
  assert.equal(pendingSample(slowDb)?.requestId, "req-slow");
});

test("notion notes refresh once a day and do nothing without a token", async () => {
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
  const missing = await refreshNotionNotes(db, {} as NodeJS.ProcessEnv, fetchImpl, "2026-11-22");
  assert.equal(missing.reason, "missing");
  assert.equal(calls, 0);
  const env = { ACC_NOTION_TOKEN: "fixture-token" } as NodeJS.ProcessEnv;
  const first = await refreshNotionNotes(db, env, fetchImpl, "2026-11-22");
  assert.equal(first.reason, "ok");
  assert.equal(calls, 2);
  const page = listKnowledge(db).find((item) => item.notionId === VOICE_PAGE_ID);
  assert.equal(page?.title, "Fixture notes");
  assert.ok(page?.syncedAt);
  const after = calls;
  const second = await refreshNotionNotes(db, env, fetchImpl, "2026-11-22");
  assert.equal(second.reason, "cached");
  assert.equal(calls, after);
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
  assert.equal((await openDailyBatch(db, env, fetchImpl, "2026-11-22")).sent, true);
  assert.equal((await requestMyPosts(db, env, fetchImpl)).sent, true);
  assert.equal((await requestOutliers(db, env, fetchImpl)).sent, true);
  assert.equal((await requestTrending(db, env, fetchImpl)).sent, true);
  assert.equal(calls[0], '{"kind":"network_batch","replies":true,"my_posts":true}');
  assert.equal(calls[0].includes("trending"), false);
  assert.equal(calls[1], '{"kind":"my_posts"}');
  assert.equal(calls[2], '{"kind":"outliers"}');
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
