import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadConfig, scoreAuthors, readBundle } from "../scripts/network5/build-feed.mjs";
import { placeDmCadence } from "../lib/cadence";
import { cadenceDeck } from "../lib/dm-cadence";
import { syncPeopleJson } from "../lib/import-people";
import { shiftDay } from "../lib/ist";
import { advanceWaiting, listFlow, markReplied, recordDmStarted, skipCard, syncPicks, theyReplied } from "../lib/people-flow";
import { PEOPLE_V2_RESET } from "../lib/people-reset";
import { optionsFor, readSuggestions } from "../lib/suggested-replies";
import { ingestChats } from "../lib/x-chat";
import { getSetting, run, setSetting } from "../lib/sql";
import { tempDb } from "./helpers";

test("the reset runs once and clears inferred DM, old waiting, and growth-list to-reply rows", () => {
  const db = tempDb();
  assert.equal(getSetting(db, PEOPLE_V2_RESET), "done");
  run(db, "INSERT INTO people (name, handle, profile_url, notes, tags, status, created_at, updated_at) VALUES ('Ada', 'ada', 'https://x.com/ada', '', '', 'new', '', '')");
  run(db, "INSERT INTO cadence (person_id, status, stage, feed_queue, feed_source, last_reply_at, dm_sent_on, sell_sent_on) VALUES (1, 'invited', 'dm', 'waiting', 'growth_list', '2026-11-10', '2026-11-01', '2026-11-02')");
  db.exec("DELETE FROM settings WHERE key = 'people_v2_reset_2026_11_22'");
  const { resetPeopleV2 } = require("../lib/people-reset") as typeof import("../lib/people-reset");
  resetPeopleV2(db);
  const row = db.prepare("SELECT status, stage, feed_queue, dm_sent_on, sell_sent_on FROM cadence WHERE person_id = 1").get() as { status: string; stage: string; feed_queue: string; dm_sent_on: string; sell_sent_on: string };
  assert.equal(row.status, "active");
  assert.equal(row.stage, "public");
  assert.equal(row.feed_queue, "");
  assert.equal(row.dm_sent_on, "");
  assert.equal(row.sell_sent_on, "");
  resetPeopleV2(db);
  assert.equal(getSetting(db, PEOPLE_V2_RESET), "done");
});

test("picks need a full post in 24 hours inside 5K to 50K, and suggestions fill or stay empty", () => {
  const config = loadConfig();
  const now = "2026-11-22T10:00:00+05:30";
  const old = scoreAuthors([readBundle({
    data: [{ id: "100", text: "My newsletter grew.", author_id: "7", created_at: "2026-11-10T10:00:00.000Z", public_metrics: { like_count: 1, reply_count: 1, retweet_count: 0, impression_count: 10 } }],
    includes: { users: [{ id: "7", username: "old", name: "Old", description: "I write a newsletter.", public_metrics: { followers_count: 12000 } }] },
  })], config, now);
  assert.equal(old.length, 0);
  const big = scoreAuthors([readBundle({
    data: [{ id: "101", text: "My newsletter grew.", author_id: "8", created_at: "2026-11-22T02:00:00.000Z", public_metrics: { like_count: 1, reply_count: 1, retweet_count: 0, impression_count: 10 } }],
    includes: { users: [{ id: "8", username: "big", name: "Big", description: "I write a newsletter.", public_metrics: { followers_count: 80000 } }] },
  })], config, now);
  assert.equal(big.length, 1);
  assert.equal(big[0].followers, 80000);
  const blank = scoreAuthors([readBundle({
    data: [{ id: "102", text: "   ", author_id: "9", created_at: "2026-11-22T02:00:00.000Z", public_metrics: { like_count: 1, reply_count: 0, retweet_count: 0, impression_count: 10 } }],
    includes: { users: [{ id: "9", username: "blank", name: "Blank", description: "newsletter", public_metrics: { followers_count: 12000 } }] },
  })], config, now);
  assert.equal(blank.length, 0);
  const file = { by_post_id: { "100": { handle: "ada", options: ["One real option", "Another real option"] } } };
  assert.deepEqual(optionsFor("100", file), ["One real option", "Another real option"]);
  assert.deepEqual(optionsFor("999", file), []);
  assert.equal(typeof readSuggestions("/tmp/missing-suggestions"), "object");
});

test("I replied moves to Waiting and public reciprocation stays public", () => {
  const db = tempDb();
  setSetting(db, "discovery_hold", "0");
  const outbox = path.join(os.tmpdir(), `acc-v2-${Date.now()}.jsonl`);
  const result = syncPicks(db, [{
    user_id: "7", username: "ada", name: "Ada", followers: 12000, bio: "newsletter", pillar: "audience", topic_id: "A5", why_match: "A peer documenting the work.", score: 10, reasons: ["Posted 2h ago"],
    recent_post: { id: "321", url: "https://x.com/ada/status/321", text: "I published the newsletter.", created_at: "2026-11-22T08:00:00+05:30", metrics: { replies: 2, reposts: 1, likes: 4, views: 100 } },
    matched_terms: ["newsletter"], last_active: "2026-11-22T08:00:00+05:30",
  }], "2026-11-22");
  assert.match(result.note, /1 of 30 qualified today/);
  const card = listFlow(db, "to_reply")[0];
  const saved = markReplied(db, card.id, "Nice piece.", outbox, new Date("2026-11-22T12:00:00+05:30"));
  assert.equal(saved.toast, "Moved to Waiting");
  assert.equal(listFlow(db, "to_reply").length, 0);
  assert.equal(listFlow(db, "waiting")[0].handle, "ada");
  const event = JSON.parse(fs.readFileSync(outbox, "utf8").trim());
  assert.equal(event.playbook, "networking");
  assert.equal(event.draft_used.text, "Nice piece.");
  const href = `https://x.com/intent/post?in_reply_to=321&text=${encodeURIComponent("Nice piece.")}`;
  assert.match(href, /^https:\/\/x\.com\/intent\/post\?in_reply_to=321&text=/);
  assert.equal(href.includes("twitter://"), false);
  theyReplied(db, card.id, new Date("2026-11-23T12:00:00+05:30"), outbox);
  assert.equal(listFlow(db, "keep")[0].exchanges, 1);
  theyReplied(db, card.id, new Date("2026-11-24T12:00:00+05:30"), outbox);
  const lines = fs.readFileSync(outbox, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { action: string; playbook?: string; draft_used: { text?: string } | null });
  assert.equal(lines.filter((item) => item.action === "they_replied" && item.playbook === "networking").length, 2);
  assert.equal(listFlow(db, "keep")[0].exchanges, 2);
  assert.equal(listFlow(db, "dm_review").length, 0);
  db.exec("UPDATE people_flow SET queue = 'waiting', exchanges = 0, tries = 0, last_reply_at = '2026-11-22T10:00:00+05:30', try_marked_on = '', post_created_at = '2026-11-22T09:00:00+05:30'");
  advanceWaiting(db, "2026-11-26");
  advanceWaiting(db, "2026-11-30");
  advanceWaiting(db, "2026-12-06");
  assert.equal(listFlow(db, "dormant").length, 1);
});

test("a dormant cadence and a sell_due cadence do not create a DM-stage tab", () => {
  const db = tempDb();
  const justin = {
    handle: "thejustinwelsh",
    display_name: "Justin Welsh",
    stage: "replied",
    dm_happened: false,
    dm_brain: null,
    cadence_status: "dormant",
    cadence: { stage: "dormant", engaged_back_at: null, dm_sent_at: null, followup_sent_at: null, sell_sent_at: null, next_due: null },
  };
  const levi = {
    handle: "levi",
    display_name: "Levi",
    stage: "regular",
    dm_happened: true,
    cadence_status: null,
    cadence: { stage: "sell_due", engaged_back_at: null, dm_sent_at: null, followup_sent_at: null, sell_sent_at: null, next_due: null },
  };
  syncPeopleJson(db, JSON.stringify({ people: [justin, levi] }), new Date("2026-11-22T12:00:00+05:30"));
  for (const queue of ["dm_day1_due", "day4_due", "sell_due", "in_conversation", "dormant", "invited"] as const) {
    const deck = cadenceDeck(db, queue, "x.com", "2026-11-22", []);
    assert.equal(deck.cards.some((card) => card.handle === "thejustinwelsh" || card.handle === "levi"), false, queue);
  }
  assert.equal(listFlow(db, "dm_review").length, 0);
  assert.equal(listFlow(db, "dormant").length, 0);
  assert.equal(placeDmCadence({ cadenceStatus: "dormant", dmHappened: false, cadence: justin.cadence }, "2026-11-22").queue, null);
  assert.equal(placeDmCadence({ dmHappened: true, cadence: levi.cadence }, "2026-11-22").queue, null);
});

test("x chat threads render from the file and are not inferred", () => {
  const db = tempDb();
  const sample = JSON.parse(fs.readFileSync("tests/fixtures/x-chat-sample.json", "utf8")) as NonNullable<Parameters<typeof ingestChats>[1]> & { note: string };
  assert.match(sample.note, /Synthetic test data/);
  const chats = ingestChats(db, sample, "2026-11-22");
  assert.equal(chats[0].queue, "in_conversation");
  assert.equal(chats[0].messages[1].sender, "vb");
  assert.equal(shiftDay("2026-11-22", 0), "2026-11-22");
  const boundary = ingestChats(db, {
    conversations: [{
      conversation_id: "late-utc",
      participant: { id: "1", name: "Nia", username: "nia", avatar_url: "", followers_count: 10 },
      unread: false,
      last_message_at: "2026-11-07T20:30:00Z",
      last_sender: "them",
      exchange_count: 1,
      messages: [{ id: "m1", sender: "them", text: "Synthetic test line.", created_at: "2026-11-07T20:30:00Z" }],
    }],
  }, "2026-11-22");
  assert.equal(boundary[0].queue, "in_conversation");
});

test("views stay blank when X omits them, Skip records n5_skip, and a later batch adds past 10", () => {
  const config = loadConfig();
  const scored = scoreAuthors([readBundle({
    data: [{ id: "501", text: "My newsletter grew.", author_id: "11", created_at: "2026-11-22T02:00:00.000Z", public_metrics: { like_count: 2, reply_count: 1 } }],
    includes: { users: [{ id: "11", username: "noview", name: "No View", description: "I write a newsletter.", profile_image_url: "https://example.test/noview.png", public_metrics: { followers_count: 12000 } }] },
  })], config, "2026-11-22T10:00:00+05:30");
  assert.equal(scored[0].avatar_url, "https://example.test/noview.png");
  assert.equal(Object.hasOwn(scored[0].recent_post.metrics, "views"), false);
  const db = tempDb();
  setSetting(db, "discovery_hold", "0");
  const outbox = path.join(os.tmpdir(), `acc-skip-${Date.now()}.jsonl`);
  const people = Array.from({ length: 12 }, (_, index) => ({
    user_id: String(index + 1),
    username: `p${index + 1}`,
    name: `P${index + 1}`,
    followers: 12000,
    bio: "newsletter",
    pillar: "audience",
    topic_id: "A5",
    why_match: "A peer documenting the work.",
    score: index,
    reasons: [],
    recent_post: { id: String(2000 + index), url: `https://x.com/p${index + 1}/status/${2000 + index}`, text: "A newsletter post with real text.", created_at: "2026-11-22T08:00:00+05:30", metrics: { likes: 1, replies: 0, reposts: 0 } },
    matched_terms: ["newsletter"],
    last_active: "2026-11-22T08:00:00+05:30",
  }));
  syncPicks(db, people, "2026-11-22", {}, "morning");
  assert.equal(listFlow(db, "to_reply").length, 12);
  const first = listFlow(db, "to_reply")[0];
  assert.equal(skipCard(db, first.id, outbox, "2026-11-22").ok, true);
  assert.equal(listFlow(db, "to_reply").some((card) => card.handle === first.handle), false);
  const skip = JSON.parse(fs.readFileSync(outbox, "utf8").trim()) as { action: string; playbook: string };
  assert.equal(skip.action, "n5_skip");
  assert.equal(skip.playbook, "networking");
  syncPicks(db, people, "2026-11-22", {}, "morning");
  assert.equal(listFlow(db, "to_reply").some((card) => card.handle === first.handle), false);
  syncPicks(db, [...people, {
    user_id: "40", username: "extra", name: "Extra", followers: 13000, bio: "newsletter", pillar: "audience", topic_id: "A5", why_match: "A peer documenting the work.", score: 1, reasons: [],
    recent_post: { id: "2099", url: "https://x.com/extra/status/2099", text: "Another newsletter post with text.", created_at: "2026-11-22T09:00:00+05:30", metrics: { likes: 1 } },
    matched_terms: [], last_active: "2026-11-22T09:00:00+05:30",
  }], "2026-11-22", {}, "find-more");
  assert.equal(listFlow(db, "to_reply").some((card) => card.handle === "extra"), true);
  assert.ok(listFlow(db, "to_reply").length > 10);
  const kept = listFlow(db, "to_reply")[0];
  theyReplied(db, kept.id, new Date("2026-11-23T08:00:00+05:30"), outbox);
  theyReplied(db, kept.id, new Date("2026-11-24T08:00:00+05:30"), outbox);
  assert.equal(recordDmStarted(db, kept.id, outbox, new Date("2026-11-24T09:00:00+05:30")).ok, true);
  const moved = listFlow(db, "in_conversation")[0];
  assert.equal(moved.handle, kept.handle);
  assert.match(moved.dmStartedAt, /^2026-11-24T/);
  const dm = fs.readFileSync(outbox, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { action: string; draft_used: { text?: string } | null }).filter((item) => item.action === "vb_dm");
  assert.equal(dm.length, 1);
  assert.equal(dm[0].draft_used, null);
});
