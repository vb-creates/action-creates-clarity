import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { openDatabase, type DB } from "@/lib/db";
import * as discover from "@/lib/discover";
import * as store from "@/lib/store";
import { buildToday } from "@/lib/today";
import { setXSearchForTests, type FoundPost } from "@/lib/xsearch";

const TODAY = "2026-12-01";
const realFetch = globalThis.fetch;

function memory(): DB {
  const db = openDatabase(":memory:");
  store.saveProfile({ handle: "me", topics: ["SaaS pricing"] }, db);
  return db;
}

function block(db: DB, account: { handle?: string; xUserId?: string }): boolean {
  return store.blockAccount({ ...account, reason: "Opted out", source: "original ACC" }, db);
}

function found(tweetId: string, handle: string, xUserId: string): FoundPost {
  return {
    tweetId,
    url: `https://x.com/${handle}/status/${tweetId}`,
    text: "How we changed our SaaS pricing page and doubled trials",
    handle,
    name: handle.toUpperCase(),
    xUserId,
    avatarUrl: "",
    followers: 4200,
    likes: 40,
    replies: 12,
    reposts: 3,
    postedAt: new Date().toISOString(),
  };
}

/** Answers the syndication lookup for known ids; everything else fails. */
function stubPosts(posts: Record<string, string>): void {
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const id = url.searchParams.get("id") ?? "";
    const handle = posts[id];
    if (!url.hostname.includes("syndication") || !handle) return new Response("{}", { status: 404 });
    return new Response(
      JSON.stringify({ id_str: id, text: `Post ${id}`, user: { screen_name: handle, name: handle, id_str: `id-${handle}` } }),
      { status: 200 },
    );
  };
}

/** Scans once with these posts and returns the stored new candidates. */
async function scanPosts(db: DB, posts: FoundPost[]) {
  setXSearchForTests(async () => posts);
  const result = await discover.scan(db);
  return { result, candidates: discover.listCandidates("new", db) };
}

afterEach(() => {
  setXSearchForTests(null);
  globalThis.fetch = realFetch;
});

// ---- the list ----

test("blockAccount keeps one block per handle, ignoring case and @", () => {
  const db = memory();
  assert.equal(block(db, { handle: "@Ada" }), true);
  assert.equal(block(db, { handle: "ada" }), false);
  assert.equal(block(db, { handle: "ADA" }), false);
  assert.equal(block(db, {}), false, "nothing to match on");

  const blocks = store.listBlocked(db);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].handle, "ada");
  assert.equal(blocks[0].reason, "Opted out");
  assert.equal(blocks[0].source, "original ACC");
  assert.equal(store.isBlocked({ handle: "@ADA" }, db), true);
});

test("blockAccount keeps one block per X id, whatever the handle", () => {
  const db = memory();
  assert.equal(block(db, { xUserId: "42" }), true);
  assert.equal(block(db, { handle: "renamed", xUserId: "42" }), false);

  const blocks = store.listBlocked(db);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].handle, "");
  assert.equal(store.isBlocked({ handle: "anyone", xUserId: "42" }, db), true);
  assert.equal(store.isBlocked({ handle: "anyone", xUserId: "43" }, db), false);
});

// ---- people ----

test("a blocked person stays opted out with no next step, even after Undo and with an open post", () => {
  const db = memory();
  const { id } = store.upsertPerson({ handle: "ada" }, db);
  store.addTarget(id, { url: "https://x.com/ada/status/1", tweetId: "1", text: "A post" }, db);
  store.addEvent(id, "they_replied", {}, db);
  block(db, { handle: "Ada" });

  const blocked = store.getPerson(id, TODAY, db)!;
  assert.notEqual(blocked.openTarget, null);
  assert.equal(blocked.state.stage, "opted_out");
  assert.equal(blocked.state.next, "none");
  assert.equal(blocked.state.due, null);
  assert.match(blocked.state.reason, /Blocked \(Opted out\)/);

  assert.notEqual(store.undoLastEvent(id, db), null);
  const afterUndo = store.getPerson(id, TODAY, db)!;
  assert.equal(afterUndo.state.stage, "opted_out");
  assert.equal(afterUndo.state.next, "none");

  const [listed] = store.listPeople(TODAY, db);
  assert.equal(listed.state.stage, "opted_out");
  assert.equal(listed.state.next, "none");
});

test("buildToday never lists a blocked person", () => {
  const db = memory();
  for (const handle of ["ada", "bob"]) {
    const { id } = store.upsertPerson({ handle }, db);
    store.addTarget(id, { url: `https://x.com/${handle}/status/1`, tweetId: "1", text: "A post" }, db);
  }
  assert.deepEqual(
    buildToday(TODAY, db).replyItems.map((person) => person.handle).sort(),
    ["ada", "bob"],
    "both are due before the block",
  );

  block(db, { handle: "ada" });
  const plan = buildToday(TODAY, db);
  const listed = [...plan.hot, ...plan.replyItems, ...plan.dmItems].map((person) => person.handle);
  assert.deepEqual(listed, ["bob"]);
});

// ---- discover ----

test("scan skips an author blocked by handle or by X id", async () => {
  const db = memory();
  block(db, { handle: "ada" });
  block(db, { xUserId: "99" });

  const { result, candidates } = await scanPosts(db, [
    found("1", "ada", "42"),
    found("2", "renamed", "99"),
    found("3", "bob", "7"),
  ]);
  assert.deepEqual(result, { added: 1, seen: 3, skipped: 2 });
  assert.deepEqual(candidates.map((candidate) => candidate.handle), ["bob"]);
});

test("importLinks reports a blocked author's link in blocked and does not add it", async () => {
  const db = memory();
  block(db, { handle: "ann" });
  stubPosts({ "1111": "ann", "2222": "bob" });

  const result = await discover.importLinks("https://x.com/ann/status/1111 https://x.com/bob/status/2222", db);
  assert.deepEqual(result, { added: 1, failed: [], blocked: ["https://x.com/ann/status/1111"] });
  assert.deepEqual(discover.listCandidates("new", db).map((candidate) => candidate.handle), ["bob"]);
});

test("a stored candidate is hidden once its author is blocked", async () => {
  const db = memory();
  const { candidates } = await scanPosts(db, [found("1", "ada", "42"), found("2", "bob", "7")]);
  assert.equal(candidates.length, 2);

  block(db, { xUserId: "42" });
  assert.deepEqual(discover.listCandidates("new", db).map((candidate) => candidate.handle), ["bob"]);
  assert.equal(discover.countCandidates("new", db), 1);
});

test("acceptCandidate returns null for a blocked author, dismisses the post and adds no one", async () => {
  const db = memory();
  const { candidates } = await scanPosts(db, [found("1", "ada", "42")]);
  const [candidate] = candidates;

  block(db, { handle: "ada" });
  assert.equal(await discover.acceptCandidate(candidate.id, db), null);
  assert.equal(discover.getCandidate(candidate.id, db)?.status, "dismissed");
  assert.deepEqual(store.listPeople(TODAY, db), []);
});
