import { appendOutbox, buildSyncEvent } from "./acc-sync";
import { createPerson, getPersonByHandle } from "./db";
import type { DB } from "./db";
import { dayOffset, istDate, istStamp } from "./ist";
import { isVbAccount } from "./text";
import { logNetwork, type PoolPerson } from "./network5";
import { all, get, getSetting, run, setSetting, str } from "./sql";
import { acceptsDiscoveryDelivery, archivedDiscoveryPosts, discoveryHeld, discoveryWindowKind, emptySkipCounts, freshDiscoveryBatch, generatedBeforeReset, noteResetSkips, peopleResetAt, tallyResetStamp } from "./discovery";
import { blockedAccounts, captureSignal, excludedAccounts, recordFlowSignal, skippedPostIds } from "./taste";

export type FlowQueue = "to_reply" | "waiting" | "keep" | "dm_review" | "in_conversation" | "dormant";

export type FlowCard = {
  id: number;
  name: string;
  handle: string;
  queue: FlowQueue;
  postId: string;
  postText: string;
  postUrl: string;
  postCreatedAt: string;
  metrics: { replies?: number; reposts?: number; likes?: number; views?: number };
  avatarUrl: string;
  tries: number;
  exchanges: number;
  lastReplyText: string;
  lastReplyAt: string;
  replyUrl: string;
  dmStartedAt: string;
  suggestions: string[];
  bio: string;
  profileUrl: string;
  pillar: string;
  topicId: string;
  whyMatch: string;
};

const FULL = (id: string, text: string) => /^\d+$/.test(id) && text.trim().length > 0;
const WAITING_FLOOR = "2026-11-22";
const DAILY_CAP = 30;

function shownCard(card: FlowCard): boolean {
  if (isVbAccount(card.handle)) return false;
  if (!FULL(card.postId, card.postText)) return false;
  if (card.queue === "waiting" && card.lastReplyAt.slice(0, 10) < WAITING_FLOOR) return false;
  return true;
}

export function listFlow(db: DB, queue: FlowQueue, suggestions: Record<string, string[]> = {}): FlowCard[] {
  return all(db, `SELECT people_flow.*, people.name, people.handle, people.x_user_id, people.profile_url FROM people_flow JOIN people ON people.id = people_flow.person_id WHERE people_flow.queue = ? AND lower(people.handle) != 'vaibhavcreates' AND IFNULL(people.x_user_id, '') != '1841650704361881600' ORDER BY people_flow.entered_on, people.handle`, [queue])
    .map((row) => cardFrom(row, suggestions))
    .filter(shownCard);
}

export function peopleBoard(db: DB, suggestions: Record<string, string[]> = {}, extras: { inConversationChats?: number; dormantChats?: number; comments?: number } = {}): {
  flow: Record<"new_today" | "waiting" | "keep" | "dm_review" | "in_conversation" | "dormant", FlowCard[]>;
  counts: Record<string, number>;
} {
  const flow = {
    new_today: listFlow(db, "to_reply", suggestions),
    waiting: listFlow(db, "waiting", suggestions),
    keep: listFlow(db, "keep", suggestions),
    dm_review: listFlow(db, "dm_review", suggestions),
    in_conversation: listFlow(db, "in_conversation", suggestions),
    dormant: listFlow(db, "dormant", suggestions),
  };
  const counts = {
    new_today: flow.new_today.length,
    waiting: flow.waiting.length,
    keep: flow.keep.length,
    dm_review: flow.dm_review.length,
    in_conversation: flow.in_conversation.length + (extras.inConversationChats || 0),
    dormant: flow.dormant.length + (extras.dormantChats || 0),
    comments: extras.comments || 0,
  };
  return { flow, counts };
}

export function countsOf(db: DB): Record<FlowQueue, number> {
  const board = peopleBoard(db);
  return {
    to_reply: board.counts.new_today,
    waiting: board.counts.waiting,
    keep: board.counts.keep,
    dm_review: board.counts.dm_review,
    in_conversation: board.counts.in_conversation,
    dormant: board.counts.dormant,
  };
}

function relationshipHandles(db: DB): Set<string> {
  const names = new Set(all(db, "SELECT lower(people.handle) AS handle FROM people_flow JOIN people ON people.id = people_flow.person_id").map((row) => str(row.handle)));
  for (const row of all(db, "SELECT payload FROM x_chats")) {
    try {
      const payload = JSON.parse(str(row.payload)) as { participant?: { username?: string } };
      const handle = String(payload.participant?.username || "").replace(/^@/, "").toLowerCase();
      if (handle) names.add(handle);
    } catch {
      continue;
    }
  }
  return names;
}

function networkAddedToday(db: DB, today: string): number {
  return Number(get(db, "SELECT COUNT(*) AS n FROM people_flow WHERE source = 'network' AND entered_on = ?", [today])?.n || 0);
}

/** Persist one accepted item using the same record shape as the classic importer. */
export function enqueueDiscoveryPick(db: DB, person: PoolPerson, today: string, source: "network" | "discover_reply" = "network"): boolean {
  const post = person.recent_post;
  if ((source === "network" && discoveryHeld(db)) || !person.pillar || !post || !FULL(post.id, post.text || "")) return false;
  const handle = person.username.replace(/^@/, "");
  const record = getPersonByHandle(db, handle) || createPerson(db, { handle, name: person.name || handle });
  const storedId = str(get(db, "SELECT x_user_id FROM people WHERE id=?", [record.id])?.x_user_id);
  if (storedId && person.user_id && storedId !== person.user_id) return false;
  if (get(db, "SELECT person_id FROM people_flow WHERE person_id = ?", [record.id])) return false;
  const metrics = { ...(post.metrics || {}) };
  if (metrics.views == null) delete metrics.views;
  if (person.user_id) run(db, "UPDATE people SET x_user_id = ? WHERE id = ? AND (x_user_id = '' OR x_user_id IS NULL)", [person.user_id, record.id]);
  const profile = person.profile_url || "https://x.com/" + handle;
  run(db, "UPDATE people SET profile_url = ? WHERE id = ? AND profile_url = ''", [profile, record.id]);
  run(db, `INSERT INTO people_flow (person_id, queue, post_id, post_text, post_url, post_created_at, metrics_json, avatar_url, tries, exchanges, entered_on, source, followers, pillar, topic_id, why_match, bio)
    VALUES (?, 'to_reply', ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?)`, [
    record.id, post.id, post.text, post.url, post.created_at, JSON.stringify(metrics), person.avatar_url || "", today, source, person.followers || 0,
    person.pillar, person.topic_id || "", person.why_match || "", person.bio || "",
  ]);
  return true;
}

export function syncPicks(db: DB, people: PoolPerson[], today: string, suggestions: Record<string, string[]> = {}, poolStamp = "", mode?: string): { qualified: number; note: string; excludedBeforeReset: number; excludedMissingTimestamp: number; excludedWindow: number } {
  if (discoveryHeld(db) || !acceptsDiscoveryDelivery(db, poolStamp, mode)) return { qualified: 0, note: "", excludedBeforeReset: 0, excludedMissingTimestamp: 0, excludedWindow: 0 };
  const resetAt = peopleResetAt(db);
  const pillarTagged = people.some((person) => String(person.pillar || "").trim());
  const fresh = freshDiscoveryBatch(db, poolStamp, pillarTagged);
  if (resetAt && poolStamp && generatedBeforeReset(db, poolStamp)) {
    const refused = people.filter((person) => person.pillar && person.recent_post && FULL(person.recent_post.id, person.recent_post.text || "")).length;
    const skippedBatch = { before: refused, missing: 0, window: 0 };
    noteResetSkips(db, "syncPicks", skippedBatch);
    return { qualified: networkAddedToday(db, today), note: "", excludedBeforeReset: refused, excludedMissingTimestamp: 0, excludedWindow: 0 };
  }
  const already = relationshipHandles(db);
  const blocked = blockedAccounts(db);
  const excluded = excludedAccounts(db);
  const seenPosts = skippedPostIds(db);
  const archived = archivedDiscoveryPosts(db);
  const previous = getSetting(db, "people_pool_stamp");
  const addOnTop = Boolean(poolStamp && previous && previous !== poolStamp && !(resetAt && poolStamp <= resetAt));
  const skipped = emptySkipCounts();
  let added = 0;
  for (const person of people) {
    const post = person.recent_post;
    if (!person.pillar) continue;
    if (!post || !FULL(post.id, post.text || "")) continue;
    if (fresh) {
      const window = discoveryWindowKind(post.created_at, poolStamp);
      if (window === "missing") { skipped.missing += 1; continue; }
      if (window === "old") { skipped.window += 1; continue; }
    } else if (!tallyResetStamp(db, post.created_at, skipped)) continue;
    const handle = person.username.replace(/^@/, "");
    if (isVbAccount(handle, person.user_id)) continue;
    if (blocked.handles.has(handle.toLowerCase()) || blocked.ids.has(String(person.user_id || ""))) continue;
    if (excluded.handles.has(handle.toLowerCase()) || excluded.ids.has(String(person.user_id || ""))) continue;
    if (seenPosts.has(post.id) || archived.has(post.id)) continue;
    if (already.has(handle.toLowerCase())) continue;
    const room = addOnTop ? DAILY_CAP - added : DAILY_CAP - networkAddedToday(db, today);
    if (room <= 0) continue;
    if (!enqueueDiscoveryPick(db, person, today)) continue;
    already.add(handle.toLowerCase());
    added += 1;
  }
  if (poolStamp && !resetAt) setSetting(db, "people_pool_stamp", poolStamp);
  if (poolStamp && resetAt && poolStamp > resetAt) setSetting(db, "people_pool_stamp", poolStamp);
  noteResetSkips(db, "syncPicks", skipped);
  const shown = networkAddedToday(db, today);
  const note = shown < DAILY_CAP ? `${shown} of ${DAILY_CAP} qualified today` : "";
  return { qualified: shown, note, excludedBeforeReset: skipped.before, excludedMissingTimestamp: skipped.missing, excludedWindow: skipped.window };
}

export function markReplied(db: DB, personId: number, text: string, outbox?: string, now = new Date(), extra: {
  suggestion?: string; target?: { postId: string; postText: string };
} = {}): { ok: boolean; toast: string } {
  const row = get(db, "SELECT queue, post_id FROM people_flow WHERE person_id = ?", [personId]);
  const queue = str(row?.queue);
  const person = get(db, "SELECT handle, x_user_id FROM people WHERE id = ?", [personId]);
  if (!person || (!extra.target && queue !== "to_reply" && queue !== "keep")) return { ok: false, toast: "" };
  const postId = extra.target?.postId || str(row?.post_id);
  if (extra.target) {
    captureSignal(db, { signal: "replied", handle: str(person.handle), authorId: str(person.x_user_id),
      postId, postText: extra.target.postText, suggestion: extra.suggestion, finalText: text }, { now });
  } else {
    recordFlowSignal(db, personId, "replied", { suggestion: extra.suggestion || "", finalText: text });
  }
  const at = istStamp(now);
  run(db, "INSERT INTO people_history (person_id, action, text, at) VALUES (?, 'i_replied', ?, ?)", [personId, text, at]);
  const moveToWaiting = !extra.target && queue === "to_reply";
  if (moveToWaiting) {
    run(db, "UPDATE people_flow SET queue = 'waiting', last_reply_text = ?, last_reply_at = ?, entered_on = ? WHERE person_id = ?", [text, at, at.slice(0, 10), personId]);
  } else if (!extra.target) {
    run(db, "UPDATE people_flow SET last_reply_text = ?, last_reply_at = ? WHERE person_id = ?", [text, at, personId]);
  }
  const event = buildSyncEvent({
    handle: str(person.handle),
    xUserId: str(person.x_user_id),
    action: "n5_engaged",
    stageBefore: queue,
    stageAfter: moveToWaiting ? "waiting" : queue,
    draft: { text, replyToTweetId: postId },
  });
  appendOutbox({ ...event, playbook: "networking", source_post_id: postId, date: istDate(now) }, outbox);
  return { ok: true, toast: moveToWaiting ? "Moved to Waiting" : "" };
}

export function theyReplied(db: DB, personId: number, now = new Date(), outbox?: string, text = ""): void {
  const row = get(db, "SELECT queue, exchanges, post_id FROM people_flow WHERE person_id = ?", [personId]);
  if (!row) return;
  const before = str(row.queue);
  const next = Number(row.exchanges || 0) + 1;
  const queue = before === "in_conversation" ? before : "keep";
  run(db, "UPDATE people_flow SET queue = ?, exchanges = ?, entered_on = ? WHERE person_id = ?", [queue, next, istDate(now), personId]);
  run(db, "INSERT INTO people_history (person_id, action, text, at) VALUES (?, 'they_replied', ?, ?)", [personId, text, istStamp(now)]);
  const person = get(db, "SELECT handle, x_user_id FROM people WHERE id = ?", [personId]);
  const event = buildSyncEvent({
    handle: str(person?.handle),
    xUserId: str(person?.x_user_id),
    action: "they_replied",
    stageBefore: before,
    stageAfter: queue,
    draft: null,
  });
  appendOutbox({ ...event, playbook: "networking", source_post_id: str(row.post_id), date: istDate(now) }, outbox);
}

export function skipCard(db: DB, personId: number, outbox?: string, today = istDate(), reason = ""): { ok: boolean } {
  const row = get(db, "SELECT queue, post_id FROM people_flow WHERE person_id = ?", [personId]);
  if (!row || str(row.queue) !== "to_reply") return { ok: false };
  const person = get(db, "SELECT handle, x_user_id FROM people WHERE id = ?", [personId]);
  recordFlowSignal(db, personId, "skip", { reason });
  logNetwork(db, { username: str(person?.handle), userId: str(person?.x_user_id), action: "n5_skip", sourcePostId: str(row.post_id), day: today }, outbox);
  run(db, "DELETE FROM people_flow WHERE person_id = ?", [personId]);
  return { ok: true };
}

export function recordDmStarted(db: DB, personId: number, outbox?: string, now = new Date()): { ok: boolean } {
  const row = get(db, "SELECT queue, post_id FROM people_flow WHERE person_id = ?", [personId]);
  if (!row || !["keep", "dm_review"].includes(str(row.queue))) return { ok: false };
  const at = istStamp(now);
  run(db, "UPDATE people_flow SET queue = 'in_conversation', dm_started_at = ? WHERE person_id = ?", [at, personId]);
  run(db, "INSERT INTO people_history (person_id, action, text, at) VALUES (?, 'vb_dm', '', ?)", [personId, at]);
  const person = get(db, "SELECT handle, x_user_id FROM people WHERE id = ?", [personId]);
  const event = buildSyncEvent({
    handle: str(person?.handle),
    xUserId: str(person?.x_user_id),
    action: "vb_dm",
    stageBefore: str(row.queue),
    stageAfter: "in_conversation",
    draft: null,
  });
  appendOutbox({ ...event, playbook: "networking", source_post_id: str(row.post_id), date: istDate(now) }, outbox);
  return { ok: true };
}

export function advanceWaiting(db: DB, today = istDate()): void {
  for (const row of all(db, "SELECT person_id, last_reply_at, tries, try_marked_on, post_created_at FROM people_flow WHERE queue = 'waiting'")) {
    const day = str(row.last_reply_at).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < "2026-11-22" || dayOffset(day, today) < 3) continue;
    if (str(row.try_marked_on) === today) continue;
    const tries = Number(row.tries || 0) + 1;
    const fresh = str(row.post_created_at).slice(0, 10) > day;
    const queue = tries >= 3 ? "dormant" : fresh ? "to_reply" : "waiting";
    run(db, "UPDATE people_flow SET tries = ?, try_marked_on = ?, queue = ? WHERE person_id = ?", [tries, today, queue, Number(row.person_id)]);
  }
}

function cardFrom(row: Record<string, unknown>, suggestions: Record<string, string[]>): FlowCard {
  let metrics: FlowCard["metrics"] = {};
  try { metrics = JSON.parse(str(row.metrics_json) || "{}"); } catch { metrics = {}; }
  const postId = str(row.post_id);
  return {
    id: Number(row.person_id),
    name: str(row.name),
    handle: str(row.handle),
    queue: str(row.queue) as FlowQueue,
    postId,
    postText: str(row.post_text),
    postUrl: str(row.post_url),
    postCreatedAt: str(row.post_created_at),
    metrics,
    avatarUrl: str(row.avatar_url),
    tries: Number(row.tries || 0),
    exchanges: Number(row.exchanges || 0),
    lastReplyText: str(row.last_reply_text),
    lastReplyAt: str(row.last_reply_at),
    replyUrl: str(row.reply_url),
    dmStartedAt: str(row.dm_started_at),
    suggestions: suggestions[postId] || [],
    bio: str(row.bio),
    profileUrl: str(row.profile_url) || `https://x.com/${str(row.handle)}`,
    pillar: str(row.pillar),
    topicId: str(row.topic_id),
    whyMatch: str(row.why_match),
  };
}
