import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { NO_DM_LINE, day1Copy, decideDm, readDmBrain, reviewStop } from "../lib/dm-brain";
import { cadenceDeck } from "../lib/dm-cadence";
import { ratingTally } from "../lib/dm-memory";
import { syncPeopleJson } from "../lib/import-people";
import { applyPersonTap } from "../lib/person-tap";
import { istDate, shiftDay } from "../lib/ist";
import { tempDb } from "./helpers";

const post = "https://x.com/_waela/status/2120166579908256136";

function brain(overrides: Record<string, unknown> = {}) {
  return readDmBrain({
    relationship_level: 2,
    state: "public_two_way",
    facts: [{ text: "She wrote that you become your own distribution channel.", source_url: post }],
    inferences: [{ text: "She may be growing Weekwize without ads.", confidence: 40 }],
    unknowns: ["Whether positioning is a problem for her."],
    expertise_relative: { level: "more_experienced", evidence: "She runs Weekwize.", confidence: 40 },
    posture: "learner",
    need_evidence: null,
    best_move: "peer_question",
    confidence: 68,
    why: "The exchange was about distribution. She did not ask for an audit.",
    evidence_urls: [post],
    recommended_dm: "hey Waela — your line stuck with me. what's actually been working?",
    alternatives: ["enjoyed that exchange."],
    artifact: null,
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
    next_review: { date: "2026-11-20", reason: "Look again if she replies." },
    record: { history: [], goals_problems: "", promises: "", value_history: [], ask_history: [], response_history: [], newsletter_attribution: "" },
    ...overrides,
  });
}

test("a peer question at 68 is one DM, and a newsletter link never survives Day 1 copy", () => {
  const decision = decideDm(brain());
  assert.equal(decision.showDm, true);
  assert.equal(decision.text.includes("utm_"), false);
  assert.equal(decision.alternatives.length, 1);
  const noisy = day1Copy(`see this https://vaibhavvb.beehiiv.com/subscribe?utm_source=x&utm_medium=dm&utm_campaign=networking&utm_content=dm-waela and https://x.com/_waela/status/2120166579908256136`);
  assert.equal(noisy.stripped, true);
  assert.equal(noisy.text.includes("beehiiv"), false);
  assert.equal(noisy.text.includes("utm_"), false);
  assert.match(noisy.text, /2120166579908256136/);
  const pitched = decideDm(brain({ recommended_dm: "https://vaibhavvb.beehiiv.com/subscribe?utm_medium=dm" }));
  assert.equal(pitched.showDm, false);
  assert.match(pitched.reasons.join(" "), /newsletter link/);
});

test("ACC blocks no_dm, low confidence, a failed check, an empty DM, and done_for_you without an artifact", () => {
  assert.equal(decideDm(brain({ best_move: "no_dm", recommended_dm: null, confidence: 30 })).line, NO_DM_LINE);
  const low = decideDm(brain({ confidence: 40 }));
  assert.equal(low.showDm, false);
  assert.match(low.reasons.join(" "), /under 50/);
  const failed = decideDm(brain({ quality_check: { facts_supported: "fail" } }));
  assert.match(failed.reasons.join(" "), /facts_supported/);
  const empty = decideDm(brain({ recommended_dm: null }));
  assert.match(empty.reasons.join(" "), /recommended_dm is empty/);
  const blocked = decideDm(brain({ best_move: "done_for_you", confidence: 90, recommended_dm: "I made you a page." }));
  assert.equal(blocked.showDm, false);
  assert.match(blocked.reasons.join(" "), /no artifact/);
  const allowed = decideDm(brain({
    best_move: "done_for_you",
    confidence: 90,
    recommended_dm: "I pulled three of your lines into one page.",
    artifact: { title: "Waela's Builder Distribution Principles", file_path_or_url: "https://example.com/waela-note", made_from_urls: [post] },
  }));
  assert.equal(allowed.showDm, true);
  assert.equal(allowed.artifact?.url, "https://example.com/waela-note");
  const early = decideDm(brain({ best_move: "resource_share", confidence: 60 }));
  assert.match(early.reasons.join(" "), /below the gate for resource_share/);
  assert.equal(decideDm(brain({ best_move: "appreciation", confidence: 55 })).showDm, true);
  const extra = decideDm(brain({ alternatives: ["one", "two", "three"] }));
  assert.equal(extra.alternatives.length, 2);
});

test("a decline stops immediately, and Day 4 with no reply and no new value says stop", () => {
  const declined = decideDm(brain({ record: { response_history: [{ result: "decline" }] } }));
  assert.match(declined.reasons.join(" "), /declined/);
  assert.equal(reviewStop({ queue: "day4_due", replied: false, valueHistory: [], declined: false }), "No reply and no genuinely new value. Stop.");
  assert.equal(reviewStop({ queue: "day4_due", replied: true, valueHistory: [], declined: false }), "");
  assert.equal(reviewStop({ queue: "dm_day1_due", replied: false, valueHistory: [], declined: true }), "They declined. Stop.");
});

test("the Day 1 screen does not build a subscribe link", () => {
  const panel = fs.readFileSync("components/dm-panel.tsx", "utf8");
  assert.equal(panel.includes("beehiiv"), false);
  assert.equal(panel.includes("utm_"), false);
  assert.equal(panel.includes("subscribe"), false);
  assert.equal(panel.includes("newsletter"), false);
});

test("Don't DM, Remind me later, and the self-rating are logged and the card leaves or the tally moves", () => {
  const db = tempDb();
  const outbox = path.join(os.tmpdir(), `acc-brain-${Date.now()}.jsonl`);
  syncPeopleJson(db, JSON.stringify({
    people: [{
      handle: "_waela",
      name: "Waela",
      x_user_id: "2985620024",
      cadence: { stage: "dm_day1_due", engaged_back_at: "2026-11-10T20:17:58+05:30", next_due: "2026-11-11" },
      dm_brain: {
        relationship_level: 2,
        state: "public_two_way",
        best_move: "peer_question",
        confidence: 68,
        why: "Continue the exchange.",
        recommended_dm: "hey Waela — what's actually been working?",
        evidence_urls: [post],
        quality_check: { facts_supported: "pass", no_invented_problem: "pass", not_advising_more_qualified: "pass", tied_to_real_exchange: "pass", makes_sense_without_newsletter: "pass", no_fake_artifact: "pass", no_unneeded_link: "pass", small_ask: "pass", not_ai_audit_tone: "pass" },
      },
    }],
  }), new Date("2026-11-16T12:10:00+05:30"));
  const brain = readDmBrain({
    relationship_level: 2,
    state: "public_two_way",
    best_move: "peer_question",
    confidence: 68,
    why: "Continue the exchange.",
    recommended_dm: "hey Waela — what's actually been working?",
    evidence_urls: [post],
    quality_check: { facts_supported: "pass", no_invented_problem: "pass", not_advising_more_qualified: "pass", tied_to_real_exchange: "pass", makes_sense_without_newsletter: "pass", no_fake_artifact: "pass", no_unneeded_link: "pass", small_ask: "pass", not_ai_audit_tone: "pass" },
  });
  assert.equal(brain?.bestMove, "peer_question");
  assert.equal(decideDm(brain).showDm, true);
  assert.equal(cadenceDeck(db, "dm_day1_due", "x.com", "2026-11-16", []).cards.some((item) => item.handle === "_waela"), false);
  const personId = String((db.prepare("SELECT id FROM people WHERE handle = ?").get("_waela") as { id: number }).id);
  applyPersonTap(db, { personId, intent: "rate_dm", rating: "yes_after_edit", draftText: "edited line", eventId: "rate-1", queue: "dm_day1_due" }, outbox);
  assert.equal(ratingTally(db).yes_after_edit, 1);
  const until = shiftDay(istDate(), 4);
  applyPersonTap(db, { personId, intent: "remind_later", until, eventId: "later-1", queue: "dm_day1_due" }, outbox);
  assert.equal(cadenceDeck(db, "dm_day1_due", "x.com", istDate(), []).cards.some((item) => item.handle === "_waela"), false);
  const lines = fs.readFileSync(outbox, "utf8").trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(lines.some((line) => line.action === "dm_self_rating" && line.stage_after === "yes_after_edit" && line.draft_used.text === "edited line"), true);
  assert.equal(lines.some((line) => line.action === "vb_remind_later" && line.next_due === until), true);
  assert.equal(lines.every((line) => !String(line.draft_used?.intent_url || "").includes("text=")), true);
  applyPersonTap(db, { personId, intent: "no_dm", eventId: "nodm-1", queue: "dm_day1_due" }, outbox);
  const after = fs.readFileSync(outbox, "utf8");
  assert.match(after, /vb_no_dm/);
});
