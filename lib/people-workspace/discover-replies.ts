import type { DB } from "../db";
import { generatedBeforeReset } from "../discovery";
import type { PoolFile } from "../network5";
import { run } from "../sql";
import { registerDiscoverSettle, type VbSyncFile } from "../vb-sync";
import { recordDiscoverReply } from "./actions";
import { cachedDiscoveryPool, discoverSnapshot } from "./store";

function locked(error: unknown): boolean {
  const message = error instanceof Error ? error.message : "";
  return /database is locked|SQLITE_BUSY/i.test(message);
}

/**
 * Record synced owner replies whose parent post is still on Discover.
 * Uses the same track-and-save path as the I replied button. A post already
 * in interaction history is left as it is, and a second pass does not add another row.
 */
export function recordSyncedDiscoverReplies(db: DB, file: VbSyncFile, options: {
  pool?: PoolFile | null; now?: Date; outbox?: string; root?: string;
} = {}): { cleared: number } {
  const now = options.now ?? new Date();
  const stamp = Date.parse(file.generated_at || "");
  if (!Number.isFinite(stamp) || stamp > now.getTime() || generatedBeforeReset(db, file.generated_at || "")) return { cleared: 0 };
  const pool = options.pool === undefined ? cachedDiscoveryPool(options.root) : options.pool;
  const replies = file.vb_replies || [];
  if (!pool?.pool?.length || !replies.length) return { cleared: 0 };
  const shown = new Map(discoverSnapshot(db, pool, now).map(row => [row.tweetId, row]));
  if (!shown.size) return { cleared: 0 };
  db.exec("PRAGMA busy_timeout=2000");
  let cleared = 0;
  for (const reply of replies) {
    const candidate = shown.get(reply.in_reply_to_post_id || "");
    if (!candidate) continue;
    const sentAt = Number.isFinite(Date.parse(reply.reply_created_at || "")) ? new Date(reply.reply_created_at) : now;
    try {
      db.exec("BEGIN IMMEDIATE");
      const recorded = recordDiscoverReply(db, pool, candidate, reply.reply_text || "", sentAt, options.outbox);
      if (!recorded.ok || !recorded.personId) {
        db.exec(recorded.ok ? "COMMIT" : "ROLLBACK");
        continue;
      }
      if (reply.reply_url) run(db, "UPDATE people_flow SET reply_url=? WHERE person_id=? AND reply_url=''", [reply.reply_url, recorded.personId]);
      db.exec("COMMIT");
      cleared += 1;
      shown.delete(candidate.tweetId);
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch { /* The failed statement already ended the transaction. */ }
      if (locked(error)) return { cleared };
      throw error;
    }
  }
  return { cleared };
}

registerDiscoverSettle((db, file, outbox, now, pool) => recordSyncedDiscoverReplies(db, file, { pool, now, outbox }).cleared);
