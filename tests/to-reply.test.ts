import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { openDatabase } from "../lib/db";
import { syncPeopleJson } from "../lib/import-people";
import { surfacedPhrase } from "../lib/local-queue";
import { queueDeck } from "../lib/networking";
import { applyPersonTap } from "../lib/person-tap";

const today = "2026-11-16";
const now = new Date("2026-11-16T07:30:00+05:30");

function dbFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-reply-"));
  return { db: openDatabase(path.join(dir, "acc.sqlite")), outbox: path.join(dir, "outbox.jsonl") };
}

function person(handle: string, surfaced: string, tweet: string, queue: string | null = null) {
  return {
    handle: `@${handle}`,
    display_name: handle,
    queue,
    exchanges: [] as Array<Record<string, string>>,
    suggestions: [{
      source: "growth_list",
      kind: "new_person",
      surfaced_at: surfaced,
      post_url: `https://x.com/${handle}/status/${tweet}`,
      drafts: [{
        text: `Draft ${handle}`,
        label: "V1",
        variation: 1,
        reply_target: { tweet_id: tweet, url: `https://x.com/${handle}/status/${tweet}`, author_handle: handle, text: "The post" },
      }],
    }],
  };
}

test("yesterday's unactioned person stays in To reply, and a 4 day old one drops", () => {
  assert.equal(surfacedPhrase("2026-11-15T11:00:00+05:30"), "from Sun 15 Nov");
  const { db } = dbFile();
  try {
    syncPeopleJson(db, JSON.stringify({
      schema_version: 2,
      people: [
        person("Ada", "2026-11-15T11:00:00+05:30", "15"),
        person("Bea", "2026-11-14T09:00:00+05:30", "14"),
        person("Old", "2026-11-12T09:00:00+05:30", "12"),
        { ...person("Commented", "2026-11-15T10:00:00+05:30", "88"), queue: "my_comments" },
        { ...person("Quiet", "2026-11-15T10:00:00+05:30", "77"), do_not_engage: true, cadence_status: "dormant" },
      ],
    }), now);
    const deck = queueDeck(db, "new_today", "x.com", today);
    assert.deepEqual(deck.cards.map((card) => card.handle), ["bea", "ada"]);
    assert.equal(deck.cards[0].surfacedAt.startsWith("2026-11-14"), true);
    assert.equal(deck.cards[1].surfacedAt.startsWith("2026-11-15"), true);
    assert.equal(queueDeck(db, "my_comments", "x.com", today).cards.some((card) => card.handle === "commented"), true);
    assert.equal(deck.cards.some((card) => card.handle === "commented"), false);
  } finally {
    db.close();
  }
});

test("Skip or I replied removes a person from To reply", () => {
  const { db, outbox } = dbFile();
  try {
    syncPeopleJson(db, JSON.stringify({
      schema_version: 2,
      people: [person("Cy", "2026-11-15T11:00:00+05:30", "55"), person("Dee", "2026-11-15T12:00:00+05:30", "66")],
    }), now);
    const cy = Number(db.prepare("SELECT id FROM people WHERE handle = ?").get("cy").id);
    const dee = Number(db.prepare("SELECT id FROM people WHERE handle = ?").get("dee").id);
    applyPersonTap(db, { personId: String(cy), intent: "skip", eventId: "skip-cy", tweetId: "55", queue: "new_today" }, outbox);
    applyPersonTap(db, { personId: String(dee), intent: "replied", eventId: "reply-dee", tweetId: "66", postUrl: "https://x.com/dee/status/66", draftText: "hi" }, outbox);
    const deck = queueDeck(db, "new_today", "x.com", today);
    assert.equal(deck.cards.some((card) => card.handle === "cy" || card.handle === "dee"), false);
  } finally {
    db.close();
  }
});
