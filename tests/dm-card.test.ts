import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { dmOpenUrl } from "../lib/cadence";
import { cadenceDeck } from "../lib/dm-cadence";
import { draftsForOption, readFit, readProfile } from "../lib/dm-card";
import { syncPeopleJson } from "../lib/import-people";
import { linkify } from "../lib/linkify";
import { tempDb } from "./helpers";

const status = "https://x.com/_waela/status/2120166579908256136";

test("the why line's status URL is a link, and a draft with no source post is flagged", () => {
  const parts = linkify(`They replied back ( ${status} ).`);
  assert.equal(parts.find((part) => part.href)?.href, status);
  const flagged = draftsForOption({
    distribution: [
      { v: 1, text: "No source", label: "V1" },
      { v: 2, text: "Has source", label: "V2", source_post_url: status },
    ],
  }, "distribution");
  assert.equal(flagged[0].missingSource, true);
  assert.equal(flagged[1].missingSource, false);
  assert.equal(flagged[1].sourcePostUrl, status);
  const fit = readFit({
    verdict: "dm",
    reasoning: "They write about distribution.",
    options: [
      { id: "distribution", they_have: "an audience", they_lack: "a list", we_can_do: "a DM" },
      { id: "ads", they_have: "budget", they_lack: "a buyer", we_can_do: "paid" },
    ],
  });
  assert.ok(fit);
  assert.deepEqual(fit.options.map((option) => option.id), ["distribution"]);
  assert.equal(fit.leftOut, 1);
});

test("a labelled fixture gives the Day 1 card a profile, a fit, and five drafts for the option", () => {
  const db = tempDb();
  const raw = fs.readFileSync("tests/fixtures/waela-dm-fixture.json", "utf8");
  syncPeopleJson(db, raw, new Date("2026-11-16T12:10:00+05:30"));
  const deck = cadenceDeck(db, "dm_day1_due", "twitter.com", "2026-11-16", []);
  assert.equal(deck.cards.some((item) => item.handle === "_waela"), false);
  const person = (JSON.parse(raw) as { people: Array<Record<string, unknown>> }).people[0];
  const profile = readProfile(person.profile);
  const fit = readFit(person.fit);
  assert.ok(profile);
  assert.equal(profile.bio, "Test fixture. Not from X.");
  assert.equal(profile.followers, 840);
  assert.equal(fit?.verdict, "dm");
  assert.equal(fit?.options.length, 1);
  const drafts = draftsForOption(person.dm_drafts_by_option, "distribution");
  assert.equal(drafts.length, 5);
  assert.equal(drafts.every((item) => item.sourcePostUrl === status), true);
  const open = dmOpenUrl("_waela", "2985620024");
  assert.equal(open.includes("recipient_id=2985620024"), true);
  assert.equal(open.includes("text="), false);
  assert.equal(dmOpenUrl("_waela", ""), "https://x.com/_waela");
});
