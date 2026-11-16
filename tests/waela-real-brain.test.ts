import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { NO_DM_LINE, QUALITY_CHECKS, day1Copy, day1Url, decideDm, readDmBrain } from "../lib/dm-brain";
import { cadenceDeck } from "../lib/dm-cadence";
import { syncPeopleJson } from "../lib/import-people";
import { tempDb } from "./helpers";

const REVIEWS = new Set(["2026-11-18", "2026-11-19", "2026-11-20"]);

test("all 29 Day 1 brains from e43c931 are no-DM reviews and render 313 history lines", () => {
  const raw = fs.readFileSync("tests/fixtures/day1-brains-e43c931.json", "utf8");
  const people = (JSON.parse(raw) as { people: Array<Record<string, unknown>> }).people;
  assert.equal(people.length, 29);
  let history = 0;
  const mismatches: string[] = [];
  for (const person of people) {
    const handle = String(person.handle);
    const source = person.dm_brain as Record<string, unknown>;
    source.ignored_extra = { note: "not a documented field" };
    const brain = readDmBrain(source);
    if (!brain) {
      mismatches.push(`${handle} did not parse`);
      continue;
    }
    history += brain.history.length;
    const decision = decideDm(brain);
    const visible = [
      brain.why,
      brain.relationshipReason,
      brain.postureReason,
      brain.needNote,
      ...brain.facts.map((fact) => fact.text),
      ...brain.unknowns,
      ...brain.rejectedMoves.map((item) => item.reason),
      ...brain.history.map((item) => item.note),
      ...brain.evidenceUrls,
      ...brain.history.map((item) => item.url),
    ].map((item) => day1Copy(item).text).join("\n");
    const linked = [...brain.evidenceUrls, ...brain.history.map((item) => item.url), ...brain.facts.map((fact) => fact.sourceUrl)].filter((url) => day1Url(url));
    if (source.best_move !== "no_dm") mismatches.push(`${handle} best_move ${source.best_move}`);
    if (source.recommended_dm != null) mismatches.push(`${handle} recommended_dm is set`);
    if (!REVIEWS.has(brain.nextReviewDate)) mismatches.push(`${handle} review ${brain.nextReviewDate}`);
    if (brain.quality.filter((item) => item.result === "pass").length !== QUALITY_CHECKS.length) mismatches.push(`${handle} quality`);
    if (decision.showDm || decision.line !== NO_DM_LINE) mismatches.push(`${handle} still offers a DM`);
    if (decision.reasons.some((reason) => /under 50/.test(reason))) mismatches.push(`${handle} confidence gate`);
    if (/beehiiv\.com|[?&]utm_/i.test(visible) || linked.some((url) => /beehiiv\.com|[?&]utm_/i.test(url))) mismatches.push(`${handle} shows a subscribe link`);
    if (!brain.why) mismatches.push(`${handle} missing why`);
    if (!brain.rejectedMoves.length) mismatches.push(`${handle} missing rejected moves`);
  }
  assert.deepEqual(mismatches, []);
  assert.equal(history, 313);
  const db = tempDb();
  syncPeopleJson(db, raw, new Date("2026-11-16T15:26:18+05:30"));
  const deck = cadenceDeck(db, "dm_day1_due", "x.com", "2026-11-16", []);
  assert.equal(deck.cards.length, 29);
  assert.equal(deck.cards.reduce((sum, card) => sum + (card.brain?.history.length || 0), 0), 313);
  assert.equal(JSON.stringify(deck.cards).includes("beehiiv.com"), false);
  assert.equal(JSON.stringify(deck.cards).includes("utm_"), false);
  const waela = deck.cards.find((card) => card.handle === "_waela");
  assert.ok(waela);
  assert.equal(waela.reviewNext, "2026-11-18");
  assert.equal(waela.brain?.confidence, 65);
});
