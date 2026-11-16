import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { LOCAL_FEED, SYNC_REPO, realRunner, type GitRunner } from "./acc-sync";
import type { DB } from "./db";
import { syncPeopleJson, type SyncCounts } from "./import-people";
import { istStamp } from "./ist";
import { getSetting, setSetting } from "./sql";

const EMPTY: SyncCounts = { new: 0, updated: 0, unchanged: 0, drafts: 0, rejected: [] };

export function feedHash(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}

export function syncedClock(stamp: string): string {
  const match = /T(\d{2}:\d{2})/.exec(stamp);
  return match ? match[1] : "";
}

export async function pollFeed(db: DB, options: {
  raw?: string;
  repoDir?: string;
  fallback?: string;
  runner?: GitRunner;
  now?: Date;
} = {}): Promise<{ changed: boolean; error: string; syncedAt: string; counts: SyncCounts }> {
  const now = options.now || new Date();
  let error = "";
  let raw = options.raw || "";
  if (!raw) {
    const repoDir = options.repoDir || SYNC_REPO;
    const runner = options.runner || realRunner();
    try {
      runner.ensure();
      runner.pullRebase();
    } catch (caught) {
      error = caught instanceof Error ? caught.message : "Pull failed.";
    }
    const remoteFeed = path.join(repoDir, "feed", "reply_guy_contacts.json");
    const fallback = options.fallback || LOCAL_FEED;
    const source = fs.existsSync(remoteFeed) ? remoteFeed : fs.existsSync(fallback) ? fallback : "";
    raw = source ? fs.readFileSync(source, "utf8") : "";
  }
  if (!raw) {
    setSetting(db, "sync_pull_error", error || "No feed file yet.");
    return { changed: false, error: error || "No feed file yet.", syncedAt: syncedClock(getSetting(db, "sync_pulled_at")), counts: EMPTY };
  }
  const hash = feedHash(raw);
  const clock = syncedClock(istStamp(now));
  if (getSetting(db, "feed_file_hash") === hash) {
    setSetting(db, "sync_pulled_at", istStamp(now));
    setSetting(db, "sync_pull_error", error);
    return { changed: false, error, syncedAt: clock, counts: EMPTY };
  }
  try {
    const counts = syncPeopleJson(db, raw, now);
    setSetting(db, "feed_file_hash", hash);
    setSetting(db, "sync_pulled_at", istStamp(now));
    setSetting(db, "sync_pull_error", error);
    return { changed: true, error, syncedAt: clock, counts };
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : "Sync failed.";
    setSetting(db, "sync_pull_error", message);
    return { changed: false, error: message, syncedAt: syncedClock(getSetting(db, "sync_pulled_at")), counts: EMPTY };
  }
}
