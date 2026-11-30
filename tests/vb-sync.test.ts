import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import { PeopleV2 } from "../components/people-v2";
import { syncPicks } from "../lib/people-flow";
import { VB_SELF_PURGE, purgeVbSelf } from "../lib/people-reset";
import { buildComments, buildVbSync, loadConfig, readBundle } from "../scripts/network5/build-feed.mjs";
import { findMoreBatch, openDailyBatch } from "../lib/network5";
import { getSetting, setSetting } from "../lib/sql";
import { applyVbSync, ingestMorningReplies, type VbSyncFile } from "../lib/vb-sync";
import { tempDb } from "./helpers";

const file = JSON.parse(fs.readFileSync("tests/fixtures/vb-replies-sync.json", "utf8")) as VbSyncFile;

test("VB's X replies fill Waiting, mark an open card, move a reply back to Keep engaging, and do not apply twice", () => {
  assert.match(String(file.note), /Synthetic test data/);
  const db = tempDb();
  setSetting(db, "discovery_hold", "0");
  const outbox = path.join(os.tmpdir(), `acc-vb-${Date.now()}.jsonl`);
  syncPicks(db, [{
    user_id: "7", username: "ada", name: "Ada", followers: 12000, bio: "newsletter", pillar: "audience", topic_id: "A5", why_match: "A peer documenting the work.", score: 10, reasons: [],
    recent_post: { id: "321", url: "https://x.com/ada/status/321", text: "I published the newsletter.", created_at: "2026-11-22T08:00:00+05:30", metrics: {} },
    matched_terms: [], last_active: "2026-11-22T08:00:00+05:30",
  }, {
    user_id: "8", username: "bea", name: "Bea", followers: 11000, bio: "newsletter", pillar: "audience", topic_id: "A5", why_match: "A peer documenting the work.", score: 9, reasons: [],
    recent_post: { id: "322", url: "https://x.com/bea/status/322", text: "A second post with text.", created_at: "2026-11-22T08:00:00+05:30", metrics: {} },
    matched_terms: [], last_active: "2026-11-22T08:00:00+05:30",
  }], "2026-11-22");
  const first = applyVbSync(db, file, outbox);
  assert.equal(first.waiting, 1);
  assert.equal(first.marked, 1);
  assert.equal(first.kept, 1);
  const nia = db.prepare("SELECT queue, post_text, last_reply_text, reply_url FROM people_flow f JOIN people p ON p.id = f.person_id WHERE p.handle = ?").get("nia") as { queue: string; post_text: string; last_reply_text: string; reply_url: string };
  assert.equal(nia.queue, "waiting");
  assert.equal(nia.post_text, "I rewrote the welcome email and the list grew.");
  assert.equal(nia.last_reply_text, "The welcome email is doing the selling.");
  assert.equal(nia.reply_url, "https://x.com/VaibhavCreates/status/9001");
  const ada = db.prepare("SELECT queue, last_reply_text FROM people_flow f JOIN people p ON p.id = f.person_id WHERE p.handle = ?").get("ada") as { queue: string; last_reply_text: string };
  assert.equal(ada.queue, "waiting");
  assert.equal(ada.last_reply_text, "Where does the first email lose people?");
  const bea = db.prepare("SELECT queue, exchanges FROM people_flow f JOIN people p ON p.id = f.person_id WHERE p.handle = ?").get("bea") as { queue: string; exchanges: number };
  assert.equal(bea.queue, "keep");
  assert.equal(Number(bea.exchanges), 1);
  const again = applyVbSync(db, file, outbox);
  assert.equal(again.waiting, 0);
  assert.equal(again.marked, 0);
  assert.equal(again.kept, 0);
  assert.equal(getSetting(db, "vb_sync_at"), "2026-11-22T11:42:00+05:30");
  const html = renderToStaticMarkup(createElement(PeopleV2, {
    queue: "new_today",
    syncedAt: "",
    counts: {},
    note: "",
    lastBatch: "",
    xSync: "2026-11-22T11:42:00+05:30",
    cards: [],
    chats: [],
    comments: [],
  }));
  assert.match(html, /synced from X, last sync 11:42 IST/);
  const gap = applyVbSync(db, {
    generated_at: "2026-11-22T11:42:00+05:30",
    vb_replies: [{ reply_id: "9003", reply_text: "left blank", reply_created_at: "2026-11-22T11:40:00+05:30", reply_url: "https://x.com/VaibhavCreates/status/9003", in_reply_to_post_id: "8003", original_post: { text: "" } }],
  }, outbox);
  assert.equal(gap.skipped, 1);
  assert.equal(db.prepare("SELECT person_id FROM people_flow WHERE post_id = ?").get("8003"), undefined);
  const built = buildVbSync(readBundle({
    data: [{ id: "1", text: "a reply", author_id: "1841650704361881600", created_at: "2026-11-22T06:00:00Z", in_reply_to_user_id: "9", referenced_tweets: [{ type: "replied_to", id: "2" }] }],
    includes: { users: [{ id: "1841650704361881600", username: "VaibhavCreates", name: "VB" }], tweets: [{ id: "2", text: "" }] },
  }), { posts: [], users: new Map() }, loadConfig(), "2026-11-22T11:42:00+05:30");
  assert.equal(built.read_count, 2);
  assert.equal(built.vb_replies.length, 0);
  assert.equal(built.skipped[0].reason, "original post has no text");
});

test("Find 10 more and a second open the same day do not sync replies or move the last-sync time", async () => {
  const db = tempDb();
  const outbox = path.join(os.tmpdir(), `acc-vb-day-${Date.now()}.jsonl`);
  const morning = ingestMorningReplies(db, "2026-11-22", file, outbox);
  assert.equal(morning.applied, true);
  const stamp = getSetting(db, "vb_sync_at");
  assert.equal(stamp, "2026-11-22T11:42:00+05:30");
  const later: VbSyncFile = {
    ...file,
    generated_at: "2026-11-22T18:05:00+05:30",
    vb_replies: [{
      reply_id: "9009",
      reply_text: "A later reply that must stay out.",
      reply_created_at: "2026-11-22T18:00:00+05:30",
      reply_url: "https://x.com/VaibhavCreates/status/9009",
      in_reply_to_post_id: "8009",
      author: { username: "cleo", name: "Cleo" },
      original_post: { id: "8009", text: "A post that arrived after the morning sync.", url: "https://x.com/cleo/status/8009" },
    }],
  };
  const second = ingestMorningReplies(db, "2026-11-22", later, outbox);
  assert.equal(second.applied, false);
  assert.equal(getSetting(db, "vb_sync_at"), stamp);
  assert.equal(db.prepare("SELECT id FROM people WHERE handle = ?").get("cleo"), undefined);
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (_url, init) => {
    calls.push(String(init?.body || ""));
    return new Response("ok");
  };
  const env = { ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook", ACC_ROUTINE_WEBHOOK_KEY: "secret-key" };
  setSetting(db, "discovery_hold", "0");
  const opened = await openDailyBatch(db, env, fetchImpl, "2026-11-22");
  const reopened = await openDailyBatch(db, env, fetchImpl, "2026-11-22");
  const more = await findMoreBatch(db, env, fetchImpl);
  assert.equal(opened.sent, true);
  assert.equal(reopened.sent, false);
  assert.equal(more.sent, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0], '{"kind":"network_batch","replies":true,"my_posts":true}');
  assert.equal(calls[1], '{"kind":"network_batch"}');
  assert.equal(getSetting(db, "vb_sync_at"), stamp);
});

test("a reply VB made to his own post never becomes a person", () => {
  const db = tempDb();
  const outbox = path.join(os.tmpdir(), `acc-self-${Date.now()}.jsonl`);
  const info = db.prepare("INSERT INTO people (name, handle, profile_url, notes, tags, status, created_at, updated_at, x_user_id) VALUES ('VB (Vaibhav)', 'vaibhavcreates', 'https://x.com/vaibhavcreates', '', '', 'new', '', '', '1841650704361881600')").run();
  db.prepare("INSERT INTO people_flow (person_id, queue, post_id, post_text, post_url, post_created_at, metrics_json, avatar_url, tries, exchanges, entered_on, source) VALUES (?, 'waiting', '7001', 'Synthetic test post.', 'https://x.com/VaibhavCreates/status/7001', '2026-11-22T08:00:00+05:30', '{}', '', 0, 0, '2026-11-22', 'x_sync')").run(Number(info.lastInsertRowid));
  const self = {
    note: "Synthetic test data.",
    generated_at: "2026-11-22T12:00:00+05:30",
    vb_replies: [{
      reply_id: "7101",
      reply_text: "Synthetic self reply.",
      reply_created_at: "2026-11-22T11:00:00+05:30",
      reply_url: "https://x.com/VaibhavCreates/status/7101",
      in_reply_to_post_id: "7001",
      in_reply_to_user_id: "1841650704361881600",
      author: { id: "1841650704361881600", username: "VaibhavCreates", name: "VB (Vaibhav)" },
      original_post: { id: "7001", text: "Synthetic test post.", url: "https://x.com/VaibhavCreates/status/7001" },
    }],
    replies_to_vb: [{
      post_id: "7101",
      text: "Synthetic self reply.",
      created_at: "2026-11-22T11:00:00+05:30",
      author: { id: "1841650704361881600", username: "VaibhavCreates", name: "VB (Vaibhav)" },
    }],
  };
  const applied = applyVbSync(db, self, outbox);
  assert.equal(applied.waiting, 0);
  assert.equal(applied.kept, 0);
  const row = db.prepare("SELECT queue, exchanges FROM people_flow WHERE person_id = ?").get(Number(info.lastInsertRowid)) as { queue: string; exchanges: number };
  assert.equal(row.queue, "waiting");
  assert.equal(Number(row.exchanges), 0);
  setSetting(db, VB_SELF_PURGE, "");
  purgeVbSelf(db);
  assert.equal(db.prepare("SELECT id FROM people WHERE lower(handle) = 'vaibhavcreates'").get(), undefined);
  assert.equal(db.prepare("SELECT person_id FROM people_flow WHERE person_id = ?").get(Number(info.lastInsertRowid)), undefined);
  const config = loadConfig();
  const built = buildVbSync(readBundle({
    data: [{ id: "7101", text: "Synthetic self reply.", author_id: "1841650704361881600", created_at: "2026-11-22T06:00:00Z", in_reply_to_user_id: "1841650704361881600", referenced_tweets: [{ type: "replied_to", id: "7001" }] }],
    includes: {
      users: [{ id: "1841650704361881600", username: "VaibhavCreates", name: "VB" }],
      tweets: [{ id: "7001", text: "Synthetic test post.", author_id: "1841650704361881600" }],
    },
  }), { posts: [], users: new Map() }, config, "2026-11-22T12:00:00+05:30");
  assert.equal(built.vb_replies.length, 0);
  assert.equal(built.skipped[0].reason, "self-reply");
  const comments = buildComments({ posts: [], users: new Map() }, readBundle({
    data: [{ id: "7102", text: "Synthetic self thread.", author_id: "1841650704361881600", created_at: "2026-11-22T06:00:00Z", in_reply_to_user_id: "1841650704361881600", conversation_id: "7001", referenced_tweets: [{ type: "replied_to", id: "7001" }] }],
    includes: { users: [{ id: "1841650704361881600", username: "VaibhavCreates", name: "VB" }] },
  }), config, "2026-11-22T10:00:00Z");
  assert.equal(comments.length, 0);
});
