import { acceptStudyFeed } from "./study-feed";
import { ensureStudy, importStudy, studyCreator } from "./study";
import fs from "node:fs";
import path from "node:path";
import { recordWritingSave, writingTransaction } from "./writing-events";
import type { DB } from "./db";
import liveBundle from "../content-engine/library_8_live.json";
import { LIBRARY_ROWS } from "./content-library";
import { postsFromBundle } from "../scripts/content/x-read.mjs";
import { ensureArticleTables } from "./article-store";
import { dayOffset, istDate, istStamp, shiftDay } from "./ist";
import { all, get, getSetting, run, setSetting, str } from "./sql";
import { rememberEdit } from "./checkin";
import { qualifyOutliers } from "../scripts/content/outliers.mjs";
import { ensurePublishedPerformance, recordPublishedMetrics } from "./published-performance";
import { createHash } from "node:crypto";

export type ScoredPost = {
  id: string;
  views: number | null;
  usual: number | null;
  replies: number | null;
  signups: number | null;
};

export type WeeklyTheme = {
  week_start: string;
  theme: string;
  notes?: string;
  set_by?: string;
  set_at?: string;
};

export function weekStart(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  const utc = new Date(Date.UTC(year, month - 1, date));
  const dow = utc.getUTCDay();
  const delta = dow === 0 ? -6 : 1 - dow;
  utc.setUTCDate(utc.getUTCDate() + delta);
  return utc.toISOString().slice(0, 10);
}

export function placeTheme(theme: WeeklyTheme | null, today: string): { home: string; next: string; missing: string } {
  const missing = "No theme set this week";
  if (!theme?.week_start || !theme.theme) return { home: "", next: "", missing };
  const current = weekStart(today);
  const nextWeek = shiftDay(current, 7);
  if (theme.week_start >= nextWeek) return { home: "", next: theme.theme, missing };
  return { home: theme.theme, next: "", missing: "" };
}

function maxOf(values: Array<number | null>): number | null {
  const present = values.filter((value): value is number => value != null && Number.isFinite(value));
  if (!present.length) return null;
  return Math.max(...present);
}

export function bestScores(posts: ScoredPost[]): Map<string, number | null> {
  const signupsOn = posts.some((post) => post.signups != null);
  const reach = posts.map((post) => (post.views != null && post.usual != null && post.usual > 0 ? post.views / post.usual : null));
  const replies = posts.map((post) => (post.replies != null ? post.replies : null));
  const signups = posts.map((post) => (signupsOn && post.signups != null ? post.signups : null));
  const caps = [maxOf(reach), maxOf(replies), maxOf(signups)];
  const scores = new Map<string, number | null>();
  posts.forEach((post, index) => {
    const parts = [reach[index], replies[index], signupsOn ? signups[index] : null];
    const used = parts.flatMap((value, part) => {
      if (value == null || caps[part] == null) return [];
      return [caps[part] === 0 ? 0 : value / (caps[part] as number)];
    });
    scores.set(post.id, used.length ? used.reduce((sum, value) => sum + value, 0) / used.length : null);
  });
  return scores;
}

export function ensureContent(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS content_journal (
      id INTEGER PRIMARY KEY,
      day TEXT NOT NULL,
      body TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'you',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS content_ideas (
      id INTEGER PRIMARY KEY,
      text TEXT NOT NULL,
      source TEXT NOT NULL,
      source_note TEXT NOT NULL DEFAULT '',
      reader_problem TEXT NOT NULL DEFAULT '',
      know TEXT NOT NULL DEFAULT '',
      pattern TEXT NOT NULL DEFAULT '',
      next_action TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS content_posts (
      id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      views INTEGER,
      replies INTEGER,
      reposts INTEGER,
      likes INTEGER,
      usual REAL,
      signups INTEGER,
      pattern TEXT NOT NULL DEFAULT '',
      example INTEGER NOT NULL DEFAULT 0,
      removed INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS content_outliers (
      link TEXT PRIMARY KEY,
      handle TEXT NOT NULL,
      name TEXT NOT NULL,
      topic TEXT NOT NULL,
      posted TEXT NOT NULL,
      views INTEGER NOT NULL,
      usual REAL NOT NULL,
      usual_n INTEGER NOT NULL,
      usual_range TEXT NOT NULL,
      usual_note TEXT NOT NULL,
      ratio REAL NOT NULL,
      format TEXT NOT NULL,
      hook TEXT NOT NULL,
      pattern TEXT NOT NULL,
      hypothesis TEXT NOT NULL,
      excerpt TEXT NOT NULL,
      measured_as_of TEXT NOT NULL,
      flag TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS content_compass (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      reach TEXT NOT NULL DEFAULT '',
      struggle TEXT NOT NULL DEFAULT '',
      bring TEXT NOT NULL DEFAULT '',
      newsletter TEXT NOT NULL DEFAULT '',
      mine TEXT NOT NULL DEFAULT '',
      proof TEXT NOT NULL DEFAULT '',
      page TEXT NOT NULL DEFAULT '',
      profile TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS content_draft (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      reader TEXT NOT NULL DEFAULT '',
      thought TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT '',
      pattern TEXT NOT NULL DEFAULT '',
      opening TEXT NOT NULL DEFAULT '',
      draft TEXT NOT NULL DEFAULT '',
      learn TEXT NOT NULL DEFAULT '',
      cta TEXT NOT NULL DEFAULT 'none',
      checks TEXT NOT NULL DEFAULT '',
      pattern_from TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS content_share (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      url TEXT NOT NULL DEFAULT '',
      where_link TEXT NOT NULL DEFAULT '',
      posted INTEGER NOT NULL DEFAULT 0,
      checks TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS content_weekly (
      week_start TEXT PRIMARY KEY,
      attention TEXT NOT NULL DEFAULT '',
      conversations TEXT NOT NULL DEFAULT '',
      wrong TEXT NOT NULL DEFAULT '',
      surprised TEXT NOT NULL DEFAULT '',
      test_next TEXT NOT NULL DEFAULT '',
      evidence TEXT NOT NULL DEFAULT '',
      stop TEXT NOT NULL DEFAULT '',
      review TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS content_trending (
      post_id TEXT PRIMARY KEY,
      topic TEXT NOT NULL,
      why TEXT NOT NULL,
      link TEXT NOT NULL,
      name TEXT NOT NULL,
      handle TEXT NOT NULL,
      avatar_url TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL,
      posted TEXT NOT NULL DEFAULT '',
      views INTEGER,
      replies INTEGER,
      reposts INTEGER,
      likes INTEGER,
      bookmarks INTEGER,
      images TEXT NOT NULL DEFAULT '',
      example INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS content_outline (
      post_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      slots TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (post_id, kind)
    );
    CREATE TABLE IF NOT EXISTS content_sends (
      id INTEGER PRIMARY KEY,
      text TEXT NOT NULL,
      sent_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'waiting',
      post_id TEXT NOT NULL DEFAULT '',
      url TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS content_samples (
      cache_key TEXT PRIMARY KEY,
      pattern TEXT NOT NULL,
      sample TEXT NOT NULL,
      sources TEXT NOT NULL DEFAULT '',
      request_id TEXT NOT NULL DEFAULT '',
      example INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS content_sample_requests (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      request_id TEXT NOT NULL,
      cache_key TEXT NOT NULL,
      pattern TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  addColumn(db, "content_posts", "text_state", "TEXT NOT NULL DEFAULT 'unknown'");
  addColumn(db, "content_posts", "bookmarks", "INTEGER");
  addColumn(db, "content_posts", "images", "TEXT NOT NULL DEFAULT ''");
  addColumn(db, "content_posts", "avatar_url", "TEXT NOT NULL DEFAULT ''");
  addColumn(db, "content_posts", "measured_at", "TEXT NOT NULL DEFAULT ''");
  addColumn(db, "content_outliers", "replies", "INTEGER");
  addColumn(db, "content_outliers", "reposts", "INTEGER");
  addColumn(db, "content_outliers", "likes", "INTEGER");
  addColumn(db, "content_outliers", "bookmarks", "INTEGER");
  addColumn(db, "content_outliers", "images", "TEXT NOT NULL DEFAULT ''");
  addColumn(db, "content_outliers", "avatar_url", "TEXT NOT NULL DEFAULT ''");
  addColumn(db, "content_outliers", "quote_handle", "TEXT NOT NULL DEFAULT ''");
  addColumn(db, "content_outliers", "pattern_kept", "INTEGER NOT NULL DEFAULT 0");
  addColumn(db, "content_samples", "sources", "TEXT NOT NULL DEFAULT ''");
  addColumn(db, "content_samples", "request_id", "TEXT NOT NULL DEFAULT ''");
  db.exec(`
    CREATE TABLE IF NOT EXISTS content_sample_history (
      id INTEGER PRIMARY KEY, cache_key TEXT NOT NULL, sample TEXT NOT NULL,
      pattern TEXT NOT NULL, sources TEXT NOT NULL, request_id TEXT NOT NULL,
      example INTEGER NOT NULL, created_at TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS keep_previous_content_sample BEFORE UPDATE ON content_samples
    WHEN OLD.sample <> NEW.sample BEGIN
      INSERT INTO content_sample_history(cache_key,sample,pattern,sources,request_id,example,created_at)
      VALUES(OLD.cache_key,OLD.sample,OLD.pattern,OLD.sources,OLD.request_id,OLD.example,OLD.created_at);
    END;
  `);
  addColumn(db, "content_weekly", "note", "TEXT NOT NULL DEFAULT ''");
  addColumn(db, "content_weekly", "answers", "TEXT NOT NULL DEFAULT ''");
  run(db, "INSERT INTO content_compass (id) VALUES (1) ON CONFLICT(id) DO NOTHING");
  run(db, "INSERT INTO content_draft (id) VALUES (1) ON CONFLICT(id) DO NOTHING");
  run(db, "INSERT INTO content_share (id) VALUES (1) ON CONFLICT(id) DO NOTHING");
  seedLibrary(db);
  ensureStudy(db);
  const historical = listOutliers(db).filter(row => studyCreator(row.handle, row.link)
    && !get(db, "SELECT 1 FROM study_examples WHERE link = ? COLLATE NOCASE", [row.link]));
  importStudy(db, historical);
  importSlotJournal(db);
  ensureArticleTables(db);
}

function addColumn(db: DB, table: string, column: string, definition: string): void {
  const names = all(db, `PRAGMA table_info(${table})`).map((row) => str(row.name));
  if (!names.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

function nullable(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export type MediaItem = { type: "photo" | "video"; url: string; preview: string };

function mediaUrl(value: string): string {
  return value.startsWith("https://") || value.startsWith("http://") ? value : "";
}

export function mediaList(value: unknown): MediaItem[] {
  const source = Array.isArray(value) ? value : (() => {
    if (!str(value)) return [];
    try {
      const parsed = JSON.parse(str(value)) as unknown;
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  })();
  return source.flatMap((item) => {
    if (typeof item === "string") {
      const url = mediaUrl(item);
      return url ? [{ type: "photo" as const, url, preview: url }] : [];
    }
    const record = item as { type?: string; url?: string; preview?: string };
    const url = mediaUrl(str(record.url));
    const preview = mediaUrl(str(record.preview)) || url;
    if (!url && !preview) return [];
    return [{ type: record.type === "video" ? "video" as const : "photo" as const, url, preview }];
  });
}

function seedLibrary(db: DB): void {
  for (const row of LIBRARY_ROWS) {
    run(db, `INSERT INTO content_outliers (
      link, handle, name, topic, posted, views, usual, usual_n, usual_range, usual_note, ratio, format, hook, pattern, hypothesis, excerpt, measured_as_of, flag
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(link) DO NOTHING`, [
      row.link, row.handle, row.name, row.topic, row.posted, row.views, row.usual, row.usualN, row.usualRange, row.usualNote,
      row.ratio, row.format, row.hook, row.pattern, row.hypothesis, row.excerpt, row.measuredAsOf, row.flag,
    ]);
  }
  for (const post of postsFromBundle(liveBundle)) {
    const link = `https://x.com/${post.handle}/status/${post.id}`;
    run(db, `UPDATE content_outliers SET
      name = ?, excerpt = ?, views = ?, replies = ?, reposts = ?, likes = ?, bookmarks = ?, images = ?, avatar_url = ?, quote_handle = ?, flag = ''
      WHERE link = ?`, [
      post.name,
      post.text,
      post.views,
      post.replies,
      post.reposts,
      post.likes,
      post.bookmarks,
      JSON.stringify(post.media),
      post.avatar,
      post.quote_handle || "",
      link,
    ]);
  }
}

function importSlotJournal(db: DB): void {
  const slots = all(db, "SELECT day, slot, draft, final_text FROM post_slots WHERE draft != '' OR final_text != ''");
  for (const slot of slots) {
    const text = str(slot.final_text) || str(slot.draft);
    if (!text.trim()) continue;
    const marker = `slot:${str(slot.day)}:${str(slot.slot)}`;
    if (get(db, "SELECT id FROM content_journal WHERE source = ?", [marker])) continue;
    const at = `${str(slot.day)}T09:00:00+05:30`;
    run(db, "INSERT INTO content_journal (day, body, source, created_at, updated_at) VALUES (?, ?, ?, ?, ?)", [
      str(slot.day), text, marker, at, at,
    ]);
  }
}

export function listJournal(db: DB) {
  return all(db, "SELECT id, day, body, source, created_at, updated_at FROM content_journal ORDER BY updated_at DESC, id DESC").map((row) => ({
    id: Number(row.id),
    day: str(row.day),
    body: str(row.body),
    source: str(row.source),
    createdAt: str(row.created_at),
    updatedAt: str(row.updated_at),
  }));
}

export function saveJournal(db: DB, body: string, id?: number, now = new Date()): number {
  const text = body;
  const at = istStamp(now);
  if (id) {
    run(db, "UPDATE content_journal SET body = ?, updated_at = ? WHERE id = ?", [text, at, id]);
    return id;
  }
  return run(db, "INSERT INTO content_journal (day, body, source, created_at, updated_at) VALUES (?, ?, 'you', ?, ?)", [
    istDate(now), text, at, at,
  ]);
}

export function addIdea(db: DB, text: string, source: "journal" | "you", note = "", now = new Date()): void {
  const clean = text.trim();
  if (!clean) return;
  if (get(db, "SELECT id FROM content_ideas WHERE text = ?", [clean])) return;
  run(db, "INSERT INTO content_ideas (text, source, source_note, created_at) VALUES (?, ?, ?, ?)", [
    clean, source, note, istStamp(now),
  ]);
}

export function listIdeas(db: DB) {
  return all(db, "SELECT * FROM content_ideas ORDER BY id DESC").map((row) => ({
    id: Number(row.id),
    text: str(row.text),
    source: str(row.source),
    sourceNote: str(row.source_note),
    readerProblem: str(row.reader_problem),
    know: str(row.know),
    pattern: str(row.pattern),
    nextAction: str(row.next_action),
  }));
}

export type SavedPost = {
  textState?: string;
  id: string;
  text: string;
  createdAt: string;
  views: number | null;
  replies: number | null;
  reposts: number | null;
  likes: number | null;
  usual: number | null;
  signups: number | null;
  pattern: string;
  example: boolean;
  score: number | null;
    bookmarks: number | null;
    images: MediaItem[];
    avatar: string;
};

export function savedPosts(db: DB): SavedPost[] {
  const rows = all(db, "SELECT * FROM content_posts WHERE removed = 0").map((row) => ({
    id: str(row.id),
    text: str(row.text),
    createdAt: str(row.created_at),
    views: row.views == null ? null : Number(row.views),
    replies: row.replies == null ? null : Number(row.replies),
    reposts: row.reposts == null ? null : Number(row.reposts),
    likes: row.likes == null ? null : Number(row.likes),
    usual: row.usual == null ? null : Number(row.usual),
    signups: row.signups == null ? null : Number(row.signups),
    pattern: str(row.pattern),
    example: Number(row.example || 0) === 1,
    textState: str(row.text_state),
    score: null as number | null,
    bookmarks: nullable(row.bookmarks),
    images: mediaList(row.images),
    avatar: str(row.avatar_url),
  }));
  const scores = bestScores(rows);
  for (const row of rows) row.score = scores.get(row.id) ?? null;
  rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.createdAt.localeCompare(a.createdAt));
  return rows;
}

export function usualReach(db: DB): number | null {
  const raw = getSetting(db, "content_usual_views");
  if (!raw) return null;
  const number = Number(raw);
  return Number.isFinite(number) ? number : null;
}

export function applyMyPosts(db: DB, payload: { posts?: Array<Record<string, unknown>>; baseline?: number | null; baseline_n?: number | null; generated_at?: string }): { saved: number } {
  ensurePublishedPerformance(db);
  let saved = 0;
  const fileMeasured = str(payload.generated_at);
  const lastMeasured = Date.parse(getSetting(db,"content_metrics_at"));
  const incoming = Date.parse(fileMeasured);
  const advances = Number.isFinite(incoming) && (!Number.isFinite(lastMeasured) || incoming>=lastMeasured);
  const usual = payload.baseline == null ? usualReach(db) : Number(payload.baseline);
  if (advances && payload.baseline != null && Number.isFinite(Number(payload.baseline))) {
    setSetting(db, "content_usual_views", String(payload.baseline));
  }
  if (advances && payload.baseline_n != null && Number.isFinite(Number(payload.baseline_n)) && Number(payload.baseline_n) >= 0) {
    setSetting(db, "content_usual_n", String(Math.trunc(Number(payload.baseline_n))));
  }
  for (const post of payload.posts || []) {
    const id = str(post.id);
    let text = str(post.text);
    let state = post.text_state === "full" ? "full" : post.text_state === "excerpt" ? "excerpt" : "unknown";
    if (!/^\d+$/.test(id) || !text.trim()) continue;
    const existing = get(db, "SELECT id,text,text_state,measured_at,images FROM content_posts WHERE id = ?", [id]);
    const views = post.views == null ? null : Number(post.views);
    const replies = post.replies == null ? null : Number(post.replies);
    const reposts = post.reposts == null ? null : Number(post.reposts);
    const likes = post.likes == null ? null : Number(post.likes);
    const bookmarks = nullable(post.bookmarks);
    const media = mediaList(post.media || post.images);
    const images = JSON.stringify(media.length ? media : mediaList(existing?.images));
    const avatar = str(post.avatar);
    const incomingTime = str(post.measured_at) || fileMeasured;
    const measuredAt = Number.isFinite(Date.parse(incomingTime)) ? incomingTime : "";
    recordPublishedMetrics(db, {id, createdAt:str(post.created_at), measuredAt, views, replies, reposts, likes, bookmarks});
    if (existing) {
      if (existing.text_state === "full" && state !== "full") { text = str(existing.text); state = "full"; }
      const currentTime=Date.parse(str(existing.measured_at));
      if (Number.isFinite(currentTime) && (!measuredAt || Date.parse(measuredAt)<currentTime)) {
        if (existing.text_state!=="full" && state==="full") run(db,"UPDATE content_posts SET text_state=?,text=? WHERE id=?",[state,text,id]);
        continue;
      }
      run(db, "UPDATE content_posts SET text_state = ?, text = ?, created_at = ?, views = ?, replies = ?, reposts = ?, likes = ?, bookmarks = ?, images = ?, avatar_url = ?, usual = COALESCE(usual, ?), measured_at = CASE WHEN ? <> '' THEN ? ELSE measured_at END WHERE id = ?", [
        state, text, str(post.created_at), views, replies, reposts, likes, bookmarks, images, avatar, usual, measuredAt, measuredAt, id,
      ]);
    } else {
      run(db, "INSERT INTO content_posts (id, text_state, text, created_at, views, replies, reposts, likes, bookmarks, images, avatar_url, usual, measured_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", [
        id, state, text, str(post.created_at), views, replies, reposts, likes, bookmarks, images, avatar, usual, measuredAt,
      ]);
      saved += 1;
    }
  }
  if (advances) {
    setSetting(db,"content_metrics_at",fileMeasured);
    if (incoming>=Date.parse(getSetting(db,"my_posts_requested_at"))) setSetting(db,"my_posts_request_note","");
  }
  matchSentPosts(db);
  return { saved };
}

export function importMyPostsDelivery(db:DB, payload:Record<string,unknown>) {
  if (typeof payload.generated_at!=="string" || !Number.isFinite(Date.parse(payload.generated_at)) || !Array.isArray(payload.posts)) return false;
  const posts=payload.posts.filter(row=>row && typeof row==="object" && typeof row.id==="string" && /^\d+$/.test(row.id) &&
    typeof row.text==="string" && row.text.trim() && Number.isFinite(Date.parse(str(row.created_at))));
  if (posts.length!==payload.posts.length) return false;
  const digest=createHash("sha256").update(JSON.stringify(payload)).digest("hex");
  db.exec("SAVEPOINT import_published_posts");
  try {
    const claimed=db.prepare("INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)").run("my_posts_delivery:"+digest,payload.generated_at);
    if (claimed.changes) applyMyPosts(db,{...payload,posts});
    db.exec("RELEASE import_published_posts");
  } catch (error) {
    db.exec("ROLLBACK TO import_published_posts; RELEASE import_published_posts");
    throw error;
  }
  return true;
}

function plainPost(text: string): string {
  return text.toLowerCase().replace(/https?:\/\/\S+/g, " ").replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

export function textSimilarity(left: string, right: string): number {
  const a = plainPost(left);
  const b = plainPost(right);
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length >= 20 && b.length >= 20 && (a.includes(b) || b.includes(a))) return 0.9;
  const aw = new Set(a.split(" ").filter((word) => word.length > 2));
  const bw = new Set(b.split(" ").filter((word) => word.length > 2));
  if (!aw.size || !bw.size) return 0;
  let hit = 0;
  for (const word of aw) if (bw.has(word)) hit += 1;
  return hit / Math.max(aw.size, bw.size);
}

function stampMs(value: string): number | null {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function recordSent(db: DB, text: string, now = new Date()): number {
  const body = text.trim();
  if (!body) return 0;
  const at = istStamp(now);
  const existing = db.prepare("SELECT id FROM content_sends WHERE status = 'waiting' AND text = ?").get(body);
  if (existing) {
    run(db, "UPDATE content_sends SET sent_at = ? WHERE id = ?", [at, existing.id]);
    return Number(existing.id);
  }
  return run(db, "INSERT INTO content_sends (text, sent_at, status, post_id, url) VALUES (?, ?, 'waiting', '', '')", [body, at]);
}

export function listSends(db: DB) {
  return all(db, "SELECT * FROM content_sends ORDER BY sent_at DESC, id DESC").map((row) => ({
    id: Number(row.id),
    text: str(row.text),
    sentAt: str(row.sent_at),
    status: str(row.status) === "confirmed" ? "confirmed" : "waiting",
    postId: str(row.post_id),
    url: /^https:\/\/x\.com\/VaibhavCreates\/status\/\d+$/.test(str(row.url)) ? str(row.url) : "",
  }));
}

export function matchSentPosts(db: DB): number {
  const waiting = db.prepare("SELECT * FROM content_sends WHERE status = 'waiting' ORDER BY sent_at, id").all();
  const posts = all(db, "SELECT id, text, created_at, text_state, example FROM content_posts WHERE removed = 0");
  const winnerSends = new Map(all(db, `SELECT send_id, json_extract(p.settings,'$.winnerPostId') AS original
    FROM writing_events e JOIN study_write_preferences p ON e.scope='study-outline:'||p.draft_id
    WHERE e.action='send_opened' AND json_type(p.settings,'$.winnerPostId')='text'`).map(row=>[Number(row.send_id), str(row.original)]));
  const used = new Set(all(db, "SELECT post_id FROM content_sends WHERE post_id != ''").map((row) => str(row.post_id)));
  let matched = 0;
  for (const send of waiting) {
    const sentMs = stampMs(str(send.sent_at));
    if (sentMs == null) continue;
    const original = winnerSends.get(Number(send.id));
    const candidates = posts.filter((post) => {
      const id = str(post.id);
      if (!/^\d+$/.test(id) || used.has(id)) return false;
      const at = stampMs(str(post.created_at));
      if (at == null || at < sentMs - 5 * 60 * 1000) return false;
      if (original) return id!==original && !post.example && at<=sentMs+7*86400000 && post.text_state==="full" &&
        str(send.text).trim().replace(/\r\n/g,"\n")===str(post.text).trim().replace(/\r\n/g,"\n");
      return textSimilarity(str(send.text), str(post.text)) >= 0.72;
    });
    if (!candidates.length || original && candidates.length!==1) continue;
    candidates.sort((a, b) => textSimilarity(str(send.text), str(b.text)) - textSimilarity(str(send.text), str(a.text)) || (stampMs(str(a.created_at)) || 0) - (stampMs(str(b.created_at)) || 0));
    const id = str(candidates[0].id);
    run(db, "UPDATE content_sends SET status = 'confirmed', post_id = ?, url = ? WHERE id = ?", [
      id, `https://x.com/VaibhavCreates/status/${id}`, send.id,
    ]);
    used.add(id);
    matched += 1;
  }
  return matched;
}

export function applyOutliers(db: DB, rows: Array<Record<string, unknown>>): number {
  importStudy(db, rows);
  const qualified = qualifyOutliers(rows.map((row) => ({
    ...row,
    views: Number(row.views),
    usual: Number(row.usual),
    user: { username: str(row.handle || (row.user as { username?: string } | undefined)?.username), ...(row.user as object || {}) },
  })));
  let added = 0;
  for (const row of qualified) {
    const link = str(row.link || "");
    if (!link || get(db, "SELECT link FROM content_outliers WHERE link = ?", [link])) continue;
    run(db, `INSERT INTO content_outliers (
      link, handle, name, topic, posted, views, usual, usual_n, usual_range, usual_note, ratio, format, hook, pattern, hypothesis, excerpt, measured_as_of, flag, replies, reposts, likes, bookmarks, images
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
      link, str(row.handle), str(row.name), str(row.topic), str(row.posted), Number(row.views), Number(row.usual),
      Number(row.usual_n || row.usualN || 0), str(row.usual_range || row.usualRange), str(row.usual_note || row.usualNote),
      Number(row.ratio), str(row.format), str(row.hook), str(row.pattern), str(row.hypothesis), str(row.excerpt),
      str(row.measured_as_of || row.measuredAsOf), str(row.flag),
      nullable(row.replies), nullable(row.reposts), nullable(row.likes), nullable(row.bookmarks), JSON.stringify(mediaList(row.media || row.images)),
    ]);
    added += 1;
  }
  return added;
}

export function listOutliers(db: DB) {
  return all(db, "SELECT * FROM content_outliers ORDER BY ratio DESC, handle").map((row) => ({
    link: str(row.link),
    handle: str(row.handle),
    name: str(row.name),
    topic: str(row.topic),
    posted: str(row.posted),
    views: Number(row.views),
    usual: Number(row.usual),
    usualN: Number(row.usual_n),
    usualRange: str(row.usual_range),
    usualNote: str(row.usual_note),
    ratio: Number(row.ratio),
    format: str(row.format),
    hook: str(row.hook),
    pattern: str(row.pattern),
    hypothesis: str(row.hypothesis),
    excerpt: str(row.excerpt),
    measuredAsOf: str(row.measured_as_of),
    flag: str(row.flag),
    replies: nullable(row.replies),
    reposts: nullable(row.reposts),
    likes: nullable(row.likes),
    bookmarks: nullable(row.bookmarks),
    images: mediaList(row.images),
    avatar: str(row.avatar_url),
    quoteHandle: str(row.quote_handle),
    patternKept: Number(row.pattern_kept || 0) === 1,
  }));
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function postDay(posted: string): string {
  if (/^\d{4}-\d{2}-\d{2}/.test(posted)) return posted.slice(0, 10);
  const match = posted.match(/^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})/);
  if (!match) return "";
  const month = MONTHS.indexOf(match[1]) + 1;
  if (!month) return "";
  return `${match[3]}-${String(month).padStart(2, "0")}-${String(match[2]).padStart(2, "0")}`;
}

export function agoLabel(posted: string, today: string): string {
  const day = postDay(posted);
  if (!day) return "";
  const diff = dayOffset(day, today);
  if (!Number.isFinite(diff) || diff < 0) return "";
  if (diff === 0) return "today";
  if (diff < 30) return `${diff}d`;
  const months = Math.round(diff / 30);
  if (months < 12) return `${months}mo`;
  return `${Math.round(months / 12)}y`;
}

export function readWeeklyTheme(root = process.cwd()): WeeklyTheme | null {
  const file = path.join(root, "data", "import", "feed", "weekly_theme.json");
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as WeeklyTheme;
    if (!parsed.week_start || !parsed.theme) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function ingestContentFeeds(db: DB, root = process.cwd()): void {
  const dir = path.join(root, "data", "import", "feed");
  const posts = readJson(path.join(dir, "my_posts.json"));
  if (posts) importMyPostsDelivery(db,posts);
  const outliers = readJson(path.join(dir, "outliers.json"));
  if (outliers && typeof outliers === "object" && ("schema_version" in outliers || "request_id" in outliers || "creator_results" in outliers)) acceptStudyFeed(db,outliers);
  if (outliers && typeof outliers === "object" && !("schema_version" in outliers || "request_id" in outliers || "creator_results" in outliers || outliers.fixture) && Array.isArray(outliers.rows) && outliers.rows.every(r=>r && typeof r === "object" && !r.example)) applyOutliers(db, outliers.rows as Array<Record<string, unknown>>);
  const trending = readJson(path.join(dir, "trending.json"));
  if (trending && Array.isArray(trending.topics)) applyTrending(db, trending as { generated_at?: string; topics: Array<{ label?: string; posts?: Array<Record<string, unknown>> }> });
}

export function applyTrending(db: DB, payload: { generated_at?: string; topics?: Array<{ label?: string; posts?: Array<Record<string, unknown>> }> }, example = false): void {
  const stamp = String(payload.generated_at || "");
  const previous = getSetting(db, "trending_generated_at");
  if (stamp && previous && stamp <= previous) return;
  run(db, "DELETE FROM content_trending");
  let kept = 0;
  for (const topic of payload.topics || []) {
    const posts = topic.posts || [];
    if (posts.length < 2) continue;
    for (const post of posts.slice(0, 3)) {
      const link = str(post.link);
      if (!/^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}\/status\/\d+$/.test(link) || !str(post.text)) continue;
      run(db, `INSERT INTO content_trending (post_id, topic, why, link, name, handle, avatar_url, text, posted, views, replies, reposts, likes, bookmarks, images, example)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
        str(post.id) || link, str(topic.label), str(post.why), link, str(post.name), str(post.handle), str(post.avatar),
        str(post.text), str(post.created_at || post.posted), nullable(post.views), nullable(post.replies), nullable(post.reposts),
        nullable(post.likes), nullable(post.bookmarks), JSON.stringify(mediaList(post.media || post.images)), example ? 1 : 0,
      ]);
      kept += 1;
    }
  }
  if (stamp) setSetting(db, "trending_generated_at", stamp);
  setSetting(db, "trending_status", kept ? "ok" : "empty");
}

export function trendingBoard(db: DB): { status: string; example: boolean; topics: Array<{ label: string; posts: Array<Record<string, unknown>> }> } {
  const rows = all(db, "SELECT * FROM content_trending ORDER BY topic, post_id");
  const topics: Array<{ label: string; posts: Array<Record<string, unknown>> }> = [];
  for (const row of rows) {
    const label = str(row.topic);
    let topic = topics.find((item) => item.label === label);
    if (!topic) {
      topic = { label, posts: [] };
      topics.push(topic);
    }
    topic.posts.push({
      id: str(row.post_id),
      link: str(row.link),
      name: str(row.name),
      handle: str(row.handle),
      avatar: str(row.avatar_url),
      text: str(row.text),
      posted: str(row.posted),
      views: nullable(row.views),
      replies: nullable(row.replies),
      reposts: nullable(row.reposts),
      likes: nullable(row.likes),
      bookmarks: nullable(row.bookmarks),
      images: mediaList(row.images),
      why: str(row.why),
      example: Number(row.example || 0) === 1,
    });
  }
  return { status: getSetting(db, "trending_status"), example: rows.some((row) => Number(row.example || 0) === 1), topics: topics.filter((topic) => topic.posts.length >= 2) };
}

function readJson(file: string): Record<string, unknown> | null {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function compassOf(db: DB) {
  const row = get(db, "SELECT * FROM content_compass WHERE id = 1") || {};
  return {
    reach: str(row.reach),
    struggle: str(row.struggle),
    bring: str(row.bring),
    newsletter: str(row.newsletter),
    mine: str(row.mine),
    proof: str(row.proof),
    page: str(row.page),
    profile: str(row.profile),
  };
}

export function saveCompass(db: DB, input: Record<string, string>): void {
  run(db, `UPDATE content_compass SET reach = ?, struggle = ?, bring = ?, newsletter = ?, mine = ?, proof = ?, page = ?, profile = ? WHERE id = 1`, [
    input.reach || "", input.struggle || "", input.bring || "", input.newsletter || "", input.mine || "", input.proof || "", input.page || "", input.profile || "",
  ]);
}

// How-it-works lines already written for these pattern names in content-engine/notion_lead_magnet.md.
const PATTERN_HOW: Record<string, string> = {
  "Real experience → lesson": "What happened → why it mattered → what changed",
  "Reader problem → useful step": "Recognisable problem → one specific action → example",
  "Belief → evidence → revision": "What I thought → what I observed → what I think now",
  "Show the work": "What I tried → evidence → result or limitation → next step",
  "Simple distinction": "What gets mixed up → difference → practical consequence",
  "Question → exploration": "Question → current reasoning → objection → what to test",
};

export function patternHow(pattern: string): string {
  return PATTERN_HOW[pattern] || "";
}

export type PatternChoice = {
  previewOnly?: boolean;
  key: string;
  postId: string;
  link: string;
  pattern: string;
  how: string;
  example: string;
  name: string;
  handle: string;
  avatar: string;
  badge: string;
  image: string;
};

export function patternChoices(db: DB): PatternChoice[] {
  const saved = savedPosts(db).filter((post) => post.pattern.trim()).map((post) => ({
    key: `you-${post.id}`,
    postId: post.id,
    link: "",
    pattern: post.pattern,
    how: patternHow(post.pattern),
    example: post.text,
    previewOnly: post.textState !== "full",
    name: "Vaibhav",
    handle: "VaibhavCreates",
    avatar: post.avatar,
    badge: post.views != null && post.usual ? `${(post.views / post.usual).toFixed(1)}×` : "",
    image: post.images[0]?.preview || post.images[0]?.url || "",
  }));
  const library = listOutliers(db).filter((row) => row.pattern.trim()).map((row) => ({
    key: row.link,
    postId: "",
    link: row.link,
    pattern: row.pattern,
    how: patternHow(row.pattern),
    example: row.excerpt,
    name: row.name,
    handle: row.handle,
    avatar: row.avatar,
    badge: `${row.ratio.toFixed(2)}×`,
    image: row.images[0]?.preview || row.images[0]?.url || "",
  }));
  return [...saved, ...library];
}

export function draftOf(db: DB) {
  const row = get(db, "SELECT * FROM content_draft WHERE id = 1") || {};
  let checks: boolean[] = [];
  try {
    checks = JSON.parse(str(row.checks) || "[]") as boolean[];
  } catch {
    checks = [];
  }
  return {
    reader: str(row.reader),
    thought: str(row.thought),
    source: str(row.source),
    pattern: str(row.pattern),
    opening: str(row.opening),
    draft: str(row.draft),
    learn: str(row.learn),
    cta: str(row.cta) || "none",
    checks,
    patternFrom: str(row.pattern_from),
  };
}

export function saveDraft(db: DB, input: Record<string, string>, checks: boolean[], now = new Date(), learningOrigin?: string): void {
  writingTransaction(db, () => {
    const previous = draftOf(db);
    const body = (input.draft || "").replace(/\r\n/g,"\n");
    run(db, `UPDATE content_draft SET reader = ?, thought = ?, source = ?, pattern = ?, opening = ?, draft = ?, learn = ?, cta = ?, checks = ? WHERE id = 1`, [
      input.reader || "", input.thought || "", input.source || "", input.pattern || "", input.opening || "", body, input.learn || "", input.cta || "none", JSON.stringify(checks),
    ]);
    if (learningOrigin !== undefined) recordWritingSave(db,"main",null,learningOrigin,previous.draft,body,!previous.draft);
    else if (body !== previous.draft) rememberEdit(db,"content",1,previous.draft,body,now);
  });
}

export function saveLibraryPattern(db: DB, link: string): void {
  const row = get(db, "SELECT pattern, excerpt, posted FROM content_outliers WHERE link = ?", [link]);
  if (!row) return;
  run(db, "UPDATE content_draft SET pattern = ?, pattern_from = ?, source = ? WHERE id = 1", [
    str(row.pattern), `library post ${str(row.posted)}`, link,
  ]);
  run(db, "UPDATE content_outliers SET pattern_kept = 1 WHERE link = ?", [link]);
}

export function usePattern(db: DB, postId: string): void {
  const post = get(db, "SELECT text, pattern, created_at FROM content_posts WHERE id = ?", [postId]);
  if (!post) return;
  run(db, "UPDATE content_draft SET pattern = ?, pattern_from = ?, source = ? WHERE id = 1", [
    str(post.pattern), `saved post ${str(post.created_at)}`, `https://x.com/VaibhavCreates/status/${postId}`,
  ]);
}

export function removeSavedPost(db: DB, id: string): void {
  run(db, "UPDATE content_posts SET removed = 1 WHERE id = ?", [id]);
}

export function shareOf(db: DB) {
  const row = get(db, "SELECT * FROM content_share WHERE id = 1") || {};
  let checks: boolean[] = [];
  try {
    checks = JSON.parse(str(row.checks) || "[]") as boolean[];
  } catch {
    checks = [];
  }
  return { url: str(row.url), whereLink: str(row.where_link), posted: Number(row.posted || 0) === 1, checks };
}

export function profileChecks(db: DB): boolean[] {
  return shareOf(db).checks;
}

export function saveProfileChecks(db: DB, checks: boolean[]): void {
  run(db, "UPDATE content_share SET checks = ? WHERE id = 1", [JSON.stringify(checks)]);
}

export function weeklyOf(db: DB, today = istDate()) {
  const start = weekStart(today);
  const row = get(db, "SELECT * FROM content_weekly WHERE week_start = ?", [start]);
  let parsed: { answers?: Record<string, string>; notes?: Record<string, string> } = {};
  try {
    parsed = JSON.parse(str(row?.answers) || "{}") as { answers?: Record<string, string>; notes?: Record<string, string> };
  } catch {
    parsed = {};
  }
  return {
    weekStart: start,
    weekEnd: shiftDay(start, 6),
    answers: parsed.answers || {},
    notes: parsed.notes || {},
  };
}

export type WeekChoice = { id: string; label: string };
export type WeekGap = { post: SavedPost; views: number; usual: number; ratio: number };
export type WeekPerson = { name: string; handle: string };

function onDay(value: string): string {
  const parsed = Date.parse(value);
  if (Number.isFinite(parsed)) return istDate(new Date(parsed));
  return postDay(value);
}

function inWeek(value: string, start: string, end: string): boolean {
  const day = onDay(value);
  return Boolean(day) && day >= start && day <= end;
}

function times(ratio: number): string {
  const rounded = Math.round(ratio * 10) / 10;
  return `${rounded}×`;
}

function snippet(text: string): string {
  return text.replace(/\s+/g, " ").trim().slice(0, 48).replace(/[\s.,;:!?…]+$/u, "");
}

function postOption(post: SavedPost, id = `post:${post.id}`, note = ""): WeekChoice {
  const parts = [snippet(post.text)];
  if (post.views != null && post.usual != null && post.usual > 0) parts.push(`${times(post.views / post.usual)} usual`);
  if (post.replies != null) parts.push(`${post.replies} replies`);
  if (note) parts.push(note);
  return { id, label: parts.join(", ") };
}

function postRatio(post: SavedPost): number | null {
  if (post.views == null || post.usual == null || post.usual <= 0) return null;
  return post.views / post.usual;
}

const WEEK_STOP = new Set(["this", "that", "with", "from", "your", "have", "they", "them", "what", "when", "want", "about", "into", "than", "then", "only", "just", "more", "some", "like"]);

function storedWords(text: string): string[] {
  return [...new Set(text.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 4 && !WEEK_STOP.has(word)))];
}

function hasWord(text: string, words: string[]): boolean {
  const hay = ` ${text.toLowerCase()} `;
  return words.some((word) => hay.includes(word));
}

function pushChoice(list: WeekChoice[], choice: WeekChoice): void {
  if (!list.some((item) => item.id === choice.id)) list.push(choice);
}

export type WeekQuestion = { id: string; prompt: string; options: WeekChoice[] };

function weekQuestions(published: SavedPost[], history: SavedPost[], gaps: WeekGap[], start: string, end: string, compassWords: string[], themeWords: string[]): WeekQuestion[] {
  const above = gaps.filter((gap) => gap.ratio >= 1).sort((a, b) => b.ratio - a.ratio).map((gap) => gap.post);
  const below = gaps.filter((gap) => gap.ratio < 1).sort((a, b) => a.ratio - b.ratio).map((gap) => gap.post);
  const worked: WeekChoice[] = above.map((post) => postOption(post));
  const wrong: WeekChoice[] = below.map((post) => postOption(post));
  const surprised: WeekChoice[] = [above[0], below[0]].filter((post): post is SavedPost => Boolean(post)).map((post) => postOption(post));
  const test: WeekChoice[] = above.map((post) => postOption(post));
  const stop: WeekChoice[] = below.map((post) => postOption(post));
  const ranked = history.filter((post) => postRatio(post) != null).sort((a, b) => (postRatio(b) || 0) - (postRatio(a) || 0));
  if (ranked[0] && (postRatio(ranked[0]) || 0) >= 1) pushChoice(worked, postOption(ranked[0]));
  const worst = ranked[ranked.length - 1];
  if (ranked.length > 1 && worst && (postRatio(worst) || 0) < 1) pushChoice(wrong, postOption(worst));
  const patterns = new Set(history.map((post) => post.pattern).filter(Boolean));
  for (const pattern of patterns) {
    const prior = history.filter((post) => post.pattern === pattern && !inWeek(post.createdAt, start, end) && postRatio(post) != null);
    const mean = prior.length >= 2 ? prior.reduce((sum, post) => sum + (postRatio(post) || 0), 0) / prior.length : null;
    const weeks = new Set<string>();
    let best: SavedPost | null = null;
    for (const post of history) {
      if (post.pattern !== pattern) continue;
      const ratio = postRatio(post);
      if (ratio == null || ratio < 1) continue;
      const day = onDay(post.createdAt);
      if (day) weeks.add(weekStart(day));
      if (!best || ratio > (postRatio(best) || 0)) best = post;
    }
    if (weeks.size >= 2 && best) {
      const streak = postOption(best, `streak:${best.id}`, `${pattern} won in ${weeks.size} weeks`);
      pushChoice(worked, streak);
      pushChoice(test, streak);
    }
    if (mean == null) continue;
    for (const post of published) {
      if (post.pattern !== pattern) continue;
      const ratio = postRatio(post);
      if (ratio == null || ratio === mean) continue;
      const choice = postOption(post, `avg:${post.id}`, `${ratio < mean ? "under" : "above"} the ${times(mean)} average for ${pattern}`);
      if (ratio < mean) pushChoice(wrong, choice);
      else pushChoice(worked, choice);
      pushChoice(surprised, choice);
    }
  }
  for (const post of published) {
    if (postRatio(post) == null) continue;
    if (compassWords.length && !hasWord(post.text, compassWords)) {
      const choice = postOption(post, `compass:${post.id}`, "off Compass");
      pushChoice(wrong, choice);
      pushChoice(stop, choice);
    }
    if (themeWords.length && !hasWord(post.text, themeWords)) {
      const choice = postOption(post, `theme:${post.id}`, "off this week's theme");
      pushChoice(wrong, choice);
      pushChoice(stop, choice);
    }
  }
  const specs: Array<[string, string, WeekChoice[]]> = [
    ["posted", "What I posted", published.map((post) => postOption(post))],
    ["worked", "What worked", worked],
    ["wrong", "What went wrong", wrong],
    ["surprised", "What surprised me", surprised],
    ["conversations", "Conversations that came from posts", published.filter((post) => post.replies != null && post.replies > 0).map((post) => postOption(post))],
    ["test", "What I'll test next", test],
    ["stop", "What I'll stop", stop],
  ];
  return specs.flatMap(([id, prompt, options]) => (options.length ? [{ id, prompt, options }] : []));
}

export function weekConversations(db: DB, today = istDate()): WeekPerson[] {
  const start = weekStart(today);
  const end = shiftDay(start, 6);
  const found = new Map<string, WeekPerson>();
  const add = (name: string, handle: string) => {
    const at = handle.trim();
    if (!at || at.toLowerCase() === "vaibhavcreates") return;
    if (!found.has(at.toLowerCase())) found.set(at.toLowerCase(), { name: name.trim() || at, handle: at });
  };
  for (const row of all(db, `SELECT people.name, people.handle, people_history.at FROM people_history
    JOIN people ON people.id = people_history.person_id
    WHERE people_history.action = 'they_replied'`)) {
    if (inWeek(str(row.at), start, end)) add(str(row.name), str(row.handle));
  }
  for (const row of all(db, `SELECT people.name, people.handle, people_flow.dm_started_at FROM people_flow
    JOIN people ON people.id = people_flow.person_id
    WHERE people_flow.queue = 'in_conversation'`)) {
    if (inWeek(str(row.dm_started_at), start, end)) add(str(row.name), str(row.handle));
  }
  for (const row of all(db, "SELECT payload FROM x_chats")) {
    try {
      const chat = JSON.parse(str(row.payload)) as { last_message_at?: string; participant?: { name?: string; username?: string } };
      if (!inWeek(str(chat.last_message_at), start, end)) continue;
      add(str(chat.participant?.name), str(chat.participant?.username));
    } catch {
      continue;
    }
  }
  return [...found.values()];
}

export function weeklyFacts(db: DB, today = istDate(), theme = "") {
  const start = weekStart(today);
  const end = shiftDay(start, 6);
  const history = savedPosts(db);
  const published = history.filter((post) => inWeek(post.createdAt, start, end));
  const compass = compassOf(db);
  const compassWords = storedWords([compass.reach, compass.struggle, compass.proof].filter(Boolean).join(" "));
  const themeWords = storedWords(theme);
  const attention = published.filter((post) => post.score != null).slice(0, 3);
  const gaps = published.flatMap((post) => {
    if (post.views == null || post.usual == null || post.usual <= 0) return [];
    return [{ post, views: post.views, usual: post.usual, ratio: post.views / post.usual }];
  });
  const positive = gaps.filter((gap) => gap.ratio >= 1).sort((a, b) => b.ratio - a.ratio)[0] || null;
  const negative = gaps.filter((gap) => gap.ratio < 1).sort((a, b) => a.ratio - b.ratio)[0] || null;
  const conversations = weekConversations(db, today);
  return {
    weekStart: start,
    weekEnd: end,
    empty: published.length === 0,
    published,
    attention,
    conversations,
    positive,
    negative,
    best: attention[0] || null,
    questions: published.length ? weekQuestions(published, history, gaps, start, end, compassWords, themeWords) : [],
  };
}

export function saveWeekly(db: DB, today: string, input: { answers?: Record<string, string>; notes?: Record<string, string> }): void {
  const start = weekStart(today);
  const facts = weeklyFacts(db, today);
  const answers: Record<string, string> = {};
  const notes: Record<string, string> = {};
  for (const question of facts.questions) {
    const value = input.answers?.[question.id] || "";
    if (value !== "other" && !question.options.some((option) => option.id === value)) continue;
    answers[question.id] = value;
    if (value === "other" && input.notes?.[question.id]) notes[question.id] = input.notes[question.id];
  }
  run(db, `INSERT INTO content_weekly (week_start, answers)
    VALUES (?, ?)
    ON CONFLICT(week_start) DO UPDATE SET answers = excluded.answers`, [
    start, JSON.stringify({ answers, notes }),
  ]);
}

export function publishedThisWeek(db: DB, today = istDate()): SavedPost[] {
  return weeklyFacts(db, today).published;
}

const OUTLINE_SLOTS: Record<string, string[]> = {
  x: ["hook", "what happened", "the lesson", "optional invitation"],
  thread: ["hook", "what happened", "why it mattered", "what changed", "the lesson", "optional invitation"],
  newsletter: ["the section this belongs in", "the one story", "the line for the issue"],
  video: ["open", "the story", "the line to say", "close"],
};

export function outlineOf(db: DB, postId: string, kind: string): string[] {
  const row = get(db, "SELECT slots FROM content_outline WHERE post_id = ? AND kind = ?", [postId, kind]);
  const base = OUTLINE_SLOTS[kind] || OUTLINE_SLOTS.thread;
  if (!row) return base.map(() => "");
  try {
    const saved = JSON.parse(str(row.slots)) as string[];
    return base.map((unused, index) => saved[index] || "");
  } catch {
    return base.map(() => "");
  }
}

export function saveOutline(db: DB, postId: string, kind: string, slots: string[]): void {
  run(db, `INSERT INTO content_outline (post_id, kind, slots) VALUES (?, ?, ?)
    ON CONFLICT(post_id, kind) DO UPDATE SET slots = excluded.slots`, [postId, kind, JSON.stringify(slots)]);
}

export function sendOutlineToWrite(db: DB, postId: string, kind: string): void {
  const slots = outlineOf(db, postId, kind);
  const labels = OUTLINE_SLOTS[kind] || OUTLINE_SLOTS.thread;
  const outline = labels.map((label, index) => `${label}: ${slots[index] || ""}`).join("\n");
  run(db, "UPDATE content_draft SET opening = ?, thought = ? WHERE id = 1", [outline, draftOf(db).thought]);
}

export function slotJournalCount(db: DB): number {
  return listJournal(db).filter((entry) => entry.source.startsWith("slot:")).length;
}

export function refreshSlotImport(db: DB): void {
  importSlotJournal(db);
}
