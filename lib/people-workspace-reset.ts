import fs from "node:fs";
import path from "node:path";
import type { DB } from "./db";
import { istDate, istStamp } from "./ist";
import { all, getSetting, setSetting, str } from "./sql";
import { rebuildTaste, writeTaste, type TasteFile } from "./taste";

const TABLES = [
  "people_flow",
  "x_chats",
  "network_picks",
  "cadence",
  "cadence_assets",
  "cadence_notes",
  "cadence_exchanges",
  "cadence_drafts",
  "dm_memory",
  "keep_engaging",
  "public_return",
  "taste_signals",
];

const FEED_FILES = [
  "network5_pool.json",
  "vb_replies_sync.json",
  "suggested_replies.json",
  "x_chat_dms.json",
];

function rows(db: DB, table: string): Array<Record<string, unknown>> {
  return all(db, `SELECT * FROM ${table}`).map((row) => ({ ...row }));
}

function copyIfPresent(from: string, to: string): void {
  if (!fs.existsSync(from)) return;
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  fs.rmSync(from);
}

export function resetPeopleWorkspace(db: DB, options: {
  root?: string;
  now?: Date;
  publish?: (taste: TasteFile) => void;
} = {}): { archiveDir: string; already: boolean } {
  const existing = getSetting(db, "people_reset_at");
  if (existing) return { archiveDir: getSetting(db, "people_reset_archive"), already: true };
  const now = options.now || new Date();
  const stamp = istStamp(now);
  const root = options.root || process.cwd();
  const archiveDir = path.join(root, "data", "archive", `people-reset-${stamp.replace(/:/g, "")}`);
  fs.mkdirSync(archiveDir, { recursive: true });
  const snapshot: Record<string, unknown> = { at: stamp };
  for (const table of TABLES) snapshot[table] = rows(db, table);
  fs.writeFileSync(path.join(archiveDir, "tables.json"), `${JSON.stringify(snapshot)}\n`);
  const feedDir = path.join(root, "data", "import", "feed");
  for (const name of FEED_FILES) {
    copyIfPresent(path.join(feedDir, name), path.join(archiveDir, name));
    copyIfPresent(path.join(root, "data", "sync-repo", "feed", name), path.join(archiveDir, `sync-${name}`));
  }
  copyIfPresent(path.join(root, "data", "suggested_replies.json"), path.join(archiveDir, "suggested_replies.json"));
  copyIfPresent(path.join(root, "data", "taste.json"), path.join(archiveDir, "taste.json"));
  const examples = all(db, "SELECT final_text FROM taste_signals WHERE signal = 'replied' AND final_text != '' ORDER BY id")
    .map((row) => str(row.final_text).replace(/\s+/g, " ").trim())
    .filter((text) => text && text.length <= 240)
    .slice(-5);
  if (examples.length) setSetting(db, "taste_style_seed", JSON.stringify(examples));
  setSetting(db, "taste_weights_after", stamp);
  db.exec("DELETE FROM people_flow");
  db.exec("DELETE FROM x_chats");
  db.exec("DELETE FROM network_picks");
  const freshFeed = path.join(feedDir);
  fs.mkdirSync(freshFeed, { recursive: true });
  const day = istDate(now);
  fs.writeFileSync(path.join(freshFeed, "network5_pool.json"), `${JSON.stringify({ generated_at: stamp, date: day, pool: [] })}\n`);
  fs.writeFileSync(path.join(freshFeed, "vb_replies_sync.json"), `${JSON.stringify({ generated_at: stamp, vb_replies: [], replies_to_vb: [], skipped: [] })}\n`);
  fs.writeFileSync(path.join(root, "data", "suggested_replies.json"), `${JSON.stringify({ generated_at: stamp, date: day, by_post_id: {} })}\n`);
  const taste = rebuildTaste(db, now);
  writeTaste(taste, root);
  setSetting(db, "people_reset_at", stamp);
  setSetting(db, "people_reset_archive", archiveDir);
  setSetting(db, "people_cadence_archived", "1");
  setSetting(db, "discovery_hold", "1");
  setSetting(db, "vb_sync_day", istDate(now));
  setSetting(db, "people_pool_stamp", stamp);
  if (options.publish) options.publish(taste);
  return { archiveDir, already: false };
}
