import assert from "node:assert/strict";
import test from "node:test";
import { researchProfile, scoreCandidate, seedSampleFeed, sortDue } from "../lib/feed";
import { snoozePerson } from "../lib/feed";
import { getPersonByHandle } from "../lib/db";
import { istDate } from "../lib/ist";
import { replyIntent } from "../lib/xguard";
import { manualAi, tempDb } from "./helpers";

const now = new Date("2026-11-08T09:00:00+05:30");

test("ranking prefers a matching interest and room to reply, and drops a rejected person", () => {
  const base = {
    handle: "leila",
    text: "Shipping a build in public",
    bio: "Invoicing tool",
    interests: ["Build in Public"],
    keywords: ["billing"],
    replyCount: 3,
    likeCount: 40,
    rejected: false,
    engagedInfluence: false,
    knownPerson: false,
  };
  const fit = scoreCandidate(base);
  const miss = scoreCandidate({
    ...base,
    text: "Photos from the hike",
    bio: "Outdoors",
    replyCount: 80,
    likeCount: 10,
  });
  const rejected = scoreCandidate({ ...base, rejected: true });
  assert.ok(fit.score > miss.score);
  assert.match(fit.reasons.join(" "), /Build in Public/);
  assert.match(fit.reasons.join(" "), /room to reply/i);
  assert.equal(rejected.score, 0);
});

test("profile research is cached for a day and does not call X again", async () => {
  const db = tempDb();
  let calls = 0;
  const fetchImpl: typeof fetch = async (url) => {
    calls += 1;
    const href = String(url);
    if (href.includes("users/by/username")) {
      return new Response(JSON.stringify({
        data: { id: "9", name: "Leila Shah", description: "Builds invoicing in public https://leila.example/about", profile_image_url: "", url: "" },
      }), { status: 200 });
    }
    if (href.includes("leila.example")) return new Response("<html><body><p>A one-person invoicing app.</p></body></html>", { status: 200 });
    return new Response(JSON.stringify({ data: [{ text: "Cut team seats today." }] }), { status: 200 });
  };
  try {
    const first = await researchProfile(db, "leilashah", { now, token: "token", ai: manualAi, fetchImpl });
    const second = await researchProfile(db, "leilashah", {
      now,
      token: "token",
      ai: manualAi,
      fetchImpl: async () => {
        calls += 10;
        throw new Error("should use cache");
      },
    });
    assert.match(first.about, /invoicing|Builds|seats/i);
    assert.equal(second.fetchedAt, first.fetchedAt);
    assert.ok(calls < 10);
    const url = replyIntent("The replies did the work.", "1859057114184032701");
    assert.equal(new URL(url).searchParams.get("in_reply_to"), "1859057114184032701");
  } finally {
    db.close();
  }
});

test("due list puts today's follow-up ahead of an older one", () => {
  const today = istDate(now);
  const sorted = sortDue(
    [
      { name: "Older", nextFollowUp: "2026-11-01" },
      { name: "Today", nextFollowUp: today },
      { name: "Yesterday", nextFollowUp: "2026-11-07" },
    ],
    today,
  );
  assert.equal(sorted[0].name, "Today");
});

test("saving sample people gives Leila a due date that can be snoozed", () => {
  const db = tempDb();
  try {
    seedSampleFeed(db, now);
    const person = getPersonByHandle(db, "leilashah");
    assert.ok(person);
    assert.match(person!.about, /Leila/);
    assert.equal(person!.nextFollowUp, istDate(now));
    snoozePerson(db, person!.id, now);
    const later = getPersonByHandle(db, "leilashah");
    assert.notEqual(later!.nextFollowUp, istDate(now));
  } finally {
    db.close();
  }
});
