import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openDatabase } from "../lib/db";
import { listJournal } from "../lib/content";
import { todayJournal } from "../lib/write-sample";
import { JournalConflict, persistJournal } from "../lib/journal-store";
import { JournalWriter, type Draft } from "../lib/journal-writer";

const fresh = (): Draft => ({ key: "draft:" + randomUUID(), base: null, body: "" });

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

test("debounced typing persists the latest text; past entries reopen independently after restarting SQLite", async () => {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "acc-journal-")), "journal.sqlite");
  let db = openDatabase(file);
  try {
    let calls = 0;
    const draft = fresh();
    const saved = deferred();
    const writer = new JournalWriter(draft, async c => { calls++; persistJournal(db, c); },
      () => { if (writer.state === "Saved") saved.resolve(); }, 5);
    writer.edit("first"); writer.edit("first completed");
    assert.equal(writer.state, "Saving");
    await saved.promise;
    assert.equal(calls, 1);
    const first = listJournal(db)[0];
    const second = persistJournal(db, { ...fresh(), body: "second" }, new Date(Date.now() + 10));
    db.close(); db = openDatabase(file);
    assert.deepEqual(listJournal(db).map(row => row.body), ["second", "first completed"]);
    persistJournal(db, { key: "id:" + first.id, base: first.body, body: "continued" }, new Date(Date.now() + 20));
    assert.equal(listJournal(db).find(r => r.id === first.id)?.body, "continued");
    assert.equal(listJournal(db).find(r => r.id === second)?.body, "second");
    assert.deepEqual(todayJournal(db, first.day), { id: first.id, body: "continued" });
  } finally { db.close(); }
});

test("navigation flush waits for overlapping edits; a lost acknowledgement retries without duplicate entries", async () => {
  const db = openDatabase(":memory:");
  const gate = deferred();
  const draft = fresh();
  let attempts = 0;
  const writer = new JournalWriter(draft, async c => {
    persistJournal(db, c);
    if (++attempts === 1) { await gate.promise; throw new Error("lost acknowledgement"); }
  }, () => {});
  try {
    writer.edit("one");
    const leaving = writer.flush();
    writer.edit("one two"); gate.resolve();
    assert.equal(await leaving, false);
    assert.equal(writer.state, "Save failed");
    const recovered = new JournalWriter(JSON.parse(JSON.stringify(draft)), async c => { persistJournal(db, c); }, () => {});
    assert.ok(await recovered.flush());
    assert.equal(recovered.state, "Saved");
    assert.deepEqual(listJournal(db).map(row => row.body), ["one two"]);
    assert.equal(todayJournal(db)?.body, "one two");
    // Finish the original timer as an idempotent replay, against the still-open database.
    await writer.flush();
  } finally { db.close(); }
});

test("a stale editor cannot overwrite another tab's saved writing", () => {
  const db = openDatabase(":memory:");
  try {
    const draft = fresh();
    persistJournal(db, { ...draft, body: "original" });
    persistJournal(db, { ...draft, base: "original", body: "newer" });
    assert.throws(() => persistJournal(db, { ...draft, base: "original", body: "stale" }), JournalConflict);
    assert.equal(todayJournal(db)?.body, "newer");
  } finally { db.close(); }
});
