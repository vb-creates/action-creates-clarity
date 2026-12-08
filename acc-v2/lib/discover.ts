// Finds posts worth replying to, ranks them, and keeps them until the user accepts or
// dismisses each one. Every function takes an optional last `db` so tests can pass their own.

import { aiStatus } from "@/lib/ai";
import { nowIso } from "@/lib/dates";
import { getDb, type DB } from "@/lib/db";
import { draftReplies } from "@/lib/drafts";
import { cleanHandle } from "@/lib/links";
import {
  addTarget,
  findBlock,
  getProfile,
  isBlocked,
  listBlocked,
  listEvents,
  listVoiceSamples,
  saveTargetAiDrafts,
  upsertPerson,
} from "@/lib/store";
import {
  DEFAULT_DISCOVERY,
  type Candidate,
  type CandidateStatus,
  type DiscoverySettings,
  type Profile,
} from "@/lib/types";
import { fetchPost, parsePostUrl } from "@/lib/xpost";
import { searchRecent, type FoundPost } from "@/lib/xsearch";

type Row = Record<string, unknown>;
type Param = string | number | null;

const SETTINGS_KEY = "discovery";
const SCAN_PER_TOPIC = 25;
const FETCH_AT_ONCE = 3;
const VOICE_SAMPLE_LIMIT = 12;
const MAX_REASONS = 3;
const PASTED_SCORE = 50;
const PASTED_REASON = "Added by you";
const HOUR_MS = 3_600_000;
// X post ids carry their creation time in milliseconds since this moment.
const X_EPOCH_MS = 1288834974657n;

// Anywhere in pasted text. The lookbehind keeps "fox.com/a/status/1" from matching.
const POST_LINK = /(?:https?:\/\/)?(?<![\w.-])(?:www\.|mobile\.)?(?:x|twitter)\.com\/\w{1,15}\/status(?:es)?\/\d+/gi;

// ---- settings ----

function readSetting(db: DB): Partial<DiscoverySettings> {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(SETTINGS_KEY) as Row | undefined;
  return row ? JSON.parse(String(row.value)) : {};
}

export function getDiscoverySettings(db: DB = getDb()): DiscoverySettings {
  return { ...structuredClone(DEFAULT_DISCOVERY), ...readSetting(db) };
}

function wholeNumber(value: number, fallback: number): number {
  return Number.isFinite(value) && value >= 0 ? Math.round(value) : fallback;
}

function tidyWords(words: string[]): string[] {
  const lower = words.map((word) => word.trim().toLowerCase()).filter(Boolean);
  return [...new Set(lower)];
}

/** A number that is missing or not a whole, non-negative count keeps its saved value. */
export function saveDiscoverySettings(patch: Partial<DiscoverySettings>, db: DB = getDb()): DiscoverySettings {
  const current = getDiscoverySettings(db);
  const merged = { ...current, ...patch };
  const settings: DiscoverySettings = {
    maxFollowers: wholeNumber(merged.maxFollowers, current.maxFollowers),
    minFollowers: wholeNumber(merged.minFollowers, current.minFollowers),
    minLikes: wholeNumber(merged.minLikes, current.minLikes),
    exclude: tidyWords(merged.exclude),
    lang: merged.lang.trim().toLowerCase(),
  };
  db.prepare(
    "INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
  ).run(SETTINGS_KEY, JSON.stringify(settings));
  return settings;
}

// ---- query ----

function phrase(words: string): string {
  const bare = words.replace(/"/g, "").trim();
  return /\s/.test(bare) ? `"${bare}"` : bare;
}

export function buildQuery(topic: string, settings: DiscoverySettings): string {
  return [
    phrase(topic),
    settings.lang && `lang:${settings.lang}`,
    "-is:retweet",
    "-is:reply",
    ...settings.exclude.map((word) => `-${phrase(word)}`),
  ]
    .filter(Boolean)
    .join(" ");
}

// ---- scoring ----

/** One part of the score: points earned out of `max`, and the phrase that explains it. */
interface Part {
  points: number;
  max: number;
  reason: string;
}

/** 4200 → "4.2k", 12000 → "12k", 1500000 → "1.5M". */
export function compactNumber(n: number): string {
  if (n < 1000) return String(n);
  const [value, unit] = n < 1_000_000 ? [n / 1000, "k"] : [n / 1_000_000, "M"];
  const rounded = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${rounded}${unit}`;
}

/** "35 min ago", "2 h ago", "3 d ago". */
export function ageLabel(iso: string, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000));
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h ago`;
  const days = Math.round(minutes / 1440);
  if (days <= 30) return `${days} d ago`;
  const date = new Date(iso);
  const sameYear = date.getFullYear() === now.getFullYear();
  return `on ${date.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) })}`;
}

function plural(n: number, one: string, many: string): string {
  return `${compactNumber(n)} ${n === 1 ? one : many}`;
}

/** Linear from 1 at `from` to 0 at `to`. */
function fade(value: number, from: number, to: number): number {
  return Math.min(1, Math.max(0, (to - value) / (to - from)));
}

/** Where `value` sits between `low` and `high` on a log scale, 0..1. */
function logPosition(value: number, low: number, high: number): number {
  if (high <= low) return 1;
  return Math.min(1, Math.max(0, Math.log(value / low) / Math.log(high / low)));
}

// Best under 6 hours, nothing left by 48.
function freshness(post: FoundPost, now: Date): Part {
  const posted = Date.parse(post.postedAt);
  if (Number.isNaN(posted)) return { points: 0, max: 30, reason: "" };
  const hours = (now.getTime() - posted) / HOUR_MS;
  return { points: 30 * fade(hours, 6, 48), max: 30, reason: `Posted ${ageLabel(post.postedAt, now)}` };
}

// Best between 1k and 10k followers; smaller and bigger accounts fade to a third.
function authorSize(post: FoundPost, settings: DiscoverySettings): Part {
  const f = post.followers;
  const low = Math.max(1, settings.minFollowers);
  let share = 1;
  if (f < 1000) share = 1 / 3 + (2 / 3) * logPosition(Math.max(f, low), low, 1000);
  if (f > 10_000) share = 1 / 3 + (2 / 3) * (1 - logPosition(f, 10_000, Math.max(settings.maxFollowers, 10_001)));
  return { points: 25 * share, max: 25, reason: plural(f, "follower", "followers") };
}

// A few replies means people are talking and a new reply still gets seen; hundreds bury it.
function conversationRoom(post: FoundPost): Part {
  const r = post.replies;
  if (r === 0) return { points: 8, max: 20, reason: "No replies yet" };
  const share = r <= 30 ? 1 : r <= 100 ? 0.6 : r <= 300 ? 0.25 : 0;
  return { points: 20 * share, max: 20, reason: `${plural(r, "reply", "replies")} so far` };
}

function topicWords(topic: string): string[] {
  return topic.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2);
}

/** 1 when the whole topic appears, else the share of its words that do. */
function topicStrength(text: string, topic: string): number {
  const lower = text.toLowerCase();
  if (lower.includes(topic.trim().toLowerCase())) return 1;
  const words = topicWords(topic);
  if (words.length === 0) return 0;
  return words.filter((word) => lower.includes(word)).length / words.length;
}

function topicMatch(post: FoundPost, profile: Profile): Part {
  let best = { topic: "", strength: 0 };
  for (const topic of profile.topics) {
    const strength = topicStrength(post.text, topic);
    if (strength > best.strength) best = { topic, strength };
  }
  return { points: 15 * best.strength, max: 15, reason: `About ${best.topic.trim()}` };
}

// Likes against audience size: a post that lands with its own followers.
function engagement(post: FoundPost): Part {
  const rate = post.likes / Math.max(1, post.followers);
  return { points: 10 * Math.min(1, rate / 0.02), max: 10, reason: plural(post.likes, "like", "likes") };
}

function excludedWord(text: string, settings: DiscoverySettings): boolean {
  const lower = text.toLowerCase();
  return settings.exclude.some((word) => word.trim() && lower.includes(word.trim().toLowerCase()));
}

function isOwnPost(post: FoundPost, profile: Profile): boolean {
  const own = cleanHandle(profile.handle).toLowerCase();
  return own !== "" && cleanHandle(post.handle).toLowerCase() === own;
}

function isFilteredOut(post: FoundPost, profile: Profile, settings: DiscoverySettings): boolean {
  return (
    isOwnPost(post, profile) ||
    post.followers < settings.minFollowers ||
    post.followers > settings.maxFollowers ||
    post.likes < settings.minLikes ||
    excludedWord(post.text, settings)
  );
}

/**
 * Pure. Null when the post is filtered out. Otherwise a 0..100 score and at most three
 * short reasons, the strongest first.
 */
export function scoreCandidate(
  post: FoundPost,
  profile: Profile,
  settings: DiscoverySettings,
  now: Date,
): { score: number; reasons: string[] } | null {
  if (isFilteredOut(post, profile, settings)) return null;
  const parts = [
    freshness(post, now),
    authorSize(post, settings),
    conversationRoom(post),
    topicMatch(post, profile),
    engagement(post),
  ];
  const score = Math.round(Math.min(100, parts.reduce((sum, part) => sum + part.points, 0)));
  const reasons = parts
    .filter((part) => part.points > 0 && part.reason)
    .map((part, order) => ({ ...part, order, share: part.points / part.max }))
    .sort((a, b) => b.share - a.share || a.order - b.order)
    .slice(0, MAX_REASONS)
    .map((part) => part.reason);
  return { score, reasons };
}

// ---- storage ----

function toCandidate(row: Row): Candidate {
  return {
    id: Number(row.id),
    tweetId: String(row.tweet_id),
    url: String(row.url),
    text: String(row.text),
    handle: String(row.handle),
    name: String(row.name),
    xUserId: String(row.x_user_id),
    avatarUrl: String(row.avatar_url),
    followers: Number(row.followers),
    likes: Number(row.likes),
    replies: Number(row.replies),
    reposts: Number(row.reposts),
    postedAt: String(row.posted_at),
    topic: String(row.topic),
    score: Number(row.score),
    reasons: JSON.parse(String(row.reasons)),
    status: row.status as CandidateStatus,
    foundAt: String(row.found_at),
  };
}

/** False when a candidate with that tweet id is already stored. */
function insertCandidate(
  post: FoundPost,
  found: { topic: string; score: number; reasons: string[] },
  db: DB,
): boolean {
  const params: Param[] = [
    post.tweetId,
    post.url,
    post.text,
    cleanHandle(post.handle),
    post.name,
    post.xUserId,
    post.avatarUrl,
    post.followers,
    post.likes,
    post.replies,
    post.reposts,
    post.postedAt,
    found.topic,
    found.score,
    JSON.stringify(found.reasons),
    nowIso(),
  ];
  const result = db
    .prepare(
      `INSERT INTO candidates (tweet_id, url, text, handle, name, x_user_id, avatar_url, followers, likes,
         replies, reposts, posted_at, topic, score, reasons, found_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (tweet_id) DO NOTHING`,
    )
    .run(...params);
  return Number(result.changes) > 0;
}

function column(db: DB, sql: string): Set<string> {
  return new Set((db.prepare(sql).all() as Row[]).map((row) => String(row.value)));
}

export function getCandidate(id: number, db: DB = getDb()): Candidate | null {
  const row = db.prepare("SELECT * FROM candidates WHERE id = ?").get(id) as Row | undefined;
  return row ? toCandidate(row) : null;
}

/** "new": highest score first. Accepted and dismissed: newest first. */
export function listCandidates(status: CandidateStatus, db: DB = getDb()): Candidate[] {
  const order = status === "new" ? "score DESC, found_at DESC, id DESC" : "found_at DESC, id DESC";
  const rows = db.prepare(`SELECT * FROM candidates WHERE status = ? ORDER BY ${order}`).all(status) as Row[];
  const blocks = listBlocked(db);
  return rows.map(toCandidate).filter((candidate) => findBlock(candidate, blocks) === null);
}

export function countCandidates(status: CandidateStatus, db: DB = getDb()): number {
  return listCandidates(status, db).length;
}

function setStatus(id: number, status: CandidateStatus, db: DB): void {
  db.prepare("UPDATE candidates SET status = ? WHERE id = ?").run(status, id);
}

export function dismissCandidate(id: number, db: DB = getDb()): void {
  setStatus(id, "dismissed", db);
}

/** Puts a dismissed candidate back in the "new" list. */
export function restoreCandidate(id: number, db: DB = getDb()): void {
  db.prepare("UPDATE candidates SET status = 'new' WHERE id = ? AND status = 'dismissed'").run(id);
}

export function clearDismissed(db: DB = getDb()): void {
  db.prepare("DELETE FROM candidates WHERE status = 'dismissed'").run();
}

// ---- scan ----

/**
 * One search per profile topic. Drops posts already stored (as candidates or saved posts),
 * people already in ACC, the user's own posts and anything the filters rule out.
 */
export async function scan(db: DB = getDb()): Promise<{ added: number; seen: number; skipped: number }> {
  const profile = getProfile(db);
  const settings = getDiscoverySettings(db);
  const knownPosts = column(db, "SELECT tweet_id AS value FROM candidates UNION SELECT tweet_id FROM targets");
  const knownPeople = column(db, "SELECT lower(handle) AS value FROM people");
  const blocks = listBlocked(db);
  const result = { added: 0, seen: 0, skipped: 0 };

  for (const topic of profile.topics) {
    const posts = await searchRecent(buildQuery(topic, settings), SCAN_PER_TOPIC);
    for (const post of posts) {
      result.seen += 1;
      const isKnown =
        knownPosts.has(post.tweetId) ||
        knownPeople.has(cleanHandle(post.handle).toLowerCase()) ||
        findBlock(post, blocks) !== null;
      const scored = isKnown ? null : scoreCandidate(post, profile, settings, new Date());
      knownPosts.add(post.tweetId);
      if (scored && insertCandidate(post, { topic, ...scored }, db)) result.added += 1;
      else result.skipped += 1;
    }
  }
  return result;
}

// ---- bulk paste ----

/** Every post link in the text, once per post, in the order pasted. */
export function findPostLinks(text: string): string[] {
  const seen = new Set<string>();
  return (text.match(POST_LINK) ?? []).filter((link) => {
    const id = parsePostUrl(link)?.tweetId;
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** Post ids are snowflakes: the creation time is in the high bits. */
function postedAtFromId(tweetId: string): string {
  try {
    const ms = (BigInt(tweetId) >> 22n) + X_EPOCH_MS;
    return ms > X_EPOCH_MS ? new Date(Number(ms)).toISOString() : "";
  } catch {
    return "";
  }
}

async function inBatches<T, R>(items: T[], size: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let start = 0; start < items.length; start += size) {
    results.push(...(await Promise.all(items.slice(start, start + size).map(work))));
  }
  return results;
}

/**
 * Reads every post link in the text and stores each as a candidate. Links already in
 * Discover are left as they are. A link that cannot be read comes back in `failed`.
 */
export async function importLinks(
  text: string,
  db: DB = getDb(),
): Promise<{ added: number; failed: string[]; blocked: string[] }> {
  const stored = column(db, "SELECT tweet_id AS value FROM candidates");
  const blocks = listBlocked(db);
  const links = findPostLinks(text).filter((link) => !stored.has(parsePostUrl(link)?.tweetId ?? ""));
  const fetched = await inBatches(links, FETCH_AT_ONCE, async (link) => ({ link, post: await fetchPost(link) }));

  const result = { added: 0, failed: [] as string[], blocked: [] as string[] };
  for (const { link, post } of fetched) {
    if (!post) {
      result.failed.push(link);
      continue;
    }
    if (findBlock(post, blocks)) {
      result.blocked.push(link);
      continue;
    }
    // Pasted posts come without author or post numbers, so there is nothing to rank them by.
    const found: FoundPost = { ...post, followers: 0, likes: 0, replies: 0, reposts: 0, postedAt: postedAtFromId(post.tweetId) };
    if (insertCandidate(found, { topic: "", score: PASTED_SCORE, reasons: [PASTED_REASON] }, db)) result.added += 1;
  }
  return result;
}

// ---- accept ----

async function writeReplyDrafts(personId: number, candidate: Candidate, targetId: number, db: DB): Promise<void> {
  const drafts = await draftReplies({
    profile: getProfile(db),
    samples: listVoiceSamples(VOICE_SAMPLE_LIMIT, db),
    post: { text: candidate.text, handle: candidate.handle, name: candidate.name },
    history: listEvents(personId, db),
  });
  if (drafts.length > 0) saveTargetAiDrafts(targetId, drafts, db);
}

/** Adds the author to People with this post ready to reply to. Returns the person's id. */
export async function acceptCandidate(id: number, db: DB = getDb()): Promise<number | null> {
  const candidate = getCandidate(id, db);
  if (!candidate) throw new Error(`No found post with id ${id}.`);
  if (isBlocked(candidate, db)) {
    setStatus(id, "dismissed", db);
    return null;
  }
  const person = upsertPerson(
    { handle: candidate.handle, name: candidate.name, xUserId: candidate.xUserId, avatarUrl: candidate.avatarUrl },
    db,
  );
  const target = addTarget(person.id, { url: candidate.url, tweetId: candidate.tweetId, text: candidate.text }, db);
  if (aiStatus().on && target.aiDrafts.length === 0) await writeReplyDrafts(person.id, candidate, target.id, db);
  setStatus(id, "accepted", db);
  return person.id;
}
