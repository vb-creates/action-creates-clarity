import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { cadenceDeck } from "../lib/dm-cadence";
import { syncPeopleJson } from "../lib/import-people";
import { queueDeck } from "../lib/networking";
import { tempDb } from "./helpers";

const today = "2026-11-16";

test("the 98614ff slice renders Day 1 context, an unlabelled DM, and lead-list replies", () => {
  const db = tempDb();
  try {
    const raw = fs.readFileSync("tests/fixtures/feed-98614ff-slice.json", "utf8");
    syncPeopleJson(db, raw, new Date("2026-11-16T08:30:00+05:30"));
    const day1 = cadenceDeck(db, "dm_day1_due", "twitter.com", today, []);
    const luca = day1.cards.find((card) => card.handle === "lucacaponex");
    const david = day1.cards.find((card) => card.handle === "david_feinman");
    assert.ok(luca);
    assert.equal(luca.variations.length, 5);
    assert.equal(luca.draftNote, "");
    assert.equal(luca.variations[0].label, "V1 · compliment + interest");
    assert.equal(luca.variations.every((item) => item.href === ""), true);
    assert.match(luca.why, /Day 1 DM due/);
    assert.match(luca.whatToSend, /10-people idea/);
    assert.equal(luca.history[0].when, "10 Nov 2026, 7:41 AM IST");
    assert.equal(luca.history[0].who, "You");
    assert.match(luca.history[0].link, /status\/2119976085203120402/);
    assert.equal(luca.history[1].date > luca.history[0].date, true);
    assert.equal(luca.openDm.includes("text="), false);
    assert.match(luca.openDm, /recipient_id=1936058948429246464/);
    assert.ok(david);
    assert.equal(david.variations.length, 1);
    assert.equal(david.variations[0].label, "V1");
    assert.equal(david.draftNote, "Only 1 DM drafts from Reply guy");
    const replies = queueDeck(db, "new_today", "twitter.com", today);
    const bjorn = replies.cards.find((card) => card.handle === "bjoernware");
    assert.ok(bjorn);
    assert.equal(bjorn.drafts.length, 5);
    assert.equal(bjorn.source, "lead_list");
    for (const draft of bjorn.drafts) {
      assert.match(draft.prefilled, /[?&]in_reply_to=2121151087071703456(?:&|$)/);
      assert.equal(draft.prefilled.includes("/compose"), false);
      assert.equal(new URL(draft.prefilled).searchParams.get("in_reply_to"), "2121151087071703456");
    }
  } finally {
    db.close();
  }
});
