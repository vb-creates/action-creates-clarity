import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pullFeed } from "../lib/acc-sync";
import { loadConfig, readBundle, scoreAuthors } from "../scripts/network5/build-feed.mjs";
import { applyFeedIssues } from "../lib/feed-issues";
import { findMoreBatch, openDailyBatch } from "../lib/network5";
import { listFlow, markReplied, skipCard, syncPicks } from "../lib/people-flow";
import { resetPeopleWorkspace } from "../lib/people-workspace-reset";
import { importPeopleJson } from "../lib/import-people";
import { syncPeopleFile } from "../lib/sync-feed";
import { getSetting, run, setSetting } from "../lib/sql";
import { releasePerson, seedConnieTaste, CONNIE_TASTE_SEED } from "../lib/taste";
import { skipScope } from "../lib/taste-shared";
import { applyVbSync, ingestMorningReplies } from "../lib/vb-sync";
import { ingestChats } from "../lib/x-chat";
import { createPerson } from "../lib/db";
import { cadenceArchived } from "../lib/discovery";
import { tempDb } from "./helpers";

const now = "2026-11-22T10:00:00+05:30";

function bundle(id: string, text: string, username: string, followers: number, bio: string) {
  return readBundle({
    data: [{ id, text, author_id: id, created_at: "2026-11-22T02:00:00.000Z", public_metrics: { like_count: 1, reply_count: 1 } }],
    includes: { users: [{ id, username, name: username, description: bio, public_metrics: { followers_count: followers } }] },
  });
}

function person(id: string, username: string, postId: string, text: string) {
  return {
    user_id: id,
    username,
    name: username,
    followers: 80,
    bio: "Learning in public.",
    pillar: "business",
    topic_id: "B7",
    why_match: "A peer documenting the work, someone to talk with.",
    profile_url: `https://x.com/${username}`,
    score: 10,
    reasons: [],
    recent_post: { id: postId, url: `https://x.com/${username}/status/${postId}`, text, created_at: "2026-11-22T08:00:00+05:30", metrics: { likes: 1 } },
    matched_terms: ["building in public"],
    last_active: "2026-11-22T08:00:00+05:30",
  };
}

test("skip reasons stay distinct and the same post never returns", () => {
  assert.equal(skipScope("Boring post"), "post");
  assert.equal(skipScope("Off-topic"), "post");
  assert.equal(skipScope("Selling something"), "person");
  assert.equal(skipScope("Irrelevant person"), "person");
  assert.equal(skipScope("Never show this person"), "block");
  const db = tempDb();
  setSetting(db, "discovery_hold", "0");
  const outbox = path.join(os.tmpdir(), `acc-disc-${Date.now()}.jsonl`);
  const first = person("11", "nia", "501", "I am building in public this week and learned a lot.");
  syncPicks(db, [first], "2026-11-22");
  const card = listFlow(db, "to_reply")[0];
  assert.equal(skipCard(db, card.id, outbox, "2026-11-22", "Boring post").ok, true);
  syncPicks(db, [first], "2026-11-22", {}, "later");
  assert.equal(listFlow(db, "to_reply").length, 0);
  syncPicks(db, [person("11", "nia", "502", "I am building in public again and shipped a small fix.")], "2026-11-22", {}, "later");
  assert.equal(listFlow(db, "to_reply")[0].postId, "502");
  skipCard(db, listFlow(db, "to_reply")[0].id, outbox, "2026-11-22", "Selling something");
  syncPicks(db, [person("11", "nia", "503", "I am building in public and talked to users.")], "2026-11-22", {}, "third");
  assert.equal(listFlow(db, "to_reply").length, 0);
  releasePerson(db, "nia");
  syncPicks(db, [person("11", "nia", "502", "I am building in public again and shipped a small fix.")], "2026-11-22", {}, "fourth");
  assert.equal(listFlow(db, "to_reply").length, 0);
  syncPicks(db, [person("11", "nia", "504", "I am building in public and decided to keep going.")], "2026-11-22", {}, "fourth");
  assert.equal(listFlow(db, "to_reply")[0].postId, "504");
});

test("scoring prefers a real conversation, ignores follower count, and does not backfill pillars", () => {
  const config = loadConfig();
  const small = scoreAuthors([bundle("1", "I am building in public this week and learned where I got stuck.", "small", 40, "I build an app.")], config, now);
  assert.equal(small.length, 1);
  assert.equal(small[0].pillar, "business");
  assert.match(small[0].why_match, /peer|reader|conversation/i);
  assert.equal(small[0].profile_url, "https://x.com/small");
  const agency = scoreAuthors([bundle("2", "I am building in public this week.", "agencyco", 40, "We help brands grow.")], config, now);
  assert.equal(agency.length, 0);
  const quiet = scoreAuthors([bundle("3", "Subscribe now.", "quiet", 40, "Updates.")], config, now);
  assert.equal(quiet.length, 0);
  const business = Array.from({ length: 12 }, (_, index) => bundle(String(100 + index), "I am building in public and shipped something small.", `biz${index}`, 20 + index, "Builder."));
  const audience = [
    bundle("200", "I am writing an essay and learning as I go.", "writer", 20, "Writer."),
    bundle("201", "My newsletter is where I think.", "essay", 20, "Writer."),
  ];
  const mixed = scoreAuthors([...business, ...audience], config, now);
  assert.equal(mixed.filter((item) => item.pillar === "business").length, 10);
  assert.equal(mixed.filter((item) => item.pillar === "audience").length, 2);
  assert.equal(mixed.length, 12);
});

test("relationship stages are not part of the 30 and rows without a pillar are ignored", () => {
  const db = tempDb();
  setSetting(db, "discovery_hold", "0");
  const waiting = createPerson(db, { name: "Bea", handle: "bea" });
  run(db, `INSERT INTO people_flow (person_id, queue, post_id, post_text, post_url, post_created_at, metrics_json, entered_on, source, last_reply_at)
    VALUES (?, 'waiting', '900', 'Already talking.', 'https://x.com/bea/status/900', '2026-11-22T08:00:00+05:30', '{}', '2026-11-20', 'x_sync', '2026-11-22T08:00:00+05:30')`, [waiting.id]);
  const result = syncPicks(db, [
    person("8", "bea", "901", "I am building in public again."),
    person("9", "cy", "902", "I am building in public this week."),
    { ...person("10", "no-pillar", "903", "I am building in public this week."), pillar: "" },
  ], "2026-11-22");
  assert.equal(listFlow(db, "to_reply").map((card) => card.handle).join(), "cy");
  assert.equal(listFlow(db, "waiting").length, 1);
  assert.match(result.note, /1 of 30 qualified today/);
});

test("discovery hold blocks the morning batch, find more, and new picks", async () => {
  const db = tempDb();
  assert.equal(getSetting(db, "discovery_hold"), "1");
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (_url, init) => {
    calls.push(String(init?.body || ""));
    return new Response("ok");
  };
  const env = { ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook", ACC_ROUTINE_WEBHOOK_KEY: "secret-key" };
  assert.equal((await openDailyBatch(db, env, fetchImpl, "2026-11-22")).sent, false);
  assert.equal((await findMoreBatch(db, env, fetchImpl)).sent, false);
  assert.equal(calls.length, 0);
  const picked = syncPicks(db, [person("9", "cy", "902", "I am building in public this week.")], "2026-11-22");
  assert.equal(picked.qualified, 0);
  assert.equal(listFlow(db, "to_reply").length, 0);
});

test("the reset archives, hides cadence, and every old import stays out", async () => {
  const db = tempDb();
  setSetting(db, "discovery_hold", "0");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-reset-"));
  const ada = createPerson(db, { name: "Ada", handle: "ada" });
  run(db, `INSERT INTO people_flow (person_id, queue, post_id, post_text, post_url, post_created_at, metrics_json, entered_on, source, followers)
    VALUES (?, 'to_reply', '321', 'I published the newsletter.', 'https://x.com/ada/status/321', '2026-11-22T08:00:00+05:30', '{}', '2026-11-22', 'network', 40)`, [ada.id]);
  const outbox = path.join(os.tmpdir(), `acc-reset-out-${Date.now()}.jsonl`);
  markReplied(db, ada.id, "The useful line.", outbox, new Date("2026-11-22T12:00:00+05:30"));
  run(db, "INSERT INTO cadence (person_id, status, stage) VALUES (?, 'active', 'public')", [ada.id]);
  run(db, "INSERT INTO x_chats (conversation_id, queue, payload) VALUES ('chat-1', 'in_conversation', ?)", [JSON.stringify({
    conversation_id: "chat-1",
    participant: { id: "1", name: "Nia", username: "nia", avatar_url: "", followers_count: 10 },
    last_message_at: "2026-11-01T00:00:00Z",
    messages: [],
  })]);
  const feed = path.join(root, "data", "import", "feed");
  fs.mkdirSync(feed, { recursive: true });
  fs.writeFileSync(path.join(feed, "network5_pool.json"), JSON.stringify({ generated_at: "2026-11-22T08:00:00+05:30", date: "2026-11-22", pool: [person("9", "cy", "1", "old")] }));
  fs.writeFileSync(path.join(root, "data", "suggested_replies.json"), JSON.stringify({ generated_at: "2026-11-22T08:00:00+05:30", date: "2026-11-22", by_post_id: { "1": { handle: "cy", options: ["old"] } } }));
  fs.writeFileSync(path.join(feed, "x_chat_dms.json"), JSON.stringify({ conversations: [] }));
  const guy = path.join(root, "reply_guy_contacts.json");
  fs.writeFileSync(guy, JSON.stringify({ people: [{ handle: "oldcadence", display_name: "Old Cadence" }] }));
  fs.utimesSync(guy, new Date("2020-01-01"), new Date("2020-01-01"));
  const result = resetPeopleWorkspace(db, { root, now: new Date("2026-11-30T09:00:00+05:30") });
  assert.equal(result.already, false);
  assert.equal(fs.existsSync(path.join(result.archiveDir, "tables.json")), true);
  assert.equal(listFlow(db, "waiting").length, 0);
  assert.equal(listFlow(db, "to_reply").length, 0);
  assert.equal(cadenceArchived(db), true);
  assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM cadence").get()?.n), 1);
  const taste = JSON.parse(fs.readFileSync(path.join(root, "data", "taste.json"), "utf8"));
  assert.ok(taste.style_examples.includes("The useful line."));
  assert.equal(taste.token_weights.newsletter, undefined);
  assert.ok(taste.blocked_handles.includes("conniegreen"));
  assert.equal(resetPeopleWorkspace(db, { root, now: new Date("2026-11-30T10:00:00+05:30") }).already, true);
  fs.rmSync(path.join(feed, "network5_pool.json"));
  const applied = applyFeedIssues([
    { title: "acc-feed/network5_pool.json", body: JSON.stringify({ generated_at: "2026-11-22T08:00:00+05:30", date: "2026-11-22", pool: [person("9", "cy", "1", "old pool")] }) },
    { number: 24, title: "acc-feed/vb_replies_sync.json", body: JSON.stringify({ generated_at: "2026-11-22T08:00:00+05:30", vb_replies: [{ reply_id: "1", reply_text: "old", reply_created_at: "2026-11-22T08:00:00+05:30", reply_url: "https://x.com/i/status/1", in_reply_to_post_id: "2", author: { username: "cy", name: "Cy" }, original_post: { id: "2", text: "A real post.", url: "https://x.com/cy/status/2" } }] }) },
    { title: "acc-feed/suggested_replies.json", body: JSON.stringify({ generated_at: "2026-11-22T08:00:00+05:30", date: "2026-11-22", by_post_id: { "1": { options: ["old"] } } }) },
    { title: "acc-feed/my_posts.json", body: JSON.stringify({ generated_at: "2026-11-22T08:00:00+05:30", posts: [] }) },
  ], root, db);
  assert.deepEqual(applied.applied, ["acc-feed/my_posts.json"]);
  assert.equal(fs.existsSync(path.join(feed, "network5_pool.json")), false);
  setSetting(db, "vb_sync_day", "");
  const morning = ingestMorningReplies(db, "2026-11-22", {
    generated_at: "2026-11-22T08:00:00+05:30",
    vb_replies: [{ reply_id: "77", reply_text: "old reply", reply_created_at: "2026-11-22T08:00:00+05:30", reply_url: "https://x.com/i/status/77", in_reply_to_post_id: "78", author: { username: "cy", name: "Cy" }, original_post: { id: "78", text: "A real older post.", url: "https://x.com/cy/status/78" } }],
  });
  assert.equal(morning.applied, false);
  assert.equal(applyVbSync(db, { generated_at: "2026-11-22T08:00:00+05:30", vb_replies: [] }).waiting, 0);
  ingestChats(db, {
    conversations: [{
      conversation_id: "old-chat",
      participant: { id: "2", name: "Old", username: "oldchat", avatar_url: "", followers_count: 3 },
      unread: false,
      last_message_at: "2026-11-01T00:00:00Z",
      last_sender: "them",
      exchange_count: 1,
      messages: [{ id: "m", sender: "them", text: "Synthetic test line.", created_at: "2026-11-01T00:00:00Z" }],
    }],
  }, "2026-11-30");
  assert.equal(db.prepare("SELECT conversation_id FROM x_chats WHERE conversation_id = 'old-chat'").get(), undefined);
  syncPeopleFile(db, guy);
  assert.equal(db.prepare("SELECT id FROM people WHERE handle = 'oldcadence'").get(), undefined);
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "acc-repo-"));
  fs.mkdirSync(path.join(repo, "feed"), { recursive: true });
  const pulled = path.join(repo, "feed", "reply_guy_contacts.json");
  fs.copyFileSync(guy, pulled);
  fs.utimesSync(pulled, new Date("2020-01-01"), new Date("2020-01-01"));
  const runner = { ensure() {}, commitEvents() {}, push() {}, pullRebase() {} };
  await pullFeed(db, { repoDir: repo, fallback: guy, runner, now: new Date("2026-11-30T09:00:00+05:30") });
  assert.equal(db.prepare("SELECT id FROM people WHERE handle = 'oldcadence'").get(), undefined);
  let published = 0;
  setSetting(db, CONNIE_TASTE_SEED, "");
  seedConnieTaste(db, { root, publish: () => { published += 1; } });
  assert.equal(published, 0);
  assert.equal(listFlow(db, "to_reply").length, 0);
  setSetting(db, "discovery_hold", "0");
  syncPicks(db, [person("9", "cy", "1", "I am building in public this week.")], "2026-11-30", {}, "2026-11-22T08:00:00+05:30");
  assert.equal(listFlow(db, "to_reply").length, 0);
});

const RESET_AT = "2026-11-30T00:00:00.000Z";
const BEFORE_RESET = "2026-11-01T00:00:00.000Z";
const AFTER_RESET = "2026-11-30T12:00:00.000Z";
const FILE_AT = "2026-11-30T18:00:00.000Z";

function armed(db: ReturnType<typeof tempDb>) {
  setSetting(db, "people_reset_at", RESET_AT);
  setSetting(db, "discovery_hold", "0");
}

function queueCount(db: ReturnType<typeof tempDb>): number {
  const flow = ["to_reply", "waiting", "keep", "dm_review", "in_conversation", "dormant"].reduce((sum, queue) => sum + listFlow(db, queue as "to_reply").length, 0);
  const chats = Number((db.prepare("SELECT COUNT(*) AS n FROM x_chats").get() as { n: number }).n || 0);
  return flow + chats;
}

test("a newer sync file of only pre-reset interactions leaves every queue empty", () => {
  const db = tempDb();
  armed(db);
  const outbox = path.join(os.tmpdir(), `acc-old-sync-${Date.now()}.jsonl`);
  const synced = applyVbSync(db, {
    generated_at: FILE_AT,
    vb_replies: [{
      reply_id: "11", reply_text: "A historical reply kept for voice.", reply_created_at: BEFORE_RESET,
      reply_url: "https://x.com/i/status/11", in_reply_to_post_id: "12",
      author: { username: "oldone", name: "Old One" },
      original_post: { id: "12", text: "A real post from before the reset.", url: "https://x.com/oldone/status/12" },
    }],
    replies_to_vb: [{ post_id: "13", text: "An old reply back.", created_at: BEFORE_RESET, author: { username: "oldone", name: "Old One" } }],
  }, outbox);
  assert.equal(synced.waiting, 0);
  assert.equal(synced.excludedBeforeReset, 2);
  assert.equal(queueCount(db), 0);
  assert.match(getSetting(db, "taste_style_seed"), /A historical reply kept for voice/);
  const picks = syncPicks(db, [{ ...person("21", "oldpick", "21", "I am building in public."), recent_post: { ...person("21", "oldpick", "21", "I am building in public.").recent_post, created_at: BEFORE_RESET } }], "2026-11-30", {}, FILE_AT);
  assert.equal(picks.excludedWindow, 1);
  assert.equal(listFlow(db, "to_reply").length, 0);
  ingestChats(db, { conversations: [{ conversation_id: "old", participant: { id: "2", name: "Old", username: "oldchat", avatar_url: "", followers_count: 3 }, unread: false, last_message_at: FILE_AT, last_sender: "them", exchange_count: 1, messages: [{ id: "m", sender: "them", text: "Old message.", created_at: BEFORE_RESET }] }] }, "2026-11-30");
  assert.equal(Number((db.prepare("SELECT COUNT(*) AS n FROM x_chats").get() as { n: number }).n), 0);
  const imported = importPeopleJson(db, JSON.stringify({ people: [{ handle: "oldcadence", display_name: "Old Cadence", last_reply_at: BEFORE_RESET }] }));
  assert.equal(imported.excludedBeforeReset, 1);
  assert.equal(db.prepare("SELECT id FROM people WHERE handle = 'oldcadence'").get(), undefined);
  assert.equal(queueCount(db), 0);
});

test("a newer sync file keeps only interactions dated after the reset", () => {
  const db = tempDb();
  armed(db);
  const outbox = path.join(os.tmpdir(), `acc-mixed-${Date.now()}.jsonl`);
  applyVbSync(db, {
    generated_at: FILE_AT,
    vb_replies: [
      { reply_id: "31", reply_text: "Old.", reply_created_at: BEFORE_RESET, reply_url: "https://x.com/i/status/31", in_reply_to_post_id: "32", author: { username: "oldone", name: "Old" }, original_post: { id: "32", text: "Before.", url: "https://x.com/oldone/status/32" } },
      { reply_id: "33", reply_text: "New.", reply_created_at: AFTER_RESET, reply_url: "https://x.com/i/status/33", in_reply_to_post_id: "34", author: { username: "newone", name: "New" }, original_post: { id: "34", text: "After the reset.", url: "https://x.com/newone/status/34" } },
    ],
  }, outbox);
  assert.deepEqual(listFlow(db, "waiting").map((card) => card.handle), ["newone"]);
  syncPicks(db, [
    { ...person("41", "oldpick", "41", "I am building in public."), recent_post: { ...person("41", "oldpick", "41", "text").recent_post, created_at: BEFORE_RESET } },
    { ...person("42", "newpick", "42", "I am building in public this week."), recent_post: { ...person("42", "newpick", "42", "text").recent_post, created_at: AFTER_RESET } },
  ], "2026-11-30", {}, FILE_AT);
  assert.deepEqual(listFlow(db, "to_reply").map((card) => card.handle), ["newpick"]);
  ingestChats(db, { conversations: [
    { conversation_id: "old", participant: { id: "2", name: "Old", username: "oldchat", avatar_url: "", followers_count: 3 }, unread: false, last_message_at: FILE_AT, last_sender: "them", exchange_count: 1, messages: [{ id: "m1", sender: "them", text: "Old.", created_at: BEFORE_RESET }] },
    { conversation_id: "new", participant: { id: "3", name: "New", username: "newchat", avatar_url: "", followers_count: 4 }, unread: false, last_message_at: AFTER_RESET, last_sender: "them", exchange_count: 1, messages: [{ id: "m2", sender: "them", text: "New.", created_at: AFTER_RESET }] },
  ] }, "2026-11-30");
  const chats = db.prepare("SELECT conversation_id FROM x_chats").all() as Array<{ conversation_id: string }>;
  assert.deepEqual(chats.map((row) => row.conversation_id), ["new"]);
  importPeopleJson(db, JSON.stringify({ people: [
    { handle: "oldcadence", display_name: "Old", last_interaction_at: BEFORE_RESET },
    { handle: "newcadence", display_name: "New", last_reply_at: AFTER_RESET },
  ] }));
  assert.equal(db.prepare("SELECT id FROM people WHERE handle = 'oldcadence'").get(), undefined);
  assert.ok(db.prepare("SELECT id FROM people WHERE handle = 'newcadence'").get());
});

test("rows with no parseable timestamp are excluded and counted after a reset", () => {
  const db = tempDb();
  armed(db);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-missing-"));
  const picks = syncPicks(db, [{ ...person("51", "notime", "51", "I am building in public."), recent_post: { ...person("51", "notime", "51", "text").recent_post, created_at: "" } }], "2026-11-30", {}, FILE_AT);
  assert.equal(picks.excludedMissingTimestamp, 1);
  assert.equal(listFlow(db, "to_reply").length, 0);
  const synced = applyVbSync(db, {
    generated_at: FILE_AT,
    vb_replies: [{ reply_id: "61", reply_text: "No time.", reply_created_at: "", reply_url: "https://x.com/i/status/61", in_reply_to_post_id: "62", author: { username: "notime", name: "No Time" }, original_post: { id: "62", text: "A real post.", url: "https://x.com/notime/status/62" } }],
  });
  assert.equal(synced.excludedMissingTimestamp, 1);
  assert.equal(synced.waiting, 0);
  ingestChats(db, { conversations: [{ conversation_id: "blank", participant: { id: "4", name: "Blank", username: "blankchat", avatar_url: "", followers_count: 1 }, unread: false, last_message_at: "", last_sender: "them", exchange_count: 1, messages: [{ id: "m", sender: "them", text: "No time.", created_at: "" }] }] });
  assert.equal(Number((db.prepare("SELECT COUNT(*) AS n FROM x_chats").get() as { n: number }).n), 0);
  const imported = importPeopleJson(db, JSON.stringify({ people: [{ handle: "nodate", display_name: "No Date" }] }));
  assert.equal(imported.excludedMissingTimestamp, 1);
  assert.equal(db.prepare("SELECT id FROM people WHERE handle = 'nodate'").get(), undefined);
  const applied = applyFeedIssues([{
    title: "acc-feed/suggested_replies.json",
    body: JSON.stringify({ generated_at: FILE_AT, date: "2026-11-30", by_post_id: { "70": { handle: "ada", options: ["No time"] }, "71": { handle: "bea", options: ["After"], created_at: AFTER_RESET } } }),
  }], root, db);
  assert.equal(applied.resetExcluded.missing, 1);
  const saved = JSON.parse(fs.readFileSync(path.join(root, "data", "suggested_replies.json"), "utf8")) as { by_post_id: Record<string, unknown> };
  assert.equal(saved.by_post_id["70"], undefined);
  assert.ok(saved.by_post_id["71"]);
  assert.match(getSetting(db, "people_reset_skip_log"), /missing a timestamp/);
  assert.equal(queueCount(db), 0);
});

test("a post-reset discovery batch can recommend a post from the 72 hours before the reset", () => {
  const db = tempDb();
  const resetAt = "2026-11-30T12:00:00.000Z";
  const postAt = "2026-11-30T02:00:00.000Z";
  const batchAt = "2026-11-30T18:00:00.000Z";
  setSetting(db, "people_reset_at", resetAt);
  const row = { ...person("81", "window", "81", "I am building in public this week and learned something."), recent_post: { ...person("81", "window", "81", "I am building in public this week and learned something.").recent_post, created_at: postAt } };
  const paused = syncPicks(db, [row], "2026-11-30", {}, batchAt);
  assert.equal(paused.qualified, 0);
  assert.equal(listFlow(db, "to_reply").length, 0);
  setSetting(db, "discovery_hold", "0");
  const admitted = syncPicks(db, [row], "2026-11-30", {}, batchAt);
  assert.equal(admitted.excludedBeforeReset, 0);
  assert.equal(listFlow(db, "to_reply").map((card) => card.handle).join(), "window");
});

test("the same recent post is excluded from a stale batch and from reply, chat, and suggestion imports", () => {
  const db = tempDb();
  const resetAt = "2026-11-30T12:00:00.000Z";
  const postAt = "2026-11-30T02:00:00.000Z";
  const staleBatch = "2026-11-30T11:00:00.000Z";
  setSetting(db, "people_reset_at", resetAt);
  setSetting(db, "discovery_hold", "0");
  const row = { ...person("82", "samepost", "82", "I am building in public this week."), recent_post: { ...person("82", "samepost", "82", "I am building in public this week.").recent_post, created_at: postAt } };
  const stale = syncPicks(db, [row], "2026-11-30", {}, staleBatch);
  assert.equal(stale.excludedBeforeReset, 1);
  assert.equal(listFlow(db, "to_reply").length, 0);
  const synced = applyVbSync(db, {
    generated_at: "2026-11-30T18:00:00.000Z",
    vb_replies: [{ reply_id: "820", reply_text: "Old voice only.", reply_created_at: postAt, reply_url: "https://x.com/i/status/820", in_reply_to_post_id: "82", author: { username: "samepost", name: "Same" }, original_post: { id: "82", text: "I am building in public this week.", url: "https://x.com/samepost/status/82" } }],
  });
  assert.equal(synced.waiting, 0);
  assert.equal(synced.excludedBeforeReset, 1);
  ingestChats(db, { conversations: [{ conversation_id: "same", participant: { id: "82", name: "Same", username: "samechat", avatar_url: "", followers_count: 8 }, unread: false, last_message_at: "2026-11-30T18:00:00.000Z", last_sender: "them", exchange_count: 1, messages: [{ id: "m82", sender: "them", text: "Before the reset.", created_at: postAt }] }] }, "2026-11-30");
  assert.equal(Number((db.prepare("SELECT COUNT(*) AS n FROM x_chats").get() as { n: number }).n), 0);
  const imported = importPeopleJson(db, JSON.stringify({ people: [{ handle: "sameguy", display_name: "Same Guy", last_reply_at: postAt }] }));
  assert.equal(imported.excludedBeforeReset, 1);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-stale-suggest-"));
  const suggestions = applyFeedIssues([{
    title: "acc-feed/suggested_replies.json",
    body: JSON.stringify({ generated_at: "2026-11-30T18:00:00.000Z", date: "2026-11-30", by_post_id: { "82": { handle: "samepost", options: ["Old suggestion"], created_at: postAt } } }),
  }], root, db);
  assert.equal(suggestions.resetExcluded.before, 1);
  const saved = JSON.parse(fs.readFileSync(path.join(root, "data", "suggested_replies.json"), "utf8")) as { by_post_id: Record<string, unknown> };
  assert.equal(saved.by_post_id["82"], undefined);
  assert.equal(listFlow(db, "to_reply").length, 0);
  assert.equal(listFlow(db, "waiting").length, 0);
});

test("a discovery post older than 72 hours before the batch is excluded", () => {
  const db = tempDb();
  setSetting(db, "people_reset_at", "2026-11-01T00:00:00.000Z");
  setSetting(db, "discovery_hold", "0");
  const batchAt = "2026-11-30T18:00:00.000Z";
  const postAt = "2026-11-20T18:00:00.000Z";
  const picks = syncPicks(db, [{ ...person("83", "tooold", "83", "I am building in public."), recent_post: { ...person("83", "tooold", "83", "text").recent_post, created_at: postAt } }], "2026-11-30", {}, batchAt);
  assert.equal(picks.excludedWindow, 1);
  assert.equal(listFlow(db, "to_reply").length, 0);
});

test("a post-reset discovery batch without pillar tags is ignored", () => {
  const db = tempDb();
  setSetting(db, "people_reset_at", "2026-11-30T12:00:00.000Z");
  setSetting(db, "discovery_hold", "0");
  const row = person("84", "untagged", "84", "I am building in public this week.");
  row.pillar = "";
  row.recent_post.created_at = "2026-11-30T16:00:00.000Z";
  const picks = syncPicks(db, [row], "2026-11-30", {}, "2026-11-30T18:00:00.000Z");
  assert.equal(picks.qualified, 0);
  assert.equal(listFlow(db, "to_reply").length, 0);
});
