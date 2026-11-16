import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { listLocalEvents, pushOutbox, type GitRunner } from "../lib/acc-sync";
import { openDatabase } from "../lib/db";
import { syncPeopleJson } from "../lib/import-people";
import { queueDeck } from "../lib/networking";
import { applyPersonTap, applyUndo } from "../lib/person-tap";
import { replyDraftNote, stepIndex } from "../lib/queues";

const today = "2026-11-16";
const now = new Date("2026-11-16T08:00:00+05:30");

function dbFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-undo-"));
  return { db: openDatabase(path.join(dir, "acc.sqlite")), outbox: path.join(dir, "outbox.jsonl"), repo: path.join(dir, "repo") };
}

function person(handle: string) {
  return {
    handle: `@${handle}`,
    display_name: handle,
    queue: null,
    exchanges: [],
    suggestions: [{
      source: "growth_list",
      kind: "new_person",
      surfaced_at: "2026-11-15T11:00:00+05:30",
      post_url: `https://x.com/${handle}/status/99`,
      drafts: [{ text: "Draft", label: "V1", variation: 1, reply_target: { tweet_id: "99", url: `https://x.com/${handle}/status/99`, author_handle: handle, text: "Post" } }],
    }],
  };
}

test("Back moves to the previous person and wraps", () => {
  assert.equal(stepIndex(2, 5, -1), 1);
  assert.equal(stepIndex(0, 5, -1), 4);
  assert.equal(stepIndex(4, 5, 1), 0);
  assert.equal(replyDraftNote(1), "Only 1 draft from Reply guy");
  assert.equal(replyDraftNote(3), "");
});

test("an unpushed Skip is dropped and the person returns to To reply", () => {
  const { db, outbox } = dbFile();
  try {
    syncPeopleJson(db, JSON.stringify({ schema_version: 2, people: [person("Ada")] }), now);
    const personId = Number(db.prepare("SELECT id FROM people WHERE handle = ?").get("ada").id);
    applyPersonTap(db, { personId: String(personId), intent: "skip", eventId: "evt-ada", tweetId: "99", queue: "new_today" }, outbox);
    assert.equal(queueDeck(db, "new_today", "x.com", today).cards.some((card) => card.handle === "ada"), false);
    const first = applyUndo(db, { eventId: "evt-ada", undoEventId: "undo-1", personId: String(personId) }, outbox);
    const second = applyUndo(db, { eventId: "evt-ada", undoEventId: "undo-2", personId: String(personId) }, outbox);
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal("duplicate" in second && second.duplicate, true);
    assert.equal(fs.existsSync(outbox) ? fs.readFileSync(outbox, "utf8").trim() : "", "");
    assert.equal(queueDeck(db, "new_today", "x.com", today).cards.some((card) => card.handle === "ada"), true);
  } finally {
    db.close();
  }
});

test("a pushed reply is cancelled by one undo event and the person returns", async () => {
  const { db, outbox, repo } = dbFile();
  try {
    syncPeopleJson(db, JSON.stringify({ schema_version: 2, people: [person("Bea")] }), now);
    const personId = Number(db.prepare("SELECT id FROM people WHERE handle = ?").get("bea").id);
    applyPersonTap(db, { personId: String(personId), intent: "replied", eventId: "evt-bea", tweetId: "99", postUrl: "https://x.com/bea/status/99", draftText: "hi" }, outbox);
    assert.equal(queueDeck(db, "new_today", "x.com", today).cards.some((card) => card.handle === "bea"), false);
    const runner: GitRunner = { ensure() {}, commitEvents() {}, push() {}, pullRebase() {} };
    await pushOutbox({ outboxFile: outbox, repoDir: repo, runner, delays: [0], sleep: async () => undefined });
    assert.equal(fs.readFileSync(outbox, "utf8").trim(), "");
    const first = applyUndo(db, { eventId: "evt-bea", undoEventId: "undo-bea", personId: String(personId) }, outbox);
    const second = applyUndo(db, { eventId: "evt-bea", undoEventId: "undo-bea-2", personId: String(personId) }, outbox);
    assert.equal(first.ok, true);
    assert.equal("duplicate" in second && second.duplicate, true);
    const lines = fs.readFileSync(outbox, "utf8").trim().split("\n").filter(Boolean);
    assert.equal(lines.length, 1);
    const undo = JSON.parse(lines[0]);
    assert.equal(undo.action, "undo");
    assert.equal(undo.undoes_event_id, "evt-bea");
    assert.equal(undo.handle, "bea");
    const visible = listLocalEvents(outbox, repo);
    assert.equal(visible.some((event) => event.event_id === "evt-bea" || event.action === "undo"), false);
    assert.equal(queueDeck(db, "new_today", "x.com", today).cards.some((card) => card.handle === "bea"), true);
  } finally {
    db.close();
  }
});
