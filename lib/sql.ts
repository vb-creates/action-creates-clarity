import type { SQLInputValue } from "node:sqlite";
import type { DB } from "./db";

export type Row = Record<string, SQLInputValue | bigint | undefined>;

export function all(db: DB, sql: string, params: SQLInputValue[] = []): Row[] {
  return db.prepare(sql).all(...params) as Row[];
}

export function get(db: DB, sql: string, params: SQLInputValue[] = []): Row | undefined {
  return db.prepare(sql).get(...params) as Row | undefined;
}

export function run(db: DB, sql: string, params: SQLInputValue[] = []): number {
  return Number(db.prepare(sql).run(...params).lastInsertRowid);
}

export function str(value: unknown): string {
  if (value == null) return "";
  return String(value);
}

export function getSetting(db: DB, key: string): string {
  return str(get(db, "SELECT value FROM settings WHERE key = ?", [key])?.value);
}

export function setSetting(db: DB, key: string, value: string): void {
  run(
    db,
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value],
  );
}
