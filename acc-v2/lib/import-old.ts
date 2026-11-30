// Copies content from the original ACC app's database (../data/acc.sqlite) into this one.
//
// Safety:
// - The old file is opened read-only and never written.
// - This database is backed up in full before anything is written to it.
// - Opt-outs and blocks from the old app become permanent blocks here.
// - Running it again adds nothing twice.

import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getDb, type DB } from "./db";
import { localDay, nowIso } from "./dates";
import * as store from "./store";
import type { EventKind, Profile } from "./types";

type Row = Record<string, unknown>;

export interface ImportSummary {
  /** The full copy of this database taken before the import. */
  backup: string;
  people: number;
  events: number;
  openPosts: number;
  journal: number;
  posts: number;
  voiceSamples: number;
  /** New permanent blocks: opt-outs, "do not engage", "never show this person" and "not a fit". */
  blocked: number;
  profileFields: string[];
}

interface PendingEvent {
  kind: EventKind;
  at: string;
  text: string;
  url: string;
  /** Which old table it came from; "saved" means already in this database. */
  source: string;
}

interface PendingBlock {
  handle: string;
  xUserId: string;
  reason: string;
}

const MAX_TOPICS = 5;
const ALL = 100_000;
const BLOCK_SOURCE = "original ACC";

/** Reads from a table that may not exist in older versions of the old app. */
function rows(old: DatabaseSync, sql: string): Row[] {
  try {
    return old.prepare(sql).all() as Row[];
  } catch {
    return [];
  }
}

function text(value: unknown): string {
  return value === null || value === undefined ? "" : String(value).trim();
}

function cleanHandle(value: unknown): string {
  return text(value).replace(/^@+/, "").replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, "").split(/[/?]/)[0];
}

/** Old dates come as ISO, IST stamps, plain days, or ranges like "2026-11-08/2026-11-10". */
export function toIso(value: unknown): string | null {
  const raw = text(value).split("/").at(-1) ?? "";
  if (!raw) return null;
  const time = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T12:00:00` : raw);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function json(value: unknown): Row {
  try {
    const parsed = JSON.parse(text(value));
    return parsed && typeof parsed === "object" ? (parsed as Row) : {};
  } catch {
    return {};
  }
}

function splitList(value: unknown): string[] {
  return text(value)
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function uniqueTopics(topics: string[]): string[] {
  const seen = new Set<string>();
  return topics.filter((topic) => !seen.has(topic.toLowerCase()) && seen.add(topic.toLowerCase())).slice(0, MAX_TOPICS);
}

// ---- safety ----

function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/** A consistent full copy of this database, taken before anything is written to it. */
export function backupDatabase(db: DB, backupDir: string): string {
  fs.mkdirSync(backupDir, { recursive: true });
  const stamp = nowIso().replace(/[:.]/g, "-");
  const file = path.join(backupDir, `acc-before-import-${stamp}.sqlite`);
  db.exec(`VACUUM INTO ${sqlString(file)}`);
  if (!fs.existsSync(file) || fs.statSync(file).size === 0) throw new Error(`Backup failed: ${file} was not written.`);
  return file;
}

function databaseFile(db: DB): string {
  const main = (db.prepare("PRAGMA database_list").all() as Row[]).find((row) => row.name === "main");
  return text(main?.file);
}

function assertSeparateFiles(oldFile: string, db: DB): void {
  const target = databaseFile(db);
  if (target && path.resolve(target).toLowerCase() === path.resolve(oldFile).toLowerCase()) {
    throw new Error("The old database and this one are the same file. Point the import at the original app's acc.sqlite.");
  }
}

// ---- profile ----

function importProfile(old: DatabaseSync, db: DB): string[] {
  const current = store.getProfile(db);
  const direction = rows(old, "SELECT * FROM direction LIMIT 1")[0] ?? {};
  const profile = rows(old, "SELECT * FROM profile LIMIT 1")[0] ?? {};
  const patch: Partial<Profile> = {};

  const name = text(direction.name);
  if (!current.name && name) patch.name = name;
  const topics = uniqueTopics([...splitList(direction.interests), ...splitList(profile.keywords)]);
  if (current.topics.length === 0 && topics.length) patch.topics = topics;
  const offer = text(profile.who_help);
  if (!current.offer && offer) patch.offer = offer;
  const voice = text(profile.voice);
  if (!current.voiceNotes && voice) patch.voiceNotes = voice;
  if (Object.keys(patch).length) store.saveProfile(patch, db);

  const examples = text(profile.examples).split(/\n\s*\n/).map((example) => example.trim()).filter(Boolean);
  for (const example of examples) store.addVoiceSample(example, "onboarding", db);
  return Object.keys(patch);
}

// ---- history ----

/** Exchange kinds come in the old app's words (invite, public_touch) or the feed's (dm_by_vb, reply_by_vb). */
function exchangeKind(side: string, kind: string): EventKind {
  if (side !== "vb") return /dm/.test(kind) ? "they_dmed" : "they_replied";
  if (kind === "invite") return "ask_sent";
  return /dm/.test(kind) ? "dm_sent" : "i_replied";
}

/** Opt-out taps that a later undo tap did not cancel. */
function optOutTaps(old: DatabaseSync): Row[] {
  const taps = rows(old, "SELECT * FROM tap_events");
  const undone = new Set(taps.filter((tap) => tap.action === "undo").map((tap) => text(tap.undoes_event_id)));
  return taps.filter((tap) => tap.action === "opt_out" && !undone.has(text(tap.event_id)));
}

function isOptedOut(cadence: Row): boolean {
  return text(cadence.status) === "opt_out" || text(json(cadence.feed_dm).cadence_status) === "opt_out";
}

/** Everything that happened with each old person, keyed by the old person id. */
function collectEvents(old: DatabaseSync): Map<number, PendingEvent[]> {
  const byPerson = new Map<number, PendingEvent[]>();
  const from = (source: string) => (personId: unknown, kind: EventKind, at: unknown, body = "", url = "") => {
    const iso = toIso(at);
    if (iso === null) return;
    const id = Number(personId);
    const list = byPerson.get(id) ?? [];
    list.push({ kind, at: iso, text: text(body), url: text(url), source });
    byPerson.set(id, list);
  };

  const exchange = from("cadence_exchanges");
  for (const row of rows(old, "SELECT * FROM cadence_exchanges")) {
    exchange(row.person_id, exchangeKind(text(row.side), text(row.kind)), row.exchange_date, text(row.note), text(row.link));
  }

  const HISTORY: Record<string, EventKind> = { i_replied: "i_replied", they_replied: "they_replied", vb_dm: "dm_sent" };
  const history = from("people_history");
  for (const row of rows(old, "SELECT * FROM people_history")) {
    const kind = HISTORY[text(row.action)];
    if (kind) history(row.person_id, kind, row.at, text(row.text));
  }

  const INTERACTIONS: Record<string, EventKind> = { reply: "i_replied", dm: "dm_sent", note: "note" };
  const interaction = from("interactions");
  for (const row of rows(old, "SELECT * FROM interactions")) {
    const kind = INTERACTIONS[text(row.kind)];
    if (kind) interaction(row.person_id, kind, row.created_at, text(row.body));
  }

  const cadence = from("cadence");
  for (const row of rows(old, "SELECT * FROM cadence")) {
    cadence(row.person_id, "dm_sent", row.dm_sent_on);
    cadence(row.person_id, "dm_sent", row.followup_sent_on);
    cadence(row.person_id, "they_dmed", row.dm_replied_on);
    cadence(row.person_id, "ask_sent", row.sell_sent_on);
    if (isOptedOut(row)) cadence(row.person_id, "opted_out", row.last_reply_at || row.follow_up_on || nowIso());
  }

  const taps = from("tap_events");
  for (const tap of optOutTaps(old)) taps(tap.person_id, "opted_out", tap.created_at);
  return byPerson;
}

/** Happens at most once per person, so any earlier copy is the same event. */
const ONCE: EventKind[] = ["opted_out"];

/**
 * Several old tables record the same moment. Within one table every row is its own event.
 * Across tables, and against events already saved here (so a second run adds nothing), two
 * records are one event only when their texts agree (equal, or one is empty) and they fall
 * in the same minute or on the same day. Different texts are always different events.
 */
function isDuplicate(event: PendingEvent, existing: PendingEvent[]): boolean {
  return existing.some((other) => {
    if (other.kind !== event.kind) return false;
    if (ONCE.includes(event.kind)) return true;
    if (other.source === event.source) return false;
    const textsAgree = !event.text || !other.text || other.text === event.text;
    const sameMinute = other.at.slice(0, 16) === event.at.slice(0, 16);
    return textsAgree && (sameMinute || localDay(other.at) === localDay(event.at));
  });
}

function backdatePerson(db: DB, personId: number, at: string) {
  db.prepare("UPDATE events SET at = ? WHERE person_id = ? AND kind = 'added' AND at > ?").run(at, personId, at);
  db.prepare("UPDATE people SET created_at = ? WHERE id = ? AND created_at > ?").run(at, personId, at);
}

function addHistory(db: DB, personId: number, pending: PendingEvent[]): number {
  const existing: PendingEvent[] = store.listEvents(personId, db).map((event) => ({ ...event, source: "saved" }));
  // Records with text go first, so a vaguer copy of the same moment counts as a duplicate.
  const ordered = [...pending].sort((a, b) => Number(!a.text) - Number(!b.text) || a.at.localeCompare(b.at));
  const kept: string[] = [];
  for (const event of ordered) {
    if (isDuplicate(event, existing)) continue;
    store.addEvent(personId, event.kind, { text: event.text, url: event.url, at: event.at }, db);
    existing.push(event);
    kept.push(event.at);
  }
  const first = kept.sort()[0];
  if (first) backdatePerson(db, personId, first);
  return kept.length;
}

// ---- people ----

function importPeople(old: DatabaseSync, db: DB, owner: string, blocks: PendingBlock[]) {
  const flows = new Map(rows(old, "SELECT * FROM people_flow").map((row) => [Number(row.person_id), row]));
  const cadences = new Map(rows(old, "SELECT * FROM cadence").map((row) => [Number(row.person_id), row]));
  const tapOptOuts = new Set(optOutTaps(old).map((tap) => Number(tap.person_id)));
  const eventsByOldId = collectEvents(old);
  const known = new Set(store.listPeople(undefined, db).map((person) => person.handle.toLowerCase()));
  const counts = { people: 0, events: 0, openPosts: 0 };

  for (const row of rows(old, "SELECT * FROM people")) {
    const handle = cleanHandle(row.handle || row.profile_url);
    if (!handle || handle.toLowerCase() === owner) continue;
    const oldId = Number(row.id);
    const flow = flows.get(oldId) ?? {};
    const cadence = cadences.get(oldId) ?? {};
    const xUserId = text(row.x_user_id);
    const note = [text(row.notes), text(row.about)].filter(Boolean).join("\n\n");

    const person = store.upsertPerson({ handle, name: text(row.name), xUserId, avatarUrl: text(flow.avatar_url), note }, db);
    if (!known.has(handle.toLowerCase())) counts.people += 1;
    known.add(handle.toLowerCase());
    counts.events += addHistory(db, person.id, eventsByOldId.get(oldId) ?? []);

    if (isOptedOut(cadence) || tapOptOuts.has(oldId)) blocks.push({ handle, xUserId, reason: "Opted out" });
    if (json(cadence.feed_dm).do_not_engage === true) blocks.push({ handle, xUserId, reason: "Do not engage" });

    if (flow.queue === "to_reply" && /^\d+$/.test(text(flow.post_id)) && text(flow.post_text)) {
      const before = store.getPerson(person.id, undefined, db)?.openTarget?.tweetId;
      store.addTarget(person.id, { url: text(flow.post_url), tweetId: text(flow.post_id), text: text(flow.post_text) }, db);
      if (before !== text(flow.post_id)) counts.openPosts += 1;
    }
  }
  return counts;
}

/** Accounts the old app would never show again, whether or not they were ever added as people. */
function collectAccountBlocks(old: DatabaseSync, blocks: PendingBlock[]): void {
  for (const row of rows(old, "SELECT * FROM taste_signals")) {
    if (Number(row.blocked) !== 1 && text(row.reason) !== "Never show this person") continue;
    blocks.push({ handle: cleanHandle(row.handle), xUserId: text(row.author_id), reason: "Never show this person" });
  }
  for (const row of rows(old, "SELECT * FROM network_actions WHERE action = 'n5_not_fit'")) {
    blocks.push({ handle: cleanHandle(row.username), xUserId: text(row.user_id), reason: "Not a fit" });
  }
}

function saveBlocks(db: DB, blocks: PendingBlock[], owner: string): number {
  let added = 0;
  for (const block of blocks) {
    if (block.handle.toLowerCase() === owner && owner) continue;
    if (store.blockAccount({ ...block, source: BLOCK_SOURCE }, db)) added += 1;
  }
  return added;
}

// ---- writing ----

function importJournal(old: DatabaseSync, db: DB): number {
  const known = new Set(store.listJournal(ALL, db).map((entry) => entry.text));
  const entries = [
    ...rows(old, "SELECT body AS text, created_at AS at FROM content_journal"),
    ...rows(old, "SELECT transcript AS text, created_at AS at FROM daily_logs"),
  ];
  let added = 0;
  for (const entry of entries) {
    const body = text(entry.text);
    if (!body || known.has(body)) continue;
    const saved = store.addJournal(body, db);
    const at = toIso(entry.at);
    if (at) db.prepare("UPDATE journal SET created_at = ? WHERE id = ?").run(at, saved.id);
    known.add(body);
    added += 1;
  }
  return added;
}

function importPosts(old: DatabaseSync, db: DB, owner: string): number {
  const known = new Set(store.listMyPosts("posted", db).map((post) => post.text));
  let added = 0;
  for (const row of rows(old, "SELECT * FROM content_posts WHERE COALESCE(removed, 0) = 0")) {
    const body = text(row.text);
    if (!body || known.has(body)) continue;
    const id = text(row.id);
    const url = owner && /^\d+$/.test(id) ? `https://x.com/${owner}/status/${id}` : "";
    const post = store.addMyPost({ draftText: body }, db);
    store.markMyPostPosted(post.id, { text: body, url }, db);
    const at = toIso(row.created_at);
    if (at) db.prepare("UPDATE my_posts SET created_at = ?, posted_at = ? WHERE id = ?").run(at, at, post.id);
    known.add(body);
    added += 1;
  }
  return added;
}

function importVoice(old: DatabaseSync, db: DB): void {
  const SOURCES: Record<string, "sent_reply" | "sent_dm" | "sent_post"> = { reply: "sent_reply", dm: "sent_dm", post: "sent_post" };
  for (const row of rows(old, "SELECT * FROM voice_edits")) {
    const source = SOURCES[text(row.kind)];
    if (source && text(row.final_text)) store.addVoiceSample(text(row.final_text), source, db);
  }
  for (const row of rows(old, "SELECT text FROM people_history WHERE action = 'i_replied'")) {
    if (text(row.text)) store.addVoiceSample(text(row.text), "sent_reply", db);
  }
}

// ---- entry point ----

/**
 * Backs up this database to `backupDir`, then copies the old app's content into it in one
 * transaction: if anything fails, nothing is written. Article projects are not read or copied.
 */
export function importOldApp(oldFile: string, backupDir: string, db: DB = getDb()): ImportSummary {
  if (!fs.existsSync(oldFile)) throw new Error(`No old ACC database at ${oldFile}.`);
  assertSeparateFiles(oldFile, db);
  const old = new DatabaseSync(oldFile, { readOnly: true });
  try {
    const backup = backupDatabase(db, backupDir);
    db.exec("BEGIN IMMEDIATE");
    try {
      const summary = copyEverything(old, db, backup);
      db.exec("COMMIT");
      return summary;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } finally {
    old.close();
  }
}

function copyEverything(old: DatabaseSync, db: DB, backup: string): ImportSummary {
  const owner = store.getProfile(db).handle.toLowerCase();
  const voiceBefore = store.listVoiceSamples(ALL, db).length;
  const blocks: PendingBlock[] = [];

  const profileFields = importProfile(old, db);
  const people = importPeople(old, db, owner, blocks);
  collectAccountBlocks(old, blocks);
  const blocked = saveBlocks(db, blocks, owner);
  const journal = importJournal(old, db);
  const posts = importPosts(old, db, owner);
  importVoice(old, db);

  const voiceSamples = store.listVoiceSamples(ALL, db).length - voiceBefore;
  return { backup, ...people, journal, posts, voiceSamples, blocked, profileFields };
}
