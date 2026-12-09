import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ReplyActions } from "../components/people-workspace/action-form";
import { applyPeopleCommand } from "../lib/people-workspace/actions";
import { recordSyncedDiscoverReplies } from "../lib/people-workspace/discover-replies";
import { discoverSnapshot } from "../lib/people-workspace/store";
import { ingestPeopleConversations } from "../lib/people-workspace/sync";
import { openDatabase } from "../lib/db";
import type { PoolFile } from "../lib/network5";
import { getSetting, setSetting } from "../lib/sql";
import { applyVbSync, type VbSyncFile } from "../lib/vb-sync";

const now = new Date("2026-11-30T09:00:00Z");
const post = {
  id: "111",
  url: "https://x.com/shown/status/111",
  text: "A complete cached post about a real decision.",
  created_at: "2026-11-30T07:00:00Z",
};
const pool: PoolFile = {
  date: "2026-11-30",
  generated_at: "2026-11-30T08:00:00Z",
  pool: [{
    user_id: "1110", username: "shown", name: "Shown", followers: 20, bio: "", pillar: "yourself", score: 40,
    reasons: [], matched_terms: [], last_active: post.created_at, recent_post: post,
  }],
};

function db() {
  return openDatabase(":memory:");
}

function reply(parent: string, text: string, extra: Partial<NonNullable<VbSyncFile["vb_replies"]>[number]> = {}): VbSyncFile {
  return {
    generated_at: "2026-11-30T08:40:00Z",
    vb_replies: [{
      reply_id: "555" + parent,
      reply_text: text,
      reply_created_at: "2026-11-30T08:20:00Z",
      reply_url: "https://x.com/VaibhavCreates/status/555" + parent,
      in_reply_to_post_id: parent,
      ...extra,
    }],
  };
}

function history(database: ReturnType<typeof db>) {
  return database.prepare("SELECT text FROM people_history WHERE action='i_replied' ORDER BY id").all() as Array<{ text: string }>;
}

test("a synced reply matched by parent post id records the sent text once and leaves Discover", () => {
  const database = db();
  const outbox = path.join(os.tmpdir(), `acc-discover-match-${Date.now()}.jsonl`);
  const file = reply("111", "Sent from the phone");
  try {
    assert.deepEqual(discoverSnapshot(database, pool, now).map(row => row.tweetId), ["111"]);
    const first = applyVbSync(database, file, outbox, { pool, now });
    assert.equal(first.marked, 1);
    assert.equal(first.waiting, 0);
    assert.deepEqual(discoverSnapshot(database, pool, now).map(row => row.tweetId), []);
    const tracked = database.prepare("SELECT source, queue, last_reply_text, reply_url FROM people_flow f JOIN people p ON p.id=f.person_id WHERE p.handle=?").get("shown") as {
      source: string; queue: string; last_reply_text: string; reply_url: string;
    };
    assert.equal(tracked.source, "discover_reply");
    assert.equal(tracked.queue, "waiting");
    assert.equal(tracked.last_reply_text, "Sent from the phone");
    assert.equal(tracked.reply_url, "https://x.com/VaibhavCreates/status/555111");
    assert.deepEqual(history(database).map(row => row.text), ["Sent from the phone"]);
    assert.equal(database.prepare("SELECT count(*) n FROM taste_signals WHERE signal='replied' AND post_id='111'").get()?.n, 1);
    const again = applyVbSync(database, file, outbox, { pool, now });
    assert.equal(again.marked, 0);
    assert.equal(again.waiting, 0);
    assert.equal(history(database).length, 1);
    assert.equal(database.prepare("SELECT count(*) n FROM people_flow f JOIN people p ON p.id=f.person_id WHERE p.handle='shown'").get()?.n, 1);
  } finally {
    database.close();
  }
});

test("a synced reply that does not match a Discover post leaves that card unchanged", () => {
  const database = db();
  const outbox = path.join(os.tmpdir(), `acc-discover-miss-${Date.now()}.jsonl`);
  const file = reply("222", "A reply to someone else", {
    author: { username: "other", name: "Other" },
    original_post: { id: "222", text: "A different post.", url: "https://x.com/other/status/222" },
  });
  try {
    const imported = applyVbSync(database, file, outbox, { pool, now });
    assert.equal(imported.marked, 0);
    assert.equal(imported.waiting, 1);
    assert.deepEqual(discoverSnapshot(database, pool, now).map(row => row.tweetId), ["111"]);
    assert.equal(history(database).length, 0);
    assert.equal(database.prepare("SELECT count(*) n FROM taste_signals WHERE signal='replied'").get()?.n, 0);
    assert.equal(database.prepare("SELECT id FROM people WHERE handle='shown'").get(), undefined);
  } finally {
    database.close();
  }
});

test("a Discover card still clears when the sync was imported before the pool arrived", () => {
  const database = db();
  const outbox = path.join(os.tmpdir(), `acc-discover-later-${Date.now()}.jsonl`);
  const file = reply("111", "Sent before the list arrived");
  try {
    assert.equal(applyVbSync(database, file, outbox, { pool: null, now }).marked, 0);
    assert.deepEqual(discoverSnapshot(database, pool, now).map(row => row.tweetId), ["111"]);
    assert.equal(history(database).length, 0);
    assert.equal(recordSyncedDiscoverReplies(database, file, { pool, now, outbox }).cleared, 1);
    assert.deepEqual(discoverSnapshot(database, pool, now), []);
    assert.deepEqual(history(database).map(row => row.text), ["Sent before the list arrived"]);
    assert.equal(recordSyncedDiscoverReplies(database, file, { pool, now, outbox }).cleared, 0);
    assert.equal(history(database).length, 1);
  } finally {
    database.close();
  }
});

test("an already imported sync file still clears Discover without a second history row", () => {
  const database = db();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-discover-ingested-"));
  const folder = path.join(root, "data", "import", "feed");
  const outbox = path.join(root, "outbox.jsonl");
  const file = reply("111", "Already on the laptop");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, "vb_replies_sync.json"), JSON.stringify(file));
  fs.writeFileSync(path.join(folder, "network5_pool.json"), JSON.stringify(pool));
  setSetting(database, "vb_sync_at", file.generated_at);
  try {
    assert.deepEqual(discoverSnapshot(database, pool, now).map(row => row.tweetId), ["111"]);
    const first = ingestPeopleConversations(database, { root, now, outbox });
    assert.equal(getSetting(database, "vb_sync_at"), file.generated_at);
    assert.equal(first.replies, 0);
    assert.deepEqual(discoverSnapshot(database, pool, now), []);
    assert.deepEqual(history(database).map(row => row.text), ["Already on the laptop"]);
    ingestPeopleConversations(database, { root, now, outbox });
    assert.equal(history(database).length, 1);
    assert.equal(database.prepare("SELECT count(*) n FROM people WHERE handle='shown'").get()?.n, 1);
  } finally {
    database.close();
  }
});

test("a reply recorded by hand is not written again when the same post syncs", () => {
  const database = db();
  const outbox = path.join(os.tmpdir(), `acc-discover-manual-${Date.now()}.jsonl`);
  try {
    const recorded = applyPeopleCommand(database, {
      action: "discover_reply", batch: pool.generated_at, postId: "111", text: "Typed in ACC",
    }, { pool, now, outbox });
    assert.equal(recorded.ok, true);
    const synced = applyVbSync(database, reply("111", "From the phone"), outbox, { pool, now });
    assert.equal(synced.marked, 0);
    assert.deepEqual(history(database).map(row => row.text), ["Typed in ACC"]);
    assert.equal(database.prepare("SELECT count(*) n FROM taste_signals WHERE signal='replied' AND post_id='111'").get()?.n, 1);
  } finally {
    database.close();
  }
});

test("I replied submits the current draft, and I changed it on X keeps a separate sent text", () => {
  const fields = { action: "discover_reply", postId: "111", batch: pool.generated_at };
  const oneClick = renderToStaticMarkup(createElement(ReplyActions, {
    fields, suggestions: [], writerEnabled: false, initialDraft: "Draft reply",
  }));
  assert.match(oneClick, /I replied records this draft/);
  assert.doesNotMatch(oneClick, /log what you sent/);
  assert.doesNotMatch(oneClick, /What you sent on X/);
  assert.doesNotMatch(oneClick, /Use current draft/);
  assert.match(oneClick, /I changed it on X/);
  assert.match(oneClick, /<input type="hidden" name="text" value="Draft reply"\/>/);
  assert.match(oneClick, /<button class="btn" type="submit"[^>]*>I replied<\/button>/);
  assert.doesNotMatch(oneClick, /<button class="btn" type="submit"[^>]*disabled[^>]*>I replied<\/button>/);

  const empty = renderToStaticMarkup(createElement(ReplyActions, {
    fields, suggestions: [], writerEnabled: false,
  }));
  assert.match(empty, /<button class="btn" type="submit"[^>]*disabled[^>]*>I replied<\/button>/);

  const edited = renderToStaticMarkup(createElement(ReplyActions, {
    fields, suggestions: [], writerEnabled: false, initialDraft: "Draft reply",
    initialSent: "What I actually sent", startEditing: true,
  }));
  assert.match(edited, /What you sent on X/);
  assert.match(edited, /Record sent reply/);
  assert.match(edited, /What I actually sent/);
  assert.match(edited, /<input type="hidden" name="text" value="Draft reply"\/>/);
  assert.match(edited, /<textarea[^>]*name="text"[^>]*>What I actually sent<\/textarea>/);
});
