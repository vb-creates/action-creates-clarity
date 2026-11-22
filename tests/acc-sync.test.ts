import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { OUTBOX_FILE, SYNC_REPO, TEST_PUSH_REFUSAL, appendOutbox, buildSyncEvent, listLocalEvents, pullFeed, pushOutbox, realRunner, resetAccSyncForTests, startAccSync, syncTestMode, type GitRunner } from "../lib/acc-sync";
import { listNetworking } from "../lib/networking";
import { syncPeopleJson } from "../lib/import-people";
import { bootPeopleFeed } from "../lib/sync-feed";
import { get, getSetting } from "../lib/sql";
import { tempDb } from "./helpers";

const testEnv: Record<string, string | undefined> = process.env;

test("a cadence tap builds one event with the draft that was used", () => {
  const event = buildSyncEvent({
    handle: "@heysansser",
    xUserId: "2065831130306387968",
    action: "vb_replied",
    at: "2026-11-15T11:20:00+05:30",
    draft: {
      source: "suggestion",
      text: "best and worst rows only is the bit i'll take.",
      n: 1,
      replyToTweetId: "2121820025267069034",
      intentUrl: "https://x.com/intent/post?in_reply_to=2121820025267069034&text=best",
    },
    stageBefore: "engaging",
    stageAfter: "dm",
    nextDue: "2026-11-16",
    accCommit: "abc123",
    eventId: "evt-1",
  });
  assert.equal(event.event_id, "evt-1");
  assert.equal(event.handle, "heysansser");
  assert.equal(event.action, "vb_replied");
  assert.equal(event.side, "vb");
  assert.equal(event.at, "2026-11-15T11:20:00+05:30");
  assert.equal(event.draft_used?.source, "suggestion");
  assert.equal(event.draft_used?.n, 1);
  assert.equal(event.draft_used?.reply_to_tweet_id, "2121820025267069034");
  assert.equal(event.stage_before, "engaging");
  assert.equal(event.stage_after, "dm");
  assert.equal(event.next_due, "2026-11-16");
  assert.equal(event.acc_commit, "abc123");
  assert.equal(buildSyncEvent({ handle: "ada", action: "opt_out", stageBefore: "dm", stageAfter: "opt_out", eventId: "evt-2" }).draft_used, null);
});

test("the outbox keeps one line per event id", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-outbox-"));
  const file = path.join(dir, "outbox.jsonl");
  const event = buildSyncEvent({ handle: "ada", action: "they_replied", stageBefore: "engaging", stageAfter: "dm", eventId: "same", at: "2026-11-15T11:20:00+05:30", accCommit: "abc" });
  assert.equal(appendOutbox(event, file), true);
  assert.equal(appendOutbox(event, file), false);
  assert.equal(fs.readFileSync(file, "utf8").trim().split("\n").length, 1);
});

test("a failed push rebases and retries without writing the event twice", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-push-"));
  const outbox = path.join(dir, "outbox.jsonl");
  const repo = path.join(dir, "repo");
  const event = buildSyncEvent({
    handle: "ada",
    action: "vb_replied",
    stageBefore: "engaging",
    stageAfter: "dm",
    nextDue: "2026-11-16",
    eventId: "evt-push",
    at: "2026-11-15T11:21:00+05:30",
    accCommit: "abc",
    draft: { source: "next_draft", text: "Keep the invoicing page.", n: null, replyToTweetId: "99", intentUrl: "https://x.com/intent/post?in_reply_to=99&text=Keep" },
  });
  appendOutbox(event, outbox);
  let pushes = 0;
  let rebases = 0;
  const runner: GitRunner = {
    ensure() {},
    commitEvents() {},
    push() {
      pushes += 1;
      if (pushes === 1) throw new Error("remote rejected");
    },
    pullRebase() {
      rebases += 1;
    },
  };
  const result = await pushOutbox({ outboxFile: outbox, repoDir: repo, runner, delays: [0], sleep: async () => undefined });
  assert.equal(result.error, "");
  assert.equal(result.pushed, 1);
  assert.equal(pushes, 2);
  assert.equal(rebases, 1);
  const lines = fs.readFileSync(path.join(repo, "sync", "events", "2026-11-15.jsonl"), "utf8").trim().split("\n");
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0]).event_id, "evt-push");
  assert.equal(fs.readFileSync(outbox, "utf8").trim(), "");
  const again = await pushOutbox({ outboxFile: outbox, repoDir: repo, runner, delays: [0], sleep: async () => undefined });
  assert.equal(again.pushed, 0);
});

test("pull imports the acc-sync feed and falls back to the local file", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-pull-"));
  const repo = path.join(dir, "repo");
  fs.mkdirSync(path.join(repo, "feed"), { recursive: true });
  fs.writeFileSync(path.join(repo, "feed", "reply_guy_contacts.json"), JSON.stringify({
    people: [{
      handle: "@heysansser",
      display_name: "Sansser",
      x_user_id: "2065831130306387968",
      exchanges: [{ date: "2026-11-15T09:48:10+05:30", side: "them", link: "https://x.com/heysansser/status/2121820025267069034", note: "Replied under VB's comment." }],
      next_draft: {
        kind: "public_reply",
        text: "best and worst rows only makes sense. the middle doesn't teach it much. thanks for this.",
        reply_to_url: "https://x.com/heysansser/status/2121820025267069034",
        reply_to_tweet_id: "2121820025267069034",
        drafted_at: "2026-11-15T11:06:40+05:30",
        drafted_by: "reply_guy",
      },
    }],
  }));
  const runner: GitRunner = { ensure() {}, commitEvents() {}, push() {}, pullRebase() {} };
  const db = tempDb();
  try {
    const result = await pullFeed(db, { repoDir: repo, fallback: path.join(dir, "missing.json"), runner, now: new Date("2026-11-15T11:30:00+05:30") });
    assert.equal(result.new, 1);
    assert.equal(get(db, "SELECT handle FROM people WHERE handle = 'heysansser'")?.handle, "heysansser");
    assert.match(String(get(db, "SELECT body FROM cadence_drafts WHERE person_id = (SELECT id FROM people WHERE handle = 'heysansser')")?.body), /best and worst rows only makes sense/);
    const fallback = path.join(dir, "local.json");
    fs.writeFileSync(fallback, JSON.stringify({ people: [{ handle: "@localonly", display_name: "Local", exchanges: [{ date: "2026-11-15T09:00:00+05:30", side: "vb", link: "https://x.com/localonly/status/1", note: "" }] }] }));
    fs.rmSync(path.join(repo, "feed", "reply_guy_contacts.json"));
    const local = await pullFeed(db, { repoDir: repo, fallback, runner, now: new Date("2026-11-15T11:40:00+05:30") });
    assert.equal(local.new, 1);
    assert.equal(get(db, "SELECT handle FROM people WHERE handle = 'localonly'")?.handle, "localonly");
  } finally {
    db.close();
  }
});

test("booting People still lists people when sync succeeds, throws, or fails", async () => {
  const saved = process.env.ACC_SYNC;
  const savedNode = testEnv.NODE_ENV;
  process.env.ACC_SYNC = "on";
  testEnv.NODE_ENV = "test";
  try {
    await bootCase("sync");
    await bootCase("throw");
    await bootCase("fail");
  } finally {
    if (saved === undefined) delete process.env.ACC_SYNC;
    else process.env.ACC_SYNC = saved;
    if (savedNode === undefined) delete testEnv.NODE_ENV;
    else testEnv.NODE_ENV = savedNode;
    resetAccSyncForTests();
  }
});

async function bootCase(kind: "sync" | "throw" | "fail"): Promise<void> {
  resetAccSyncForTests();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-boot-"));
  const repo = path.join(dir, "repo");
  fs.mkdirSync(path.join(repo, "feed"), { recursive: true });
  if (kind === "sync") {
    fs.writeFileSync(path.join(repo, "feed", "reply_guy_contacts.json"), JSON.stringify({
      people: [{ handle: "@bea", display_name: "Bea", exchanges: [{ date: "2026-11-15T09:00:00+05:30", side: "them", link: "https://x.com/bea/status/9", note: "Hello" }] }],
    }));
  }
  let ensures = 0;
  const runner: GitRunner = {
    ensure() {
      ensures += 1;
      if (kind === "throw") throw new TypeError("git spawn failed");
    },
    commitEvents() {},
    push() {
      if (kind === "fail") throw new Error("remote rejected");
    },
    pullRebase() {
      if (kind === "fail") throw new Error("remote rejected");
    },
  };
  const boot = { runner, repoDir: repo, fallback: path.join(dir, "missing.json") };
  const db = tempDb();
  try {
    syncPeopleJson(db, JSON.stringify({
      people: [{ handle: "@ada", display_name: "Ada", exchanges: [{ date: "2026-11-15T09:00:00+05:30", side: "vb", link: "https://x.com/ada/status/1", note: "" }] }],
    }));
    await bootPeopleFeed(db, boot);
    await startAccSync(db, boot);
    const handles = listNetworking(db).map((person) => person.handle);
    assert.ok(handles.includes("ada"), `${kind} still lists Ada`);
    if (kind === "sync") {
      assert.ok(handles.includes("bea"), "a finished pull adds Bea");
      assert.equal(ensures, 1);
    } else {
      assert.equal(handles.includes("bea"), false);
      assert.match(getSetting(db, "sync_pull_error"), kind === "throw" ? /git spawn failed/ : /remote rejected/);
    }
  } finally {
    db.close();
    resetAccSyncForTests();
  }
}

test("tests cannot write the real sync events or push to acc-sync", async () => {
  assert.equal(syncTestMode(), true);
  assert.deepEqual(listLocalEvents(), []);
  const event = buildSyncEvent({
    handle: "ada",
    action: "vb_replied",
    stageBefore: "engaging",
    stageAfter: "engaging",
    eventId: "evt-guard",
    at: "2026-11-15T19:11:20+05:30",
    accCommit: "test",
    draft: { text: "hi", replyToTweetId: "99" },
  });
  const outboxBefore = fs.existsSync(OUTBOX_FILE) ? fs.readFileSync(OUTBOX_FILE, "utf8") : "";
  const eventsDir = path.join(SYNC_REPO, "sync", "events");
  const eventsBefore = fs.existsSync(eventsDir) ? fs.readdirSync(eventsDir).sort() : [];
  assert.throws(() => appendOutbox(event), new RegExp(TEST_PUSH_REFUSAL));
  let pushed = 0;
  const stub: GitRunner = { ensure() {}, commitEvents() {}, push() { pushed += 1; }, pullRebase() {} };
  const refused = await pushOutbox({ runner: stub, delays: [0], sleep: async () => undefined });
  assert.equal(refused.pushed, 0);
  assert.equal(refused.error, TEST_PUSH_REFUSAL);
  assert.equal(pushed, 0);
  assert.throws(() => realRunner().push(), new RegExp(TEST_PUSH_REFUSAL));
  assert.equal(fs.existsSync(OUTBOX_FILE) ? fs.readFileSync(OUTBOX_FILE, "utf8") : "", outboxBefore);
  assert.deepEqual(fs.existsSync(eventsDir) ? fs.readdirSync(eventsDir).sort() : [], eventsBefore);

  const savedNode = testEnv.NODE_ENV;
  const savedVitest = process.env.VITEST;
  delete testEnv.NODE_ENV;
  process.env.VITEST = "1";
  try {
    assert.equal(syncTestMode(), true);
    assert.throws(() => realRunner().ensure(), new RegExp(TEST_PUSH_REFUSAL));
  } finally {
    if (savedNode === undefined) delete testEnv.NODE_ENV;
    else testEnv.NODE_ENV = savedNode;
    if (savedVitest === undefined) delete process.env.VITEST;
    else process.env.VITEST = savedVitest;
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acc-guard-"));
  const outbox = path.join(dir, "outbox.jsonl");
  const repo = path.join(dir, "repo");
  appendOutbox(event, outbox);
  const allowed = await pushOutbox({ outboxFile: outbox, repoDir: repo, runner: stub, delays: [0], sleep: async () => undefined });
  assert.equal(allowed.error, "");
  assert.equal(allowed.pushed, 1);
  assert.equal(pushed, 1);
  assert.equal(fs.existsSync(path.join(repo, "sync", "events", "2026-11-15.jsonl")), true);
  assert.deepEqual(fs.existsSync(eventsDir) ? fs.readdirSync(eventsDir).sort() : [], eventsBefore);
});
