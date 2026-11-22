import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { CadenceDeck } from "../components/cadence-card";
import { EngageDeck } from "../components/engage-card";
import type { CadenceCard } from "../lib/dm-cadence";
import type { EngageCard } from "../lib/networking";
import { queueDeck } from "../lib/networking";
import { syncPeopleJson } from "../lib/import-people";
import { readDmBrain } from "../lib/dm-brain";
import { peopleKeyIntent } from "../lib/people-keys";
import { applyPersonTap } from "../lib/person-tap";
import { tempDb } from "./helpers";

const replyCard = (queue: EngageCard["queue"], readOnly: boolean): EngageCard => ({
  id: 7,
  name: "A Wallace",
  handle: "awallacewrites",
  reason: "",
  source: "growth_list",
  nudge: "",
  lastTalked: "",
  lastReplied: "",
  yourPost: null,
  fallbackPostUrl: "",
  today: "2026-11-16",
  queue,
  target: null,
  drafts: [],
  groups: [],
  readOnly,
  dm: false,
  timeline: [],
  surfacedAt: "2026-11-15T12:00:00+05:30",
});

function replyHtml(queue: EngageCard["queue"], readOnly: boolean): string {
  return renderToStaticMarkup(createElement(EngageDeck, {
    card: replyCard(queue, readOnly),
    index: 0,
    total: 45,
    postIndex: 0,
    queue,
    host: "x.com",
    lead: [{ text: "@awallacewrites" }],
    canUndo: false,
    onMove: () => undefined,
    onAct: () => undefined,
    onUndo: () => undefined,
    onPost: () => undefined,
  }));
}

test("To reply shows I replied, and D logs the same vb_replied event", () => {
  const html = replyHtml("new_today", false);
  for (const label of ["I replied", "Back", "Undo", "Skip", "Next", "They replied", "Opt-out", "D I replied"]) {
    assert.equal(html.includes(label), true, label);
  }
  assert.equal(peopleKeyIntent("d", "reply"), "replied");
  assert.equal(peopleKeyIntent("D", "reply"), "replied");
  const db = tempDb();
  const outbox = path.join(os.tmpdir(), `acc-reply-${Date.now()}.jsonl`);
  syncPeopleJson(db, JSON.stringify({ people: [{ handle: "awallacewrites", display_name: "A", queue: "new_today" }] }), new Date("2026-11-16T12:00:00+05:30"));
  const personId = Number((db.prepare("SELECT id FROM people WHERE handle = ?").get("awallacewrites") as { id: number }).id);
  const saved = applyPersonTap(db, { personId: String(personId), intent: peopleKeyIntent("d", "reply"), eventId: "reply-1", tweetId: "212", postUrl: "https://x.com/awallacewrites/status/212", draftText: "sent", queue: "new_today" }, outbox);
  assert.equal(saved.ok, true);
  const event = JSON.parse(fs.readFileSync(outbox, "utf8").trim());
  assert.equal(event.action, "vb_replied");
  assert.equal(event.handle, "awallacewrites");
  assert.equal(event.draft_used.text, "sent");
  assert.equal(event.draft_used.reply_to_tweet_id, "212");
});

test("each People reply tab renders the buttons it had before the Day 1 redesign", () => {
  for (const queue of ["new_today", "my_comments", "followup_due"] as const) {
    const html = replyHtml(queue, false);
    assert.equal(html.includes("I replied"), true, queue);
    assert.equal(html.includes("D I replied"), true, queue);
  }
  const waiting = replyHtml("waiting", true);
  assert.equal(waiting.includes("I replied"), false);
  assert.equal(waiting.includes(">D "), false);
  for (const label of ["Back", "Undo", "Skip", "Next", "They replied", "Opt-out"]) {
    assert.equal(waiting.includes(label), true, label);
  }
  assert.equal(peopleKeyIntent("d", "waiting"), "");
  assert.equal(peopleKeyIntent("j", "reply"), "next");
  assert.equal(peopleKeyIntent("b", "reply"), "back");
  assert.equal(peopleKeyIntent("u", "reply"), "undo");
  assert.equal(peopleKeyIntent("s", "reply"), "skip");
});

test("a waiting feed row shown in To reply is not read-only", () => {
  const db = tempDb();
  syncPeopleJson(db, JSON.stringify({
    people: [{
      handle: "awallacewrites",
      display_name: "A Wallace",
      queue: "waiting",
      suggestions: [{
        kind: "new_person",
        source: "growth_list",
        surfaced_at: "2026-11-15T12:00:00+05:30",
        drafts: [{ text: "hi", reply_target: { tweet_id: "2120166579908256136", url: "https://x.com/awallacewrites/status/2120166579908256136" } }],
      }],
    }],
  }), new Date("2026-11-16T18:00:00+05:30"));
  const deck = queueDeck(db, "new_today", "x.com", "2026-11-16");
  const card = deck.cards.find((item) => item.handle === "awallacewrites");
  assert.ok(card);
  assert.equal(card.readOnly, false);
  assert.equal(card.queue, "new_today");
});

test("Day 1 keeps the new actions and the earlier sent shortcut", () => {
  const card: CadenceCard = {
    id: 4,
    name: "Waela",
    handle: "_waela",
    queue: "dm_day1_due",
    due: "2026-11-11",
    dueLabel: "overdue 5 days",
    reason: "",
    reasonUrl: "",
    draft: null,
    variations: [],
    draftNote: "",
    why: "",
    whatToSend: "",
    history: [],
    openDm: "https://x.com/messages/compose?recipient_id=2985620024",
    profile: null,
    fit: null,
    draftsByOption: {},
    brain: readDmBrain({
      best_move: "peer_question",
      confidence: 68,
      why: "Continue the exchange.",
      recommended_dm: "hello",
      quality_check: {
        facts_supported: "pass",
        no_invented_problem: "pass",
        not_advising_more_qualified: "pass",
        tied_to_real_exchange: "pass",
        makes_sense_without_newsletter: "pass",
        no_fake_artifact: "pass",
        no_unneeded_link: "pass",
        small_ask: "pass",
        not_ai_audit_tone: "pass",
      },
    }),
    tally: { yes: 0, yes_after_edit: 0, no: 0 },
    dmReplied: false,
    reviewDay4: "",
    reviewDay7: "",
    reviewNext: "2026-11-18",
    reviewReason: "",
  };
  const html = renderToStaticMarkup(createElement(CadenceDeck, {
    card,
    index: 0,
    total: 1,
    queue: "dm_day1_due",
    host: "x.com",
    canUndo: false,
    onMove: () => undefined,
    onAct: () => undefined,
    onUndo: () => undefined,
  }));
  for (const label of ["I sent the DM", "They replied to my DM", "Back", "Undo", "Skip", "Next", "Send manually", "Edit", "Remind me later", "Would I have sent this myself?", "D sent"]) {
    assert.equal(html.includes(label), true, label);
  }
  assert.equal(html.includes("Don't DM") || html.includes("Don&#x27;t DM"), true);
  assert.equal(peopleKeyIntent("d", "dm"), "sent_dm");
});
