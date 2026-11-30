import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DB } from "./db";
import { createPerson, getPersonByHandle } from "./db";
import { refreshWaitingReturn } from "./public-return";
import { stageFromExchanges } from "./cadence";
import { applyPersonDrafts } from "./feed-draft";
import { saveFeedPlacement } from "./queues";
import { shiftDay, istDate } from "./ist";
import { all, get, run, setSetting, str } from "./sql";
import { emptySkipCounts, noteResetSkips, tallyResetStamp } from "./discovery";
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
  next_draft?: unknown;
  suggestions?: unknown;
};

export function importPeopleFile(db: DB, file = DEFAULT_PEOPLE_IMPORT, now = new Date()): ImportCounts {
  const raw = fs.readFileSync(path.resolve(file), "utf8");
  return importPeopleJson(db, raw, now);
}

function latestInteraction(row: RawPerson): string {
  const candidates: unknown[] = [row.last_reply_at, (row as { last_interaction_at?: unknown }).last_interaction_at, row.first_contact_date];
  if (Array.isArray(row.exchanges)) {
    for (const item of row.exchanges) {
      if (item && typeof item === "object") candidates.push((item as Exchange).date);
    }
  }
  let best = "";
  let bestMs = -Infinity;
  let saw = false;
  for (const value of candidates) {
    if (typeof value !== "string" || !value.trim()) continue;
    saw = true;
    const ms = Date.parse(value);
    if (!Number.isFinite(ms)) continue;
    if (ms >= bestMs) {
      bestMs = ms;
      best = value;
    }
  }
  return saw ? best : "";
}

export function importPeopleJson(db: DB, raw: string, now = new Date()): ImportCounts & { excludedBeforeReset: number; excludedMissingTimestamp: number } {
  const parsed = JSON.parse(raw) as { people?: unknown };
  if (!Array.isArray(parsed.people)) throw new Error("JSON needs a people list.");
  const today = istDate(now);
  const skipped = emptySkipCounts();
  for (const row of parsed.people) {
    if (!row || typeof row !== "object") continue;
    if (!tallyResetStamp(db, latestInteraction(row as RawPerson), skipped)) continue;
    upsertPerson(db, row as RawPerson, today, now);
  }
  noteResetSkips(db, "reply_guy", skipped);
  return { ...statusCounts(db), excludedBeforeReset: skipped.before, excludedMissingTimestamp: skipped.missing };
}

function upsertPerson(db: DB, row: RawPerson, today: string, now: Date, schemaVersion = 0): number {
  const handle = cleanHandle(row.handle);
  if (!handle) return 0;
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
  const exchanges = Array.isArray(row.exchanges) ? row.exchanges.filter((item) => item && typeof item === "object") as Exchange[] : [];
  const placed = stageFromExchanges(exchanges.map((item) => ({ side: text(item.side), date: text(item.date) })));
  const day = placed.qualificationDay || parseLeadingDay(lastReplyAt);
  if (!existing) {
    const dm = row.dm_happened === true;
    const qualified = !dm && placed.qualified;
    run(
      db,
      `INSERT INTO cadence (
        person_id, status, stage, public_touches, next_public_on, engaged, day1_due, day1_sent_on,
        day4_due, day4_sent_on, replied, newsletter_topic, context_what, context_interests, context_goals,
        context_notes, screenshot_path, source_url, follow_up_on, agree_reply, nuance_reply, perspective_reply, resource_reply,
        last_reply_at, original_stage, source_links, first_contact
      ) VALUES (?, ?, ?, ?, '', ?, ?, '', ?, '', ?, 0, '', '', '', ?, '', '', '', '', '', '', '', ?, ?, ?, ?)`,
      [
        personId,
        dm ? "in_conversation" : placed.dormant ? "dormant" : "active",
        dm ? "conversation" : qualified ? "dm" : "engaging",
        placed.publicTouches,
        qualified || dm ? 1 : 0,
        qualified && day ? shiftDay(day, 1) : "",
        qualified && day ? shiftDay(day, 4) : "",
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
         ON CONFLICT(person_id, link, exchange_date, side) DO NOTHING`,
        [personId, text(exchange.date), text(exchange.side), text(exchange.type), text(exchange.link), text(exchange.note)],
      );
    }
  }
  restageFromStored(db, personId);
  const wrote = applyPersonDrafts(db, personId, row, text(row.last_reply_at));
  placePerson(db, personId, row, schemaVersion, today);
  return wrote;
}

function restageFromStored(db: DB, personId: number): void {
  const row = get(db, "SELECT status, stage, day1_due, day1_sent_on, last_reply_at FROM cadence WHERE person_id = ?", [personId]);
  if (!row || str(row.status) !== "active" || str(row.day1_sent_on)) return;
  if (get(db, "SELECT id FROM cadence_assets WHERE person_id = ? LIMIT 1", [personId])) return;
  if (str(row.stage) === "dm" && str(row.day1_due)) return;
  const exchanges = all(db, "SELECT side, exchange_date FROM cadence_exchanges WHERE person_id = ?", [personId]);
  const placed = stageFromExchanges(exchanges.map((item) => ({ side: str(item.side), date: str(item.exchange_date) })));
  const day = placed.qualificationDay || parseLeadingDay(str(row.last_reply_at));
  run(
    db,
    `UPDATE cadence SET status = ?, stage = ?, public_touches = ?, engaged = ?, day1_due = ?, day4_due = ?, next_public_on = ?
     WHERE person_id = ?`,
    [
      placed.dormant ? "dormant" : "active",
      placed.qualified ? "dm" : "engaging",
      placed.publicTouches,
      placed.qualified ? 1 : 0,
      placed.qualified && day ? shiftDay(day, 1) : "",
      placed.qualified && day ? shiftDay(day, 4) : "",
      "",
      personId,
    ],
  );
}

function placePerson(db: DB, personId: number, row: RawPerson, schemaVersion: number, today: string): void {
  const cadence = get(db, "SELECT day1_due, day1_sent_on, day4_due, day4_sent_on, next_public_on FROM cadence WHERE person_id = ?", [personId]);
  run(db, "UPDATE cadence SET feed_dm = ? WHERE person_id = ?", [feedDmJson(row as Record<string, unknown>), personId]);
  saveFeedPlacement(db, personId, row as Record<string, unknown>, schemaVersion, today, {
    day1Due: str(cadence?.day1_due),
    day1Sent: str(cadence?.day1_sent_on),
    day4Due: str(cadence?.day4_due),
    day4Sent: str(cadence?.day4_sent_on),
    nextPublicOn: str(cadence?.next_public_on),
  });
  refreshWaitingReturn(db, personId);
}

function feedDmJson(person: Record<string, unknown>): string {
  const cadence = person.cadence && typeof person.cadence === "object" && !Array.isArray(person.cadence) ? person.cadence as Record<string, unknown> : null;
  const drafts = person.dm_drafts && typeof person.dm_drafts === "object" && !Array.isArray(person.dm_drafts) ? person.dm_drafts as Record<string, unknown> : null;
  return JSON.stringify({
    stage: text(person.stage),
    cadence_status: person.cadence_status == null ? null : text(person.cadence_status),
    do_not_engage: person.do_not_engage === true,
    dm_happened: person.dm_happened === true,
    cadence: cadence
      ? {
          stage: cadence.stage == null ? null : text(cadence.stage),
          engaged_back_at: cadence.engaged_back_at == null ? null : text(cadence.engaged_back_at),
          dm_sent_at: cadence.dm_sent_at == null ? null : text(cadence.dm_sent_at),
          followup_sent_at: cadence.followup_sent_at == null ? null : text(cadence.followup_sent_at),
          next_due: cadence.next_due == null ? null : text(cadence.next_due),
          second_value_at: cadence.second_value_at == null ? null : text(cadence.second_value_at),
          sell_sent_at: cadence.sell_sent_at == null ? null : text(cadence.sell_sent_at),
        }
      : null,
    dm_drafts: drafts ? { day1: drafts.day1 ?? null, day4: drafts.day4 ?? null, sell: drafts.sell ?? null } : null,
    dm_drafts_by_option: person.dm_drafts_by_option && typeof person.dm_drafts_by_option === "object" ? person.dm_drafts_by_option : null,
    dm_context: dmContextJson(person.dm_context),
    profile: person.profile && typeof person.profile === "object" ? person.profile : null,
    fit: person.fit && typeof person.fit === "object" ? person.fit : null,
    dm_brain: person.dm_brain && typeof person.dm_brain === "object" ? person.dm_brain : null,
    to_reply: toReplyRows(person),
  });
}

function dmContextJson(value: unknown): { why_dm: string; what_to_send: string; history: unknown[] } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  return {
    why_dm: text(row.why_dm),
    what_to_send: text(row.what_to_send),
    history: Array.isArray(row.history) ? row.history : [],
  };
}

function toReplyRows(person: Record<string, unknown>): Array<{ kind: string; surfaced_at: string; tweet_ids: string[] }> {
  const suggestions = Array.isArray(person.suggestions) ? person.suggestions : [];
  const rows: Array<{ kind: string; surfaced_at: string; tweet_ids: string[] }> = [];
  for (const item of suggestions) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const kind = text(row.kind);
    if (kind !== "new_person" && kind !== "followup") continue;
    const drafts = Array.isArray(row.drafts) ? row.drafts : [];
    if (!drafts.length) continue;
    const tweetIds = drafts.map((draft) => {
      if (!draft || typeof draft !== "object") return "";
      const target = (draft as Record<string, unknown>).reply_target;
      if (!target || typeof target !== "object") return "";
      return text((target as Record<string, unknown>).tweet_id);
    }).filter((id) => /^\d+$/.test(id));
    rows.push({ kind, surfaced_at: text(row.surfaced_at), tweet_ids: tweetIds });
  }
  return rows;
}

function parseLeadingDay(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})(?:T.*)?$/.exec(value.trim());
  return match ? match[1] : "";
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

export type SyncCounts = {
  new: number;
  updated: number;
  unchanged: number;
  drafts: number;
  rejected: Array<{ index: number; handle: string; reason: string }>;
};

export function syncPeopleJson(db: DB, raw: string, now = new Date()): SyncCounts {
  const parsed = JSON.parse(raw) as { people?: unknown; schema_version?: unknown; queues?: { counts?: unknown } };
  if (!parsed || !Array.isArray(parsed.people)) throw new Error("JSON needs a people list.");
  const schemaVersion = Number(parsed.schema_version) || 0;
  if (parsed.queues && typeof parsed.queues === "object") {
    const counts = parsed.queues.counts && typeof parsed.queues.counts === "object" ? parsed.queues.counts : parsed.queues;
    setSetting(db, "feed_queue_counts", JSON.stringify(counts));
  }
  const result: SyncCounts = { new: 0, updated: 0, unchanged: 0, drafts: 0, rejected: [] };
  parsed.people.forEach((row, index) => {
    const reason = rejectReason(row);
    const handle = row && typeof row === "object" ? text((row as RawPerson).handle) : "";
    if (reason) {
      result.rejected.push({ index, handle, reason });
      return;
    }
    const person = row as RawPerson;
    const hash = createHash("sha256").update(stable(person)).digest("hex");
    const id = text(person.x_user_id);
    const clean = cleanHandle(person.handle);
    const found = findPerson(db, clean, id);
    const currentHash = found ? text(get(db, "SELECT feed_hash FROM cadence WHERE person_id = ?", [found.id])?.feed_hash) : "";
    if (found && currentHash === hash) {
      const status = text(get(db, "SELECT status FROM cadence WHERE person_id = ?", [found.id])?.status);
      if (status !== "opt_out" && status !== "dormant") {
        result.drafts += applyPersonDrafts(db, found.id, person, text(person.last_reply_at));
      }
      placePerson(db, found.id, person, schemaVersion, istDate(now));
      result.unchanged += 1;
      return;
    }
    if (found && clean && found.handle !== clean) {
      const taken = getPersonByHandle(db, clean);
      if (!taken || taken.id === found.id) run(db, "UPDATE people SET handle = ?, profile_url = ? WHERE id = ?", [clean, text(person.profile_url) || `https://x.com/${clean}`, found.id]);
    }
    result.drafts += upsertPerson(db, person, istDate(now), now, schemaVersion);
    const saved = findPerson(db, cleanHandle(person.handle) || found?.handle || "", id);
    if (saved) run(db, "UPDATE cadence SET feed_hash = ? WHERE person_id = ?", [hash, saved.id]);
    if (found) result.updated += 1;
    else result.new += 1;
  });
  return result;
}

function rejectReason(row: unknown): string {
  if (!row || typeof row !== "object") return "Row is not an object.";
  const person = row as RawPerson;
  const handle = cleanHandle(person.handle);
  const id = text(person.x_user_id);
  if (!handle && !id) return "Missing handle and x_user_id.";
  if (person.exchanges != null && !Array.isArray(person.exchanges)) return "Exchanges must be a list.";
  if (Array.isArray(person.exchanges)) {
    for (const item of person.exchanges) {
      if (!item || typeof item !== "object") return "An exchange is not an object.";
      const side = text((item as Exchange).side);
      if (side && side !== "vb" && side !== "them") return `Unknown side ${side}.`;
    }
  }
  return "";
}

function findPerson(db: DB, handle: string, xUserId: string): { id: number; handle: string } | null {
  if (xUserId) {
    const row = get(db, "SELECT id, handle FROM people WHERE x_user_id = ?", [xUserId]);
    if (row) return { id: Number(row.id), handle: str(row.handle) };
  }
  if (!handle) return null;
  const person = getPersonByHandle(db, handle);
  return person ? { id: person.id, handle: person.handle } : null;
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stable(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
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
