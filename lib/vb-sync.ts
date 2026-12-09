import fs from "node:fs";
import path from "node:path";
import { SYNC_REPO } from "./acc-sync";
import { createPerson, getPersonByHandle } from "./db";
import type { DB } from "./db";
import { istDate } from "./ist";
import { isVbAccount } from "./text";
import { markReplied, theyReplied } from "./people-flow";
import { emptySkipCounts, generatedBeforeReset, noteResetSkips, tallyResetStamp } from "./discovery";
import { blockedAccounts, rememberVoiceExample } from "./taste";
import { getSetting, get, run, setSetting, str } from "./sql";
import { rememberPublicReplies } from "./people-workspace/queue";
import type { PoolFile } from "./network5";

export type VbSyncFile = {
  note?: string;
  generated_at: string;
  cursor?: { since_id?: string };
  read_count?: number;
  vb_replies?: Array<{
    reply_id: string;
    reply_text: string;
    reply_created_at: string;
    reply_url: string;
    in_reply_to_post_id: string;
    in_reply_to_user_id?: string;
    author?: { id?: string; username?: string; name?: string };
    original_post?: { id?: string; text?: string; url?: string; created_at?: string } | null;
  }>;
  replies_to_vb?: Array<{
    post_id: string;
    text?: string;
    created_at?: string;
    url?: string;
    in_reply_to_post_id?: string;
    author?: { id?: string; username?: string; name?: string };
  }>;
  skipped?: Array<{ reply_id: string; reason: string }>;
};

export function readVbSync(repoDir = SYNC_REPO, root = process.cwd()): VbSyncFile | null {
  let newest: VbSyncFile | null = null;
  for (const file of [path.join(repoDir, "feed", "vb_replies_sync.json"), path.join(root, "data", "import", "feed", "vb_replies_sync.json")]) {
    if (!fs.existsSync(file)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as VbSyncFile;
      if (Number.isFinite(Date.parse(parsed?.generated_at)) && (!newest || Date.parse(parsed.generated_at) >= Date.parse(newest.generated_at))) newest = parsed;
    } catch {
      continue;
    }
  }
  return newest;
}

function seen(db: DB, id: string): boolean {
  return Boolean(id && get(db, "SELECT post_id FROM vb_sync_seen WHERE post_id = ?", [id]));
}

function markSeen(db: DB, id: string): void {
  if (!id) return;
  run(db, "INSERT INTO vb_sync_seen (post_id) VALUES (?) ON CONFLICT(post_id) DO NOTHING", [id]);
}

type DiscoverSettle = (
  db: DB,
  file: VbSyncFile,
  outbox: string | undefined,
  now: Date | undefined,
  pool: PoolFile | null | undefined,
) => number;

let discoverSettle: DiscoverSettle | null = null;

/** Registered by the People workspace so this importer does not import the Discover view. */
export function registerDiscoverSettle(settle: DiscoverSettle): void {
  discoverSettle = settle;
}

export function applyVbSync(db: DB, file: VbSyncFile, outbox?: string, options: { updateCursor?: boolean; pool?: PoolFile | null; now?: Date } = {}): { waiting: number; marked: number; kept: number; skipped: number; excludedBeforeReset: number; excludedMissingTimestamp: number } {
  const result = { waiting: 0, marked: 0, kept: 0, skipped: file.skipped?.length || 0, excludedBeforeReset: 0, excludedMissingTimestamp: 0 };
  const skippedRows = emptySkipCounts();
  if (generatedBeforeReset(db, file.generated_at || "")) {
    for (const reply of file.vb_replies || []) rememberVoiceExample(db, reply.reply_text || "");
    noteResetSkips(db, "vb_replies_sync", { before: (file.vb_replies || []).length + (file.replies_to_vb || []).length, missing: 0, window: 0 });
    return { ...result, excludedBeforeReset: (file.vb_replies || []).length + (file.replies_to_vb || []).length };
  }
  const cutoff = getSetting(db, "people_reset_at");
  rememberPublicReplies(db, file, at => !cutoff || Date.parse(at) > Date.parse(cutoff));
  // A parent-post match on Discover is recorded before the generic import, and a null pool skips it.
  if (discoverSettle && options.pool !== null) result.marked += discoverSettle(db, file, outbox, options.now, options.pool);
  for (const reply of file.vb_replies || []) {
    const rowKind = tallyResetStamp(db, reply.reply_created_at, skippedRows);
    if (!rowKind) {
      if (reply.reply_created_at) rememberVoiceExample(db, reply.reply_text || "");
      markSeen(db, reply.reply_id);
      continue;
    }
    if (seen(db, reply.reply_id) || seen(db, reply.in_reply_to_post_id)) {
      markSeen(db, reply.reply_id);
      markSeen(db, reply.in_reply_to_post_id);
      continue;
    }
    const original = reply.original_post?.text?.trim() || "";
    const postId = reply.in_reply_to_post_id;
    if (!/^\d+$/.test(postId) || !/^\d+$/.test(reply.reply_id)) {
      result.skipped += 1;
      continue;
    }
    const handle = reply.author?.username?.replace(/^@/, "") || "";
    if (isVbAccount(handle, reply.author?.id) || isVbAccount("", reply.in_reply_to_user_id)) {
      result.skipped += 1;
      markSeen(db, reply.reply_id);
      continue;
    }
    const flow = get(db, "SELECT person_id, queue FROM people_flow WHERE post_id = ?", [postId]);
    const recorded = get(db, "SELECT 1 FROM taste_signals WHERE signal='replied' AND post_id=?", [postId]);
    if (flow && recorded) {
      if (Number.isFinite(Date.parse(reply.reply_created_at))) {
        run(db, "UPDATE people_flow SET reply_url=?, last_reply_at=? WHERE person_id=? AND reply_url=''",
          [reply.reply_url, reply.reply_created_at, Number(flow.person_id)]);
      }
    } else if (flow && (str(flow.queue) === "to_reply" || str(flow.queue) === "keep")) {
      markReplied(db, Number(flow.person_id), reply.reply_text, outbox, new Date(reply.reply_created_at));
      run(db, "UPDATE people_flow SET last_reply_at = ?, reply_url = ? WHERE person_id = ?", [reply.reply_created_at, reply.reply_url, Number(flow.person_id)]);
      result.marked += 1;
    } else if (!flow) {
      if (!handle || !original) {
        result.skipped += 1;
        markSeen(db, reply.reply_id);
        continue;
      }
      const person = getPersonByHandle(db, handle) || createPerson(db, { handle, name: reply.author?.name || handle });
      if (/^\d+$/u.test(reply.author?.id || "")) {
        run(db, "UPDATE people SET x_user_id=? WHERE id=? AND COALESCE(x_user_id,'')=''", [reply.author!.id!, person.id]);
      }
      if (!get(db, "SELECT person_id FROM people_flow WHERE person_id = ?", [person.id])) {
        run(db, `INSERT INTO people_flow (person_id, queue, post_id, post_text, post_url, post_created_at, metrics_json, avatar_url, tries, exchanges, entered_on, last_reply_text, last_reply_at, reply_url, source)
          VALUES (?, 'waiting', ?, ?, ?, ?, '{}', '', 0, 0, ?, ?, ?, ?, 'x_sync')`, [
          person.id, postId, original, reply.original_post?.url || `https://x.com/${handle}/status/${postId}`,
          reply.original_post?.created_at || reply.reply_created_at,
          reply.reply_created_at.slice(0, 10), reply.reply_text, reply.reply_created_at, reply.reply_url,
        ]);
        result.waiting += 1;
      }
    }
    markSeen(db, reply.reply_id);
    markSeen(db, postId);
  }
  const blocked = blockedAccounts(db);
  for (const reply of file.replies_to_vb || []) {
    if (!tallyResetStamp(db, reply.created_at, skippedRows)) {
      markSeen(db, reply.post_id);
      continue;
    }
    if (!/^\d+$/.test(reply.post_id) || seen(db, reply.post_id)) continue;
    const handle = reply.author?.username?.replace(/^@/, "") || "";
    if (isVbAccount(handle, reply.author?.id)) {
      markSeen(db, reply.post_id);
      continue;
    }
    const person = handle ? getPersonByHandle(db, handle) : undefined;
    const flow = person ? get(db, "SELECT queue, last_reply_at FROM people_flow WHERE person_id = ?", [person.id]) : undefined;
    const optedOut = person && get(db, "SELECT 1 FROM cadence WHERE person_id=? AND (status='opt_out' OR CASE WHEN json_valid(feed_dm) THEN json_extract(feed_dm, '$.do_not_engage') = 1 ELSE 0 END)", [person.id]);
    const safetyStop = blocked.handles.has(handle.toLowerCase()) || blocked.ids.has(reply.author?.id || "") ||
      optedOut || get(db, "SELECT 1 FROM network_actions WHERE action='n5_not_fit' AND lower(username)=?", [handle.toLowerCase()]);
    const timestamp = Date.parse(reply.created_at || "");
    const latestReply = Date.parse(str(flow?.last_reply_at));
    if (person && flow && !safetyStop && (!Number.isFinite(timestamp) || !Number.isFinite(latestReply) || timestamp >= latestReply)) {
      theyReplied(db, person.id, Number.isFinite(timestamp) ? new Date(timestamp) : new Date(), outbox, reply.text || "");
      result.kept += 1;
    }
    markSeen(db, reply.post_id);
  }
  if (options.updateCursor !== false) {
    if (file.generated_at) setSetting(db, "vb_sync_at", file.generated_at);
    if (file.cursor?.since_id) setSetting(db, "vb_sync_since_id", file.cursor.since_id);
  }
  noteResetSkips(db, "vb_replies_sync", skippedRows);
  return { ...result, excludedBeforeReset: skippedRows.before, excludedMissingTimestamp: skippedRows.missing };
}

/** Apply the morning file once. A later open the same day does not move the timestamp. */
export function ingestMorningReplies(db: DB, today: string, file: VbSyncFile | null, outbox?: string): { applied: boolean } {
  if (getSetting(db, "vb_sync_day") === today) return { applied: false };
  if (!file?.generated_at || istDate(new Date(file.generated_at)) !== today) return { applied: false };
  if (generatedBeforeReset(db, file.generated_at)) return { applied: false };
  applyVbSync(db, file, outbox);
  setSetting(db, "vb_sync_day", today);
  setSetting(db, "vb_sync_at", file.generated_at);
  return { applied: true };
}
