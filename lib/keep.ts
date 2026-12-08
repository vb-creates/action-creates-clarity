import type { DB } from "./db";
import { createPerson, getPersonByHandle } from "./db";
import { istDate } from "./ist";
import { all, get, run, str } from "./sql";

export type KeepPerson = {
  id: number;
  name: string;
  handle: string;
  why: string;
  interests: string;
  lastEngagedOn: string;
  remindDays: number;
  addedOn: string;
};

export function addKeep(db: DB, input: { handle: string; name?: string; why: string; interests?: string; remindDays?: number }, now = new Date()): KeepPerson {
  const handle = input.handle.trim().replace(/^@+/, "");
  if (!handle) throw new Error("Add a handle.");
  const existing = getPersonByHandle(db, handle);
  const person = existing || createPerson(db, { handle, name: input.name || handle }, now);
  const day = istDate(now);
  run(db, `INSERT INTO keep_engaging (person_id, why, interests, last_engaged_on, remind_days, added_on)
    VALUES (?, ?, ?, '', ?, ?)
    ON CONFLICT(person_id) DO UPDATE SET why = excluded.why, interests = excluded.interests, remind_days = excluded.remind_days`, [
    person.id, input.why.trim(), (input.interests || "").trim(), Math.max(0, Number(input.remindDays || 0)), day,
  ]);
  return listKeep(db).find((item) => item.id === person.id)!;
}

export function listKeep(db: DB): KeepPerson[] {
  return all(db, `SELECT people.id, people.name, people.handle, keep_engaging.why, keep_engaging.interests,
      keep_engaging.last_engaged_on, keep_engaging.remind_days, keep_engaging.added_on
    FROM keep_engaging JOIN people ON people.id = keep_engaging.person_id
    ORDER BY COALESCE(NULLIF(keep_engaging.last_engaged_on, ''), keep_engaging.added_on) DESC, people.handle`).map((row) => ({
    id: Number(row.id),
    name: str(row.name),
    handle: str(row.handle),
    why: str(row.why),
    interests: str(row.interests),
    lastEngagedOn: str(row.last_engaged_on),
    remindDays: Number(row.remind_days || 0),
    addedOn: str(row.added_on),
  }));
}

export function markEngaged(db: DB, personId: number, day = istDate()): void {
  run(db, "UPDATE keep_engaging SET last_engaged_on = ? WHERE person_id = ?", [day, personId]);
}

export function leaveKeep(db: DB, personId: number): void {
  run(db, "DELETE FROM keep_engaging WHERE person_id = ?", [personId]);
}

export function inKeep(db: DB, personId: number): boolean {
  return Boolean(get(db, "SELECT person_id FROM keep_engaging WHERE person_id = ?", [personId]));
}
