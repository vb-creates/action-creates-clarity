import assert from "node:assert/strict";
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
  CREATE TABLE cadence_exchanges (id INTEGER PRIMARY KEY, person_id INTEGER, exchange_date TEXT, side TEXT, kind TEXT, link TEXT, note TEXT);
  CREATE TABLE cadence (person_id INTEGER, status TEXT, dm_sent_on TEXT, followup_sent_on TEXT, dm_replied_on TEXT, sell_sent_on TEXT, last_reply_at TEXT, follow_up_on TEXT);
  CREATE TABLE content_journal (id INTEGER PRIMARY KEY, day TEXT, body TEXT, created_at TEXT);
  CREATE TABLE daily_logs (day TEXT, transcript TEXT, created_at TEXT);
  CREATE TABLE content_posts (id TEXT, text TEXT, created_at TEXT, removed INTEGER);
  CREATE TABLE voice_edits (id INTEGER PRIMARY KEY, kind TEXT, draft TEXT, final_text TEXT);
`;

function oldDatabase(): string {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acc-old-")), "acc.sqlite");
  const old = new DatabaseSync(file);
  old.exec(OLD_SCHEMA);
  old.exec(`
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
    INSERT INTO cadence VALUES (1, 'In Conversation', '2026-11-12', '', '2026-11-13', '', '', '');
    INSERT INTO cadence VALUES (3, 'Opt-Out', '', '', '', '', '2026-11-14T10:00:00Z', '');
    INSERT INTO content_journal VALUES (1, '2026-11-20', 'Shipped the queue today.', '2026-11-20T08:00:00Z');
    INSERT INTO daily_logs VALUES ('2026-11-21', 'Talked to three founders.', '2026-11-21T08:00:00Z');
    INSERT INTO daily_logs VALUES ('2026-11-22', '', '2026-11-22T08:00:00Z');
    INSERT INTO content_posts VALUES ('2120000000000000001', 'Systems beat goals.', '2026-11-18T06:00:00Z', 0);
    INSERT INTO content_posts VALUES ('2120000000000000002', 'Deleted post.', '2026-11-18T07:00:00Z', 1);
    INSERT INTO voice_edits VALUES (1, 'reply', 'draft', 'What I sent instead.');
    INSERT INTO voice_edits VALUES (2, 'article', 'draft', 'A long article.');
  `);
  old.close();
  return file;
}

function newDatabase() {
  const db = openDatabase(":memory:");
  store.saveProfile({ handle: "vaibhavcreates", onboarded: true }, db);
  return db;
}

test("toIso reads every date shape the old app wrote", () => {
  assert.equal(toIso("2026-11-10T19:22:00+05:30"), "2026-11-10T13:52:00.000Z");
  assert.equal(toIso("2026-11-08/2026-11-10T00:00:00Z"), "2026-11-10T00:00:00.000Z");
  assert.match(toIso("2026-11-12") ?? "", /^2026-11-12T/);
  assert.equal(toIso(""), null);
  assert.equal(toIso("not a date"), null);
});

test("people come across with their history, skipping the owner", () => {
  const db = newDatabase();
  const summary = importOldApp(oldDatabase(), db);

  const people = store.listPeople(undefined, db);
  assert.deepEqual(people.map((person) => person.handle).sort(), ["MickDeBoer", "anishamwrites"]);
  assert.equal(summary.people, 2);

  const mick = people.find((person) => person.handle === "MickDeBoer")!;
  assert.equal(mick.xUserId, "1021079555958767618");
  assert.equal(mick.note, "Asked about systems\n\nBuilder");
  const kinds = mick.events.map((event) => event.kind);
  assert.deepEqual(kinds, ["added", "they_replied", "i_replied", "they_replied", "i_replied", "i_replied", "i_replied", "dm_sent", "they_dmed"]);
  assert.equal(mick.events[0].at, mick.events[1].at, "added is backdated to the first kept exchange");
  const replies = store.listAllEvents(db).filter((event) => event.personId === mick.id && event.kind === "i_replied");
  assert.equal(replies.length, 4, "same-day replies in one table all count; the copy in people_history does not");
  assert.equal(mick.state.stage, "in_dms");
});

test("an open post, opt-out and avatar carry over", () => {
  const db = newDatabase();
  const summary = importOldApp(oldDatabase(), db);
  const anisha = store.listPeople(undefined, db).find((person) => person.handle === "anishamwrites")!;

  assert.equal(anisha.avatarUrl, "https://pbs.twimg.com/a.jpg");
  assert.equal(anisha.openTarget?.tweetId, "2120148176829325532");
  assert.equal(anisha.state.stage, "opted_out");
  assert.equal(summary.openPosts, 1);
});

test("journal, posts, voice and empty profile fields come across", () => {
  const db = newDatabase();
  const summary = importOldApp(oldDatabase(), db);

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

  const profile = store.getProfile(db);
  assert.equal(profile.name, "Vaibhav");
  assert.equal(profile.handle, "vaibhavcreates", "filled fields are never overwritten");
  assert.deepEqual(profile.topics, ["systems thinking", "newsletter growth", "AI tools"]);
  assert.deepEqual(summary.profileFields.sort(), ["name", "offer", "topics", "voiceNotes"]);
});

test("running it twice adds nothing", () => {
  const db = newDatabase();
  const file = oldDatabase();
  importOldApp(file, db);
  const second = importOldApp(file, db);

  assert.deepEqual(second, { people: 0, events: 0, openPosts: 0, journal: 0, posts: 0, voiceSamples: 0, profileFields: [] });
  assert.equal(store.listAllEvents(db).filter((event) => event.kind === "i_replied").length, 4);
});

test("a DM in the feed wording counts as a DM", () => {
  const file = oldDatabase();
  const old = new DatabaseSync(file);
  old.exec("INSERT INTO people VALUES (9, 'Dee', '@dee', '', '', '', '', '2026-11-01')");
  old.exec("INSERT INTO cadence_exchanges VALUES (50, 9, '2026-11-02T10:00:00Z', 'vb', 'dm_by_vb', '', 'Hey Dee')");
  old.close();

  const db = newDatabase();
  importOldApp(file, db);
  const dee = store.listPeople(undefined, db).find((person) => person.handle === "dee")!;
  assert.deepEqual(dee.events.map((event) => event.kind), ["added", "dm_sent"]);
});

test("a database missing newer tables still imports what it has", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "acc-old-")), "acc.sqlite");
  const old = new DatabaseSync(file);
  old.exec("CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT, handle TEXT, profile_url TEXT, notes TEXT, about TEXT, x_user_id TEXT, created_at TEXT)");
  old.exec("INSERT INTO people VALUES (1, 'Sam', '@sam', '', '', '', '', '2026-11-01')");
  old.close();

  const db = newDatabase();
  assert.equal(importOldApp(file, db).people, 1);
});
