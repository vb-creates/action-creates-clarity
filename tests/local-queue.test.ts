import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { requiredPersonId } from "./helpers";
import { openDatabase } from "../lib/db";
import { syncPeopleJson } from "../lib/import-people";
import { applyPersonTap } from "../lib/person-tap";
import { queueDeck } from "../lib/networking";
import { run } from "../lib/sql";

const now = new Date("2026-11-15T13:40:00+05:30");

function person(handle: string, surfaced: string, tweetId: string) {
  const exchanges: { date: string; side: string; type: string; link: string; note: string }[] = [];
  return {
    handle: `@${handle}`,
    display_name: handle,
    queue: "new_today",
    queue_reason: "Surfaced today.",
    exchanges,
    suggestions: [{
      source: "growth_list",
      kind: "new_person",
      surfaced_at: surfaced,
      post_url: `https://x.com/${handle}/status/${tweetId}`,
      drafts: [{
        text: `Draft for ${tweetId}`,
        label: "V1",
        variation: 1,
        reply_target: { tweet_id: tweetId, url: `https://x.com/${handle}/status/${tweetId}`, author_handle: handle, text: "The post" },
      }],
    }],
  };
}

function freshDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-local-"));
  return { file: path.join(dir, "acc.sqlite"), db: openDatabase(path.join(dir, "acc.sqlite")), outbox: path.join(dir, "outbox.jsonl") };
}

test("I replied then a newer New today feed does not bring that post back", () => {
  const { file, db, outbox } = freshDb();
  try {
    syncPeopleJson(db, JSON.stringify({ schema_version: 2, people: [person("Ada", "2026-11-15T09:00:00+05:30", "99")] }), now);
    const personId = requiredPersonId(db, "ada");
    assert.equal(queueDeck(db, "new_today").cards.some((card) => card.handle === "ada"), true);
    const saved = applyPersonTap(db, {
      personId: String(personId),
      intent: "replied",
      eventId: "evt-ada",
      tweetId: "99",
      postUrl: "https://x.com/ada/status/99",
      draftText: "hi",
    }, outbox);
    assert.equal(saved.ok, true);
    run(db, "UPDATE tap_events SET created_at = ? WHERE event_id = ?", ["2026-11-15T12:00:00+05:30", "evt-ada"]);
    syncPeopleJson(db, JSON.stringify({ schema_version: 2, people: [person("Ada", "2026-11-15T18:00:00+05:30", "99")] }), now);
    assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM tap_events").get()?.n), 1);
    const deck = queueDeck(db, "new_today");
    assert.equal(deck.cards.some((card) => card.handle === "ada"), false);
    for (const queue of ["new_today", "waiting", "my_comments", "followup_due"] as const) {
      for (const card of queueDeck(db, queue).cards) {
        assert.equal(card.drafts.some((draft) => draft.tweetId === "99"), false);
      }
    }
    db.close();
    const reopened = openDatabase(file);
    try {
      assert.equal(queueDeck(reopened, "new_today").cards.some((card) => card.handle === "ada"), false);
    } finally {
      reopened.close();
    }
  } finally {
    try { db.close(); } catch { /* already closed */ }
  }
});

test("a reply from them after the local event moves the person to My comments", () => {
  const { db, outbox } = freshDb();
  try {
    const row = person("Bea", "2026-11-15T09:00:00+05:30", "77");
    syncPeopleJson(db, JSON.stringify({ schema_version: 2, people: [row] }), now);
    const personId = requiredPersonId(db, "bea");
    applyPersonTap(db, { personId: String(personId), intent: "replied", eventId: "evt-bea", tweetId: "77", postUrl: "https://x.com/bea/status/77", draftText: "hi" }, outbox);
    run(db, "UPDATE tap_events SET created_at = ? WHERE event_id = ?", ["2026-11-15T12:00:00+05:30", "evt-bea"]);
    row.exchanges = [{ date: "2026-11-15T18:00:00+05:30", side: "them", type: "they_replied_to_vb", link: "https://x.com/bea/status/78", note: "They answered." }];
    syncPeopleJson(db, JSON.stringify({ schema_version: 2, people: [row] }), now);
    assert.equal(queueDeck(db, "new_today").cards.some((card) => card.handle === "bea"), false);
    assert.equal(queueDeck(db, "my_comments").cards.some((card) => card.handle === "bea"), true);
  } finally {
    db.close();
  }
});

test("Skip stays hidden when the feed surfaces the same person again", () => {
  const { db, outbox } = freshDb();
  try {
    syncPeopleJson(db, JSON.stringify({ schema_version: 2, people: [person("Cy", "2026-11-15T09:00:00+05:30", "55")] }), now);
    const personId = requiredPersonId(db, "cy");
    applyPersonTap(db, { personId: String(personId), intent: "skip", eventId: "evt-cy", tweetId: "55", queue: "new_today" }, outbox);
    syncPeopleJson(db, JSON.stringify({ schema_version: 2, people: [person("Cy", "2026-11-15T19:00:00+05:30", "55")] }), now);
    assert.equal(queueDeck(db, "new_today").cards.some((card) => card.handle === "cy"), false);
    assert.equal(Number(db.prepare("SELECT COUNT(*) AS n FROM tap_events WHERE action = 'skip'").get()?.n), 1);
  } finally {
    db.close();
  }
});

test("the 19:04 feed keeps replied people out of New today", () => {
  const file = "/home/ubuntu/.cursor/projects/agent-repos-action-creates-clarity/uploads/reply_guy_contacts_7c26.json";
  if (!fs.existsSync(file)) return;
  const { db, outbox } = freshDb();
  try {
    const raw = fs.readFileSync(file, "utf8");
    syncPeopleJson(db, raw, now);
    const before = queueDeck(db, "new_today", "x.com", "2026-11-15").counts.new_today;
    const events = [
      ["devfaizanali", "2120486950373347378"],
      ["esosa_john1", "2121537874613191106"],
      ["realemonhassan", "2121786300256973177"],
      ["zaidscales", "2121791078559056079"],
      ["iamthenob", "2121663090433388609"],
      ["johnjudeh", "2120578781467357429"],
      ["papetgabe", "2121753545485795520"],
      ["prakhartandon29", "2121623460476776714"],
      ["ajinkyaaar", "2121816378080628796"],
      ["igortimkin441", "2121845654129348610"],
      ["bigjevss", "2121673825666670992"],
      ["tpbh108_dev", "2121860777313497448"],
      ["udohjeremiah_", "2121880988695273915"],
      ["avijeet_writes", "2121888642662891801"],
      ["misfitwriter_", "2120818963500462339"],
    ];
    for (const [handle, tweetId] of events) {
      const personId = requiredPersonId(db, handle);
      const tap = applyPersonTap(db, { personId: String(personId), intent: "replied", eventId: `evt-${handle}`, tweetId, postUrl: `https://x.com/${handle}/status/${tweetId}`, draftText: "sent" }, outbox);
      if (!tap.ok) assert.fail(`Replay tap failed for ${handle}: ${tap.error}`);
    }
    syncPeopleJson(db, raw, now);
    const after = queueDeck(db, "new_today", "x.com", "2026-11-15");
    assert.equal(after.counts.new_today, before - 2);
    assert.equal(after.cards.some((card) => card.handle === "avijeet_writes" || card.handle === "misfitwriter_"), false);
    for (const queue of ["new_today", "waiting", "my_comments", "followup_due"] as const) {
      for (const card of queueDeck(db, queue).cards) {
        assert.equal(card.drafts.some((draft) => draft.tweetId === "2121888642662891801" || draft.tweetId === "2120818963500462339"), false);
      }
    }
  } finally {
    db.close();
  }
});
