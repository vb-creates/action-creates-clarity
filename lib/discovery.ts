import fs from "node:fs";
import type { DB } from "./db";
import { all, getSetting, setSetting, str } from "./sql";

function ensureColumn(db: DB, table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  if (!cols.some((col) => col.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

export function ensureDiscovery(db: DB): void {
  ensureColumn(db, "taste_signals", "released", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "people_flow", "pillar", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "people_flow", "topic_id", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "people_flow", "why_match", "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, "people_flow", "bio", "TEXT NOT NULL DEFAULT ''");
  if (getSetting(db, "discovery_hold") === "") setSetting(db, "discovery_hold", "1");
  if (getSetting(db, "taste_style_seed") === "") {
    const examples = all(db, "SELECT final_text FROM taste_signals WHERE signal = 'replied' AND final_text != '' ORDER BY id")
      .map((row) => str(row.final_text).replace(/\s+/g, " ").trim())
      .filter((text) => text && text.length <= 240)
      .slice(-5);
    if (examples.length) setSetting(db, "taste_style_seed", JSON.stringify(examples));
  }
}

export function discoveryHeld(db: DB): boolean {
  return getSetting(db, "discovery_hold") === "1";
}

export function cadenceArchived(db: DB): boolean {
  return getSetting(db, "people_cadence_archived") === "1";
}

export function peopleResetAt(db: DB): string {
  return getSetting(db, "people_reset_at");
}

export function discoveryRefreshAt(db: DB): string {
  return getSetting(db, "people_discovery_refresh_at");
}

export function acceptsDiscoveryDelivery(db: DB, stamp: string, mode?: string): boolean {
  const refresh = discoveryRefreshAt(db);
  return !refresh || (mode === "conversation-v1" && Date.parse(stamp) > Date.parse(refresh));
}

export function archivedDiscoveryPosts(db: DB): Set<string> {
  return new Set(getSetting(db, "people_discovery_archived_posts").split("\n").filter(id => /^\d+$/u.test(id)));
}

export function generatedBeforeReset(db: DB, stamp: string): boolean {
  const resetAt = peopleResetAt(db);
  if (!resetAt) return false;
  const left = Date.parse(stamp);
  const right = Date.parse(resetAt);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return true;
  return left <= right;
}

export const DISCOVERY_WINDOW_MS = 72 * 60 * 60 * 1000;

export type ResetRowKind = "keep" | "before_reset" | "missing_timestamp" | "no_reset";
export type ResetSkipCounts = { before: number; missing: number; window: number };

export function emptySkipCounts(): ResetSkipCounts {
  return { before: 0, missing: 0, window: 0 };
}

/** A pillar pool whose own generated_at is after the reset. Post age is then measured from that batch, not from the reset. */
export function freshDiscoveryBatch(db: DB, batchStamp: unknown, pillarTagged: boolean): boolean {
  if (!pillarTagged || !peopleResetAt(db)) return false;
  const text = batchStamp == null ? "" : String(batchStamp).trim();
  const left = Date.parse(text);
  const right = Date.parse(peopleResetAt(db));
  if (!Number.isFinite(left) || !Number.isFinite(right)) return false;
  return left > right;
}

export function discoveryWindowKind(postStamp: unknown, batchStamp: unknown): "keep" | "old" | "missing" {
  const postText = postStamp == null ? "" : String(postStamp).trim();
  const batchText = batchStamp == null ? "" : String(batchStamp).trim();
  const post = Date.parse(postText);
  const batch = Date.parse(batchText);
  if (!postText || !batchText || !Number.isFinite(post) || !Number.isFinite(batch)) return "missing";
  const age = batch - post;
  if (age < 0) return "keep";
  return age <= DISCOVERY_WINDOW_MS ? "keep" : "old";
}

/** After a reset, each row needs its own time. A missing or unparseable time is not a pass. */
export function classifyResetStamp(db: DB, stamp: unknown): ResetRowKind {
  const resetAt = peopleResetAt(db);
  if (!resetAt) return "no_reset";
  const text = stamp == null ? "" : String(stamp).trim();
  if (!text) return "missing_timestamp";
  const left = Date.parse(text);
  const right = Date.parse(resetAt);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return "missing_timestamp";
  return left <= right ? "before_reset" : "keep";
}

export function tallyResetStamp(db: DB, stamp: unknown, counts: ResetSkipCounts): boolean {
  const kind = classifyResetStamp(db, stamp);
  if (kind === "before_reset") {
    counts.before += 1;
    return false;
  }
  if (kind === "missing_timestamp") {
    counts.missing += 1;
    return false;
  }
  return true;
}

export function noteResetSkips(db: DB, source: string, counts: ResetSkipCounts): void {
  const outside = counts.window || 0;
  if (!counts.before && !counts.missing && !outside) return;
  const line = `${source}: excluded ${counts.before} at or before the people reset, ${counts.missing} missing a timestamp, ${outside} outside the 72-hour discovery window`;
  console.log(`people_reset ${line}`);
  const prev = getSetting(db, "people_reset_skip_log");
  const next = prev ? `${prev}\n${line}` : line;
  setSetting(db, "people_reset_skip_log", next.split("\n").slice(-40).join("\n"));
}

export function fileOlderThanReset(db: DB, filePath: string): boolean {
  const resetAt = peopleResetAt(db);
  if (!resetAt) return false;
  const resetMs = Date.parse(resetAt);
  if (!Number.isFinite(resetMs)) return true;
  try {
    return fs.statSync(filePath).mtimeMs <= resetMs;
  } catch {
    return true;
  }
}
