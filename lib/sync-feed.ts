import fs from "node:fs";
import path from "node:path";
import { markPeopleFeedBooted, startAccSync, type GitRunner } from "./acc-sync";
import type { DB } from "./db";
import { syncPeopleJson, type SyncCounts } from "./import-people";
import { fileOlderThanReset } from "./discovery";
import { getSetting, setSetting } from "./sql";

export { resetAccSyncForTests as resetPeopleFeedForTests } from "./acc-sync";

export const DEFAULT_FEED = path.join("data", "import", "feed", "reply_guy_contacts.json");

export type SyncResult = SyncCounts & { syncedAt: string };

export function syncPeopleFile(db: DB, file = DEFAULT_FEED, now = new Date()): SyncResult {
  const resolved = path.resolve(file);
  if (fileOlderThanReset(db, resolved)) {
    return { new: 0, updated: 0, unchanged: 0, drafts: 0, rejected: [], syncedAt: now.toISOString() };
  }
  if (!fs.existsSync(resolved)) {
    return { new: 0, updated: 0, unchanged: 0, drafts: 0, rejected: [], syncedAt: now.toISOString() };
  }
  const result = syncPeopleJson(db, fs.readFileSync(resolved, "utf8"), now);
  const syncedAt = now.toISOString();
  setSetting(db, "feed_synced_at", syncedAt);
  setSetting(db, "feed_new", String(result.new));
  setSetting(db, "feed_updated", String(result.updated));
  setSetting(db, "feed_unchanged", String(result.unchanged));
  setSetting(db, "feed_drafts", String(result.drafts));
  setSetting(db, "feed_rejected", JSON.stringify(result.rejected));
  return { ...result, syncedAt };
}

export function lastFeedSync(db: DB): SyncResult | null {
  const syncedAt = getSetting(db, "feed_synced_at");
  if (!syncedAt) return null;
  let rejected: SyncCounts["rejected"] = [];
  try {
    rejected = JSON.parse(getSetting(db, "feed_rejected") || "[]") as SyncCounts["rejected"];
  } catch {
    rejected = [];
  }
  return {
    new: Number(getSetting(db, "feed_new") || 0),
    updated: Number(getSetting(db, "feed_updated") || 0),
    unchanged: Number(getSetting(db, "feed_unchanged") || 0),
    drafts: Number(getSetting(db, "feed_drafts") || 0),
    rejected,
    syncedAt,
  };
}

let timer: ReturnType<typeof setTimeout> | undefined;

export function bootPeopleFeed(db: DB, options: { runner?: GitRunner; repoDir?: string; fallback?: string } = {}): Promise<void> {
  if (!markPeopleFeedBooted()) return Promise.resolve();
  const file = path.resolve(DEFAULT_FEED);
  if (process.env.NODE_ENV === "development") watchFeedDir(db, file);
  try {
    if (process.env.ACC_SYNC === "off") {
      if (fs.existsSync(file)) syncPeopleFile(db, file);
      return Promise.resolve();
    }
    return startAccSync(db, options).catch((error) => {
      console.error(`acc-sync boot: ${error instanceof Error ? error.message : error}`);
    });
  } catch (error) {
    console.error(`acc-sync boot: ${error instanceof Error ? error.message : error}`);
    return Promise.resolve();
  }
}

function watchFeedDir(db: DB, file: string): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  try {
    fs.watch(dir, () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (fs.existsSync(file)) syncPeopleFile(db, file);
      }, 400);
    });
  } catch {
    // The folder can be missing on a read-only checkout. The button and the command still work.
  }
}
