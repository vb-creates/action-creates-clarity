import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { openDatabase } from "../lib/db";
import { addReplyLog, listReplyLogs, updateReplyLog } from "../lib/reply-log";
import { tempDb } from "./helpers";

const entries = [
  {
    postUrl: "https://x.com/BradleyrJacobs/status/2119790956610515133",
    authorHandle: "@BradleyrJacobs",
    postText: "@dickiebush Curious if the 10 short ones come straight from the newsletter or get rewritten. I send a Monday newsletter and go back and forth on how much to rework.",
    entryDate: "2026-11-12",
    status: "drafted",
  },
  {
    postUrl: "https://x.com/cst_william/status/2119768335676047458",
    authorHandle: "@cst_william",
    postText: "@dickiebush Do you ever do this in reverse?\n\nA short post that gets people sharing their own examples feels like a good candidate for a full newsletter",
    entryDate: "2026-11-12",
    status: "drafted",
  },
];

test("reply log stores both posts and keeps an edited status after the file is reopened", () => {
  const db = tempDb();
  const file = String((db as unknown as { location?: () => string }).location?.() || "");
  try {
    for (const entry of entries) addReplyLog(db, entry);
    const saved = listReplyLogs(db);
    assert.equal(saved.length, 2);
    const bradley = saved.find((entry) => entry.authorHandle === "BradleyrJacobs");
    const william = saved.find((entry) => entry.authorHandle === "cst_william");
    assert.ok(bradley);
    assert.ok(william);
    assert.equal(bradley.postUrl, entries[0].postUrl);
    assert.equal(bradley.postText, entries[0].postText);
    assert.equal(bradley.whyItFits, "");
    assert.equal(bradley.replyText, "");
    assert.equal(bradley.status, "drafted");
    assert.equal(william.postText, entries[1].postText);
    assert.equal(new URL(bradley.postUrl).hostname, "x.com");
    updateReplyLog(db, bradley.id, { status: "posted" });
    assert.ok(file);
    db.close();
    const again = openDatabase(file);
    try {
      const reloaded = listReplyLogs(again);
      assert.equal(reloaded.find((entry) => entry.id === bradley.id)?.status, "posted");
      assert.equal(reloaded.find((entry) => entry.authorHandle === "cst_william")?.postText, entries[1].postText);
    } finally {
      again.close();
    }
  } finally {
    try { db.close(); } catch { /* already closed */ }
    if (file) fs.rmSync(file, { force: true });
  }
});
