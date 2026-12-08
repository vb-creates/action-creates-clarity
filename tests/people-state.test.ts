import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { KeepCard, ReplyCard } from "../components/people-board";
import { addKeep, inKeep, leaveKeep, listKeep, markEngaged } from "../lib/keep";
import { queueDeck } from "../lib/networking";
import { peopleKeyIntent } from "../lib/people-keys";
import { applyPersonTap } from "../lib/person-tap";
import { syncPeopleJson } from "../lib/import-people";
import type { EngageCard } from "../lib/networking";
import { tempDb } from "./helpers";

const now = new Date("2026-11-16T12:00:00+05:30");
const today = "2026-11-16";

function person(handle: string, queue: string) {
  return {
    handle,
    display_name: handle === "ycohen" ? "Yehuda" : handle,
    queue,
    suggestions: [{
      kind: "new_person",
      source: "growth_list",
      surfaced_at: "2026-11-15T09:00:00+05:30",
      drafts: [{ text: "A real draft from the feed.", reply_target: { tweet_id: "2120166579908256136", url: "https://x.com/ycohen/status/2120166579908256136", text: "The original post." } }],
    }],
  };
}

test("Yehuda is in one action queue, I replied moves him to Waiting, and They replied brings him back", () => {
  const db = tempDb();
  const outbox = path.join(os.tmpdir(), `acc-state-${Date.now()}.jsonl`);
  syncPeopleJson(db, JSON.stringify({ people: [person("ycohen", "waiting"), person("ada", "new_today")] }), now);
  const before = queueDeck(db, "new_today", "x.com", today);
  const waiting = queueDeck(db, "waiting", "x.com", today);
  const overlap = before.ids.new_today.filter((id) => waiting.ids.waiting.includes(id));
  assert.deepEqual(overlap, []);
  assert.equal(before.counts.new_today, before.ids.new_today.length);
  assert.equal(waiting.counts.waiting, waiting.ids.waiting.length);
  assert.equal(before.cards.some((card) => card.handle === "ycohen"), true);
  assert.equal(waiting.cards.some((card) => card.handle === "ycohen"), false);
  const id = String((db.prepare("SELECT id FROM people WHERE handle = ?").get("ycohen") as { id: number }).id);
  applyPersonTap(db, { personId: id, intent: "replied", eventId: "reply-yehuda", tweetId: "2120166579908256136", draftText: "A real draft from the feed.", queue: "new_today" }, outbox);
  const afterReply = queueDeck(db, "new_today", "x.com", today);
  const afterWait = queueDeck(db, "waiting", "x.com", today);
  assert.equal(afterReply.cards.some((card) => card.handle === "ycohen"), false);
  assert.equal(afterWait.cards.some((card) => card.handle === "ycohen"), true);
  assert.equal(afterReply.counts.new_today, before.counts.new_today - 1);
  applyPersonTap(db, { personId: id, intent: "they_replied", eventId: "them-yehuda", queue: "waiting" }, outbox);
  const back = queueDeck(db, "new_today", "x.com", today);
  const stillWaiting = queueDeck(db, "waiting", "x.com", today);
  assert.equal(back.cards.some((card) => card.handle === "ycohen"), true);
  assert.equal(stillWaiting.cards.some((card) => card.handle === "ycohen"), false);
  assert.equal(peopleKeyIntent("i", "reply"), "replied");
  assert.equal(peopleKeyIntent("d", "reply"), "replied");
  assert.equal(peopleKeyIntent("t", "waiting"), "they_replied");
});

test("To reply shows one editable suggestion and Waiting shows none", () => {
  const card = {
    id: 1, name: "Yehuda", handle: "ycohen", reason: "He asked a real question.", source: "growth_list", nudge: "", lastTalked: "2026-11-15T09:00:00+05:30", lastReplied: "", yourPost: null, fallbackPostUrl: "", today, queue: "new_today" as const, target: null,
    drafts: [{ id: 3, text: "A real draft from the feed.", href: "https://x.com/ycohen/status/2120166579908256136", prefilled: "", label: "V1", placeholder: false, postUrl: "", kind: "public_reply", tweetId: "2120166579908256136" }],
    groups: [{ key: "1", label: "Post", dm: false, target: { tweetId: "2120166579908256136", url: "https://x.com/ycohen/status/2120166579908256136", authorHandle: "ycohen", authorName: "Yehuda", text: "The original post.", createdAt: "", parent: null }, drafts: [] }],
    readOnly: false, dm: false, surfacedAt: "2026-11-15T09:00:00+05:30", timeline: [],
  } satisfies EngageCard;
  const reply = renderToStaticMarkup(createElement(ReplyCard, { card, queue: "new_today", host: "x.com", index: 0, total: 1, onMove: () => undefined }));
  assert.match(reply, /ACC suggests · edit before sending/);
  assert.match(reply, /A real draft from the feed\./);
  assert.match(reply, /in_reply_to=2120166579908256136/);
  assert.match(reply, /I replied/);
  assert.match(reply, /Later/);
  assert.match(reply, /Open post/);
  const waiting = renderToStaticMarkup(createElement(ReplyCard, { card: { ...card, queue: "waiting", readOnly: true, lastReplied: "2026-11-16T08:00:00+05:30" }, queue: "waiting", host: "x.com", index: 0, total: 1, onMove: () => undefined }));
  assert.equal(waiting.includes("ACC suggests"), false);
  assert.match(waiting, /They replied/);
  const empty = renderToStaticMarkup(createElement(ReplyCard, { card: { ...card, drafts: [] }, queue: "new_today", host: "x.com", index: 0, total: 1, onMove: () => undefined }));
  assert.match(empty, /ACC suggests · edit before sending/);
  assert.equal(empty.includes("in_reply_to="), false);
});

test("Keep engaging is manual, I engaged stores the date, and DM review removes them", () => {
  const db = tempDb();
  const person = addKeep(db, { handle: "ycohen", name: "Yehuda", why: "He asks precise questions.", interests: "systems", remindDays: 4 }, now);
  assert.equal(listKeep(db)[0].why, "He asks precise questions.");
  markEngaged(db, person.id, "2026-11-16");
  assert.equal(listKeep(db)[0].lastEngagedOn, "2026-11-16");
  assert.equal(inKeep(db, person.id), true);
  leaveKeep(db, person.id);
  assert.equal(inKeep(db, person.id), false);
  const html = renderToStaticMarkup(createElement(KeepCard, { person: { ...person, lastEngagedOn: "2026-11-16" } }));
  assert.match(html, /He asks precise questions/);
  assert.match(html, /I engaged/);
  assert.match(html, /Review DM fit/);
  assert.equal(/pitch|subscribe|newsletter|sign up/i.test(html), false);
});
