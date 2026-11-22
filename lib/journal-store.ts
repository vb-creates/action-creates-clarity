import type { DB } from "./db";
import { istDate, istStamp } from "./ist";

export type JournalChange = { key: string; base: string | null; body: string };
export class JournalConflict extends Error {}

export function validChange(value: unknown): value is JournalChange {
  if (!value || typeof value !== "object") return false;
  return "key" in value && typeof value.key === "string" &&
    /^(?:id:[1-9]\d*|draft:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.test(value.key) &&
    "body" in value && typeof value.body === "string" &&
    "base" in value && (value.base === null || typeof value.base === "string");
}

export function persistJournal(db: DB, change: JournalChange, now = new Date()) {
  const { key, body, base } = change;
  const stamp = istStamp(now).replace("+05:30", now.toISOString().slice(19, 23) + "+05:30");
  db.exec("BEGIN IMMEDIATE");
  try {
    const existing = key.startsWith("id:")
      ? db.prepare("SELECT id, body FROM content_journal WHERE id = ?").get(key.slice(3))
      : db.prepare("SELECT id, body FROM content_journal WHERE source = ?").get(key);
    let id: number;
    if (existing) {
      id = Number(existing.id);
      if (existing.body !== body) {
        if (existing.body !== base) throw new JournalConflict();
        db.prepare("UPDATE content_journal SET body = ?, updated_at = ? WHERE id = ?").run(body, stamp, id);
      }
    } else {
      if (!key.startsWith("draft:") || base !== null) throw new JournalConflict();
      id = Number(db.prepare("INSERT INTO content_journal(day,body,source,created_at,updated_at) VALUES(?,?,?,?,?)")
        .run(istDate(now), body, key, stamp, stamp).lastInsertRowid);
    }
    db.exec("COMMIT");
    return id;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
