import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadConfig, scoreAuthors, readBundle } from "../scripts/network5/build-feed.mjs";
import { shiftDay } from "../lib/ist";
import { advanceWaiting, listFlow, markReplied, syncPicks, theyReplied } from "../lib/people-flow";
import { PEOPLE_V2_RESET } from "../lib/people-reset";
import { optionsFor, readSuggestions } from "../lib/suggested-replies";
import { ingestChats } from "../lib/x-chat";
import { getSetting, run } from "../lib/sql";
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
    data: [{ id: "100", text: "My newsletter grew.", author_id: "7", created_at: "2026-11-20T10:00:00.000Z", public_metrics: { like_count: 1, reply_count: 1, retweet_count: 0, impression_count: 10 } }],
    includes: { users: [{ id: "7", username: "old", name: "Old", description: "I write a newsletter.", public_metrics: { followers_count: 12000 } }] },
  })], config, now);
  assert.equal(old.length, 0);
  const big = scoreAuthors([readBundle({
    data: [{ id: "101", text: "My newsletter grew.", author_id: "8", created_at: "2026-11-22T02:00:00.000Z", public_metrics: { like_count: 1, reply_count: 1, retweet_count: 0, impression_count: 10 } }],
    includes: { users: [{ id: "8", username: "big", name: "Big", description: "I write a newsletter.", public_metrics: { followers_count: 80000 } }] },
  })], config, now);
  assert.equal(big.length, 0);
  const blank = scoreAuthors([readBundle({
    data: [{ id: "102", text: "   ", author_id: "9", created_at: "2026-11-22T02:00:00.000Z", public_metrics: { like_count: 1, reply_count: 0, retweet_count: 0, impression_count: 10 } }],
    includes: { users: [{ id: "9", username: "blank", name: "Blank", description: "newsletter", public_metrics: { followers_count: 12000 } }] },
  })], config, now);
  assert.equal(blank.length, 0);
  const file = { by_post_id: { "100": { handle: "ada", options: ["One real option", "Another real option"] } } };
  assert.deepEqual(optionsFor("100", file), ["One real option", "Another real option"]);
  assert.deepEqual(optionsFor("999", file), []);
  assert.equal(readSuggestions("/tmp/missing-suggestions").by_post_id, undefined);
});

test("I replied moves to Waiting with a toast, two replies reach DM review, and three quiet tries go dormant", () => {
  const db = tempDb();
  const outbox = path.join(os.tmpdir(), `acc-v2-${Date.now()}.jsonl`);
  const result = syncPicks(db, [{
    user_id: "7", username: "ada", name: "Ada", followers: 12000, bio: "newsletter", score: 10, reasons: ["Posted 2h ago"],
    recent_post: { id: "321", url: "https://x.com/ada/status/321", text: "I published the newsletter.", created_at: "2026-11-22T08:00:00+05:30", metrics: { replies: 2, reposts: 1, likes: 4, views: 100 } },
    matched_terms: ["newsletter"], last_active: "2026-11-22T08:00:00+05:30",
  }], "2026-11-22");
  assert.match(result.note, /1 of 10 qualified today/);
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
  theyReplied(db, card.id, new Date("2026-11-23T12:00:00+05:30"));
  assert.equal(listFlow(db, "keep")[0].exchanges, 1);
  theyReplied(db, card.id, new Date("2026-11-24T12:00:00+05:30"));
  assert.equal(listFlow(db, "dm_review")[0].handle, "ada");
  db.exec("UPDATE people_flow SET queue = 'waiting', exchanges = 0, tries = 0, last_reply_at = '2026-11-01T10:00:00+05:30', try_marked_on = '', post_created_at = '2026-11-01T09:00:00+05:30'");
  advanceWaiting(db, "2026-11-05");
  advanceWaiting(db, "2026-11-10");
  advanceWaiting(db, "2026-11-20");
  assert.equal(listFlow(db, "dormant").length, 1);
});

test("x chat threads render from the file and are not inferred", () => {
  const db = tempDb();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-chat-"));
  fs.mkdirSync(path.join(dir, "feed"), { recursive: true });
  fs.writeFileSync(path.join(dir, "feed", "x_chat_dms.json"), JSON.stringify({
    synced_at: "2026-11-22T10:00:00+05:30",
    owner_user_id: "1841650704361881600",
    owner_username: "VaibhavCreates",
    conversations: [{
      conversation_id: "c1",
      participant: { id: "9", name: "Nia", username: "nia", avatar_url: "", followers_count: 10 },
      unread: false,
      last_message_at: "2026-11-22T09:00:00+05:30",
      last_sender: "them",
      exchange_count: 2,
      messages: [
        { id: "m1", sender: "them", text: "Hey", created_at: "2026-11-22T08:00:00+05:30" },
        { id: "m2", sender: "vb", text: "Hey", created_at: "2026-11-22T09:00:00+05:30" },
      ],
    }],
  }));
  const chats = ingestChats(db, JSON.parse(fs.readFileSync(path.join(dir, "feed", "x_chat_dms.json"), "utf8")));
  assert.equal(chats[0].queue, "in_conversation");
  assert.equal(chats[0].messages[1].sender, "vb");
  assert.equal(shiftDay("2026-11-22", 0), "2026-11-22");
});
