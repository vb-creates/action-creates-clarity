import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { applyFeedIssues, compactFeedBody, pullAccFeed } from "../lib/feed-issues";

test("issue bodies apply when newer, skip when stale, and a missing token fetches nothing", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-feed-"));
  const suggestions = path.join(root, "data", "suggested_replies.json");
  fs.mkdirSync(path.dirname(suggestions), { recursive: true });
  fs.writeFileSync(suggestions, JSON.stringify({
    generated_at: "2026-11-22T08:00:00+05:30",
    date: "2026-11-22",
    by_post_id: { "1": { handle: "ada", options: ["Keep this"] } },
  }));
  const stale = applyFeedIssues([{
    title: "acc-feed/suggested_replies.json",
    body: JSON.stringify({ generated_at: "2026-11-22T07:00:00+05:30", date: "2026-11-22", by_post_id: { "2": { handle: "bea", options: ["Too old"] } } }),
  }], root);
  assert.deepEqual(stale.applied, []);
  assert.equal(JSON.parse(fs.readFileSync(suggestions, "utf8")).by_post_id["2"], undefined);
  const fresh = applyFeedIssues([{
    title: "acc-feed/suggested_replies.json",
    body: JSON.stringify({ generated_at: "2026-11-22T09:00:00+05:30", date: "2026-11-22", by_post_id: { "2": { handle: "bea", options: ["Add this"] } } }),
  }, {
    title: "acc-feed/network5_pool.json",
    body: JSON.stringify({ generated_at: "2026-11-22T09:00:00+05:30", date: "2026-11-22", pool: [] }),
  }], root);
  assert.deepEqual(fresh.applied, ["acc-feed/suggested_replies.json", "acc-feed/network5_pool.json"]);
  const merged = JSON.parse(fs.readFileSync(suggestions, "utf8"));
  assert.equal(merged.by_post_id["1"].options[0], "Keep this");
  assert.equal(merged.by_post_id["2"].options[0], "Add this");
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "data", "import", "feed", "network5_pool.json"), "utf8")).date, "2026-11-22");
  let called = 0;
  const missing = await pullAccFeed({
    env: {},
    root,
    credential: () => "",
    fetchImpl: async () => {
      called += 1;
      return new Response("[]");
    },
  });
  assert.equal(missing.error, "GitHub token is not set. Nothing was fetched.");
  assert.equal(called, 0);
  const huge = compactFeedBody("acc-feed/vb_replies_sync.json", {
    generated_at: "2026-11-22T09:00:00+05:30",
    vb_replies: Array.from({ length: 800 }, (_, index) => ({ reply_id: String(index), reply_created_at: `2026-11-22T${String(index).padStart(4, "0")}`, reply_text: "x".repeat(200) })),
  });
  assert.ok(huge.length <= 60000);
  assert.equal(JSON.parse(huge).vb_replies[0].reply_created_at > "2026-11-22T0000", true);
});