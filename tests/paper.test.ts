import assert from "node:assert/strict";
import test from "node:test";
import { buildPostMessages, buildReplyMessages, manualReply, talkingPoints } from "../lib/prompts";
import { ensureTrends, markTrendsRefreshed, trendsRefreshDue } from "../lib/trends";
import { focusRows, hareKrishna, oneLineRecap } from "../lib/today";
import { istDate, shiftDay } from "../lib/ist";
import { run } from "../lib/sql";
import { saveDirection } from "../lib/onboarding";
import { tempDb } from "./helpers";

const now = new Date("2026-11-08T08:00:00+05:30");

test("today greets Hare Krishna and recaps only what happened", () => {
  const db = tempDb();
  try {
    saveDirection(db, { name: "VB", duration: 90, completed: true, skipped: false });
    assert.equal(hareKrishna("VB"), "Hare Krishna, VB");
    const yesterday = shiftDay(istDate(now), -1);
    run(db, "INSERT INTO post_slots (day, slot, idea, draft, final_text, status) VALUES (?, '07:30', '', 'a', 'a', 'published')", [yesterday]);
    run(db, "INSERT INTO post_slots (day, slot, idea, draft, final_text, status) VALUES (?, '10:30', '', 'b', 'b', 'opened')", [yesterday]);
    run(
      db,
      `INSERT INTO people (name, handle, profile_url, notes, tags, status, next_follow_up, created_at, updated_at)
       VALUES ('Riya Menon', 'riyamenon', 'https://x.com/riyamenon', '', '', 'talking', ?, ?, ?)`,
      [istDate(now), `${yesterday}T10:00:00.000Z`, `${yesterday}T10:00:00.000Z`],
    );
    const recap = oneLineRecap(db, now);
    assert.match(recap, /Yesterday you posted 2 of 5 and met 1 new person/);
    assert.doesNotMatch(recap, /followers/);
    const rows = focusRows(db, now);
    assert.ok(rows.some((row) => row.label === "Morning check-in"));
    assert.ok(rows.some((row) => /follow-up due · Riya Menon/.test(row.label)));
  } finally {
    db.close();
  }
});

test("trends are seeded and a refresh does not fetch", () => {
  const db = tempDb();
  try {
    const trends = ensureTrends(db, now);
    assert.deepEqual(trends.map((trend) => trend.stage), ["Rising", "Early", "Fading"]);
    assert.equal(trendsRefreshDue(db), false);
    markTrendsRefreshed(db, new Date(now.getTime() - 60 * 60 * 60 * 1000));
    ensureTrends(db, now);
    assert.equal(trendsRefreshDue(db), true);
    assert.equal(ensureTrends(db, now).length, 3);
  } finally {
    db.close();
  }
});

test("post and reply prompts stay inside the fixture", () => {
  const checkIn = "The check-in screen took 40 seconds to load. Typing the note took 10 minutes.";
  const messages = buildPostMessages({
    voice: "Open plain. No contrast flip.",
    method: "One idea, a concrete scene from a real week, then the lesson.",
    checkIn,
    slots: ["07:30"],
    performance: "No post results stored yet. Do not invent reach.",
    trends: "Rising: Naming the slow part of the build.",
    sources: [{ title: "Check-in", excerpt: checkIn }],
  });
  const prompt = messages.map((message) => message.content).join("\n");
  assert.match(prompt, /40 seconds/);
  assert.match(prompt, /One idea/);
  assert.match(prompt, /starting point/);
  assert.match(prompt, /Do not pitch/);
  assert.match(prompt, /starting point he will edit/);
  const reply = buildReplyMessages({
    voice: "Open plain.",
    method: "One useful observation.",
    handle: "meerabuilds",
    text: "Month 3 of building my AI notes app in public. Nobody cares about features.",
    points: talkingPoints("Month 3 of building my AI notes app in public. Nobody cares about features. They care about the one moment it saved them time."),
  }).map((message) => message.content).join("\n");
  assert.match(reply, /meerabuilds/);
  assert.match(reply, /Nobody cares about features/);
  assert.match(manualReply("Nobody cares about features. They care about the moment."), /moment|features/i);
});
