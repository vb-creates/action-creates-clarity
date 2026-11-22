import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createPerson } from "../lib/db";
import { markReplied, skipCard } from "../lib/people-flow";
import { run } from "../lib/sql";
import { buildTaste, captureSignal, currentTaste, publishTasteIssue, TASTE_ISSUE, unblockHandle } from "../lib/taste";
import { loadConfig, readBundle, run as scoreRun, scoreAuthors } from "../scripts/network5/build-feed.mjs";
import { tempDb } from "./helpers";

const now = new Date("2026-11-22T12:00:00+05:30");

function flow(db: ReturnType<typeof tempDb>, personId: number, postId: string, text: string, followers: number) {
  run(db, `INSERT INTO people_flow (person_id, queue, post_id, post_text, post_url, post_created_at, metrics_json, entered_on, followers)
    VALUES (?, 'to_reply', ?, ?, ?, ?, '{}', '2026-11-22', ?)`, [
    personId, postId, text, `https://x.com/status/${postId}`, "2026-11-22T08:00:00+05:30", followers,
  ]);
}

test("I replied stores the suggestion and the edit, and Skip stores the reason", () => {
  const db = tempDb();
  const outbox = path.join(os.tmpdir(), `acc-taste-${Date.now()}.jsonl`);
  const ada = createPerson(db, { name: "Ada", handle: "ada" });
  run(db, "UPDATE people SET x_user_id = ? WHERE id = ?", ["501", ada.id]);
  flow(db, ada.id, "9001", "A newsletter post about list growth.", 12000);
  markReplied(db, ada.id, "The list part is the useful bit.", outbox, now, { suggestion: "Nice post." });
  const bea = createPerson(db, { name: "Bea", handle: "bea" });
  run(db, "UPDATE people SET x_user_id = ? WHERE id = ?", ["502", bea.id]);
  flow(db, bea.id, "9002", "Buy my course. Link in bio.", 80000);
  assert.equal(skipCard(db, bea.id, outbox, "2026-11-22", "Selling something").ok, true);
  const rows = db.prepare("SELECT signal, handle, author_id, post_id, post_text, followers, reason, suggestion, final_text, at FROM taste_signals ORDER BY id").all() as Array<Record<string, string | number>>;
  assert.equal(rows.length, 2);
  assert.equal(rows[0].signal, "replied");
  assert.equal(rows[0].handle, "ada");
  assert.equal(rows[0].author_id, "501");
  assert.equal(rows[0].post_id, "9001");
  assert.equal(rows[0].post_text, "A newsletter post about list growth.");
  assert.equal(rows[0].followers, 12000);
  assert.equal(rows[0].suggestion, "Nice post.");
  assert.equal(rows[0].final_text, "The list part is the useful bit.");
  assert.match(String(rows[0].at), /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(rows[1].signal, "skip");
  assert.equal(rows[1].reason, "Selling something");
  assert.equal(rows[1].handle, "bea");
  assert.equal(fs.readFileSync(outbox, "utf8").includes("sync/events"), false);
});

test("taste.json is recomputed from signals and an unblock removes the person", () => {
  const db = tempDb();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-taste-"));
  captureSignal(db, {
    signal: "replied",
    handle: "ada",
    authorId: "501",
    postId: "1",
    postText: "newsletter growth newsletter growth",
    followers: 11000,
    finalText: "The list part is the useful bit.",
  }, { root, now });
  captureSignal(db, {
    signal: "replied",
    handle: "cy",
    authorId: "503",
    postId: "2",
    postText: "newsletter growth again",
    followers: 18000,
    finalText: "sk-secret-key should stay out",
  }, { root, now });
  captureSignal(db, {
    signal: "skip",
    handle: "bea",
    authorId: "502",
    postId: "3",
    postText: "coupon coupon spam",
    followers: 4000,
    reason: "Selling something",
  }, { root, now });
  captureSignal(db, {
    signal: "skip",
    handle: "seller",
    authorId: "777",
    postId: "4",
    postText: "coupon spam again",
    followers: 90000,
    reason: "Never show this person",
  }, { root, now });
  const taste = currentTaste(db, root);
  const file = JSON.parse(fs.readFileSync(path.join(root, "data", "taste.json"), "utf8"));
  assert.deepEqual(file.blocked_ids, ["777"]);
  assert.deepEqual(file.blocked_handles, ["seller"]);
  assert.ok(file.blocked_phrases.includes("course"));
  assert.ok(file.blocked_phrases.includes("rebrand it"));
  assert.ok(file.blocked_phrases.includes("sell it as your own"));
  assert.equal(file.replied, 2);
  assert.equal(file.skipped, 2);
  assert.equal(file.follower_min, 11000);
  assert.equal(file.follower_max, 18000);
  assert.ok(file.token_weights.newsletter > 0);
  assert.ok(file.token_weights.coupon < 0);
  assert.deepEqual(file.style_examples, ["The list part is the useful bit."]);
  assert.equal(JSON.stringify(file).includes("sk-secret"), false);
  assert.deepEqual(taste.blocked_handles, ["seller"]);
  const opened = unblockHandle(db, "seller", { root });
  assert.deepEqual(opened.blocked_handles, []);
  assert.deepEqual(opened.blocked_ids, []);
  const again = buildTaste([{
    signal: "replied", handle: "ada", postText: "newsletter newsletter", followers: 1000, finalText: "hello", at: "",
  }, {
    signal: "skip", handle: "bea", postText: "coupon coupon", reason: "Boring post", at: "",
  }]);
  assert.equal(again.blocked_handles.length, 0);
});

test("scoring drops blocked people and seller posts, and boosts a liked token", () => {
  const config = loadConfig();
  const when = "2026-11-22T10:00:00+05:30";
  const connie = readBundle({
    data: [{ id: "2124168512625328434", text: "14-Night Sleep Reset. Rebrand it and sell it as your own. PLR course.", author_id: "14391111", created_at: "2026-11-22T02:00:00.000Z", public_metrics: { like_count: 1 } }],
    includes: { users: [{ id: "14391111", username: "ConnieGreen", name: "Connie", description: "Online marketing strategist.", public_metrics: { followers_count: 12000 } }] },
  });
  assert.equal(scoreAuthors([connie], config, when).length, 0);
  const fit = readBundle({
    data: [{ id: "3100", text: "I clean my email list and write about newsletter growth.", author_id: "11", created_at: "2026-11-22T02:00:00.000Z", public_metrics: { like_count: 2, reply_count: 1 } }],
    includes: { users: [{ id: "11", username: "maker", name: "Maker", description: "I write a newsletter.", public_metrics: { followers_count: 12000 } }] },
  });
  const plain = scoreAuthors([fit], config, when);
  assert.equal(plain.length, 1);
  assert.equal(Object.hasOwn(plain[0].parts, "taste"), false);
  const taste = {
    blocked_ids: ["999"],
    blocked_handles: ["nope"],
    blocked_phrases: ["private offer"],
    token_weights: { newsletter: 1.5, growth: 1.2, coupon: -2 },
    follower_min: 8000,
    follower_max: 20000,
  };
  const boosted = scoreAuthors([fit], { ...config, taste }, when);
  assert.ok(boosted[0].score > plain[0].score);
  assert.ok(boosted[0].parts.taste > 0);
  const blocked = readBundle({
    data: [{ id: "3101", text: "I clean my email list.", author_id: "999", created_at: "2026-11-22T02:00:00.000Z", public_metrics: { like_count: 2 } }],
    includes: { users: [{ id: "999", username: "nope", name: "Nope", description: "I write a newsletter.", public_metrics: { followers_count: 12000 } }] },
  });
  const phrase = readBundle({
    data: [{ id: "3102", text: "A private offer for my newsletter list.", author_id: "12", created_at: "2026-11-22T02:00:00.000Z", public_metrics: { like_count: 2 } }],
    includes: { users: [{ id: "12", username: "quiet", name: "Quiet", description: "I write a newsletter.", public_metrics: { followers_count: 12000 } }] },
  });
  assert.equal(scoreAuthors([blocked, phrase], { ...config, taste }, when).length, 0);
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), "acc-taste-raw-"));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "acc-taste-out-"));
  fs.writeFileSync(path.join(raw, "search.json"), JSON.stringify({
    data: [{ id: "3100", text: "I clean my email list and write about newsletter growth.", author_id: "11", created_at: "2026-11-22T02:00:00.000Z" }],
    includes: { users: [{ id: "11", username: "maker", name: "Maker", description: "I write a newsletter.", public_metrics: { followers_count: 12000 } }] },
  }));
  const tasteFile = path.join(raw, "taste.json");
  fs.writeFileSync(tasteFile, JSON.stringify(taste));
  const fromFile = scoreRun({ kind: "network5", raw, out, now: when, taste: tasteFile });
  assert.equal(fromFile.pool[0].username, "maker");
  const fromBody = scoreRun({ kind: "network5", raw, out, now: when, tasteBody: JSON.stringify({ ...taste, blocked_handles: ["maker"] }) });
  assert.equal(fromBody.pool.length, 0);
});

test("publishing taste upserts the acc-feed issue and tests never call GitHub", async () => {
  const taste = buildTaste([], now);
  let calls = 0;
  const skipped = await publishTasteIssue(taste, { fetchImpl: async () => { calls += 1; throw new Error("fetched"); } });
  assert.equal(skipped.published, false);
  assert.equal(calls, 0);
  const seen: Array<{ url: string; method: string; body: string; auth: string }> = [];
  const fetchImpl = async (url: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    seen.push({ url: String(url), method: init?.method || "GET", body: String(init?.body || ""), auth: headers.get("authorization") || "" });
    if (!init?.method) return Response.json([]);
    return Response.json({ number: 9 });
  };
  const created = await publishTasteIssue(taste, { env: { GITHUB_TOKEN: "test-token" }, fetchImpl, force: true });
  assert.equal(created.published, true);
  assert.equal(seen[1].method, "POST");
  assert.match(seen[1].body, new RegExp(TASTE_ISSUE.replace("/", "\\/")));
  assert.match(seen[1].body, /"labels":\["acc-feed"\]/);
  assert.equal(seen[1].body.includes("test-token"), false);
  assert.equal(seen[1].auth, "Bearer test-token");
  const updateImpl = async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), method: init?.method || "GET", body: String(init?.body || ""), auth: "" });
    if (!init?.method) return Response.json([{ number: 44, title: TASTE_ISSUE }]);
    return Response.json({ number: 44 });
  };
  const updated = await publishTasteIssue(taste, { env: { GITHUB_TOKEN: "test-token" }, fetchImpl: updateImpl, force: true });
  assert.equal(updated.published, true);
  assert.match(seen.at(-1)?.url || "", /\/issues\/44$/);
  assert.equal(seen.at(-1)?.method, "PATCH");
});
