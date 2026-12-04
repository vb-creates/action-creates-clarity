// Every read and write. Each function takes an optional last `db` so tests can pass
// their own database.

import { deriveState } from "./cadence";
import { localDay, nowIso } from "./dates";
import { getDb, type DB } from "./db";
import { cleanHandle } from "./links";
import {
  DEFAULT_PROFILE,
  type BlockedAccount,
  type EventKind,
  type JournalEntry,
  type MyPost,
  type MyPostStatus,
  type Person,
  type PersonEvent,
  type PersonView,
  type Profile,
  type Target,
  type TargetStatus,
  type VoiceSample,
  type VoiceSource,
} from "./types";

type Row = Record<string, unknown>;
type Param = string | number | null;

const PROFILE_KEY = "profile";
const BLOCKS_KEY = "blocked_accounts";
const DEFAULT_SAMPLE_LIMIT = 200;
const DEFAULT_JOURNAL_LIMIT = 50;
// Children before parents, so emptying them in this order never trips a foreign key.
const TABLES = ["candidates", "targets", "events", "people", "my_posts", "journal", "voice_samples", "settings"];

function all(db: DB, sql: string, ...params: Param[]): Row[] {
  return db.prepare(sql).all(...params) as Row[];
}

function one(db: DB, sql: string, ...params: Param[]): Row | undefined {
  return db.prepare(sql).get(...params) as Row | undefined;
}

function run(db: DB, sql: string, ...params: Param[]): void {
  db.prepare(sql).run(...params);
}

/** Runs an `INSERT … RETURNING *` and gives back the new row. */
function insert(db: DB, sql: string, ...params: Param[]): Row {
  return db.prepare(sql).get(...params) as Row;
}

function clean(value: string | undefined): string {
  return (value ?? "").trim();
}

// profile

export function getProfile(db: DB = getDb()): Profile {
  const row = one(db, "SELECT value FROM settings WHERE key = ?", PROFILE_KEY);
  const saved: Partial<Profile> = row ? JSON.parse(String(row.value)) : {};
  return { ...structuredClone(DEFAULT_PROFILE), ...saved };
}

export function saveProfile(patch: Partial<Profile>, db: DB = getDb()): Profile {
  const profile = { ...getProfile(db), ...patch };
  run(
    db,
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    PROFILE_KEY,
    JSON.stringify(profile),
  );
  return profile;
}

// blocks

export function listBlocked(db: DB = getDb()): BlockedAccount[] {
  const row = one(db, "SELECT value FROM settings WHERE key = ?", BLOCKS_KEY);
  return row ? (JSON.parse(String(row.value)) as BlockedAccount[]) : [];
}

function sameAccount(block: BlockedAccount, account: { handle?: string; xUserId?: string }): boolean {
  const handle = cleanHandle(account.handle ?? "").toLowerCase();
  const id = account.xUserId ?? "";
  return (handle !== "" && block.handle === handle) || (id !== "" && block.xUserId === id);
}

/** Finds the block for this account, matching on handle or X id. */
export function findBlock(
  account: { handle?: string; xUserId?: string },
  blocks: BlockedAccount[] = listBlocked(),
): BlockedAccount | null {
  return blocks.find((block) => sameAccount(block, account)) ?? null;
}

export function isBlocked(account: { handle?: string; xUserId?: string }, db: DB = getDb()): boolean {
  return findBlock(account, listBlocked(db)) !== null;
}

/** Adds a permanent block. Returns false when the account was already blocked. */
export function blockAccount(
  input: { handle?: string; xUserId?: string; reason: string; source: string },
  db: DB = getDb(),
): boolean {
  const handle = cleanHandle(input.handle ?? "").toLowerCase();
  const xUserId = input.xUserId ?? "";
  if (!handle && !xUserId) return false;
  const blocks = listBlocked(db);
  if (findBlock({ handle, xUserId }, blocks)) return false;
  blocks.push({ handle, xUserId, reason: input.reason, source: input.source, at: nowIso() });
  run(
    db,
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
    BLOCKS_KEY,
    JSON.stringify(blocks),
  );
  return true;
}

// voice

function toVoiceSample(row: Row): VoiceSample {
  return {
    id: Number(row.id),
    text: String(row.text),
    source: row.source as VoiceSource,
    createdAt: String(row.created_at),
  };
}

/** Newest first. */
export function listVoiceSamples(limit: number = DEFAULT_SAMPLE_LIMIT, db: DB = getDb()): VoiceSample[] {
  return all(db, "SELECT * FROM voice_samples ORDER BY created_at DESC, id DESC LIMIT ?", limit).map(toVoiceSample);
}

/** Trims the text. Skips empty text and exact duplicates. */
export function addVoiceSample(text: string, source: VoiceSource, db: DB = getDb()): void {
  const trimmed = text.trim();
  if (!trimmed || one(db, "SELECT id FROM voice_samples WHERE text = ?", trimmed)) return;
  run(db, "INSERT INTO voice_samples (text, source, created_at) VALUES (?, ?, ?)", trimmed, source, nowIso());
}

export function deleteVoiceSample(id: number, db: DB = getDb()): void {
  run(db, "DELETE FROM voice_samples WHERE id = ?", id);
}

// people

type PersonInput = { handle: string; name?: string; xUserId?: string; avatarUrl?: string; note?: string };

function toPerson(row: Row): Person {
  return {
    id: Number(row.id),
    handle: String(row.handle),
    name: String(row.name),
    xUserId: String(row.x_user_id),
    avatarUrl: String(row.avatar_url),
    note: String(row.note),
    createdAt: String(row.created_at),
  };
}

function insertPerson(handle: string, input: PersonInput, db: DB): Person {
  const row = insert(
    db,
    "INSERT INTO people (handle, name, x_user_id, avatar_url, note, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *",
    handle,
    clean(input.name),
    clean(input.xUserId),
    clean(input.avatarUrl),
    clean(input.note),
    nowIso(),
  );
  const person = toPerson(row);
  addEvent(person.id, "added", {}, db);
  return person;
}

function fillEmptyFields(person: Person, input: PersonInput, db: DB): Person {
  const filled: Person = {
    ...person,
    name: person.name || clean(input.name),
    xUserId: person.xUserId || clean(input.xUserId),
    avatarUrl: person.avatarUrl || clean(input.avatarUrl),
    note: person.note || clean(input.note),
  };
  run(
    db,
    "UPDATE people SET name = ?, x_user_id = ?, avatar_url = ?, note = ? WHERE id = ?",
    filled.name,
    filled.xUserId,
    filled.avatarUrl,
    filled.note,
    filled.id,
  );
  return filled;
}

/**
 * Matches on handle, case-insensitive, ignoring "@". A new person also gets an `added`
 * event. An existing person only has empty fields filled in; nothing is overwritten.
 */
export function upsertPerson(input: PersonInput, db: DB = getDb()): Person {
  const handle = cleanHandle(input.handle);
  if (!handle) throw new Error("A handle is needed to add a person.");
  const existing = one(db, "SELECT * FROM people WHERE lower(handle) = lower(?)", handle);
  return existing ? fillEmptyFields(toPerson(existing), input, db) : insertPerson(handle, input, db);
}

/** A blocked person never comes due, whatever their history says; Undo cannot lift it. */
function toView(
  person: Person,
  events: PersonEvent[],
  openTarget: Target | null,
  today: string,
  blocks: BlockedAccount[],
): PersonView {
  const state = deriveState(events, openTarget !== null, today);
  const block = findBlock(person, blocks);
  if (!block) return { ...person, events, openTarget, state };
  const reason = `Blocked (${block.reason}). ACC will not suggest contacting them.`;
  return { ...person, events, openTarget, state: { ...state, stage: "opted_out", next: "none", due: null, reason } };
}

function newestOpenTarget(personId: number, db: DB): Target | null {
  const row = one(
    db,
    "SELECT * FROM targets WHERE person_id = ? AND status = 'open' ORDER BY created_at DESC, id DESC LIMIT 1",
    personId,
  );
  return row ? toTarget(row) : null;
}

export function getPerson(id: number, today: string = localDay(), db: DB = getDb()): PersonView | null {
  const row = one(db, "SELECT * FROM people WHERE id = ?", id);
  if (!row) return null;
  return toView(toPerson(row), listEvents(id, db), newestOpenTarget(id, db), today, listBlocked(db));
}

function eventsByPerson(db: DB): Map<number, PersonEvent[]> {
  const groups = new Map<number, PersonEvent[]>();
  for (const event of listAllEvents(db)) {
    const group = groups.get(event.personId) ?? [];
    group.push(event);
    groups.set(event.personId, group);
  }
  return groups;
}

function openTargetByPerson(db: DB): Map<number, Target> {
  const oldestFirst = all(db, "SELECT * FROM targets WHERE status = 'open' ORDER BY created_at, id").map(toTarget);
  return new Map(oldestFirst.map((target) => [target.personId, target]));
}

function lastActivity(person: PersonView): string {
  return person.state.lastActivityAt ?? person.createdAt;
}

/** Newest activity first. */
export function listPeople(today: string = localDay(), db: DB = getDb()): PersonView[] {
  const events = eventsByPerson(db);
  const openTargets = openTargetByPerson(db);
  const blocks = listBlocked(db);
  return all(db, "SELECT * FROM people ORDER BY id DESC")
    .map(toPerson)
    .map((person) => toView(person, events.get(person.id) ?? [], openTargets.get(person.id) ?? null, today, blocks))
    .sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)));
}

export function updatePersonNote(id: number, note: string, db: DB = getDb()): void {
  run(db, "UPDATE people SET note = ? WHERE id = ?", note.trim(), id);
}

/** Their targets and events go with them. */
export function deletePerson(id: number, db: DB = getDb()): void {
  run(db, "DELETE FROM people WHERE id = ?", id);
}

// targets (their posts)

function toTarget(row: Row): Target {
  return {
    id: Number(row.id),
    personId: Number(row.person_id),
    url: String(row.url),
    tweetId: String(row.tweet_id),
    text: String(row.text),
    status: row.status as TargetStatus,
    draft: String(row.draft),
    aiDrafts: JSON.parse(String(row.ai_drafts)),
    createdAt: String(row.created_at),
  };
}

/** The same tweetId for the same person returns the row that is already there. */
export function addTarget(
  personId: number,
  post: { url: string; tweetId: string; text: string },
  db: DB = getDb(),
): Target {
  const existing = one(db, "SELECT * FROM targets WHERE person_id = ? AND tweet_id = ?", personId, post.tweetId);
  if (existing) return toTarget(existing);
  const row = insert(
    db,
    "INSERT INTO targets (person_id, url, tweet_id, text, created_at) VALUES (?, ?, ?, ?, ?) RETURNING *",
    personId,
    post.url,
    post.tweetId,
    post.text,
    nowIso(),
  );
  return toTarget(row);
}

export function getTarget(id: number, db: DB = getDb()): Target | null {
  const row = one(db, "SELECT * FROM targets WHERE id = ?", id);
  return row ? toTarget(row) : null;
}

export function saveTargetDraft(id: number, draft: string, db: DB = getDb()): void {
  run(db, "UPDATE targets SET draft = ? WHERE id = ?", draft, id);
}

/** Also sets the working draft to the first AI draft when the draft is still empty. */
export function saveTargetAiDrafts(id: number, drafts: string[], db: DB = getDb()): void {
  run(
    db,
    "UPDATE targets SET ai_drafts = ?, draft = CASE WHEN draft = '' THEN ? ELSE draft END WHERE id = ?",
    JSON.stringify(drafts),
    drafts[0] ?? "",
    id,
  );
}

export function setTargetStatus(id: number, status: TargetStatus, db: DB = getDb()): void {
  run(db, "UPDATE targets SET status = ? WHERE id = ?", status, id);
}

// events

function toEvent(row: Row): PersonEvent {
  return {
    id: Number(row.id),
    personId: Number(row.person_id),
    kind: row.kind as EventKind,
    text: String(row.text),
    draftText: String(row.draft_text),
    url: String(row.url),
    at: String(row.at),
  };
}

export function addEvent(
  personId: number,
  kind: EventKind,
  fields: { text?: string; draftText?: string; url?: string; at?: string } = {},
  db: DB = getDb(),
): PersonEvent {
  const row = insert(
    db,
    "INSERT INTO events (person_id, kind, text, draft_text, url, at) VALUES (?, ?, ?, ?, ?, ?) RETURNING *",
    personId,
    kind,
    fields.text ?? "",
    fields.draftText ?? "",
    fields.url ?? "",
    fields.at ?? nowIso(),
  );
  return toEvent(row);
}

/** Oldest first. */
export function listEvents(personId: number, db: DB = getDb()): PersonEvent[] {
  return all(db, "SELECT * FROM events WHERE person_id = ? ORDER BY at, id", personId).map(toEvent);
}

/** Oldest first. */
export function listAllEvents(db: DB = getDb()): PersonEvent[] {
  return all(db, "SELECT * FROM events ORDER BY at, id").map(toEvent);
}

function reopenNewestRepliedTarget(personId: number, db: DB): void {
  run(
    db,
    `UPDATE targets SET status = 'open' WHERE id = (
       SELECT id FROM targets WHERE person_id = ? AND status = 'replied'
       ORDER BY created_at DESC, id DESC LIMIT 1
     )`,
    personId,
  );
}

/**
 * Removes the newest event that is not `added` or `note`. If it was `i_replied`, the
 * newest `replied` target of that person goes back to `open`.
 */
export function undoLastEvent(personId: number, db: DB = getDb()): PersonEvent | null {
  const row = one(
    db,
    "SELECT * FROM events WHERE person_id = ? AND kind NOT IN ('added', 'note') ORDER BY at DESC, id DESC LIMIT 1",
    personId,
  );
  if (!row) return null;
  const event = toEvent(row);
  run(db, "DELETE FROM events WHERE id = ?", event.id);
  if (event.kind === "i_replied") reopenNewestRepliedTarget(personId, db);
  return event;
}

// journal and the user's own posts

function toJournalEntry(row: Row): JournalEntry {
  return { id: Number(row.id), text: String(row.text), createdAt: String(row.created_at) };
}

function toMyPost(row: Row): MyPost {
  return {
    id: Number(row.id),
    journalId: row.journal_id === null ? null : Number(row.journal_id),
    draftText: String(row.draft_text),
    text: String(row.text),
    status: row.status as MyPostStatus,
    postedUrl: String(row.posted_url),
    createdAt: String(row.created_at),
    postedAt: row.posted_at === null ? null : String(row.posted_at),
  };
}

export function addJournal(text: string, db: DB = getDb()): JournalEntry {
  const row = insert(db, "INSERT INTO journal (text, created_at) VALUES (?, ?) RETURNING *", text.trim(), nowIso());
  return toJournalEntry(row);
}

/** Newest first. */
export function listJournal(limit: number = DEFAULT_JOURNAL_LIMIT, db: DB = getDb()): JournalEntry[] {
  return all(db, "SELECT * FROM journal ORDER BY created_at DESC, id DESC LIMIT ?", limit).map(toJournalEntry);
}

/** The text starts equal to the draft. */
export function addMyPost(input: { draftText: string; journalId?: number | null }, db: DB = getDb()): MyPost {
  const row = insert(
    db,
    "INSERT INTO my_posts (journal_id, draft_text, text, created_at) VALUES (?, ?, ?, ?) RETURNING *",
    input.journalId ?? null,
    input.draftText,
    input.draftText,
    nowIso(),
  );
  return toMyPost(row);
}

export function getMyPost(id: number, db: DB = getDb()): MyPost | null {
  const row = one(db, "SELECT * FROM my_posts WHERE id = ?", id);
  return row ? toMyPost(row) : null;
}

export function updateMyPostText(id: number, text: string, db: DB = getDb()): void {
  run(db, "UPDATE my_posts SET text = ? WHERE id = ?", text, id);
}

/** Also keeps the posted text as a `sent_post` voice sample. */
export function markMyPostPosted(id: number, input: { text: string; url?: string }, db: DB = getDb()): void {
  run(
    db,
    "UPDATE my_posts SET status = 'posted', text = ?, posted_url = ?, posted_at = ? WHERE id = ?",
    input.text,
    clean(input.url),
    nowIso(),
    id,
  );
  addVoiceSample(input.text, "sent_post", db);
}

export function dismissMyPost(id: number, db: DB = getDb()): void {
  run(db, "UPDATE my_posts SET status = 'dismissed' WHERE id = ?", id);
}

/** Newest first. Every status when none is given. */
export function listMyPosts(status?: MyPostStatus, db: DB = getDb()): MyPost[] {
  const rows = status
    ? all(db, "SELECT * FROM my_posts WHERE status = ? ORDER BY created_at DESC, id DESC", status)
    : all(db, "SELECT * FROM my_posts ORDER BY created_at DESC, id DESC");
  return rows.map(toMyPost);
}

// data

/** Every table as an array of its rows, keyed by table name. */
export function exportAll(db: DB = getDb()): Record<string, unknown> {
  return Object.fromEntries(TABLES.map((table) => [table, all(db, `SELECT * FROM ${table}`)]));
}

/** Empties every table. */
export function resetAll(db: DB = getDb()): void {
  for (const table of TABLES) db.exec(`DELETE FROM ${table}`);
}
