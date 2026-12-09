import { createHash } from "node:crypto";
import type { DB } from "../db";
import { istDate } from "../ist";
import { discoveryHeld } from "../discovery";
import { enqueueDiscoveryPick, markReplied, recordDmStarted, skipCard, theyReplied } from "../people-flow";
import { logNetwork, openDailyBatch, type PoolFile } from "../network5";
import { captureSignal } from "../taste";
import { SKIP_REASONS } from "../taste-shared";
import { all, get, getSetting, run, str } from "../sql";
import { cachedDiscoveryPool, discoverSnapshot, peopleSnapshot } from "./store";
import type { PersonView } from "./types";

export type PeopleCommand =
  | { action: "accept" | "dismiss"; postId: string; batch: string; reason?: string }
  | { action: "discover_reply"; postId: string; batch: string; text: string; suggestion?: string }
  | { action: "reply" | "skip" | "they_replied" | "dm_started"; personId: number; postId: string; revision: string; text?: string; suggestion?: string; reason?: string }
  | { action: "refresh_queue" };

type Result = { ok: boolean; message: string; personId?: number };
const fail = (message: string): Result => ({ ok: false, message });
const stale = () => fail("This card changed. Refresh the view before trying again.");
type FlowState = { queue?: unknown; post_id?: unknown; last_reply_at?: unknown; exchanges?: unknown; dm_started_at?: unknown; last_reply_text?: unknown };

export function flowRevision(row: FlowState): string {
  return createHash("sha256").update(JSON.stringify([row.queue, row.last_reply_at, row.exchanges, row.dm_started_at, row.last_reply_text])).digest("hex");
}

export function replyRevision(person: PersonView, row: FlowState = {}): string {
  if (person.queueKind === "staged") return flowRevision(row);
  return createHash("sha256").update(JSON.stringify([person.openTarget?.tweetId, person.openTarget?.createdAt, flowRevision(row)])).digest("hex");
}

function correctReason(reason: unknown): reason is (typeof SKIP_REASONS)[number] {
  return typeof reason === "string" && SKIP_REASONS.some(item => item === reason);
}

/** Same record the Discover "I replied" button writes: track the person, then save the sent text once. */
export function recordDiscoverReply(db: DB, pool: PoolFile, candidate: { id: number; handle: string; tweetId: string }, text: string, now: Date, outbox?: string, suggestion?: string): Result {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 10000) return fail("Enter the exact reply you sent.");
  if (get(db, "SELECT 1 FROM taste_signals WHERE signal='replied' AND post_id=?", [candidate.tweetId]))
    return { ok: true, message: "This reply is already in your interaction history." };
  const source = pool.pool[candidate.id - 1];
  if (!source || !enqueueDiscoveryPick(db, source, istDate(now), "discover_reply")) return stale();
  const person = get(db, "SELECT id FROM people WHERE lower(handle)=?", [candidate.handle.replace(/^@/, "").toLowerCase()]);
  const result = markReplied(db, Number(person?.id), trimmed, outbox, now, { suggestion });
  return result.ok ? { ok: true, message: "Reply recorded. ACC is tracking this conversation.", personId: Number(person?.id) } : stale();
}

function decideDiscovery(db: DB, command: Extract<PeopleCommand, {batch: string}>, pool: PoolFile | null, now: Date, outbox?: string): Result {
  if (command.action === "discover_reply" && get(db, "SELECT 1 FROM taste_signals WHERE signal='replied' AND post_id=?", [command.postId]))
    return { ok: true, message: "This reply is already in your interaction history." };
  if (!pool || pool.generated_at !== command.batch) return stale();
  const candidate = discoverSnapshot(db, pool, now).find(row => row.tweetId === command.postId);
  if (!candidate) return stale();
  const today = istDate(now);
  if (command.action === "discover_reply") return recordDiscoverReply(db, pool, candidate, command.text, now, outbox, command.suggestion);
  if (command.action === "dismiss") {
    if (!correctReason(command.reason)) return fail("Choose a skip reason.");
    captureSignal(db, { signal: "skip", handle: candidate.handle, authorId: candidate.xUserId, postId: candidate.tweetId,
      postText: candidate.text, followers: candidate.followers, reason: command.reason }, { now });
    logNetwork(db, { username: candidate.handle, userId: candidate.xUserId, action: "n5_skip", sourcePostId: candidate.tweetId, day: today }, outbox);
    return { ok: true, message: "Discovery preference saved." };
  }
  if (discoveryHeld(db)) return fail("Discovery is paused in Settings.");
  const staged = all(db, "SELECT post_id, pillar FROM people_flow WHERE source='network' AND entered_on=?", [today]);
  const usedByPost = new Map(staged.map(row => [str(row.post_id), str(row.pillar)]));
  // A local acceptance stays counted even if the person subsequently leaves the queue.
  const accepted = all(db, "SELECT source_post_id, action FROM network_actions WHERE day=? AND action GLOB 'n5_accept:*'", [today]);
  for (const item of accepted) {
    const postId = str(item.source_post_id);
    if (!usedByPost.has(postId)) usedByPost.set(postId, str(item.action).slice("n5_accept:".length));
  }
  const used = [...usedByPost.values()];
  if (used.length >= 30 || used.filter(pillar => pillar === candidate.topic).length >= 10) {
    return fail("Today's discovery limit has been reached for this list.");
  }
  const source = pool.pool[candidate.id - 1];
  if (!source || !enqueueDiscoveryPick(db, source, today)) return stale();
  run(db, "INSERT INTO network_actions (username,user_id,day,action,source_post_id,created_at) VALUES (?,?,?,?,?,?)",
    [candidate.handle, candidate.xUserId, today, "n5_accept:" + candidate.topic, candidate.tweetId, now.toISOString()]);
  const person = get(db, "SELECT id FROM people WHERE lower(handle)=?", [candidate.handle.replace(/^@/, "").toLowerCase()]);
  return { ok: true, message: "Added to the Daily Queue.", personId: Number(person?.id) };
}

export function applyPeopleCommand(db: DB, command: PeopleCommand, options: { pool?: PoolFile | null; now?: Date; outbox?: string } = {}): Result {
  const now = options.now ?? new Date();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = runCommand(db, command, now, options);
    db.exec(result.ok ? "COMMIT" : "ROLLBACK");
    return result;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function runCommand(db: DB, command: PeopleCommand, now: Date, options: { pool?: PoolFile | null; outbox?: string }): Result {
  const { outbox } = options;
  if (command.action === "refresh_queue") {
    return { ok: true, message: "The queue reflects your saved conversations." };
  }
  if ("batch" in command) return decideDiscovery(db, command, options.pool === undefined ? cachedDiscoveryPool() : options.pool, now, outbox);

  const row = get(db, "SELECT * FROM people_flow WHERE person_id=?", [command.personId]);
  const person = peopleSnapshot(db, now, { pool: options.pool }).find(item => item.id === command.personId);
  if (!person || ["opted_out", "dormant", "won", "asked"].includes(person.state.stage)) return stale();

  if (command.action === "reply") {
    const target = person.openTarget;
    if (person.state.next !== "reply" || target?.tweetId !== command.postId || replyRevision(person, row) !== command.revision) return stale();
    const text = command.text?.trim();
    if (!text || text.length > 10000) return fail("Enter the exact reply you sent.");
    const result = markReplied(db, command.personId, text, outbox, now, {
      suggestion: command.suggestion,
      target: person.queueKind === "staged" ? undefined : { postId: target.tweetId, postText: target.text },
    });
    return result.ok ? { ok: true, message: result.toast || "Reply recorded." } : stale();
  }
  if (!row || row.post_id !== command.postId || flowRevision(row) !== command.revision || person.state.stage === "historical") return stale();
  if (command.action === "skip" && row.queue === "to_reply") {
    if (!correctReason(command.reason)) return fail("Choose a skip reason.");
    return skipCard(db, command.personId, outbox, istDate(now), command.reason).ok
      ? { ok: true, message: "Skip preference saved." } : stale();
  }
  if (command.action === "they_replied" && row.queue === "waiting") {
    theyReplied(db, command.personId, now, outbox);
    return { ok: true, message: "Their reply was recorded." };
  }
  if (command.action === "dm_started" && ["keep", "dm_review"].includes(str(row.queue))) {
    return recordDmStarted(db, command.personId, outbox, now).ok
      ? { ok: true, message: "Moved to In conversation." } : stale();
  }
  return stale();
}

export async function requestPeopleDiscovery(db: DB, env: Partial<NodeJS.ProcessEnv>, fetchImpl: typeof fetch, today = istDate()): Promise<Result> {
  if (discoveryHeld(db)) return fail("Discovery is paused in Settings.");
  if (!env.ACC_ROUTINE_WEBHOOK_URL?.trim() || !env.ACC_ROUTINE_WEBHOOK_KEY?.trim()) return fail("The Business Buddy webhook is not configured.");
  if (getSetting(db, "network_batch_inflight") === "1") return fail("A discovery request is already running.");
  // Reserve one explicit request per IST day, including ambiguous delivery failures.
  // Reopening or refreshing the workspace cannot automatically resend that request.
  const reserved = db.prepare("INSERT INTO settings (key,value) VALUES ('unified_discovery_attempt_day',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE settings.value!=excluded.value").run(today);
  if (!reserved.changes || getSetting(db, "network_batch_day") === today) return fail("Today's batch was already requested. Check for results.");
  const result = await openDailyBatch(db, env, fetchImpl, today);
  if (result.sent) {
    return { ok: true, message: "Discovery requested. New recommendations will appear here when they arrive." };
  }
  return fail(result.note || "Today's batch was already requested. Check for results.");
}
