import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { openDatabase } from "../lib/db";
import { importOldApp, toIso } from "../lib/import-old";
import * as store from "../lib/store";

/** The columns the importer reads, named as in the original app's schema. */
const OLD_SCHEMA = `
  CREATE TABLE direction (id INTEGER PRIMARY KEY, name TEXT, interests TEXT);
  CREATE TABLE profile (id INTEGER PRIMARY KEY, who_help TEXT, keywords TEXT, voice TEXT, examples TEXT);
  CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT, handle TEXT, profile_url TEXT, notes TEXT, about TEXT, x_user_id TEXT, created_at TEXT);
  CREATE TABLE people_flow (person_id INTEGER, queue TEXT, post_id TEXT, post_text TEXT, post_url TEXT, avatar_url TEXT);
  CREATE TABLE people_history (id INTEGER PRIMARY KEY, person_id INTEGER, action TEXT, text TEXT, at TEXT);
  CREATE TABLE interactions (id INTEGER PRIMARY KEY, person_id INTEGER, conversation_id INTEGER, kind TEXT, body TEXT, created_at TEXT);
  CREATE TABLE cadence_exchanges (id INTEGER PRIMARY KEY, person_id INTEGER, exchange_date TEXT, side TEXT, kind TEXT, link TEXT, note TEXT);
  CREATE TABLE cadence (person_id INTEGER, status TEXT, dm_sent_on TEXT, followup_sent_on TEXT, dm_replied_on TEXT, sell_sent_on TEXT, last_reply_at TEXT, follow_up_on TEXT, feed_dm TEXT);
  CREATE TABLE tap_events (event_id TEXT PRIMARY KEY, person_id INTEGER, action TEXT, created_at TEXT, undoes_event_id TEXT NOT NULL DEFAULT '');
  CREATE TABLE taste_signals (id INTEGER PRIMARY KEY, signal TEXT, handle TEXT, author_id TEXT, reason TEXT, blocked INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE network_actions (id INTEGER PRIMARY KEY, username TEXT, user_id TEXT, day TEXT, action TEXT, created_at TEXT);
  CREATE TABLE content_journal (id INTEGER PRIMARY KEY, day TEXT, body TEXT, created_at TEXT);
  CREATE TABLE daily_logs (day TEXT, transcript TEXT, created_at TEXT);
  CREATE TABLE content_posts (id TEXT, text TEXT, created_at TEXT, removed INTEGER);
  CREATE TABLE voice_edits (id INTEGER PRIMARY KEY, kind TEXT, draft TEXT, final_text TEXT);
  CREATE TABLE article_projects (id INTEGER PRIMARY KEY, title TEXT);
`;

const SAMPLE_ROWS = `
  INSERT INTO direction VALUES (1, 'Vaibhav', 'systems thinking\nnewsletter growth');
  INSERT INTO profile VALUES (1, 'Founders building in public', 'AI tools, newsletter growth', 'Plain openers.', 'First post.\n\nSecond post.');
  INSERT INTO people VALUES (1, 'Mick de Boer', '@MickDeBoer', '', 'Asked about systems', 'Builder', '1021079555958767618', '2026-11-10T10:00:00Z');
  INSERT INTO people VALUES (2, 'Me', '@VaibhavCreates', '', '', '', '', '2026-11-10T10:00:00Z');
  INSERT INTO people VALUES (3, 'Anisha', '', 'https://x.com/anishamwrites', '', '', '', '2026-11-11T10:00:00Z');
  INSERT INTO people_flow VALUES (3, 'to_reply', '2120148176829325532', 'Writing every day is a system.', 'https://x.com/anishamwrites/status/2120148176829325532', 'https://pbs.twimg.com/a.jpg');
  INSERT INTO cadence_exchanges VALUES (1, 1, '2026-11-10T19:14:00+05:30', 'them', 'conversation', 'https://x.com/MickDeBoer/status/1', 'Asked how to think in systems');
  INSERT INTO cadence_exchanges VALUES (2, 1, '2026-11-10T19:22:00+05:30', 'vb', 'conversation', 'https://x.com/VaibhavCreates/status/2', 'Big goal, smaller goals, solve each.');
  INSERT INTO cadence_exchanges VALUES (3, 1, '2026-11-08/2026-11-10', 'vb', 'public_touch', '', '');
  INSERT INTO cadence_exchanges VALUES (4, 1, '2026-11-09', 'them', 'conversation', '', '');
  INSERT INTO cadence_exchanges VALUES (5, 1, '2026-11-11T10:00:00+05:30', 'vb', 'reply_by_vb', '', '');
  INSERT INTO cadence_exchanges VALUES (6, 1, '2026-11-11T18:00:00+05:30', 'vb', 'reply_by_vb', '', '');
  INSERT INTO people_history VALUES (1, 1, 'i_replied', 'Big goal, smaller goals, solve each.', '2026-11-10T19:22:00+05:30');
  INSERT INTO people_history VALUES (2, 1, 'vb_dm', '', '2026-11-12T09:00:00+05:30');
  INSERT INTO people_history VALUES (3, 1, 'skip', '', '2026-11-12T09:00:00+05:30');
  INSERT INTO cadence VALUES (1, 'in_conversation', '2026-11-12', '', '2026-11-13', '', '', '', '');
  INSERT INTO cadence VALUES (3, 'opt_out', '', '', '', '', '2026-11-14T10:00:00Z', '', '');
  INSERT INTO content_journal VALUES (1, '2026-11-20', 'Shipped the queue today.', '2026-11-20T08:00:00Z');
  INSERT INTO daily_logs VALUES ('2026-11-21', 'Talked to three founders.', '2026-11-21T08:00:00Z');
  INSERT INTO daily_logs VALUES ('2026-11-22', '', '2026-11-22T08:00:00Z');
  INSERT INTO content_posts VALUES ('2120000000000000001', 'Systems beat goals.', '2026-11-18T06:00:00Z', 0);
  INSERT INTO content_posts VALUES ('2120000000000000002', 'Deleted post.', '2026-11-18T07:00:00Z', 1);
  INSERT INTO voice_edits VALUES (1, 'reply', 'draft', 'What I sent instead.');
  INSERT INTO voice_edits VALUES (2, 'article', 'draft', 'A long article.');
  INSERT INTO article_projects VALUES (1, 'Systems thinking for founders');
`;

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "acc-import-"));
}

function oldDatabase(extraSql = ""): string {
  const file = path.join(tempDir(), "acc.sqlite");
  const old = new DatabaseSync(file);
  old.exec(OLD_SCHEMA);
  old.exec(SAMPLE_ROWS);
  if (extraSql) old.exec(extraSql);
  old.close();
  return file;
}

function newDatabase() {
  const db = openDatabase(":memory:");
  store.saveProfile({ handle: "vaibhavcreates", onboarded: true }, db);
  return db;
}

function personByHandle(db: ReturnType<typeof newDatabase>, handle: string) {
  return store.listPeople(undefined, db).find((person) => person.handle.toLowerCase() === handle.toLowerCase());
}

function hash(file: string): string {
  return fs.existsSync(file) ? crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex") : "absent";
}

// ---- dates and history ----

test("toIso reads every date shape the old app wrote", () => {
  assert.equal(toIso("2026-11-10T19:22:00+05:30"), "2026-11-10T13:52:00.000Z");
  assert.equal(toIso("2026-11-08/2026-11-10T00:00:00Z"), "2026-11-10T00:00:00.000Z");
  assert.match(toIso("2026-11-12") ?? "", /^2026-11-12T/);
  assert.equal(toIso(""), null);
  assert.equal(toIso("not a date"), null);
});

test("people come across with their history, skipping the owner", () => {
  const db = newDatabase();
  const summary = importOldApp(oldDatabase(), tempDir(), db);

  const people = store.listPeople(undefined, db);
  assert.deepEqual(people.map((person) => person.handle).sort(), ["MickDeBoer", "anishamwrites"]);
  assert.equal(summary.people, 2);

  const mick = personByHandle(db, "MickDeBoer")!;
  assert.equal(mick.xUserId, "1021079555958767618");
  assert.equal(mick.note, "Asked about systems\n\nBuilder");
  const kinds = mick.events.map((event) => event.kind);
  assert.deepEqual(kinds, ["added", "they_replied", "i_replied", "they_replied", "i_replied", "i_replied", "i_replied", "dm_sent", "they_dmed"]);
  assert.equal(mick.events[0].at, mick.events[1].at, "added is backdated to the first kept exchange");
  assert.equal(mick.state.stage, "in_dms");
});

test("distinct interactions in the same minute are all kept; only true copies merge", () => {
  const minute = "2026-11-15T10:00:00+05:30";
  const db = newDatabase();
  importOldApp(
    oldDatabase(`
      INSERT INTO people VALUES (7, 'Sam', '@sam', '', '', '', '', '2026-11-15');
      INSERT INTO cadence_exchanges VALUES (70, 7, '${minute}', 'vb', 'reply_by_vb', '', 'First reply');
      INSERT INTO cadence_exchanges VALUES (71, 7, '${minute}', 'vb', 'reply_by_vb', '', 'Second reply, same minute');
      INSERT INTO people_history VALUES (70, 7, 'i_replied', 'A third reply logged elsewhere', '${minute}');
      INSERT INTO people_history VALUES (71, 7, 'i_replied', 'First reply', '${minute}');
      INSERT INTO interactions VALUES (70, 7, NULL, 'reply', '', '${minute}');
      INSERT INTO cadence_exchanges VALUES (72, 7, '${minute}', 'them', 'they_replied_to_vb', '', 'Thanks!');
      INSERT INTO cadence_exchanges VALUES (73, 7, '${minute}', 'them', 'they_replied_to_vb', '', 'One more thing');
    `),
    tempDir(),
    db,
  );

  const sam = personByHandle(db, "sam")!;
  const replies = sam.events.filter((event) => event.kind === "i_replied").map((event) => event.text).sort();
  assert.deepEqual(replies, ["A third reply logged elsewhere", "First reply", "Second reply, same minute"]);
  const theirs = sam.events.filter((event) => event.kind === "they_replied").map((event) => event.text).sort();
  assert.deepEqual(theirs, ["One more thing", "Thanks!"]);
});

test("a DM in the feed wording counts as a DM", () => {
  const db = newDatabase();
  importOldApp(
    oldDatabase(`
      INSERT INTO people VALUES (9, 'Dee', '@dee', '', '', '', '', '2026-11-01');
      INSERT INTO cadence_exchanges VALUES (50, 9, '2026-11-02T10:00:00Z', 'vb', 'dm_by_vb', '', 'Hey Dee');
    `),
    tempDir(),
    db,
  );
  assert.deepEqual(personByHandle(db, "dee")!.events.map((event) => event.kind), ["added", "dm_sent"]);
});

// ---- blocks and opt-outs ----

test("every kind of opt-out and block in the old app becomes a permanent block", () => {
  const db = newDatabase();
  const summary = importOldApp(
    oldDatabase(`
      INSERT INTO people VALUES (20, 'Tap Out', '@tapout', '', '', '', '200', '2026-11-01');
      INSERT INTO tap_events VALUES ('t1', 20, 'opt_out', '2026-11-03T10:00:00Z', '');
      INSERT INTO people VALUES (21, 'Changed Mind', '@changedmind', '', '', '', '', '2026-11-01');
      INSERT INTO tap_events VALUES ('t2', 21, 'opt_out', '2026-11-03T10:00:00Z', '');
      INSERT INTO tap_events VALUES ('t3', 21, 'undo', '2026-11-03T10:05:00Z', 't2');
      INSERT INTO people VALUES (22, 'Feed Out', '@feedout', '', '', '', '', '2026-11-01');
      INSERT INTO cadence VALUES (22, 'active', '', '', '', '', '', '', '{"cadence_status":"opt_out"}');
      INSERT INTO people VALUES (23, 'Careful', '@careful', '', '', '', '', '2026-11-01');
      INSERT INTO cadence VALUES (23, 'active', '', '', '', '', '', '', '{"do_not_engage":true}');
      INSERT INTO taste_signals VALUES (1, 'skip', '@spammer', '999', 'Too salesy', 1);
      INSERT INTO taste_signals VALUES (2, 'skip', 'nevershow', '', 'Never show this person', 0);
      INSERT INTO taste_signals VALUES (3, 'skip', 'justskipped', '', 'Off topic', 0);
      INSERT INTO taste_signals VALUES (4, 'skip', 'VaibhavCreates', '', 'Never show this person', 0);
      INSERT INTO network_actions VALUES (1, 'notafit', '555', '2026-11-05', 'n5_not_fit', '2026-11-05');
      INSERT INTO network_actions VALUES (2, 'engaged', '556', '2026-11-05', 'n5_engaged', '2026-11-05');
    `),
    tempDir(),
    db,
  );

  const blocks = store.listBlocked(db);
  const reasons = Object.fromEntries(blocks.map((block) => [block.handle || block.xUserId, block.reason]));
  assert.deepEqual(reasons, {
    anishamwrites: "Opted out",
    tapout: "Opted out",
    feedout: "Opted out",
    careful: "Do not engage",
    spammer: "Never show this person",
    nevershow: "Never show this person",
    notafit: "Not a fit",
  });
  assert.equal(summary.blocked, 7);
  assert.ok(blocks.every((block) => block.source === "original ACC"));
  assert.equal(store.isBlocked({ xUserId: "999" }, db), true, "blocked by X id even under a new handle");
  assert.equal(store.isBlocked({ handle: "changedmind" }, db), false, "an undone opt-out is not a block");
  assert.equal(store.isBlocked({ handle: "justskipped" }, db), false, "a plain skip is not a block");
  assert.equal(store.isBlocked({ handle: "vaibhavcreates" }, db), false, "the owner is never blocked");
});

test("a blocked person never comes due, and Undo cannot lift it", () => {
  const db = newDatabase();
  importOldApp(
    oldDatabase(`
      INSERT INTO people VALUES (23, 'Careful', '@careful', '', '', '', '', '2026-11-01');
      INSERT INTO cadence_exchanges VALUES (80, 23, '2026-11-02T10:00:00Z', 'them', 'they_replied_to_vb', '', 'Hi');
      INSERT INTO cadence VALUES (23, 'active', '', '', '', '', '', '', '{"do_not_engage":true}');
      INSERT INTO people_flow VALUES (23, 'to_reply', '2121000000000000000', 'A post', 'https://x.com/careful/status/2121000000000000000', '');
    `),
    tempDir(),
    db,
  );

  for (const handle of ["careful", "anishamwrites"]) {
    const before = personByHandle(db, handle)!;
    assert.equal(before.state.stage, "opted_out", handle);
    assert.equal(before.state.next, "none", handle);
    store.undoLastEvent(before.id, db);
    const after = personByHandle(db, handle)!;
    assert.equal(after.state.stage, "opted_out", `${handle} after undo`);
    assert.equal(after.state.next, "none", `${handle} after undo`);
  }
});

// ---- writing, profile, voice ----

test("an open post and avatar carry over", () => {
  const db = newDatabase();
  const summary = importOldApp(oldDatabase(), tempDir(), db);
  const anisha = personByHandle(db, "anishamwrites")!;
  assert.equal(anisha.avatarUrl, "https://pbs.twimg.com/a.jpg");
  assert.equal(anisha.openTarget?.tweetId, "2120148176829325532");
  assert.equal(summary.openPosts, 1);
});

test("journal, posts, voice and empty profile fields come across; articles do not", () => {
  const db = newDatabase();
  const summary = importOldApp(oldDatabase(), tempDir(), db);

  assert.deepEqual(store.listJournal(undefined, db).map((entry) => entry.text).sort(), [
    "Shipped the queue today.",
    "Talked to three founders.",
  ]);
  const posted = store.listMyPosts("posted", db);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].postedUrl, "https://x.com/vaibhavcreates/status/2120000000000000001");
  assert.equal(posted[0].postedAt, "2026-11-18T06:00:00.000Z");

  const samples = store.listVoiceSamples(undefined, db).map((sample) => sample.text);
  for (const expected of ["First post.", "Second post.", "What I sent instead.", "Systems beat goals.", "Big goal, smaller goals, solve each."]) {
    assert.ok(samples.includes(expected), expected);
  }
  assert.ok(!samples.includes("A long article."));
  const everything = JSON.stringify(store.exportAll(db));
  assert.ok(!everything.includes("Systems thinking for founders"), "article projects are not copied");

  const profile = store.getProfile(db);
  assert.equal(profile.name, "Vaibhav");
  assert.equal(profile.handle, "vaibhavcreates", "filled fields are never overwritten");
  assert.deepEqual(profile.topics, ["systems thinking", "newsletter growth", "AI tools"]);
  assert.deepEqual(summary.profileFields.sort(), ["name", "offer", "topics", "voiceNotes"]);
});

test("running it twice adds nothing", () => {
  const db = newDatabase();
  const file = oldDatabase(`
    INSERT INTO tap_events VALUES ('t1', 1, 'opt_out', '2026-11-20T10:00:00Z', '');
  `);
  importOldApp(file, tempDir(), db);
  const { backup, ...second } = importOldApp(file, tempDir(), db);

  assert.ok(fs.existsSync(backup));
  assert.deepEqual(second, { people: 0, events: 0, openPosts: 0, journal: 0, posts: 0, voiceSamples: 0, blocked: 0, profileFields: [] });
  assert.equal(store.listAllEvents(db).filter((event) => event.kind === "opted_out").length, 2, "one per opted-out person");
});

test("a database missing newer tables still imports what it has", () => {
  const file = path.join(tempDir(), "acc.sqlite");
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT, handle TEXT, profile_url TEXT, notes TEXT, about TEXT, x_user_id TEXT, created_at TEXT)");
  old.exec("INSERT INTO people VALUES (1, 'Sam', '@sam', '', '', '', '', '2026-11-01')");
  old.close();
  assert.equal(importOldApp(file, tempDir(), newDatabase()).people, 1);
});

// ---- safety ----

test("this database is backed up in full before anything is written", () => {
  const dir = tempDir();
  const target = path.join(dir, "acc.sqlite");
  const db = openDatabase(target);
  store.saveProfile({ handle: "vaibhavcreates", onboarded: true }, db);
  store.upsertPerson({ handle: "already_here" }, db);

  const summary = importOldApp(oldDatabase(), path.join(dir, "backups"), db);
  db.close();

  assert.equal(path.dirname(summary.backup), path.join(dir, "backups"));
  const backup = openDatabase(summary.backup);
  const handles = store.listPeople(undefined, backup).map((person) => person.handle);
  backup.close();
  assert.deepEqual(handles, ["already_here"], "the backup is the state before the import");
});

test("if the import fails partway, nothing is written and the backup remains", () => {
  const db = newDatabase();
  db.exec("CREATE TRIGGER fail_journal BEFORE INSERT ON journal BEGIN SELECT RAISE(ABORT, 'disk full'); END;");
  const dir = tempDir();

  assert.throws(() => importOldApp(oldDatabase(), dir, db), /disk full/);
  assert.equal(store.listPeople(undefined, db).length, 0);
  assert.equal(store.listBlocked(db).length, 0);
  assert.equal(fs.readdirSync(dir).length, 1, "the backup was taken first");
});

test("the old database is never written, even while the old app has it open", () => {
  const file = oldDatabase();
  const writer = new DatabaseSync(file);
  writer.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
  writer.exec("INSERT INTO people VALUES (30, 'Late', '@late_addition', '', '', '', '', '2026-11-25')");
  const before = { main: hash(file), wal: hash(`${file}-wal`) };

  const db = newDatabase();
  importOldApp(file, tempDir(), db);

  assert.ok(personByHandle(db, "late_addition"), "rows still in the old app's WAL are read");
  assert.deepEqual({ main: hash(file), wal: hash(`${file}-wal`) }, before);
  writer.close();
});

test("it refuses to import a database into itself, or a file that does not exist", () => {
  const dir = tempDir();
  const target = path.join(dir, "acc.sqlite");
  const db = openDatabase(target);
  assert.throws(() => importOldApp(target, path.join(dir, "backups"), db), /same file/);
  assert.throws(() => importOldApp(path.join(dir, "missing.sqlite"), path.join(dir, "backups"), db), /No old ACC database/);
  db.close();
  assert.equal(fs.existsSync(path.join(dir, "backups")), false, "nothing was backed up or written");
});
