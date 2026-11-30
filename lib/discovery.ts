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

export function generatedBeforeReset(db: DB, stamp: string): boolean {
  const resetAt = peopleResetAt(db);
  if (!resetAt) return false;
  const left = Date.parse(stamp);
  const right = Date.parse(resetAt);
  if (!Number.isFinite(left) || !Number.isFinite(right)) return true;
  return left <= right;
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
