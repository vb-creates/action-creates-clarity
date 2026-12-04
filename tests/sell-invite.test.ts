import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { cadenceDeck } from "../lib/dm-cadence";
import { syncPeopleJson } from "../lib/import-people";
import { applyPersonTap, applyUndo } from "../lib/person-tap";
import { tempDb } from "./helpers";

const today = "2026-11-16";
const now = new Date("2026-11-16T08:40:00+05:30");

test("the dba247e sell slice shows Newsletter invite due and a sent invite leaves that tab", () => {
  const db = tempDb();
  const outbox = path.join(os.tmpdir(), `acc-sell-${Date.now()}.jsonl`);
  try {
    const raw = fs.readFileSync("tests/fixtures/feed-dba247e-sell.json", "utf8");
    syncPeopleJson(db, raw, now);
    for (const queue of ["sell_due", "invited", "dm_day1_due", "in_conversation", "dormant"] as const) {
      const deck = cadenceDeck(db, queue, "twitter.com", today, []);
      assert.equal(deck.cards.some((card) => card.handle === "lavanya_sf" || card.handle === "levimelarax"), false, queue);
    }
    const personId = Number((db.prepare("SELECT id FROM people WHERE handle = ?").get("lavanya_sf") as { id: number }).id);
    const first = applyPersonTap(db, { personId: String(personId), intent: "sent_invite", eventId: "invite-1", queue: "sell_due", draftText: "A soft invite." }, outbox);
    const second = applyPersonTap(db, { personId: String(personId), intent: "sent_invite", eventId: "invite-1", queue: "sell_due" }, outbox);
    assert.equal(first.ok, true);
    assert.equal("duplicate" in second && second.duplicate, true);
    const lines = fs.readFileSync(outbox, "utf8").trim().split("\n").filter(Boolean);
    assert.equal(lines.length, 1);
    const event = JSON.parse(lines[0]);
    assert.equal(event.action, "vb_sent_invite");
    assert.equal(event.stage_before, "sell_due");
    assert.equal(event.stage_after, "invited");
    assert.equal(event.side, "vb");
    assert.equal(event.draft_used.intent_url, "");
    const after = cadenceDeck(db, "sell_due", "twitter.com", today, []);
    assert.equal(after.cards.some((card) => card.handle === "lavanya_sf"), false);
    const invited = cadenceDeck(db, "invited", "twitter.com", today, []);
    assert.equal(invited.cards.some((card) => card.handle === "lavanya_sf"), true);
    syncPeopleJson(db, raw, now);
    assert.equal(cadenceDeck(db, "sell_due", "twitter.com", today, []).cards.some((card) => card.handle === "lavanya_sf"), false);
    const undone = applyUndo(db, { eventId: "invite-1", undoEventId: "undo-invite", personId: String(personId) }, outbox);
    assert.equal(undone.ok, true);
    assert.equal(fs.readFileSync(outbox, "utf8").includes("vb_sent_invite"), false);
    assert.equal(cadenceDeck(db, "sell_due", "twitter.com", today, []).cards.some((card) => card.handle === "lavanya_sf"), false);
    assert.equal(cadenceDeck(db, "invited", "twitter.com", today, []).cards.some((card) => card.handle === "lavanya_sf"), false);
  } finally {
    db.close();
  }
});
