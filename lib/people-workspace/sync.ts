import path from "node:path";
import type { DB } from "../db";
import { pullFeed, realRunner, type GitRunner } from "../acc-sync";
import { pullAccFeed, REPLY_SYNC_ISSUE } from "../feed-issues";
import { acceptsDiscoveryDelivery, generatedBeforeReset } from "../discovery";
import { istDate } from "../ist";
import { getSetting, setSetting } from "../sql";
import { applyVbSync, readVbSync } from "../vb-sync";
import { ingestChats, readChatFile } from "../x-chat";
import { recordSyncedDiscoverReplies } from "./discover-replies";
import { cachedDiscoveryPool } from "./store";

const poolIssue = "acc-feed/network5_pool.json";
export const PEOPLE_RESULT_ISSUES = [poolIssue, REPLY_SYNC_ISSUE] as const;

type SyncOptions = {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  now?: Date;
  root?: string;
  runner?: GitRunner;
  outbox?: string;
};

export function settleDiscoveryDelivery(db: DB, applied: readonly string[], { now = new Date(), root = process.cwd() }: Pick<SyncOptions, "now" | "root"> = {}) {
  const noResults = "No newer discovery results yet.";
  const pool = cachedDiscoveryPool(root);
  if (!pool) return noResults;
  const stamp = pool.generated_at;
  const poolAt = Date.parse(stamp);
  if (!Number.isFinite(poolAt) || poolAt > now.getTime() || generatedBeforeReset(db, stamp) ||
    !acceptsDiscoveryDelivery(db, stamp, pool.discovery_mode)) return noResults;
  const requestedAt = Date.parse(getSetting(db, "network_batch_at"));
  if (poolAt < requestedAt) return noResults;
  const current = Number.isFinite(requestedAt);
  if (current && getSetting(db, "feed_awaiting") === "1") setSetting(db, "feed_awaiting", "0");
  if (!current && !applied.includes(poolIssue)) return noResults;
  return pool.pool.length ? "Discovery results are available." : "Discovery completed. No recommendations were delivered in this batch.";
}

export function ingestPeopleConversations(db: DB, options: Pick<SyncOptions, "root" | "now" | "outbox"> = {}) {
  const now = options.now ?? new Date();
  const root = options.root ?? process.cwd();
  const repo = path.join(root, "data", "sync-repo");
  const today = istDate(now);
  const file = readVbSync(repo, root);
  const generatedAt = Date.parse(file?.generated_at || "");
  const lastImported = Date.parse(getSetting(db, "vb_sync_at")) || 0;
  const pool = cachedDiscoveryPool(root);
  let replies = 0;
  const importing = Boolean(file && generatedAt > lastImported && generatedAt <= now.getTime() && !generatedBeforeReset(db, file.generated_at));
  if (file && importing) {
    const imported = applyVbSync(db, file, options.outbox, { pool, now });
    replies = imported.waiting + imported.marked + imported.kept;
    setSetting(db, "vb_sync_day", istDate(new Date(generatedAt)));
  } else if (file && generatedAt <= now.getTime() && !generatedBeforeReset(db, file.generated_at)) {
    recordSyncedDiscoverReplies(db, file, { pool, now, outbox: options.outbox });
  }
  const chats = ingestChats(db, readChatFile(repo, root), today);
  return { file, replies, chats };
}

export async function refreshPeopleResults(db: DB, options: SyncOptions = {}) {
  const env = options.env ?? process.env;
  const now = options.now ?? new Date();
  const root = options.root ?? process.cwd();
  const repoDir = path.join(root, "data", "sync-repo");
  const pulled = await pullAccFeed({
    db, env, root, fetchImpl: options.fetchImpl, onlyIssues: PEOPLE_RESULT_ISSUES,
  });
  // Conversations arrive through the existing acc-sync checkout. Pull only;
  // refreshing results never invokes the Business Buddy webhook.
  if (env.ACC_SYNC !== "off") {
    await pullFeed(db, {
      now, repoDir, runner: options.runner ?? realRunner(repoDir),
      fallback: path.join(root, "data", "import", "feed", "reply_guy_contacts.json"),
    });
  }

  const checkedAt = options.now ?? new Date();
  const { replies, chats } = ingestPeopleConversations(db, { ...options, now: checkedAt, root });
  const discovery = settleDiscoveryDelivery(db, pulled.applied, { now: checkedAt, root });
  const errors = [pulled.error];
  if (env.ACC_SYNC !== "off") {
    const branchError = getSetting(db, "sync_pull_error");
    if (branchError && branchError !== "No feed file yet.") errors.push("Could not refresh the conversation feed. Cached conversations were kept.");
  }
  return {
    ok: !errors.some(Boolean),
    message: [discovery, replies ? "Imported " + replies + " reply updates." : "",
      chats.length ? "Checked " + chats.length + " DM conversations." : "", ...errors].filter(Boolean).join(" "),
  };
}
