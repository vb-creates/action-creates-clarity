import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { SYNC_REPO, appendOutbox, buildSyncEvent, type SyncAction } from "./acc-sync";
import type { DB } from "./db";
import { istDate, istStamp } from "./ist";
import { isVbAccount } from "./text";
import { acceptsDiscoveryDelivery, archivedDiscoveryPosts, discoveryHeld } from "./discovery";
import { all, get, run, setSetting, str } from "./sql";
import { beginMyPostSync, myPostsAttemptedToday, myPostSyncStatus } from "./my-post-sync";

export type DiscoveryPost = { id: string; text: string; url: string; created_at: string; thread?: string };

export type PoolPerson = {
  user_id: string;
  username: string;
  name: string;
  avatar_url?: string;
  followers: number;
  bio: string;
  profile_url?: string;
  pillar?: string;
  topic_id?: string;
  why_match?: string;
  score: number;
  reasons: string[];
  recent_post: DiscoveryPost & { metrics?: Record<string, number> };
  author_examples?: DiscoveryPost[];
  matched_terms: string[];
  last_active: string;
  parts?: Record<string, number>;
};

export type PoolFile = { generated_at: string; date: string; pool: PoolPerson[]; discovery_mode?: "conversation-v1" };

export type CommentItem = {
  id: string;
  url: string;
  text: string;
  created_at: string;
  author: { username: string; name: string; followers: number; avatar_url?: string };
  on_post: { id: string; url: string; text: string };
  suggestions?: string[];
};

const ACTIONS = new Set(["n5_shown", "n5_engaged", "n5_skip", "n5_not_fit", "comment_done"]);

export function readPool(repoDir = SYNC_REPO, root = process.cwd()): PoolFile | null {
  for (const file of [path.join(repoDir, "feed", "network5_pool.json"), path.join(root, "data", "import", "feed", "network5_pool.json")]) {
    if (!fs.existsSync(file)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as PoolFile;
      if (!parsed || !Array.isArray(parsed.pool)) continue;
      return parsed;
    } catch {
      continue;
    }
  }
  return null;
}

export function readComments(repoDir = SYNC_REPO): CommentItem[] {
  for (const file of [path.join(repoDir, "feed", "my_post_comments.json"), path.join("data", "import", "feed", "my_post_comments.json")]) {
    if (!fs.existsSync(file)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as { comments?: CommentItem[] };
      return Array.isArray(parsed.comments) ? parsed.comments : [];
    } catch {
      continue;
    }
  }
  return [];
}

export function knownHandles(db: DB): Set<string> {
  return new Set(all(db, "SELECT handle FROM people").map((row) => str(row.handle).replace(/^@+/, "").toLowerCase()));
}

type History = { username: string; action: string; day: string };

export function pickFive(input: { today: string; pool: PoolPerson[]; known: Set<string>; history: History[]; saved?: PoolPerson[] }): PoolPerson[] {
  if (input.saved && input.saved.length) return input.saved.slice(0, 10);
  const history = input.history.map((item) => ({ ...item, username: item.username.toLowerCase() }));
  const carry = input.pool.filter((person) => carries(person.username, history, input.today) && !blocked(person.username, history, input.known, input.today));
  const fresh = input.pool.filter((person) => {
    const name = person.username.toLowerCase();
    if (carry.some((item) => item.username.toLowerCase() === name)) return false;
    return !blocked(name, history, input.known, input.today) && !seen(name, history, input.today);
  });
  fresh.sort((a, b) => b.score - a.score || a.username.localeCompare(b.username));
  return [...carry, ...fresh].slice(0, 10);
}

function carries(username: string, history: History[], today: string): boolean {
  const decisions = history.filter((item) => item.username === username.toLowerCase() && item.day < today && (item.action === "n5_skip" || item.action === "n5_engaged" || item.action === "n5_not_fit"));
  const last = decisions.sort((a, b) => a.day.localeCompare(b.day)).at(-1);
  return last?.action === "n5_skip";
}

function seen(username: string, history: History[], today: string): boolean {
  return history.some((item) => item.username === username.toLowerCase() && item.day < today && item.action === "n5_shown");
}

function blocked(username: string, history: History[], known: Set<string>, today: string): boolean {
  const name = username.toLowerCase();
  if (known.has(name)) return true;
  if (history.some((item) => item.username === name && (item.action === "n5_engaged" || item.action === "n5_not_fit"))) return true;
  if (seen(name, history, today) && !carries(name, history, today)) return true;
  return false;
}

export function todaysFive(db: DB, pool: PoolFile | null, today = istDate(), outbox?: string): { people: PoolPerson[]; waiting: boolean; date: string } {
  const saved = all(db, "SELECT payload FROM network_picks WHERE day = ? ORDER BY position", [today]).map((row) => JSON.parse(str(row.payload)) as PoolPerson);
  if (saved.length) return { people: saved, waiting: false, date: pool?.date || "" };
  if (!pool || pool.date !== today || !pool.pool.length || !acceptsDiscoveryDelivery(db, pool.generated_at, pool.discovery_mode))
    return { people: [], waiting: true, date: pool?.date || "" };
  const archived = archivedDiscoveryPosts(db);
  const people = pickFive({ today, pool: pool.pool.filter(row => !archived.has(row.recent_post?.id)), known: knownHandles(db), history: actionHistory(db) });
  people.forEach((person, index) => {
    run(db, "INSERT INTO network_picks (day, position, user_id, username, payload) VALUES (?, ?, ?, ?, ?)", [today, index, person.user_id, person.username, JSON.stringify(person)]);
    logNetwork(db, { username: person.username, userId: person.user_id, action: "n5_shown", sourcePostId: person.recent_post?.id || "", day: today }, outbox);
  });
  return { people, waiting: people.length === 0, date: pool.date };
}

export function actOnFive(db: DB, input: { username: string; action: "n5_engaged" | "n5_skip" | "n5_not_fit"; day?: string }, outbox?: string): void {
  const day = input.day || istDate();
  const row = get(db, "SELECT user_id, payload FROM network_picks WHERE day = ? AND lower(username) = ?", [day, input.username.toLowerCase()]);
  const payload = row ? JSON.parse(str(row.payload)) as PoolPerson : null;
  logNetwork(db, {
    username: input.username,
    userId: str(row?.user_id),
    action: input.action,
    sourcePostId: payload?.recent_post?.id || "",
    day,
  }, outbox);
}

export function remainingFive(db: DB, people: PoolPerson[], today = istDate()): PoolPerson[] {
  const acted = new Set(all(db, "SELECT username FROM network_actions WHERE day = ? AND action IN ('n5_engaged', 'n5_skip', 'n5_not_fit')", [today]).map((row) => str(row.username).toLowerCase()));
  return people.filter((person) => !acted.has(person.username.toLowerCase()));
}

export function visibleComments(db: DB, items: CommentItem[], now = new Date(), showDone = false): CommentItem[] {
  const cutoff = now.getTime() - 48 * 3600000;
  const done = new Set(all(db, "SELECT comment_id FROM comment_done").map((row) => str(row.comment_id)));
  return items
    .filter((item) => Date.parse(item.created_at) >= cutoff)
    .filter((item) => showDone || !done.has(item.id))
    .filter((item) => !isVbAccount(item.author?.username))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function markCommentDone(db: DB, comment: CommentItem, outbox?: string): void {
  const day = istDate();
  run(db, "INSERT INTO comment_done (comment_id, done_on) VALUES (?, ?) ON CONFLICT(comment_id) DO NOTHING", [comment.id, day]);
  logNetwork(db, { username: comment.author.username, userId: "", action: "comment_done", sourcePostId: comment.id, day }, outbox);
}

export function finishComment(db: DB, commentId: string, comments: CommentItem[], outbox?: string, now = new Date()): number {
  const comment = comments.find((item) => item.id === commentId);
  if (comment) markCommentDone(db, comment, outbox);
  return visibleComments(db, comments, now).length;
}

function actionHistory(db: DB): History[] {
  return all(db, "SELECT username, action, day FROM network_actions").map((row) => ({ username: str(row.username), action: str(row.action), day: str(row.day) }));
}

export function logNetwork(db: DB, input: { username: string; userId: string; action: string; sourcePostId: string; day: string }, outbox?: string): void {
  if (!ACTIONS.has(input.action)) return;
  const at = istStamp();
  run(db, "INSERT INTO network_actions (username, user_id, day, action, source_post_id, created_at) VALUES (?, ?, ?, ?, ?, ?)", [
    input.username.replace(/^@/, ""), input.userId, input.day, input.action, input.sourcePostId, at,
  ]);
  const event = buildSyncEvent({
    handle: input.username,
    xUserId: input.userId,
    action: input.action as SyncAction,
    stageBefore: "networking",
    stageAfter: input.action,
    draft: input.sourcePostId ? { replyToTweetId: input.sourcePostId, text: "" } : null,
  });
  appendOutbox({ ...event, playbook: "networking", source_post_id: input.sourcePostId, date: input.day }, outbox);
}

const SETUP_NOTE = "Add ACC_ROUTINE_WEBHOOK_URL and ACC_ROUTINE_WEBHOOK_KEY in .env.local. Nothing was sent.";

function clock(stamp: string): string {
  const match = /T(\d{2}):(\d{2})/.exec(stamp);
  return match ? `${match[1]}:${match[2]}` : "";
}

export function lastBatchClock(db: DB): string {
  return clock(str(get(db, "SELECT value FROM settings WHERE key = 'network_batch_at'")?.value));
}

/**
 * ACC calls the routine only when VB opens the app or taps a button.
 * POST ACC_ROUTINE_WEBHOOK_URL
 * Header: ACC_ROUTINE_WEBHOOK_HEADER (default Authorization) = "Bearer <ACC_ROUTINE_WEBHOOK_KEY>"
 * Body: {"kind":"network_batch","replies":true,"my_posts":true} on the first open of the Asia/Kolkata day.
 *       That one request also pulls VB's replies, replies to him, and his new standalone posts.
 * Body: {"kind":"network_batch"} for Find 10 more. People only. No reply sync and no extra X reads.
 * Body: {"kind":"comments"} for Refresh comments only.
 * Body: {"kind":"my_posts"} for the daily post-only sync or Study → Sync now.
 * Body: {"kind":"outliers"} for Study → Find outlier posts.
 * Body: {"kind":"trending"} for Study → Find trending. Not sent on first open.
 * The post-only worker controls its own cadence. Discovery stays independent.
 */
async function postRoutine(db: DB, env: Partial<NodeJS.ProcessEnv>, fetchImpl: typeof fetch, kind: "network_batch" | "comments" | "my_posts" | "outliers" | "trending", replies = false, dailyPostCheck = false, now=new Date(), day=istDate(now)): Promise<{ sent: boolean; note: string }> {
  const url = env.ACC_ROUTINE_WEBHOOK_URL?.trim() || "";
  const key = env.ACC_ROUTINE_WEBHOOK_KEY?.trim() || "";
  if (!url || !key) return { sent: false, note: SETUP_NOTE };
  if (kind === "network_batch" && discoveryHeld(db)) return { sent: false, note: "Discovery is paused." };
  const acquired = db.prepare("INSERT INTO settings (key,value) VALUES ('network_batch_inflight','1') ON CONFLICT(key) DO UPDATE SET value='1' WHERE settings.value!='1'").run();
  if (!acquired.changes) return { sent: false, note: "A batch is already running." };
  const header = env.ACC_ROUTINE_WEBHOOK_HEADER?.trim() || "Authorization";
  let postsRequested=false;
  try {
    const alreadyAttempted=myPostsAttemptedToday(db,day);
    if (kind==="my_posts" && dailyPostCheck && alreadyAttempted) return {sent:false,note:"Today's published-post sync was already requested."};
    if (kind==="my_posts" || replies && !alreadyAttempted) {
      postsRequested=beginMyPostSync(db,now);
      if (postsRequested) setSetting(db,"my_posts_attempt_day",day);
      else if (kind==="my_posts") return {sent:false,note:"A published-post sync is already waiting for results."};
    }
    const base = replies ? { kind, replies: true, my_posts: postsRequested } : { kind };
    // Enable the additive field only once the existing receiver understands it.
    // Send catalog IDs, never the words or records used to select those IDs.
    const body = kind === "network_batch" && env.ACC_DISCOVERY_FOCUS_V1 === "1" ?
      { ...base, discovery_focus: { version: 1, ids: (await import("./discovery-focus")).discoveryFocus(db, now).ids } } : base;
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", [header]: `Bearer ${key}` },
      body: JSON.stringify(body),
      ...(kind === "network_batch" || kind === "my_posts" ? { signal: AbortSignal.timeout(20000) } : {}),
    });
    if (kind === "network_batch" && !response.ok) {
      if (postsRequested) setSetting(db,"my_posts_request_note","rejected");
      return { sent: false, note: "Discovery was rejected. Check the routine before requesting another batch." };
    }
    if (kind === "my_posts" && !response.ok) {
      setSetting(db,"my_posts_request_note","rejected");
      return {sent:false,note:"The routine rejected the published-post sync."};
    }
    setSetting(db, "feed_awaiting", "1");
    return { sent: true, note: "" };
  } catch {
    if (postsRequested) setSetting(db,"my_posts_request_note","uncertain");
    if (kind === "my_posts") {
      return {sent:false,note:"Post sync could not be confirmed. Check GitHub before requesting another."};
    }
    return { sent: false, note: kind === "network_batch" ? "Discovery could not be confirmed. Check the feed before requesting again." : "The batch request failed. Nothing was sent." };
  } finally {
    setSetting(db, "network_batch_inflight", "0");
  }
}

export async function openDailyBatch(db: DB, env: Partial<NodeJS.ProcessEnv>, fetchImpl: typeof fetch, today = istDate()): Promise<{ sent: boolean; note: string; at: string }> {
  if (str(get(db, "SELECT value FROM settings WHERE key = 'network_batch_day'")?.value) === today) {
    return { sent: false, note: "", at: lastBatchClock(db) };
  }
  const now = new Date();
  const result = await postRoutine(db, env, fetchImpl, "network_batch", true, false, now, today);
  if (!result.sent) return { ...result, at: lastBatchClock(db) };
  const at = istStamp(now);
  setSetting(db, "network_batch_at", at);
  setSetting(db, "network_batch_day", today);
  return { sent: true, note: "", at: clock(at) };
}

export async function findMoreBatch(db: DB, env: Partial<NodeJS.ProcessEnv>, fetchImpl: typeof fetch): Promise<{ sent: boolean; note: string; at: string }> {
  const now = new Date();
  const result = await postRoutine(db, env, fetchImpl, "network_batch", false, false, now);
  if (!result.sent) return { ...result, at: lastBatchClock(db) };
  const at = istStamp(now);
  setSetting(db, "network_batch_at", at);
  return { sent: true, note: "", at: clock(at) };
}

export async function maybeDailyWebhook(db: DB, env: Partial<NodeJS.ProcessEnv>, fetchImpl: typeof fetch, today = istDate()): Promise<{ sent: boolean; note: string }> {
  const result = await openDailyBatch(db, env, fetchImpl, today);
  return { sent: result.sent, note: result.note };
}

export async function requestMyPosts(db: DB, env: Partial<NodeJS.ProcessEnv>, fetchImpl: typeof fetch): Promise<{ sent: boolean; note: string }> {
  const result=await postRoutine(db, env, fetchImpl, "my_posts");
  if (!result.sent && myPostSyncStatus(db).phase!=="waiting" &&
      (result.note===SETUP_NOTE || result.note==="A batch is already running.")) setSetting(db,"my_posts_request_note","blocked");
  return result;
}

export function requestDailyMyPosts(db:DB, env:Partial<NodeJS.ProcessEnv>, fetchImpl:typeof fetch, now=new Date()) {
  return postRoutine(db,env,fetchImpl,"my_posts",false,true,now);
}

export async function requestOutliers(db: DB, env: Partial<NodeJS.ProcessEnv>, fetchImpl: typeof fetch): Promise<{ sent: boolean; note: string }> {
  const id = randomUUID();
  run(db,"INSERT INTO study_requests(id,state) VALUES(?,'requested')",[id]);
  const url = env.ACC_ROUTINE_WEBHOOK_URL?.trim(), key = env.ACC_ROUTINE_WEBHOOK_KEY?.trim();
  let note = "Study webhook settings are missing.";
  if (url && key) {
    note = "Study webhook request failed.";
    try {
      const response = await fetchImpl(url,{method:"POST",headers:{"Content-Type":"application/json",[env.ACC_ROUTINE_WEBHOOK_HEADER?.trim() || "Authorization"]:"Bearer "+key},
        body:JSON.stringify({kind:"outliers",schema_version:2,request_id:id})});
      if (response.ok) return {sent:true,note:"Requested"};
    } catch { /* Keep transport failures separate from delivery results. */ }
  }
  run(db,"UPDATE study_requests SET state='failed',note=? WHERE id=? AND stamp=''",[note,id]);
  return {sent:false,note};
}

export async function requestTrending(db: DB, env: Partial<NodeJS.ProcessEnv>, fetchImpl: typeof fetch): Promise<{ sent: boolean; note: string }> {
  const result = await postRoutine(db, env, fetchImpl, "trending");
  if (result.sent) setSetting(db, "trending_requested_at", istStamp());
  return result;
}

export async function refreshComments(db: DB, env: Partial<NodeJS.ProcessEnv>, fetchImpl: typeof fetch, now = new Date()): Promise<{ sent: boolean; note: string }> {
  const result = await postRoutine(db, env, fetchImpl, "comments");
  if (result.sent) setSetting(db, "comments_refresh_at", istStamp(now));
  return result;
}
