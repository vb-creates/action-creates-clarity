import assert from "node:assert/strict";
import { test } from "node:test";

import { addDays, localDay, weekStart } from "../lib/dates";
import { openDatabase, type DB } from "../lib/db";
import { funnel, weeklyStats } from "../lib/stats";
import * as store from "../lib/store";
import { buildToday } from "../lib/today";
import type { EventKind, Minutes, PersonView } from "../lib/types";

/** A Tuesday; its week starts on Monday 30 Nov. */
const TODAY = "2026-12-01";

function memory(minutes: Minutes = 10): DB {
  const db = openDatabase(":memory:");
  store.saveProfile({ minutes }, db);
  return db;
}

/** Noon local time, so the local day is the same in every time zone. */
function noon(day: string): string {
  return new Date(`${day}T12:00:00`).toISOString();
}

/** Adds a person whose history is [kind, days before TODAY] pairs. */
function person(db: DB, handle: string, steps: [EventKind, number][] = [], withPost = false): number {
  const { id } = store.upsertPerson({ handle }, db);
  for (const [kind, daysAgo] of steps) store.addEvent(id, kind, { at: noon(addDays(TODAY, -daysAgo)) }, db);
  if (withPost) store.addTarget(id, { url: `https://x.com/${handle}/status/1`, tweetId: "1", text: "A post" }, db);
  return id;
}

function handles(people: PersonView[]): string[] {
  return people.map((view) => view.handle);
}

test("an empty database gives an empty plan", () => {
  const plan = buildToday(TODAY, memory());
  assert.deepEqual(plan, {
    day: TODAY,
    budget: { replies: 3, dms: 1, posts: 1 },
    done: { replies: 0, dms: 0, posts: 0 },
    hot: [],
    replyItems: [],
    dmItems: [],
    postDraft: null,
    streak: 0,
    empty: true,
  });
});

test("the budget follows the minutes in the profile", () => {
  assert.deepEqual(buildToday(TODAY, memory(30)).budget, { replies: 10, dms: 3, posts: 1 });
});

test("replies: saved posts first, then oldest due first, capped by the budget", () => {
  const db = memory(10);
  person(db, "find_old", [["i_replied", 10]]);
  person(db, "find_recent", [["i_replied", 5]]);
  person(db, "reply_today", [], true);
  person(db, "reply_old", [["i_replied", 9]], true);
  person(db, "not_due", [["i_replied", 1]], true);

  const plan = buildToday(TODAY, db);
  assert.deepEqual(handles(plan.replyItems), ["reply_old", "reply_today", "find_old"]);
  assert.equal(plan.empty, false);

  store.saveProfile({ minutes: 20 }, db);
  assert.deepEqual(handles(buildToday(TODAY, db).replyItems), ["reply_old", "reply_today", "find_old", "find_recent"]);
});

test("replies sent today use up the budget, never below zero", () => {
  const db = memory(10);
  for (const handle of ["a", "b", "c", "d"]) person(db, handle, [], true);
  const sender = person(db, "sender", [["i_replied", 0]]);

  const plan = buildToday(TODAY, db);
  assert.equal(plan.done.replies, 1);
  assert.equal(plan.replyItems.length, 2);

  for (let sent = 0; sent < 3; sent += 1) store.addEvent(sender, "i_replied", { at: noon(TODAY) }, db);
  const full = buildToday(TODAY, db);
  assert.equal(full.done.replies, 4);
  assert.deepEqual(full.replyItems, []);
});

test("DMs: the ask first, then first DMs, then follow-ups, capped by the budget", () => {
  const db = memory(30);
  person(db, "follow_up", [["dm_sent", 6]]);
  person(db, "first_dm_recent", [["they_replied", 1]]);
  person(db, "first_dm_old", [["they_replied", 4]]);
  person(db, "ask", [["they_dmed", 3], ["topic_touched", 1]]);
  person(db, "chatting", [["they_dmed", 3]]);
  person(db, "waiting", [["dm_sent", 1]]);

  const plan = buildToday(TODAY, db);
  assert.deepEqual(handles(plan.dmItems), ["ask", "first_dm_old", "first_dm_recent"]);
  assert.deepEqual(plan.replyItems, []);

  store.saveProfile({ minutes: 10 }, db);
  assert.deepEqual(handles(buildToday(TODAY, db).dmItems), ["ask"]);
});

test("DMs and asks sent today both count against the DM budget", () => {
  const db = memory(30);
  person(db, "due_one", [["they_replied", 2]]);
  person(db, "due_two", [["they_replied", 2]]);
  person(db, "dm_today", [["dm_sent", 0]]);
  person(db, "ask_today", [["they_dmed", 2], ["ask_sent", 0]]);
  person(db, "ask_yesterday", [["ask_sent", 1]]);

  const plan = buildToday(TODAY, db);
  assert.deepEqual(plan.done, { replies: 0, dms: 2, posts: 0 });
  assert.equal(plan.dmItems.length, 1);
});

test("hot: people who replied and whose first DM is not due yet", () => {
  const db = memory();
  person(db, "replied_today", [["i_replied", 2], ["they_replied", 0]]);
  person(db, "replied_yesterday", [["i_replied", 3], ["they_replied", 1]]);
  person(db, "silent", [["i_replied", 1]]);

  const plan = buildToday(TODAY, db);
  assert.deepEqual(handles(plan.hot), ["replied_today"]);
  assert.deepEqual(handles(plan.dmItems), ["replied_yesterday"]);
});

test("streak: days in a row ending today", () => {
  const db = memory();
  person(db, "a", [["i_replied", 0], ["dm_sent", 1], ["ask_sent", 2], ["i_replied", 4]]);
  assert.equal(buildToday(TODAY, db).streak, 3);
});

test("streak: still alive when today has no action yet", () => {
  const db = memory();
  person(db, "a", [["i_replied", 1], ["i_replied", 2]]);
  assert.equal(buildToday(TODAY, db).streak, 2);
});

test("streak: broken after a missed day, and only the user's own actions count", () => {
  const db = memory();
  person(db, "a", [["i_replied", 2], ["i_replied", 3]]);
  person(db, "b", [["they_replied", 0], ["note", 1]]);
  assert.equal(buildToday(TODAY, db).streak, 0);
});

test("posts: the newest draft is offered, and posting counts for today and the streak", () => {
  const db = memory();
  const today = localDay();
  store.addMyPost({ draftText: "older draft" }, db);
  const newest = store.addMyPost({ draftText: "newer draft" }, db);
  const posted = store.addMyPost({ draftText: "to post" }, db);

  const before = buildToday(today, db);
  assert.equal(before.postDraft?.id, posted.id);
  assert.equal(before.done.posts, 0);
  assert.equal(before.streak, 0);

  store.markMyPostPosted(posted.id, { text: "posted" }, db);
  const after = buildToday(today, db);
  assert.equal(after.postDraft?.id, newest.id);
  assert.equal(after.done.posts, 1);
  assert.equal(after.streak, 1);
  assert.equal(after.empty, true);
  assert.equal(buildToday(addDays(today, 1), db).done.posts, 0);
});

test("weeklyStats: six weeks by default, newest first, quiet weeks included", () => {
  const db = memory();
  person(db, "a", [
    ["i_replied", 0],
    ["i_replied", 1],
    ["they_replied", 0],
    ["dm_sent", 2],
    ["they_dmed", 8],
    ["ask_sent", 8],
    ["won", 8],
    ["note", 0],
    ["i_replied", 60],
  ]);
  person(db, "b", [["i_replied", 15], ["dm_sent", 15]]);

  const rows = weeklyStats(undefined, TODAY, db);
  assert.deepEqual(rows.map((row) => row.weekStart), [
    "2026-11-30",
    "2026-11-23",
    "2026-11-16",
    "2026-11-09",
    "2026-11-02",
    "2026-10-26",
  ]);
  const quiet = { replies: 0, repliesBack: 0, dms: 0, dmReplies: 0, asks: 0, wins: 0, posts: 0 };
  assert.deepEqual(rows[0], { ...quiet, weekStart: "2026-11-30", replies: 2, repliesBack: 1 });
  assert.deepEqual(rows[1], { ...quiet, weekStart: "2026-11-23", dms: 1, dmReplies: 1, asks: 1, wins: 1 });
  assert.deepEqual(rows[2], { ...quiet, weekStart: "2026-11-16", replies: 1, dms: 1 });
  assert.deepEqual(rows[3], { ...quiet, weekStart: "2026-11-09" });
  assert.equal(weeklyStats(2, TODAY, db).length, 2);
});

test("weeklyStats: posts land in the week they were posted", () => {
  const db = memory();
  const today = localDay();
  const post = store.addMyPost({ draftText: "a post" }, db);
  store.addMyPost({ draftText: "still a draft" }, db);
  store.markMyPostPosted(post.id, { text: "a post" }, db);

  const rows = weeklyStats(3, today, db);
  assert.equal(rows[0].weekStart, weekStart(today));
  assert.deepEqual(rows.map((row) => row.posts), [1, 0, 0]);
});

test("funnel: people who ever reached each step, counted once", () => {
  const db = memory();
  assert.deepEqual(funnel(db), { added: 0, replied: 0, repliedBack: 0, dmed: 0, dmReplied: 0, asked: 0, won: 0 });

  person(db, "only_added");
  person(db, "replied_twice", [["i_replied", 9], ["i_replied", 5]]);
  person(db, "talking", [["i_replied", 9], ["they_replied", 8]]);
  person(db, "revived", [["i_replied", 30], ["they_replied", 29], ["dm_sent", 28], ["dm_sent", 24], ["revived", 1]]);
  person(db, "winner", [
    ["i_replied", 20],
    ["they_replied", 19],
    ["dm_sent", 18],
    ["they_dmed", 17],
    ["topic_touched", 16],
    ["ask_sent", 15],
    ["won", 14],
  ]);

  assert.deepEqual(funnel(db), { added: 5, replied: 4, repliedBack: 3, dmed: 2, dmReplied: 1, asked: 1, won: 1 });
});
