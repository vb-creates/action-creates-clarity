import fs from "node:fs";
import path from "node:path";
import { syncTestMode } from "./acc-sync";
import type { DB } from "./db";
import { githubToken } from "./feed-issues";
import { istStamp } from "./ist";
import { skipScope } from "./taste-shared";
import { archivedDiscoveryPosts } from "./discovery";
import { all, get, getSetting, run, setSetting, str } from "./sql";

export const TASTE_ISSUE = "acc-feed/taste.json";
export { SKIP_REASONS } from "./taste-shared";

export const SEED_SELLER_PHRASES = [
  "course",
  "rebrand it",
  "sell it as your own",
  "PLR",
  "done-for-you",
  "coupon",
  "% off",
  "buy now",
  "link in bio",
  "DM me for",
];

const MIN_TOKEN = 2;
const PHRASE_STOP = new Set(["your", "own", "the", "and", "for", "you", "its"]);

export const CONNIE_TASTE_SEED = "taste_seed_connie_2026_11_22";
export const CONNIE_SEED = {
  handle: "conniegreen",
  authorId: "14391111",
  name: "Connie Ragen Green",
  postId: "2124198153683656707",
  followers: 18737,
  postText: "\"14-Night Sleep Reset\" Your Own Wellness Course On Better Sleep, Ready For Your Name! 12-chapter guide, 12 narrated training videos, 12 MP3 audio lessons, 12 slide decks, checklist, mind map and lead magnet report. Rebrand it and sell it as your own.",
  at: "2026-11-21T23:18:00+05:30",
};
const ISSUE_LIST = "https://api.github.com/repos/vb-creates/action-creates-clarity/issues?labels=acc-feed&state=open&per_page=50";

export type TasteFile = {
  generated_at: string;
  replied: number;
  skipped: number;
  blocked_ids: string[];
  blocked_handles: string[];
  blocked_phrases: string[];
  excluded_ids: string[];
  excluded_handles: string[];
  skipped_post_ids: string[];
  token_weights: Record<string, number>;
  follower_min: number | null;
  follower_max: number | null;
  style_examples: string[];
};

export type TasteSignal = {
  signal: "replied" | "skip";
  handle: string;
  authorId?: string;
  postId?: string;
  postText?: string;
  followers?: number;
  reason?: string;
  suggestion?: string;
  finalText?: string;
};

type StoredSignal = TasteSignal & { at: string; blocked?: boolean; released?: boolean };

export function tasteBuildOptions(db: DB): { weightsAfter: string; styleSeed: string[] } {
  let styleSeed: string[] = [];
  try {
    const parsed = JSON.parse(getSetting(db, "taste_style_seed") || "[]") as unknown;
    if (Array.isArray(parsed)) styleSeed = parsed.map((item) => String(item)).filter(Boolean);
  } catch {
    styleSeed = [];
  }
  return { weightsAfter: getSetting(db, "taste_weights_after"), styleSeed };
}

function tokensOf(text: string): string[] {
  return (text.toLowerCase().match(/[a-z][a-z0-9']{2,}/g) || []);
}

function safeExample(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean || clean.length > 240) return clean.slice(0, 240);
  if (/sk-|bearer |api[_-]?key|ghp_|xox[baprs]-/i.test(clean)) return "";
  return clean;
}

function countsForWeights(row: StoredSignal, weightsAfter: string): boolean {
  if (!weightsAfter) return true;
  return Boolean(row.at) && row.at > weightsAfter;
}

function safetyRow(row: StoredSignal): boolean {
  return row.reason === "Never show this person" || Boolean(row.blocked);
}

export function buildTaste(rows: StoredSignal[], now = new Date(), options: { weightsAfter?: string; styleSeed?: string[] } = {}): TasteFile {
  const weightsAfter = options.weightsAfter || "";
  const repliedRows = rows.filter((row) => row.signal === "replied");
  const skippedRows = rows.filter((row) => row.signal === "skip");
  const weightRows = rows.filter((row) => countsForWeights(row, weightsAfter));
  const blockedIds = new Set<string>();
  const blockedHandles = new Set<string>();
  const excludedIds = new Set<string>();
  const excludedHandles = new Set<string>();
  const skippedPostIds = new Set<string>();
  const phraseTokens = new Set<string>();
  for (const row of skippedRows) {
    if (row.postId) skippedPostIds.add(row.postId);
    if (safetyRow(row)) {
      if (row.authorId) blockedIds.add(row.authorId);
      if (row.handle) blockedHandles.add(row.handle.replace(/^@/, "").toLowerCase());
      continue;
    }
    if (skipScope(row.reason || "") === "person" && !row.released) {
      if (row.authorId) excludedIds.add(row.authorId);
      if (row.handle) excludedHandles.add(row.handle.replace(/^@/, "").toLowerCase());
    }
  }
  const phrases = new Set(SEED_SELLER_PHRASES.map((phrase) => phrase.toLowerCase()));
  for (const row of skippedRows) {
    if (row.reason !== "Selling something") continue;
    if (!safetyRow(row) && !countsForWeights(row, weightsAfter)) continue;
    const hay = (row.postText || "").toLowerCase();
    for (const phrase of SEED_SELLER_PHRASES) {
      if (!hay.includes(phrase.toLowerCase())) continue;
      phrases.add(phrase.toLowerCase());
      for (const token of tokensOf(phrase)) {
        if (PHRASE_STOP.has(token)) continue;
        if (token.length >= 4 || token === "plr") phraseTokens.add(token);
      }
    }
  }
  const replied = new Map<string, number>();
  const skipped = new Map<string, number>();
  for (const row of weightRows) {
    const seen = new Set(tokensOf(row.postText || ""));
    const bag = row.signal === "replied" ? replied : skipped;
    for (const token of seen) bag.set(token, (bag.get(token) || 0) + 1);
  }
  const tokenWeights: Record<string, number> = {};
  for (const token of [...new Set([...replied.keys(), ...skipped.keys()])].sort()) {
    const up = replied.get(token) || 0;
    const down = skipped.get(token) || 0;
    if (up + down < MIN_TOKEN && !(phraseTokens.has(token) && down > 0)) continue;
    tokenWeights[token] = Math.round(Math.log((up + 0.5) / (down + 0.5)) * 1000) / 1000;
  }
  const freshReplies = repliedRows.filter((row) => countsForWeights(row, weightsAfter));
  const followers = freshReplies.map((row) => Number(row.followers || 0)).filter((count) => count > 0).sort((a, b) => a - b);
  const freshExamples = freshReplies.map((row) => safeExample(row.finalText || "")).filter(Boolean);
  const seeded = (options.styleSeed || []).map((item) => safeExample(item)).filter(Boolean);
  const examples = [...seeded.filter((item) => !freshExamples.includes(item)), ...freshExamples].slice(-5);
  return {
    generated_at: istStamp(now),
    replied: repliedRows.length,
    skipped: skippedRows.length,
    blocked_ids: [...blockedIds].sort(),
    blocked_handles: [...blockedHandles].sort(),
    blocked_phrases: [...phrases].sort(),
    excluded_ids: [...excludedIds].sort(),
    excluded_handles: [...excludedHandles].sort(),
    skipped_post_ids: [...skippedPostIds].sort(),
    token_weights: tokenWeights,
    follower_min: followers.length ? followers[0] : null,
    follower_max: followers.length ? followers[followers.length - 1] : null,
    style_examples: examples,
  };
}

function loadSignals(db: DB): StoredSignal[] {
  return all(db, "SELECT signal, handle, author_id, post_id, post_text, followers, reason, suggestion, final_text, at, blocked, released FROM taste_signals WHERE signal IN ('replied','skip') ORDER BY id").map((row) => ({
    signal: str(row.signal) === "replied" ? "replied" : "skip",
    handle: str(row.handle),
    authorId: str(row.author_id),
    postId: str(row.post_id),
    postText: str(row.post_text),
    followers: Number(row.followers || 0),
    reason: str(row.reason),
    suggestion: str(row.suggestion),
    finalText: str(row.final_text),
    at: str(row.at),
    blocked: Number(row.blocked || 0) === 1,
    released: Number(row.released || 0) === 1,
  }));
}

export function rebuildTaste(db: DB, now = new Date()): TasteFile {
  const taste = buildTaste(loadSignals(db), now, tasteBuildOptions(db));
  const reviewed = all(db, "SELECT post_id FROM taste_signals WHERE signal='discovery_off_topic'").map(row => str(row.post_id));
  taste.skipped_post_ids = [...new Set([...taste.skipped_post_ids, ...archivedDiscoveryPosts(db), ...reviewed.filter(Boolean)])].sort();
  return taste;
}

export function excludedAccounts(db: DB): { handles: Set<string>; ids: Set<string> } {
  const taste = rebuildTaste(db);
  return { handles: new Set(taste.excluded_handles), ids: new Set(taste.excluded_ids) };
}

export function skippedPostIds(db: DB): Set<string> {
  const taste = rebuildTaste(db);
  return new Set(taste.skipped_post_ids);
}

export function blockedAccounts(db: DB): { handles: Set<string>; ids: Set<string> } {
  const handles = new Set<string>();
  const ids = new Set<string>();
  for (const row of loadSignals(db)) {
    if (row.reason !== "Never show this person" && !row.blocked) continue;
    if (row.handle) handles.add(row.handle.replace(/^@/, "").toLowerCase());
    if (row.authorId) ids.add(row.authorId);
  }
  return { handles, ids };
}

export function seedConnieTaste(db: DB, options: { root?: string; publish?: (taste: TasteFile) => void } = {}): void {
  const existing = get(db, "SELECT id FROM taste_signals WHERE lower(handle) = ? AND post_id = ? AND reason = ?", [CONNIE_SEED.handle, CONNIE_SEED.postId, "Selling something"]);
  if (getSetting(db, CONNIE_TASTE_SEED) === "done" && existing) return;
  if (!existing) {
    run(db, `INSERT INTO taste_signals (signal, handle, author_id, post_id, post_text, followers, reason, suggestion, final_text, at, blocked)
      VALUES ('skip', ?, ?, ?, ?, ?, 'Selling something', '', '', ?, 1)`, [
      CONNIE_SEED.handle,
      CONNIE_SEED.authorId,
      CONNIE_SEED.postId,
      CONNIE_SEED.postText,
      CONNIE_SEED.followers,
      CONNIE_SEED.at,
    ]);
  }
  run(db, `DELETE FROM people_flow WHERE queue = 'to_reply' AND person_id IN (
    SELECT id FROM people WHERE lower(handle) = ? OR x_user_id = ?
  )`, [CONNIE_SEED.handle, CONNIE_SEED.authorId]);
  const taste = rebuildTaste(db);
  if (options.root || !syncTestMode()) writeTaste(taste, options.root || process.cwd());
  const resetAt = getSetting(db, "people_reset_at");
  if (!resetAt && !syncTestMode()) {
    if (options.publish) options.publish(taste);
    else void publishTasteIssue(taste);
  }
  setSetting(db, CONNIE_TASTE_SEED, "done");
}

/** Keep a past reply as voice only. It does not create or move a queue row. */
export function rememberVoiceExample(db: DB, text: string): void {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean || clean.length > 240) return;
  if (/sk-|bearer |api[_-]?key|ghp_|xox[baprs]-/i.test(clean)) return;
  let seed: string[] = [];
  try {
    const parsed = JSON.parse(getSetting(db, "taste_style_seed") || "[]") as unknown;
    if (Array.isArray(parsed)) seed = parsed.map((item) => String(item)).filter(Boolean);
  } catch {
    seed = [];
  }
  if (seed.includes(clean)) return;
  setSetting(db, "taste_style_seed", JSON.stringify([...seed, clean].slice(-5)));
}

export function writeTaste(taste: TasteFile, root = process.cwd()): string {
  const file = path.join(root, "data", "taste.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(taste)}\n`);
  return file;
}

export function readTaste(root = process.cwd()): TasteFile | null {
  const file = path.join(root, "data", "taste.json");
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as TasteFile;
  } catch {
    return null;
  }
}

export function currentTaste(db: DB, root = process.cwd()): TasteFile {
  const saved = readTaste(root);
  const taste = saved && Array.isArray(saved.excluded_handles) ? saved : rebuildTaste(db);
  return {
    ...taste,
    excluded_ids: taste.excluded_ids || [],
    excluded_handles: taste.excluded_handles || [],
    skipped_post_ids: taste.skipped_post_ids || [],
  };
}

export function signalCounts(db: DB): { replied: number; skipped: number } {
  const counts = { replied: 0, skipped: 0 };
  for (const row of all(db, "SELECT signal, COUNT(*) AS n FROM taste_signals GROUP BY signal")) {
    if (str(row.signal) === "replied") counts.replied = Number(row.n);
    if (str(row.signal) === "skip") counts.skipped = Number(row.n);
  }
  return counts;
}

export function captureSignal(db: DB, input: TasteSignal, options: { root?: string; now?: Date; publish?: (taste: TasteFile) => Promise<void> | void } = {}): TasteFile {
  const at = istStamp(options.now || new Date());
  run(db, `INSERT INTO taste_signals (signal, handle, author_id, post_id, post_text, followers, reason, suggestion, final_text, at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
    input.signal,
    input.handle.replace(/^@/, "").toLowerCase(),
    input.authorId || "",
    input.postId || "",
    input.postText || "",
    input.followers || 0,
    input.reason || "",
    input.suggestion || "",
    input.finalText || "",
    at,
  ]);
  const taste = rebuildTaste(db, options.now);
  if (options.root || !syncTestMode()) writeTaste(taste, options.root || process.cwd());
  if (options.publish) void options.publish(taste);
  else if (!syncTestMode()) void publishTasteIssue(taste);
  return taste;
}

export function unblockHandle(db: DB, handle: string, options: { root?: string } = {}): TasteFile {
  const key = handle.replace(/^@/, "").toLowerCase();
  run(db, "DELETE FROM taste_signals WHERE signal = 'skip' AND reason = 'Never show this person' AND lower(handle) = ?", [key]);
  run(db, "UPDATE taste_signals SET blocked = 0 WHERE lower(handle) = ?", [key]);
  const taste = rebuildTaste(db);
  if (options.root || !syncTestMode()) writeTaste(taste, options.root || process.cwd());
  if (!syncTestMode() && !getSetting(db, "people_reset_at")) void publishTasteIssue(taste);
  return taste;
}

export function releasePerson(db: DB, handle: string, options: { root?: string } = {}): TasteFile {
  const key = handle.replace(/^@/, "").toLowerCase();
  run(db, `UPDATE taste_signals SET released = 1
    WHERE signal = 'skip' AND lower(handle) = ? AND blocked = 0 AND reason != 'Never show this person'
    AND reason NOT IN ('Boring post', 'Off-topic', '')`, [key]);
  const taste = rebuildTaste(db);
  if (options.root || !syncTestMode()) writeTaste(taste, options.root || process.cwd());
  if (!syncTestMode() && !getSetting(db, "people_reset_at")) void publishTasteIssue(taste);
  return taste;
}

export async function publishTasteIssue(taste: TasteFile, options: {
  env?: Partial<NodeJS.ProcessEnv>;
  fetchImpl?: typeof fetch;
  credential?: (input: string) => string;
  force?: boolean;
} = {}): Promise<{ published: boolean; error: string }> {
  if (syncTestMode() && !options.force) return { published: false, error: "" };
  const env = options.env || process.env;
  const token = githubToken(env, options.credential);
  if (!token) return { published: false, error: "GitHub token is not set." };
  const body = JSON.stringify(taste);
  const headers = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "content-type": "application/json",
    "User-Agent": "acc",
  };
  const fetchImpl = options.fetchImpl || fetch;
  try {
    const listed = await fetchImpl(ISSUE_LIST, { headers });
    if (!listed.ok) return { published: false, error: "Couldn't publish taste." };
    const issues = await listed.json() as Array<{ number?: number; title?: string }>;
    const existing = Array.isArray(issues) ? issues.find((issue) => issue.title === TASTE_ISSUE) : undefined;
    const response = existing?.number
      ? await fetchImpl(`https://api.github.com/repos/vb-creates/action-creates-clarity/issues/${existing.number}`, {
        method: "PATCH",
        headers,
        body: JSON.stringify({ body }),
      })
      : await fetchImpl("https://api.github.com/repos/vb-creates/action-creates-clarity/issues", {
        method: "POST",
        headers,
        body: JSON.stringify({ title: TASTE_ISSUE, body, labels: ["acc-feed"] }),
      });
    if (!response.ok) return { published: false, error: "Couldn't publish taste." };
    return { published: true, error: "" };
  } catch {
    return { published: false, error: "Couldn't publish taste." };
  }
}

export function recordFlowSignal(db: DB, personId: number, signal: TasteSignal["signal"], extra: { reason?: string; suggestion?: string; finalText?: string } = {}): void {
  const row = getFlow(db, personId);
  if (!row) return;
  captureSignal(db, {
    signal,
    handle: row.handle,
    authorId: row.authorId,
    postId: row.postId,
    postText: row.postText,
    followers: row.followers,
    reason: extra.reason || "",
    suggestion: extra.suggestion || "",
    finalText: extra.finalText || "",
  });
}

function getFlow(db: DB, personId: number): { handle: string; authorId: string; postId: string; postText: string; followers: number } | null {
  const row = all(db, "SELECT people.handle, people.x_user_id, people_flow.post_id, people_flow.post_text, people_flow.followers FROM people_flow JOIN people ON people.id = people_flow.person_id WHERE people_flow.person_id = ?", [personId])[0];
  if (!row) return null;
  return {
    handle: str(row.handle),
    authorId: str(row.x_user_id),
    postId: str(row.post_id),
    postText: str(row.post_text),
    followers: Number(row.followers || 0),
  };
}
