import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { addDays, localDay } from "../lib/dates";
import { getDb, openDatabase, type DB } from "../lib/db";
import * as store from "../lib/store";
import { DEFAULT_PROFILE } from "../lib/types";

// The real day: new people get an `added` event stamped now, and the order of events matters here.
const TODAY = localDay();

function memory(): DB {
  return openDatabase(":memory:");
}

/** Noon local time, so the local day is the same in every time zone. */
function noon(day: string): string {
  return new Date(`${day}T12:00:00`).toISOString();
}

function daysAgo(n: number): { at: string } {
  return { at: noon(addDays(TODAY, -n)) };
}

function post(tweetId: string) {
  return { url: `https://x.com/ada/status/${tweetId}`, tweetId, text: `Post ${tweetId}` };
}

test("getDb opens the file from ACC_DB_PATH once, creating its folder", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "acc-test-"));
  const before = process.env.ACC_DB_PATH;
  process.env.ACC_DB_PATH = path.join(folder, "nested", "acc.sqlite");
  try {
    const db = getDb();
    assert.equal(getDb(), db);
    store.saveProfile({ name: "Ada" });
    assert.equal(store.getProfile().name, "Ada");
    db.close();
  } finally {
    if (before === undefined) delete process.env.ACC_DB_PATH;
    else process.env.ACC_DB_PATH = before;
    rmSync(folder, { recursive: true, force: true });
  }
});

test("profile: defaults when unset, patches merge and persist", () => {
  const db = memory();
  assert.deepEqual(store.getProfile(db), DEFAULT_PROFILE);

  const saved = store.saveProfile({ name: "Ada", topics: ["compilers"], minutes: 20 }, db);
  assert.equal(saved.name, "Ada");
  assert.equal(saved.goalKind, "audience");

  store.saveProfile({ onboarded: true }, db);
  assert.deepEqual(store.getProfile(db), {
    ...DEFAULT_PROFILE,
    name: "Ada",
    topics: ["compilers"],
    minutes: 20,
    onboarded: true,
  });
});

test("profile: the defaults are never shared with callers", () => {
  const db = memory();
  store.getProfile(db).topics.push("leak");
  assert.deepEqual(store.getProfile(db).topics, []);
});

test("voice samples: trimmed, no empties, no duplicates, newest first", () => {
  const db = memory();
  store.addVoiceSample("  first  ", "onboarding", db);
  store.addVoiceSample("   ", "onboarding", db);
  store.addVoiceSample("first", "sent_reply", db);
  store.addVoiceSample("second", "sent_dm", db);

  const samples = store.listVoiceSamples(undefined, db);
  assert.deepEqual(samples.map((sample) => sample.text), ["second", "first"]);
  assert.equal(samples[1].source, "onboarding");
  assert.equal(store.listVoiceSamples(1, db).length, 1);

  store.deleteVoiceSample(samples[0].id, db);
  assert.deepEqual(store.listVoiceSamples(undefined, db).map((sample) => sample.text), ["first"]);
});

test("upsertPerson: a new person gets an added event", () => {
  const db = memory();
  const person = store.upsertPerson({ handle: " @Ada ", name: "Ada L" }, db);
  assert.equal(person.handle, "Ada");
  assert.equal(person.name, "Ada L");
  assert.equal(person.xUserId, "");
  assert.deepEqual(store.listEvents(person.id, db).map((event) => event.kind), ["added"]);
});

test("upsertPerson: matches without case or @, fills empty fields, never overwrites", () => {
  const db = memory();
  const first = store.upsertPerson({ handle: "Ada", name: "Ada L", note: "met at a meetup" }, db);
  const second = store.upsertPerson(
    { handle: "@ADA", name: "Someone Else", xUserId: "42", avatarUrl: "https://img/a.png", note: "new note" },
    db,
  );

  assert.equal(second.id, first.id);
  assert.equal(second.handle, "Ada");
  assert.equal(second.name, "Ada L");
  assert.equal(second.note, "met at a meetup");
  assert.equal(second.xUserId, "42");
  assert.equal(second.avatarUrl, "https://img/a.png");

  const stored = store.getPerson(first.id, TODAY, db);
  assert.equal(stored?.name, "Ada L");
  assert.equal(stored?.xUserId, "42");
  assert.equal(store.listPeople(TODAY, db).length, 1);
  assert.equal(store.listEvents(first.id, db).length, 1);
});

test("upsertPerson: an empty handle is refused", () => {
  assert.throws(() => store.upsertPerson({ handle: " @ " }, memory()), /handle/);
});

test("getPerson: state comes from the events and the open target", () => {
  const db = memory();
  const person = store.upsertPerson({ handle: "ada" }, db);
  assert.equal(store.getPerson(999, TODAY, db), null);

  const fresh = store.getPerson(person.id, TODAY, db);
  assert.equal(fresh?.state.next, "find_post");
  assert.equal(fresh?.openTarget, null);

  store.addTarget(person.id, post("1"), db);
  const newest = store.addTarget(person.id, post("2"), db);
  const withTarget = store.getPerson(person.id, TODAY, db);
  assert.equal(withTarget?.state.next, "reply");
  assert.equal(withTarget?.openTarget?.id, newest.id);

  store.addEvent(person.id, "i_replied", daysAgo(1), db);
  const engaging = store.getPerson(person.id, TODAY, db);
  assert.equal(engaging?.state.stage, "engaging");
  assert.equal(engaging?.state.due, addDays(TODAY, 2));
  assert.deepEqual(engaging?.events.map((event) => event.kind), ["i_replied", "added"]);
});

test("listPeople: newest activity first, each with their own open target", () => {
  const db = memory();
  const ada = store.upsertPerson({ handle: "ada" }, db);
  const bob = store.upsertPerson({ handle: "bob" }, db);
  const cy = store.upsertPerson({ handle: "cy" }, db);
  const future = (minutes: number) => ({ at: new Date(Date.now() + minutes * 60_000).toISOString() });
  store.addEvent(bob.id, "i_replied", future(1), db);
  store.addEvent(ada.id, "i_replied", future(2), db);
  store.addEvent(cy.id, "note", future(3), db);
  const target = store.addTarget(bob.id, post("7"), db);

  const people = store.listPeople(TODAY, db);
  assert.deepEqual(people.map((person) => person.handle), ["ada", "bob", "cy"]);
  assert.equal(people[1].openTarget?.id, target.id);
  assert.equal(people[0].openTarget, null);
  assert.equal(people[1].events.length, 2);
});

test("notes and deleting a person", () => {
  const db = memory();
  const person = store.upsertPerson({ handle: "ada" }, db);
  const target = store.addTarget(person.id, post("1"), db);
  store.updatePersonNote(person.id, "  writes about compilers ", db);
  assert.equal(store.getPerson(person.id, TODAY, db)?.note, "writes about compilers");

  store.deletePerson(person.id, db);
  assert.equal(store.getPerson(person.id, TODAY, db), null);
  assert.equal(store.getTarget(target.id, db), null);
  assert.deepEqual(store.listAllEvents(db), []);
});

test("targets: the same tweet for the same person is saved once", () => {
  const db = memory();
  const ada = store.upsertPerson({ handle: "ada" }, db);
  const bob = store.upsertPerson({ handle: "bob" }, db);
  const first = store.addTarget(ada.id, post("1"), db);
  assert.deepEqual(
    { status: first.status, draft: first.draft, aiDrafts: first.aiDrafts, personId: first.personId },
    { status: "open", draft: "", aiDrafts: [], personId: ada.id },
  );

  store.saveTargetDraft(first.id, "my reply", db);
  const again = store.addTarget(ada.id, { ...post("1"), text: "changed" }, db);
  assert.equal(again.id, first.id);
  assert.equal(again.draft, "my reply");
  assert.equal(again.text, "Post 1");
  assert.notEqual(store.addTarget(bob.id, post("1"), db).id, first.id);
});

test("targets: AI drafts fill an empty draft but never replace the user's text", () => {
  const db = memory();
  const person = store.upsertPerson({ handle: "ada" }, db);
  const empty = store.addTarget(person.id, post("1"), db);
  const edited = store.addTarget(person.id, post("2"), db);
  store.saveTargetDraft(edited.id, "my own words", db);

  store.saveTargetAiDrafts(empty.id, ["one", "two"], db);
  store.saveTargetAiDrafts(edited.id, ["one", "two"], db);
  assert.equal(store.getTarget(empty.id, db)?.draft, "one");
  assert.deepEqual(store.getTarget(empty.id, db)?.aiDrafts, ["one", "two"]);
  assert.equal(store.getTarget(edited.id, db)?.draft, "my own words");
  assert.deepEqual(store.getTarget(edited.id, db)?.aiDrafts, ["one", "two"]);

  store.setTargetStatus(empty.id, "skipped", db);
  assert.equal(store.getTarget(empty.id, db)?.status, "skipped");
  assert.equal(store.getTarget(999, db), null);
});

test("events: fields are kept and lists run oldest first", () => {
  const db = memory();
  const ada = store.upsertPerson({ handle: "ada" }, db);
  const bob = store.upsertPerson({ handle: "bob" }, db);
  const reply = store.addEvent(
    ada.id,
    "i_replied",
    { text: "sent", draftText: "draft", url: "https://x.com/1", ...daysAgo(2) },
    db,
  );
  store.addEvent(bob.id, "they_replied", daysAgo(5), db);
  store.addEvent(ada.id, "they_replied", daysAgo(1), db);

  assert.deepEqual(reply, {
    id: reply.id,
    personId: ada.id,
    kind: "i_replied",
    text: "sent",
    draftText: "draft",
    url: "https://x.com/1",
    at: noon(addDays(TODAY, -2)),
  });
  assert.deepEqual(store.listEvents(ada.id, db).map((event) => event.kind), ["i_replied", "they_replied", "added"]);
  assert.deepEqual(store.listAllEvents(db).slice(0, 3).map((event) => event.personId), [bob.id, ada.id, ada.id]);

  const stamped = store.addEvent(bob.id, "note", { text: "remember this" }, db);
  assert.ok(Math.abs(Date.now() - Date.parse(stamped.at)) < 5_000);
});

test("undo: removes the newest step, skipping notes and the added event", () => {
  const db = memory();
  const person = store.upsertPerson({ handle: "ada" }, db);
  store.addEvent(person.id, "they_replied", daysAgo(3), db);
  store.addEvent(person.id, "dm_sent", daysAgo(2), db);
  store.addEvent(person.id, "note", daysAgo(1), db);

  assert.equal(store.undoLastEvent(person.id, db)?.kind, "dm_sent");
  assert.equal(store.getPerson(person.id, TODAY, db)?.state.stage, "talking");
  assert.equal(store.undoLastEvent(person.id, db)?.kind, "they_replied");
  assert.equal(store.undoLastEvent(person.id, db), null);
  assert.deepEqual(store.listEvents(person.id, db).map((event) => event.kind).sort(), ["added", "note"]);
});

test("undo: taking back a reply reopens the newest replied target only", () => {
  const db = memory();
  const person = store.upsertPerson({ handle: "ada" }, db);
  const older = store.addTarget(person.id, post("1"), db);
  const newer = store.addTarget(person.id, post("2"), db);
  const skipped = store.addTarget(person.id, post("3"), db);
  store.setTargetStatus(older.id, "replied", db);
  store.setTargetStatus(newer.id, "replied", db);
  store.setTargetStatus(skipped.id, "skipped", db);
  store.addEvent(person.id, "i_replied", daysAgo(4), db);
  store.addEvent(person.id, "i_replied", daysAgo(1), db);
  assert.equal(store.getPerson(person.id, TODAY, db)?.state.next, "find_post");

  assert.equal(store.undoLastEvent(person.id, db)?.kind, "i_replied");
  assert.equal(store.getTarget(newer.id, db)?.status, "open");
  assert.equal(store.getTarget(older.id, db)?.status, "replied");
  assert.equal(store.getTarget(skipped.id, db)?.status, "skipped");

  const view = store.getPerson(person.id, TODAY, db);
  assert.equal(view?.openTarget?.id, newer.id);
  assert.equal(view?.state.next, "reply");
  assert.equal(view?.state.publicTouches, 1);
});

test("undo: other steps leave targets alone", () => {
  const db = memory();
  const person = store.upsertPerson({ handle: "ada" }, db);
  const target = store.addTarget(person.id, post("1"), db);
  store.setTargetStatus(target.id, "replied", db);
  store.addEvent(person.id, "i_replied", daysAgo(2), db);
  store.addEvent(person.id, "they_replied", daysAgo(1), db);

  store.undoLastEvent(person.id, db);
  assert.equal(store.getTarget(target.id, db)?.status, "replied");
});

test("journal: trimmed and newest first", () => {
  const db = memory();
  const first = store.addJournal("  shipped the parser ", db);
  store.addJournal("talked to three users", db);
  assert.equal(first.text, "shipped the parser");
  assert.deepEqual(store.listJournal(undefined, db).map((entry) => entry.text), [
    "talked to three users",
    "shipped the parser",
  ]);
  assert.equal(store.listJournal(1, db).length, 1);
});

test("my posts: draft, edit, post, dismiss", () => {
  const db = memory();
  const entry = store.addJournal("shipped the parser", db);
  const draft = store.addMyPost({ draftText: "Shipped a parser today.", journalId: entry.id }, db);
  const blank = store.addMyPost({ draftText: "" }, db);
  assert.deepEqual(
    { ...draft, id: 0, createdAt: "" },
    {
      id: 0,
      journalId: entry.id,
      draftText: "Shipped a parser today.",
      text: "Shipped a parser today.",
      status: "draft",
      postedUrl: "",
      createdAt: "",
      postedAt: null,
    },
  );
  assert.equal(blank.journalId, null);

  store.updateMyPostText(draft.id, "Shipped a parser.", db);
  assert.equal(store.getMyPost(draft.id, db)?.text, "Shipped a parser.");
  assert.equal(store.getMyPost(draft.id, db)?.draftText, "Shipped a parser today.");

  store.markMyPostPosted(draft.id, { text: "Shipped a parser. Finally.", url: "https://x.com/me/status/9" }, db);
  const posted = store.getMyPost(draft.id, db);
  assert.equal(posted?.status, "posted");
  assert.equal(posted?.text, "Shipped a parser. Finally.");
  assert.equal(posted?.postedUrl, "https://x.com/me/status/9");
  assert.ok(posted?.postedAt);
  assert.deepEqual(
    store.listVoiceSamples(undefined, db).map((sample) => [sample.text, sample.source]),
    [["Shipped a parser. Finally.", "sent_post"]],
  );

  store.dismissMyPost(blank.id, db);
  assert.deepEqual(store.listMyPosts("draft", db), []);
  assert.deepEqual(store.listMyPosts("dismissed", db).map((item) => item.id), [blank.id]);
  assert.deepEqual(store.listMyPosts(undefined, db).map((item) => item.id), [blank.id, draft.id]);
  assert.equal(store.getMyPost(999, db), null);
});

test("exportAll lists every table and resetAll empties them", () => {
  const db = memory();
  store.saveProfile({ name: "Ada" }, db);
  store.addVoiceSample("hello", "onboarding", db);
  const person = store.upsertPerson({ handle: "bob" }, db);
  store.addTarget(person.id, post("1"), db);
  store.addMyPost({ draftText: "draft", journalId: store.addJournal("entry", db).id }, db);

  const tables = ["settings", "voice_samples", "people", "targets", "events", "journal", "my_posts"];
  const exported = store.exportAll(db) as Record<string, unknown[]>;
  assert.deepEqual(Object.keys(exported).sort(), [...tables, "candidates"].sort());
  for (const table of tables) assert.equal(exported[table].length, 1, table);
  assert.equal(exported.candidates.length, 0);
  assert.doesNotThrow(() => JSON.stringify(exported));

  store.resetAll(db);
  for (const rows of Object.values(store.exportAll(db) as Record<string, unknown[]>)) assert.deepEqual(rows, []);
  assert.deepEqual(store.getProfile(db), DEFAULT_PROFILE);
});
