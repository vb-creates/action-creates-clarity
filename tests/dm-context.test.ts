import assert from "node:assert/strict";
import test from "node:test";
import { dmCardContext, dmDraftNote, dmOpenUrl, readDmVariations } from "../lib/cadence";
import { cadenceDeck } from "../lib/dm-cadence";
import { syncPeopleJson } from "../lib/import-people";
import { safeGoUrl } from "../lib/queues";
import { tempDb } from "./helpers";

const today = "2026-11-16";

test("DM context uses the feed fields and keeps variations copy-only", () => {
  const view = dmCardContext({
    queue: "dm_day1_due",
    context: {
      why_dm: "He asked how the onboarding email works.",
      what_to_send: "One concrete day-3 action.",
      history: [
        { date: "2026-11-14", who: "You", text: "Public reply", link: "https://x.com/ada/status/1" },
        { date: "2026-11-15", side: "them", text: "They answered", url: "https://x.com/ada/status/2" },
      ],
    },
    drafts: { v1: "First", v2: { text: "Second", label: "Alt" }, v5: "Fifth" },
    whyFallback: "unused",
    exchanges: [],
  });
  assert.equal(view.why, "He asked how the onboarding email works.");
  assert.equal(view.whatToSend, "One concrete day-3 action.");
  assert.equal(view.history.length, 2);
  assert.equal(view.history[1].who, "They");
  assert.equal(view.history[1].link, "https://x.com/ada/status/2");
  assert.deepEqual(view.variations.map((item) => item.label), ["V1", "Alt", "V5"]);
  assert.deepEqual(view.variations.map((item) => item.text), ["First", "Second", "Fifth"]);
  assert.equal(view.draftNote, dmDraftNote(3));
  assert.equal(view.variations.every((item) => item.href === ""), true);
  assert.equal(JSON.stringify(view.variations).includes("text="), false);
  const open = dmOpenUrl("ada", "42");
  assert.equal(open.includes("text="), false);
  assert.equal(safeGoUrl(open), open);
  const merged = dmCardContext({
    queue: "dm_day1_due",
    context: { history: [{ date: "2026-11-14T10:00:00+05:30", date_ist: "14 Nov 2026, 10:00 AM IST", who: "them", text: "Yes", post_url: "https://x.com/ada/status/2" }] },
    taps: [
      { action: "vb_replied", at: "2026-11-14T12:00:00+05:30", link: "https://x.com/ada/status/2" },
      { action: "vb_dm", at: "2026-11-16T09:00:00+05:30", link: "https://x.com/ada/status/9" },
    ],
  });
  assert.equal(merged.history.length, 2);
  assert.equal(merged.history[0].when, "14 Nov 2026, 10:00 AM IST");
  assert.equal(merged.history[1].link, "https://x.com/ada/status/9");
  assert.equal(readDmVariations([{ text: "Bare", label: null }])[0].label, "V1");
  assert.equal(readDmVariations(["Only one"]).length, 1);
  assert.equal(readDmVariations("A string")[0].text, "A string");
});

test("missing DM context falls back to the cadence and does not invent the message", () => {
  const view = dmCardContext({
    queue: "dm_day1_due",
    context: null,
    drafts: null,
    found: [{ text: "Hello in the DM", label: "DM" }],
    whyFallback: "They replied to you on 2026-11-15, Day 1 DM due",
    exchanges: [{ date: "2026-11-15T10:00:00+05:30", side: "them", type: "they_replied", link: "https://x.com/ada/status/2", note: "Kept it." }],
    taps: [{ action: "vb_dm", at: "2026-11-16T09:00:00+05:30", stageBefore: "dm_day1_due" }],
  });
  assert.equal(view.why, "They replied to you on 2026-11-15, Day 1 DM due");
  assert.equal(view.whatToSend, "");
  assert.equal(view.history[0].who, "They");
  assert.equal(view.history[0].text, "Kept it.");
  assert.equal(view.history[1].text, "DM");
  assert.equal(view.variations.length, 1);
  assert.equal(view.variations[0].label, "V1");
  assert.equal(view.draftNote, "Only 1 DM drafts from Reply guy");
});

test("a synced Day 1 card keeps the feed context and the Day 4 set stays off it", () => {
  const db = tempDb();
  try {
    syncPeopleJson(db, JSON.stringify({
      schema_version: 2,
      people: [{
        handle: "@ada",
        display_name: "Ada",
        x_user_id: "42",
        exchanges: [
          { date: "2026-11-14T10:00:00+05:30", side: "vb", type: "reply_by_vb", link: "https://x.com/VaibhavCreates/status/1", note: "" },
          { date: "2026-11-14T11:00:00+05:30", side: "them", type: "they_replied", link: "https://x.com/ada/status/2", note: "Yes." },
        ],
        dm_context: { why_dm: "They asked for the day-3 note.", what_to_send: "Send the one action.", history: [{ date: "2026-11-14", who: "They", text: "Yes.", link: "https://x.com/ada/status/2" }] },
        dm_drafts: { day1: ["One", "Two"], day4: ["Later only"] },
      }],
    }), new Date("2026-11-16T08:00:00+05:30"));
    const deck = cadenceDeck(db, "dm_day1_due", "twitter.com", today, []);
    assert.equal(deck.cards[0].why, "They asked for the day-3 note.");
    assert.equal(deck.cards[0].whatToSend, "Send the one action.");
    assert.equal(deck.cards[0].variations.length, 2);
    assert.equal(deck.cards[0].variations[0].text, "One");
    assert.equal(deck.cards[0].variations.every((item) => item.href === ""), true);
    assert.equal(deck.cards[0].draftNote, "Only 2 DM drafts from Reply guy");
    assert.equal(deck.cards[0].openDm.includes("text="), false);
    const day4 = cadenceDeck(db, "day4_due", "twitter.com", today, []);
    assert.equal(day4.cards.length, 0);
  } finally {
    db.close();
  }
});
