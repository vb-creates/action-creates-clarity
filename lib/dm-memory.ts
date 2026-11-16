import type { DB } from "./db";
import { all, get, run, str } from "./sql";

export type MemoryFields = {
  said: string;
  goals: string;
  problems: string;
  promises: string;
  excitement: string;
  valueGiven: string;
  asks: string;
  responses: string;
  newsletterAttribution: string;
};

export type RatingTally = { yes: number; yes_after_edit: number; no: number };

const EMPTY_MEMORY: MemoryFields = {
  said: "",
  goals: "",
  problems: "",
  promises: "",
  excitement: "",
  valueGiven: "",
  asks: "",
  responses: "",
  newsletterAttribution: "",
};

export function readMemory(db: DB, personId: number): MemoryFields {
  const row = get(db, "SELECT * FROM dm_memory WHERE person_id = ?", [personId]);
  if (!row) return { ...EMPTY_MEMORY };
  return {
    said: str(row.said),
    goals: str(row.goals),
    problems: str(row.problems),
    promises: str(row.promises),
    excitement: str(row.excitement),
    valueGiven: str(row.value_given),
    asks: str(row.asks),
    responses: str(row.responses),
    newsletterAttribution: str(row.newsletter_attribution),
  };
}

export function saveMemory(db: DB, personId: number, fields: MemoryFields, at: string): void {
  run(db, `INSERT INTO dm_memory (person_id, said, goals, problems, promises, excitement, value_given, asks, responses, newsletter_attribution, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(person_id) DO UPDATE SET said = excluded.said, goals = excluded.goals, problems = excluded.problems,
      promises = excluded.promises, excitement = excluded.excitement, value_given = excluded.value_given,
      asks = excluded.asks, responses = excluded.responses, newsletter_attribution = excluded.newsletter_attribution, updated_at = excluded.updated_at`, [
    personId, fields.said, fields.goals, fields.problems, fields.promises, fields.excitement, fields.valueGiven, fields.asks, fields.responses, fields.newsletterAttribution, at,
  ]);
}

export function saveRating(db: DB, personId: number, rating: string, text: string, at: string): void {
  if (rating !== "yes" && rating !== "yes_after_edit" && rating !== "no") return;
  run(db, "INSERT INTO dm_ratings (person_id, rating, text, created_at) VALUES (?, ?, ?, ?)", [personId, rating, text, at]);
}

export function ratingTally(db: DB): RatingTally {
  const tally: RatingTally = { yes: 0, yes_after_edit: 0, no: 0 };
  for (const row of all(db, "SELECT rating, COUNT(*) AS n FROM dm_ratings GROUP BY rating")) {
    const rating = str(row.rating);
    if (rating === "yes" || rating === "yes_after_edit" || rating === "no") tally[rating] = Number(row.n);
  }
  return tally;
}

export function snoozePerson(db: DB, personId: number, untilDay: string): void {
  run(db, "INSERT INTO dm_snooze (person_id, until_day) VALUES (?, ?) ON CONFLICT(person_id) DO UPDATE SET until_day = excluded.until_day", [personId, untilDay]);
}

export function clearSnooze(db: DB, personId: number): void {
  run(db, "DELETE FROM dm_snooze WHERE person_id = ?", [personId]);
}

export function brainHidden(db: DB, personId: number, today: string): boolean {
  if (get(db, "SELECT event_id FROM tap_events WHERE person_id = ? AND action = 'no_dm'", [personId])) return true;
  const snooze = get(db, "SELECT until_day FROM dm_snooze WHERE person_id = ?", [personId]);
  return Boolean(snooze && str(snooze.until_day) > today);
}
