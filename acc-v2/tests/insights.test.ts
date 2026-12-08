import assert from "node:assert/strict";
import { test } from "node:test";

import { addDays, localDay } from "../lib/dates";
import { openDatabase, type DB } from "../lib/db";
import * as insights from "../lib/insights";
import * as store from "../lib/store";
import type { Breakdown, EventKind } from "../lib/types";

function memory(): DB {
  return openDatabase(":memory:");
}

/** An ISO timestamp for a local date and hour, so weekdays and hours hold in every time zone. */
function at(day: string, hour = 12): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, month - 1, date, hour).toISOString();
}

// 2026-11-02 is a Monday.
const MONDAY = "2026-11-02";

function person(db: DB, handle: string): number {
  return store.upsertPerson({ handle }, db).id;
}

function event(db: DB, personId: number, kind: EventKind, when: string, fields: { text?: string; draftText?: string } = {}) {
  store.addEvent(personId, kind, { ...fields, at: when }, db);
}

function row(rows: Breakdown[], label: string): Breakdown {
  const found = rows.find((candidate) => candidate.label === label);
  assert.ok(found, `no row ${label}`);
  return found;
}

test("a reply counts as a hit only when an answer comes before the next reply", () => {
  const db = memory();
  const ada = person(db, "ada");
  event(db, ada, "i_replied", at(MONDAY, 9), { text: "first" });
  event(db, ada, "i_replied", at(MONDAY, 10), { text: "second" });
  event(db, ada, "they_replied", at(MONDAY, 11));
  event(db, ada, "i_replied", at(MONDAY, 13), { text: "third" });
  event(db, ada, "they_dmed", at(MONDAY, 14));

  const rows = insights.byDraftUse(db);
  assert.deepEqual(row(rows, "Wrote my own"), { label: "Wrote my own", total: 3, hits: 2, rate: 2 / 3 });
});

test("an answer from someone else does not count", () => {
  const db = memory();
  const ada = person(db, "ada");
  const bo = person(db, "bo");
  for (let hour = 9; hour < 12; hour += 1) event(db, ada, "i_replied", at(MONDAY, hour), { text: "hi" });
  event(db, bo, "they_replied", at(MONDAY, 13));
  assert.equal(row(insights.byDraftUse(db), "Wrote my own").hits, 0);
});

test("rates are null with fewer than 3 in total", () => {
  const db = memory();
  const ada = person(db, "ada");
  event(db, ada, "i_replied", at(MONDAY, 9), { text: "one" });
  event(db, ada, "they_replied", at(MONDAY, 10));
  event(db, ada, "i_replied", at(MONDAY, 11), { text: "two" });

  const own = row(insights.byDraftUse(db), "Wrote my own");
  assert.equal(own.total, 2);
  assert.equal(own.hits, 1);
  assert.equal(own.rate, null);
  assert.equal(insights.kpis(db).replyBackRate, null);
});

test("byReplyLength buckets by characters and leaves out replies without text", () => {
  const db = memory();
  const ada = person(db, "ada");
  const lengths = [79, 80, 159, 160, 240, 241];
  lengths.forEach((length, index) => {
    event(db, ada, "i_replied", at(MONDAY, 8 + index), { text: "a".repeat(length) });
    if (length >= 160) event(db, ada, "they_replied", at(MONDAY, 8 + index), {});
  });
  event(db, ada, "i_replied", at(MONDAY, 20), { text: "" });

  const rows = insights.byReplyLength(db);
  assert.deepEqual(
    rows.map((r) => [r.label, r.total, r.hits]),
    [
      ["Under 80", 1, 0],
      ["80 to 160", 2, 0],
      ["160 to 240", 2, 2],
      ["Over 240", 1, 1],
    ],
  );
});

test("byDraftUse tells drafted, edited and own replies apart", () => {
  const db = memory();
  const ada = person(db, "ada");
  event(db, ada, "i_replied", at(MONDAY, 9), { text: "Nice point", draftText: "Nice point" });
  event(db, ada, "they_replied", at(MONDAY, 10));
  event(db, ada, "i_replied", at(MONDAY, 11), { text: "Nice point, really", draftText: "Nice point" });
  event(db, ada, "i_replied", at(MONDAY, 12), { text: "My own words" });

  const rows = insights.byDraftUse(db);
  assert.deepEqual(
    rows.map((r) => [r.label, r.total, r.hits]),
    [
      ["Sent as drafted", 1, 1],
      ["Edited the draft", 1, 0],
      ["Wrote my own", 1, 0],
    ],
  );
});

test("byWeekday has Monday to Sunday and uses the local day", () => {
  const db = memory();
  const ada = person(db, "ada");
  for (let i = 0; i < 3; i += 1) {
    event(db, ada, "i_replied", at(MONDAY, 9 + i * 2), { text: "mon" });
    if (i < 2) event(db, ada, "they_replied", at(MONDAY, 10 + i * 2));
  }
  event(db, ada, "i_replied", at(addDays(MONDAY, 6), 23), { text: "sun" });

  const rows = insights.byWeekday(db);
  assert.deepEqual(
    rows.map((r) => r.label),
    ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  );
  assert.deepEqual(row(rows, "Mon"), { label: "Mon", total: 3, hits: 2, rate: 2 / 3 });
  assert.equal(row(rows, "Sun").total, 1);
  assert.equal(row(rows, "Tue").total, 0);
  assert.equal(row(rows, "Tue").rate, null);
});

test("byHour puts replies in morning, afternoon, evening and night", () => {
  const db = memory();
  const ada = person(db, "ada");
  for (const hour of [5, 11, 12, 16, 17, 21, 22, 4]) event(db, ada, "i_replied", at(MONDAY, hour), { text: "x" });

  assert.deepEqual(
    insights.byHour(db).map((r) => [r.label, r.total]),
    [
      ["Morning, 5 to 12", 2],
      ["Afternoon, 12 to 17", 2],
      ["Evening, 17 to 22", 2],
      ["Night, 22 to 5", 2],
    ],
  );
});

test("kpis: rates per person, median days to a win, active conversations and wins", () => {
  const db = memory();
  const today = localDay();
  const ago = (n: number, hour = 12) => at(addDays(today, -n), hour);

  // Three people replied to; two answered (one publicly, one in DMs).
  const ada = person(db, "ada");
  const bo = person(db, "bo");
  const cy = person(db, "cy");
  const di = person(db, "di");
  event(db, ada, "i_replied", ago(20), { text: "hi" });
  event(db, ada, "they_replied", ago(19));
  event(db, ada, "dm_sent", ago(18));
  event(db, ada, "they_dmed", ago(17));
  event(db, ada, "ask_sent", ago(16));
  event(db, ada, "won", ago(10));

  event(db, bo, "i_replied", ago(9), { text: "hi" });
  event(db, bo, "they_dmed", ago(8));
  event(db, bo, "dm_sent", ago(7));
  event(db, bo, "they_dmed", ago(6));
  event(db, bo, "ask_sent", ago(5));
  event(db, bo, "won", ago(5));

  event(db, cy, "i_replied", ago(3), { text: "hi" });
  event(db, cy, "dm_sent", ago(2));
  event(db, cy, "ask_sent", ago(1));

  // Answered before ever being replied to: not part of the reply-back rate.
  event(db, di, "they_replied", ago(4));

  const result = insights.kpis(db);
  assert.equal(result.replyBackRate, 2 / 3);
  assert.equal(result.dmReplyRate, 2 / 3);
  assert.equal(result.winRate, 2 / 3);
  assert.equal(result.daysToWin, 7); // median of 10 and 4
  assert.equal(result.wins, 2);
  // cy is asked (waiting), di replied back (talking); ada and bo have won.
  assert.equal(result.activeConversations, 2);
});

test("kpis on an empty database are honest", () => {
  assert.deepEqual(insights.kpis(memory()), {
    replyBackRate: null,
    dmReplyRate: null,
    winRate: null,
    daysToWin: null,
    activeConversations: 0,
    wins: 0,
  });
});

test("kpis: days to a win is the middle value for an odd count", () => {
  const db = memory();
  [1, 3, 8].forEach((days, index) => {
    const id = person(db, `p${index}`);
    event(db, id, "i_replied", at(MONDAY), { text: "hi" });
    event(db, id, "won", at(addDays(MONDAY, days)));
  });
  assert.equal(insights.kpis(db).daysToWin, 3);
});

test("topPeople ranks by their replies, then your touches, and skips the untouched", () => {
  const db = memory();
  const ada = person(db, "ada");
  const bo = person(db, "bo");
  person(db, "cy");
  event(db, ada, "i_replied", at(MONDAY, 9), { text: "hi" });
  event(db, ada, "i_replied", at(MONDAY, 10), { text: "hi" });
  event(db, bo, "i_replied", at(MONDAY, 11), { text: "hi" });
  event(db, bo, "they_replied", at(MONDAY, 12));

  const top = insights.topPeople(5, db);
  assert.deepEqual(
    top.map((entry) => [entry.person.handle, entry.touches, entry.theirReplies]),
    [
      ["bo", 1, 1],
      ["ada", 2, 0],
    ],
  );
  assert.equal(insights.topPeople(1, db).length, 1);
});

test("dailyActivity has one row per day, oldest first, ending today", () => {
  const db = memory();
  const today = "2026-11-30";
  const ada = person(db, "ada");
  event(db, ada, "i_replied", at(today, 9), { text: "hi" });
  event(db, ada, "dm_sent", at(today, 10));
  event(db, ada, "they_replied", at(today, 11));
  event(db, ada, "ask_sent", at(addDays(today, -3)));
  event(db, ada, "i_replied", at(addDays(today, -60)), { text: "too old" });

  const days = insights.dailyActivity(56, today, db);
  assert.equal(days.length, 56);
  assert.equal(days[0].day, addDays(today, -55));
  assert.equal(days[55].day, today);
  assert.ok(days.every((entry, index) => index === 0 || entry.day > days[index - 1].day));
  assert.equal(days[55].actions, 2);
  assert.equal(days[52].actions, 1);
  assert.equal(days.reduce((sum, entry) => sum + entry.actions, 0), 3);

  assert.equal(insights.dailyActivity(7, today, db).length, 7);
});

test("dailyActivity counts posts on the day they were posted", () => {
  const db = memory();
  const post = store.addMyPost({ draftText: "hello" }, db);
  store.markMyPostPosted(post.id, { text: "hello" }, db);
  store.addMyPost({ draftText: "still a draft" }, db);

  const days = insights.dailyActivity(undefined, localDay(), db);
  assert.equal(days.length, 56);
  assert.equal(days[days.length - 1].actions, 1);
});
