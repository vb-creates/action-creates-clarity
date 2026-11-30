// Copies content from the original ACC app's database (../data/acc.sqlite) into this one.
// The old file is opened read-only. Running it again adds nothing twice.

import { DatabaseSync } from "node:sqlite";
import { getDb, type DB } from "./db";
import { localDay } from "./dates";
import * as store from "./store";
import type { EventKind, Profile } from "./types";

type Row = Record<string, unknown>;

export interface ImportSummary {
  people: number;
  events: number;
  openPosts: number;
  journal: number;
  posts: number;
  voiceSamples: number;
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

const MAX_TOPICS = 5;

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

function importProfile(old: DatabaseSync, db: DB): { fields: string[]; samples: number } {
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
  return { fields: Object.keys(patch), samples: examples.length };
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
    if (/opt/i.test(text(row.status))) cadence(row.person_id, "opted_out", row.last_reply_at || row.follow_up_on || new Date());
  }
  return byPerson;
}

/** Exchange kinds come in the old app's words (invite, public_touch) or the feed's (dm_by_vb, reply_by_vb). */
function exchangeKind(side: string, kind: string): EventKind {
  if (side !== "vb") return /dm/.test(kind) ? "they_dmed" : "they_replied";
  if (kind === "invite") return "ask_sent";
  return /dm/.test(kind) ? "dm_sent" : "i_replied";
}

/**
 * Several old tables record the same moment. Within one table every row is its own event;
 * across tables (and against events already saved here, so a second run adds nothing),
 * the same kind at the same minute, or a textless copy on the same day, is one.
 */
function isDuplicate(event: PendingEvent, existing: PendingEvent[]): boolean {
  return existing.some((other) => {
    if (other.kind !== event.kind || other.source === event.source) return false;
    const sameMinute = other.at.slice(0, 16) === event.at.slice(0, 16);
    const sameDay = localDay(other.at) === localDay(event.at);
    return sameMinute || (sameDay && (!event.text || !other.text || other.text === event.text));
  });
}

function backdatePerson(db: DB, personId: number, at: string) {
  db.prepare("UPDATE events SET at = ? WHERE person_id = ? AND kind = 'added' AND at > ?").run(at, personId, at);
  db.prepare("UPDATE people SET created_at = ? WHERE id = ? AND created_at > ?").run(at, personId, at);
}

function importPeople(old: DatabaseSync, db: DB, owner: string): { people: number; events: number; openPosts: number } {
  const flows = new Map(rows(old, "SELECT * FROM people_flow").map((row) => [Number(row.person_id), row]));
  const eventsByOldId = collectEvents(old);
  let people = 0;
  let events = 0;
  let openPosts = 0;

  for (const row of rows(old, "SELECT * FROM people")) {
    const handle = cleanHandle(row.handle || row.profile_url);
    if (!handle || handle.toLowerCase() === owner) continue;
    const flow = flows.get(Number(row.id)) ?? {};
    const note = [text(row.notes), text(row.about)].filter(Boolean).join("\n\n");
    const isNew = !store.listPeople(undefined, db).some((person) => person.handle.toLowerCase() === handle.toLowerCase());
    const person = store.upsertPerson(
      { handle, name: text(row.name), xUserId: text(row.x_user_id), avatarUrl: text(flow.avatar_url), note },
      db,
    );
    if (isNew) people += 1;

    const existing: PendingEvent[] = store.listEvents(person.id, db).map((event) => ({ ...event, source: "saved" }));
    // Records with text go first, so a vaguer copy of the same moment counts as a duplicate.
    const pending = (eventsByOldId.get(Number(row.id)) ?? []).sort(
      (a, b) => Number(!a.text) - Number(!b.text) || a.at.localeCompare(b.at),
    );
    const kept: string[] = [];
    for (const event of pending) {
      if (isDuplicate(event, existing)) continue;
      store.addEvent(person.id, event.kind, { text: event.text, url: event.url, at: event.at }, db);
      existing.push(event);
      kept.push(event.at);
      events += 1;
    }
    const first = kept.sort()[0] ?? toIso(row.created_at);
    if (first) backdatePerson(db, person.id, first);

    if (flow.queue === "to_reply" && /^\d+$/.test(text(flow.post_id)) && text(flow.post_text)) {
      const before = store.getPerson(person.id, undefined, db)?.openTarget?.tweetId;
      store.addTarget(person.id, { url: text(flow.post_url), tweetId: text(flow.post_id), text: text(flow.post_text) }, db);
      if (before !== text(flow.post_id)) openPosts += 1;
    }
  }
  return { people, events, openPosts };
}

function importJournal(old: DatabaseSync, db: DB): number {
  const known = new Set(store.listJournal(100_000, db).map((entry) => entry.text));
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

function importVoice(old: DatabaseSync, db: DB): number {
  const SOURCES: Record<string, "sent_reply" | "sent_dm" | "sent_post"> = { reply: "sent_reply", dm: "sent_dm", post: "sent_post" };
  const before = store.listVoiceSamples(100_000, db).length;
  for (const row of rows(old, "SELECT * FROM voice_edits")) {
    const source = SOURCES[text(row.kind)];
    if (source && text(row.final_text)) store.addVoiceSample(text(row.final_text), source, db);
  }
  for (const row of rows(old, "SELECT text FROM people_history WHERE action = 'i_replied'")) {
    if (text(row.text)) store.addVoiceSample(text(row.text), "sent_reply", db);
  }
  return store.listVoiceSamples(100_000, db).length - before;
}

export function importOldApp(oldFile: string, db: DB = getDb()): ImportSummary {
  const old = new DatabaseSync(oldFile, { readOnly: true });
  try {
    const owner = store.getProfile(db).handle.toLowerCase();
    const voiceBefore = store.listVoiceSamples(100_000, db).length;
    const profile = importProfile(old, db);
    const people = importPeople(old, db, owner);
    const journal = importJournal(old, db);
    const posts = importPosts(old, db, owner);
    importVoice(old, db);
    return {
      ...people,
      journal,
      posts,
      voiceSamples: store.listVoiceSamples(100_000, db).length - voiceBefore,
      profileFields: profile.fields,
    };
  } finally {
    old.close();
  }
}
