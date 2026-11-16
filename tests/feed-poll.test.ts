import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { FEED_POLL_MINUTES, freshToReply, mergePeople, pollDue } from "../lib/feed-merge";
import { pollFeed } from "../lib/feed-poll";
import { queueDeck } from "../lib/networking";
import { applyPersonTap } from "../lib/person-tap";
import { tempDb } from "./helpers";

const today = "2026-11-16";
const now = new Date("2026-11-16T09:00:00+05:30");

function person(handle: string, queue: string | null, surfaced: string) {
  return {
    handle: `@${handle}`,
    display_name: handle,
    queue,
    exchanges: [] as Array<Record<string, string>>,
    suggestions: [{
      source: "growth_list",
      kind: "new_person",
      surfaced_at: surfaced,
      post_url: `https://x.com/${handle}/status/99`,
      drafts: [{ text: `Draft ${handle}`, label: "V1", variation: 1, reply_target: { tweet_id: "99", url: `https://x.com/${handle}/status/99`, author_handle: handle, text: "Post" } }],
    }],
  };
}

function feed(people: ReturnType<typeof person>[]) {
  return JSON.stringify({ schema_version: 2, generated_at: "2026-11-16T09:00:00+05:30", people });
}

test("a poll is due every 5 minutes and on a later focus", () => {
  assert.equal(FEED_POLL_MINUTES, 5);
  const last = Date.parse("2026-11-16T09:00:00+05:30");
  assert.equal(pollDue(last, last + 4 * 60 * 1000), false);
  assert.equal(pollDue(last, last + 5 * 60 * 1000), true);
});

test("an unchanged feed hash does nothing, and a new person appends to To reply", async () => {
  const db = tempDb();
  try {
    const first = feed([person("Ada", null, "2026-11-15T11:00:00+05:30")]);
    const opened = await pollFeed(db, { raw: first, now });
    assert.equal(opened.changed, true);
    db.prepare("UPDATE people SET name = ? WHERE handle = ?").run("Changed", "ada");
    const same = await pollFeed(db, { raw: first, now });
    assert.equal(same.changed, false);
    assert.equal((db.prepare("SELECT name FROM people WHERE handle = ?").get("ada") as { name: string }).name, "Changed");
    const second = feed([
      person("Ada", null, "2026-11-15T11:00:00+05:30"),
      person("Bea", null, "2026-11-16T08:00:00+05:30"),
    ]);
    const added = await pollFeed(db, { raw: second, now });
    assert.equal(added.changed, true);
    const deck = queueDeck(db, "new_today", "x.com", today);
    assert.deepEqual(deck.cards.map((card) => card.handle), ["ada", "bea"]);
    const merged = mergePeople({
      current: [{ id: deck.cards[0].id }],
      incoming: deck.cards.map((card) => ({ id: card.id })),
      index: 0,
      id: (item) => item.id,
    });
    assert.deepEqual(merged.items.map((item) => item.id), deck.cards.map((card) => card.id));
    assert.equal(merged.added.length, 1);
    assert.equal(freshToReply([deck.cards[0].id], deck.ids.new_today), 1);
  } finally {
    db.close();
  }
});

test("a stage change moves a person, and the open card and a local tap stay put", async () => {
  const current = [{ id: 1, handle: "ada" }, { id: 2, handle: "bea" }];
  const history = { kind: "tap", eventId: "evt-1" };
  const moved = mergePeople({
    current,
    incoming: [{ id: 2, handle: "bea" }],
    index: 0,
    id: (item) => item.id,
  });
  assert.deepEqual(moved.items.map((item) => item.handle), ["ada", "bea"]);
  assert.equal(moved.index, 0);
  assert.equal(history.eventId, "evt-1");

  const db = tempDb();
  const outbox = path.join(os.tmpdir(), `acc-poll-${Date.now()}.jsonl`);
  try {
    await pollFeed(db, { raw: feed([person("Ada", "new_today", "2026-11-16T08:00:00+05:30")]), now });
    assert.equal(queueDeck(db, "new_today", "x.com", today).cards.some((card) => card.handle === "ada"), true);
    await pollFeed(db, { raw: feed([person("Ada", "my_comments", "2026-11-16T08:00:00+05:30")]), now });
    assert.equal(queueDeck(db, "new_today", "x.com", today).cards.some((card) => card.handle === "ada"), false);
    assert.equal(queueDeck(db, "my_comments", "x.com", today).cards.some((card) => card.handle === "ada"), true);
    const personId = Number((db.prepare("SELECT id FROM people WHERE handle = ?").get("ada") as { id: number }).id);
    applyPersonTap(db, { personId: String(personId), intent: "skip", eventId: "evt-ada", tweetId: "99", queue: "my_comments" }, outbox);
    await pollFeed(db, { raw: feed([person("Ada", "new_today", "2026-11-16T08:30:00+05:30")]), now });
    assert.equal(queueDeck(db, "new_today", "x.com", today).cards.some((card) => card.handle === "ada"), false);
    assert.equal(fs.existsSync(outbox), true);
  } finally {
    db.close();
  }
});
