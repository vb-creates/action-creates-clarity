import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { cadenceDeck } from "../lib/dm-cadence";
import { syncPeopleJson } from "../lib/import-people";
import { queueDeck } from "../lib/networking";
import { applyPersonTap, applyUndo } from "../lib/person-tap";
import { tempDb } from "./helpers";

const today = "2026-11-16";
const post = "https://x.com/ada/status/2120166579908256136";

function person(handle: string, brain: Record<string, unknown> | null) {
  return {
    handle,
    display_name: handle,
    x_user_id: "99",
    cadence: { stage: "dm_day1_due", engaged_back_at: "2026-11-10T10:00:00+05:30", next_due: "2026-11-11" },
    dm_brain: brain,
  };
}

test("Don't DM with a cached post returns them to To reply and undo puts the DM card back", () => {
  const db = tempDb();
  const outbox = path.join(os.tmpdir(), `acc-return-${Date.now()}.jsonl`);
  syncPeopleJson(db, JSON.stringify({ people: [person("ada", { recent_posts: [{ date: "2026-11-15T12:00:00+05:30", url: post, text: "The cached post." }] })] }), new Date("2026-11-16T12:00:00+05:30"));
  const personId = String((db.prepare("SELECT id FROM people WHERE handle = ?").get("ada") as { id: number }).id);
  applyPersonTap(db, { personId, intent: "no_dm", eventId: "nodm-1", queue: "dm_day1_due" }, outbox);
  assert.equal(cadenceDeck(db, "dm_day1_due", "x.com", today, []).cards.some((card) => card.handle === "ada"), false);
  const reply = queueDeck(db, "new_today", "x.com", today);
  const card = reply.cards.find((item) => item.handle === "ada");
  assert.ok(card);
  assert.equal(card.readOnly, false);
  const draft = card.drafts[0];
  assert.equal(draft.tweetId, "2120166579908256136");
  assert.match(draft.prefilled, /[?&]in_reply_to=2120166579908256136(?:&|$)/);
  assert.equal(draft.prefilled.includes("/compose"), false);
  const event = JSON.parse(fs.readFileSync(outbox, "utf8").trim().split("\n")[0]);
  assert.equal(event.action, "vb_no_dm");
  assert.equal(event.stage_after, "no_dm");
  assert.equal(event.draft_used.reply_to_tweet_id, "2120166579908256136");
  applyUndo(db, { eventId: "nodm-1", undoEventId: "undo-1", personId }, outbox);
  assert.equal(queueDeck(db, "new_today", "x.com", today).cards.some((item) => item.handle === "ada"), false);
  assert.equal(cadenceDeck(db, "dm_day1_due", "x.com", today, []).cards.some((item) => item.handle === "ada"), false);
});

test("Don't DM with no cached post waits for the next feed post", () => {
  const db = tempDb();
  const outbox = path.join(os.tmpdir(), `acc-wait-${Date.now()}.jsonl`);
  syncPeopleJson(db, JSON.stringify({ people: [person("bea", { why: "No post stored." })] }), new Date("2026-11-16T12:00:00+05:30"));
  const personId = String((db.prepare("SELECT id FROM people WHERE handle = ?").get("bea") as { id: number }).id);
  applyPersonTap(db, { personId, intent: "no_dm", eventId: "nodm-2", queue: "dm_day1_due" }, outbox);
  assert.equal(queueDeck(db, "new_today", "x.com", today).cards.some((card) => card.handle === "bea"), false);
  assert.equal(Number((db.prepare("SELECT waiting_next FROM public_return WHERE person_id = ?").get(personId) as { waiting_next: number }).waiting_next), 1);
  const event = JSON.parse(fs.readFileSync(outbox, "utf8").trim());
  assert.equal(event.action, "vb_no_dm");
  assert.equal(event.draft_used, null);
  syncPeopleJson(db, JSON.stringify({ people: [person("bea", { recent_posts: [{ date: "2026-11-16T13:00:00+05:30", url: "https://x.com/bea/status/2121151087071703456", text: "A new post." }] })] }), new Date("2026-11-16T13:30:00+05:30"));
  const card = queueDeck(db, "new_today", "x.com", today).cards.find((item) => item.handle === "bea");
  assert.ok(card);
  assert.equal(card.drafts[0].tweetId, "2121151087071703456");
  assert.match(card.drafts[0].prefilled, /in_reply_to=2121151087071703456/);
  applyUndo(db, { eventId: "nodm-2", undoEventId: "undo-2", personId }, outbox);
  assert.equal(queueDeck(db, "new_today", "x.com", today).cards.some((item) => item.handle === "bea"), false);
});
