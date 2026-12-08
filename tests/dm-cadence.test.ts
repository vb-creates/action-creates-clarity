import assert from "node:assert/strict";
import test from "node:test";
import { buildSyncEvent } from "../lib/acc-sync";
import { dmOpenUrl, dmTapPlan, exchangeDay, pickDmDraft, placeDmCadence, type DmExchange } from "../lib/cadence";
import { cadenceDeck } from "../lib/dm-cadence";
import { syncPeopleJson } from "../lib/import-people";
import { safeGoUrl } from "../lib/queues";
import { shiftDay } from "../lib/ist";
import { tempDb } from "./helpers";

const today = "2026-11-15";

function exchange(date: string, side: string, type: string, link = "", note = ""): DmExchange {
  return { date, side, type, link, note };
}

const backAndForth = [
  exchange("2026-11-10T19:01:07+05:30", "vb", "reply_by_vb", "https://x.com/VaibhavCreates/status/1"),
  exchange("2026-11-10T19:04:50+05:30", "them", "they_replied", "https://x.com/ada/status/2", "Replied: kept it."),
];

test("day 1 is the day after they engage back, in IST, and later days are overdue", () => {
  assert.equal(exchangeDay("2026-11-15T20:30:00Z"), "2026-11-16");
  assert.equal(exchangeDay("2026-11-15T23:30:00+05:30"), "2026-11-15");
  const early = placeDmCadence({ exchanges: backAndForth }, "2026-11-10");
  assert.equal(early.queue, null);
  const due = placeDmCadence({ exchanges: backAndForth }, "2026-11-11");
  assert.equal(due.queue, "dm_day1_due");
  assert.equal(due.due, "2026-11-11");
  assert.equal(due.dueLabel, "due today");
  const late = placeDmCadence({ exchanges: backAndForth }, today);
  assert.equal(late.queue, "dm_day1_due");
  assert.equal(late.dueLabel, "overdue 4 days");
  assert.match(late.reason, /They replied/);
  assert.equal(late.reasonUrl, "https://x.com/ada/status/2");
});

test("a sent DM becomes day 4 three days later, and the follow-up becomes dormant three days after that", () => {
  const sent = [...backAndForth, exchange("2026-11-12T08:00:00+05:30", "vb", "dm_by_vb")];
  assert.equal(placeDmCadence({ exchanges: sent }, "2026-11-14").queue, null);
  const day4 = placeDmCadence({ exchanges: sent }, today);
  assert.equal(day4.queue, "day4_due");
  assert.equal(day4.due, "2026-11-15");
  assert.equal(day4.dueLabel, "due today");
  const waiting = placeDmCadence({
    exchanges: sent,
    taps: [{ action: "vb_dm", at: "2026-11-13T10:00:00+05:30", stageBefore: "day4_due" }],
  }, today);
  assert.equal(waiting.queue, null);
  const dormant = placeDmCadence({
    exchanges: sent,
    taps: [{ action: "vb_dm", at: "2026-11-12T10:00:00+05:30", stageBefore: "day4_due" }],
  }, today);
  assert.equal(dormant.queue, "dormant");
  assert.equal(dormant.due, shiftDay("2026-11-12", 3));
});

test("a DM reply, a conversation stage, opt-out, and do_not_engage take their own queues", () => {
  assert.equal(placeDmCadence({ exchanges: backAndForth, feedStage: "conversation" }, today).queue, "dm_day1_due");
  assert.equal(placeDmCadence({ exchanges: backAndForth, cadenceStatus: "dormant" }, today).queue, "dm_day1_due");
  assert.equal(placeDmCadence({ exchanges: backAndForth, cadenceStatus: "opt_out" }, today).queue, "dm_day1_due");
  assert.equal(placeDmCadence({ cadenceStatus: "dormant", dmHappened: false }, today).queue, null);
  assert.equal(placeDmCadence({ exchanges: backAndForth, doNotEngage: true }, today).queue, "dormant");
  const replied = placeDmCadence({
    exchanges: [...backAndForth, exchange("2026-11-12T08:00:00+05:30", "vb", "dm_by_vb")],
    taps: [{ action: "they_replied_dm", at: "2026-11-14T09:00:00+05:30" }],
  }, today);
  assert.equal(replied.queue, "in_conversation");
});

test("feed cadence fields are ignored for DM stage placement", () => {
  const forced = placeDmCadence({
    exchanges: backAndForth,
    cadence: { stage: "in_conversation", engaged_back_at: null, dm_sent_at: null, followup_sent_at: null, next_due: null },
  }, today);
  assert.equal(forced.queue, "dm_day1_due");
  const absent = placeDmCadence({
    exchanges: backAndForth,
    cadence: { stage: null, engaged_back_at: null, dm_sent_at: null, followup_sent_at: null, next_due: "2026-11-15" },
  }, today);
  assert.equal(absent.queue, "dm_day1_due");
  assert.equal(absent.due, "2026-11-11");
  const dated = placeDmCadence({
    exchanges: backAndForth,
    cadence: { stage: null, engaged_back_at: "2026-11-14T02:00:00+05:30", dm_sent_at: null, followup_sent_at: null, next_due: null },
  }, today);
  assert.equal(dated.engageBackAt, "2026-11-10");
  assert.equal(dated.due, "2026-11-11");
  const local = placeDmCadence({
    exchanges: backAndForth,
    cadence: { stage: "dm_day1_due", engaged_back_at: "2026-11-10", dm_sent_at: null, followup_sent_at: null, next_due: null },
    taps: [{ action: "vb_dm", at: "2026-11-12T08:00:00+05:30", stageBefore: "dm_day1_due" }],
  }, today);
  assert.equal(local.queue, "day4_due");
});

test("DM drafts are copy only, and a named draft is preferred over the computed one", () => {
  const named = pickDmDraft({
    queue: "dm_day1_due",
    named: { day1: { text: "Day one note", label: "Day 1" }, day4: { text: "Later", label: "Day 4" } },
    found: [{ text: "Fallback", label: "DM" }],
  });
  assert.equal(named?.text, "Day one note");
  assert.equal(named?.href, "");
  assert.doesNotMatch(JSON.stringify(named), /intent|compose/);
  const day4 = pickDmDraft({
    queue: "day4_due",
    named: { day1: { text: "Day one note", label: "Day 1" }, day4: null },
    found: [{ text: "Fallback", label: "DM" }],
  });
  assert.equal(day4?.text, "Fallback");
  assert.equal(day4?.href, "");
  const missing = pickDmDraft({ queue: "dm_day1_due", named: null, found: [] });
  assert.equal(missing, null);
  const open = dmOpenUrl("ada", "42");
  assert.equal(open, "https://x.com/messages/compose?recipient_id=42");
  assert.equal(new URL(open).searchParams.get("text"), null);
  assert.equal(safeGoUrl(open), open);
  assert.equal(safeGoUrl("https://x.com/messages/compose?recipient_id=42&text=hello"), "");
  assert.equal(dmOpenUrl("ada", ""), "https://x.com/ada");
});

test("DM taps record vb_dm and they_replied_dm with the next due date", () => {
  const sent = dmTapPlan("dm_day1_due", today, "sent");
  assert.equal(sent.action, "vb_dm");
  assert.equal(sent.stageAfter, "day4_due");
  assert.equal(sent.nextDue, "2026-11-18");
  const follow = dmTapPlan("day4_due", today, "sent");
  assert.equal(follow.stageAfter, "dormant");
  assert.equal(follow.nextDue, "2026-11-18");
  const replied = dmTapPlan("day4_due", today, "replied");
  assert.equal(replied.action, "they_replied_dm");
  assert.equal(replied.stageAfter, "in_conversation");
  const event = buildSyncEvent({
    handle: "@ada",
    action: "vb_dm",
    stageBefore: sent.stageBefore,
    stageAfter: sent.stageAfter,
    nextDue: sent.nextDue,
    draft: { text: "Hello in the DM", intentUrl: "https://x.com/messages/compose?text=Hello" },
  });
  assert.equal(event.action, "vb_dm");
  assert.equal(event.side, "vb");
  assert.equal(event.draft_used?.intent_url, "");
});

test("a synced person lands in DM Day 1 with a copy-only draft", () => {
  const db = tempDb();
  try {
    syncPeopleJson(db, JSON.stringify({
      schema_version: 2,
      people: [{
        handle: "@ada",
        display_name: "Ada",
        x_user_id: "42",
        stage: "dm_ready",
        dm_happened: false,
        cadence_status: null,
        exchanges: backAndForth,
        next_draft: { kind: "dm", text: "Hello in the DM", label: "Day 1 DM", reply_target: null },
        suggestions: [{
          source: "growth_list",
          kind: "new_person",
          drafts: [{ text: "Public reply", label: "V1", reply_target: { tweet_id: "99", url: "https://x.com/ada/status/99", text: "The post" } }],
        }],
      }],
    }), new Date("2026-11-15T13:40:00+05:30"));
    const deck = cadenceDeck(db, "dm_day1_due", "twitter.com", today, []);
    assert.equal(deck.counts.dm_day1_due, 1);
    assert.equal(deck.cards[0].handle, "ada");
    assert.equal(deck.cards[0].draft?.text, "Hello in the DM");
    assert.equal(deck.cards[0].draft?.href, "");
    assert.equal(deck.cards[0].openDm.includes("text="), false);
    assert.match(deck.cards[0].openDm, /recipient_id=42/);
  } finally {
    db.close();
  }
});
