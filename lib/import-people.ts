import fs from "node:fs";
import path from "node:path";
import type { DB } from "./db";
import { createPerson, getPersonByHandle } from "./db";
import { istDate } from "./ist";
import { all, get, run, str } from "./sql";
import { normalizeHandle, profileUrlFor } from "./text";

export const DM_IMPORT_NOTE = "Imported: DM already happened (from Reply guy log)";
export const DEFAULT_PEOPLE_IMPORT = path.join("data", "import", "reply_guy_people.json");

export type ImportCounts = {
  people: number;
  active: number;
  inConversation: number;
};

type Exchange = { date?: unknown; side?: unknown; type?: unknown; link?: unknown; note?: unknown };
type RawPerson = {
  handle?: unknown;
  display_name?: unknown;
  profile_url?: unknown;
  x_user_id?: unknown;
  stage?: unknown;
  first_contact_date?: unknown;
  links?: unknown;
  exchanges?: unknown;
  last_reply_at?: unknown;
  dm_happened?: unknown;
  notes?: unknown;
};

export function importPeopleFile(db: DB, file = DEFAULT_PEOPLE_IMPORT, now = new Date()): ImportCounts {
  const raw = fs.readFileSync(path.resolve(file), "utf8");
  return importPeopleJson(db, raw, now);
}

export function importPeopleJson(db: DB, raw: string, now = new Date()): ImportCounts {
  const parsed = JSON.parse(raw) as { people?: unknown };
  if (!Array.isArray(parsed.people)) throw new Error("JSON needs a people list.");
  const today = istDate(now);
  for (const row of parsed.people) {
    if (!row || typeof row !== "object") continue;
    upsertPerson(db, row as RawPerson, today, now);
  }
  return statusCounts(db);
}

function upsertPerson(db: DB, row: RawPerson, today: string, now: Date): void {
  const handle = cleanHandle(row.handle);
  if (!handle) return;
  const name = text(row.display_name);
  const profile = text(row.profile_url) || profileUrlFor(handle);
  const xUserId = text(row.x_user_id);
  const personId = ensureImportedPerson(db, handle, name, profile, now);
  if (xUserId && !text(get(db, "SELECT x_user_id FROM people WHERE id = ?", [personId])?.x_user_id)) {
    run(db, "UPDATE people SET x_user_id = ? WHERE id = ?", [xUserId, personId]);
  }
  const existing = get(db, "SELECT person_id, context_notes FROM cadence WHERE person_id = ?", [personId]);
  const notes = text(row.notes);
  const links = Array.isArray(row.links) ? row.links.map(text).filter(Boolean).join("\n") : "";
  const stage = text(row.stage);
  const firstContact = text(row.first_contact_date);
  const lastReplyAt = text(row.last_reply_at);
  if (!existing) {
    const dm = row.dm_happened === true;
    run(
      db,
      `INSERT INTO cadence (
        person_id, status, stage, public_touches, next_public_on, engaged, day1_due, day1_sent_on,
        day4_due, day4_sent_on, replied, newsletter_topic, context_what, context_interests, context_goals,
        context_notes, screenshot_path, source_url, follow_up_on, agree_reply, nuance_reply, perspective_reply, resource_reply,
        last_reply_at, original_stage, source_links, first_contact
      ) VALUES (?, ?, ?, 0, '', 1, ?, '', '', '', ?, 0, '', '', '', ?, '', '', '', '', '', '', '', ?, ?, ?, ?)`,
      [
        personId,
        dm ? "in_conversation" : "active",
        dm ? "conversation" : "dm",
        dm ? "" : today,
        dm ? 1 : 0,
        notes,
        lastReplyAt,
        stage,
        links,
        firstContact,
      ],
    );
    if (dm) insertNoteOnce(db, personId, DM_IMPORT_NOTE, now);
  } else if (!text(existing.context_notes) && notes) {
    run(db, "UPDATE cadence SET context_notes = ? WHERE person_id = ?", [notes, personId]);
  }
  run(
    db,
    `UPDATE cadence SET last_reply_at = ?, original_stage = ?, source_links = ?, first_contact = ?
     WHERE person_id = ?`,
    [lastReplyAt, stage, links, firstContact, personId],
  );
  if (Array.isArray(row.exchanges)) {
    for (const item of row.exchanges) {
      if (!item || typeof item !== "object") continue;
      const exchange = item as Exchange;
      run(
        db,
        `INSERT INTO cadence_exchanges (person_id, exchange_date, side, kind, link, note)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(person_id, link, exchange_date) DO NOTHING`,
        [personId, text(exchange.date), text(exchange.side), text(exchange.type), text(exchange.link), text(exchange.note)],
      );
    }
  }
}

function ensureImportedPerson(db: DB, handle: string, name: string, profile: string, now: Date): number {
  const found = getPersonByHandle(db, handle);
  if (found) return found.id;
  const person = createPerson(db, { handle, name: name || handle }, now);
  if (profile && profile !== person.profileUrl) {
    run(db, "UPDATE people SET profile_url = ? WHERE id = ?", [profile, person.id]);
  }
  return person.id;
}

function insertNoteOnce(db: DB, personId: number, body: string, now: Date): void {
  const existing = get(db, "SELECT id FROM cadence_notes WHERE person_id = ? AND body = ?", [personId, body]);
  if (existing) return;
  run(db, "INSERT INTO cadence_notes (person_id, body, created_at) VALUES (?, ?, ?)", [personId, body, now.toISOString()]);
}

export function statusCounts(db: DB): ImportCounts {
  const rows = all(db, "SELECT status, COUNT(*) AS n FROM cadence GROUP BY status");
  let active = 0;
  let inConversation = 0;
  let people = 0;
  for (const row of rows) {
    const n = Number(row.n || 0);
    people += n;
    if (str(row.status) === "active") active = n;
    if (str(row.status) === "in_conversation") inConversation = n;
  }
  return { people, active, inConversation };
}

export function listExchanges(db: DB, personId: number): Array<{ id: number; date: string; side: string; kind: string; link: string; note: string }> {
  return all(db, "SELECT * FROM cadence_exchanges WHERE person_id = ? ORDER BY exchange_date, id", [personId]).map((row) => ({
    id: Number(row.id),
    date: str(row.exchange_date),
    side: str(row.side),
    kind: str(row.kind),
    link: str(row.link),
    note: str(row.note),
  }));
}

function cleanHandle(value: unknown): string {
  const handle = text(value).replace(/^@/, "");
  if (!handle) return "";
  try {
    return normalizeHandle(handle);
  } catch {
    return "";
  }
}

function text(value: unknown): string {
  if (value == null) return "";
  return String(value).trim();
}
