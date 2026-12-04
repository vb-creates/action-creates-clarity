import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DB } from "./db";
import { syncPeopleJson, type SyncCounts } from "./import-people";
import { istStamp } from "./ist";
import { fileOlderThanReset } from "./discovery";
import { get, getSetting, setSetting, str } from "./sql";

export const ACC_SYNC_BRANCH = "acc-sync";
export const OUTBOX_FILE = path.join("data", "sync-outbox.jsonl");
export const SYNC_REPO = path.join("data", "sync-repo");
export const TEST_PUSH_REFUSAL = "Refusing to push to acc-sync while tests are running.";

export function syncTestMode(): boolean {
  return process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
}

function samePath(left: string, right: string): boolean {
  return path.resolve(left) === path.resolve(right);
}

function refuseRealSyncTarget(repoDir: string, outboxFile: string): void {
  if (!syncTestMode()) return;
  if (samePath(repoDir, SYNC_REPO) || samePath(outboxFile, OUTBOX_FILE)) throw new Error(TEST_PUSH_REFUSAL);
}
export const LOCAL_FEED = path.join("data", "import", "feed", "reply_guy_contacts.json");

export type SyncAction = "vb_replied" | "they_replied" | "opt_out" | "vb_dm" | "they_replied_dm" | "vb_sent_invite" | "skip" | "undo" | "vb_no_dm" | "vb_remind_later" | "dm_self_rating" | "n5_shown" | "n5_engaged" | "n5_skip" | "n5_not_fit" | "comment_done";

export type DraftUsed = {
  source: "next_draft" | "suggestion";
  text: string;
  n: number | null;
  reply_to_tweet_id: string;
  intent_url: string;
};

export type SyncEvent = {
  event_id: string;
  handle: string;
  x_user_id: string;
  action: SyncAction;
  side: "vb" | "them" | "";
  at: string;
  draft_used: DraftUsed | null;
  stage_before: string;
  stage_after: string;
  next_due: string;
  acc_commit: string;
  undoes_event_id?: string;
  playbook?: string;
  source_post_id?: string;
  date?: string;
};

export type GitRunner = {
  ensure: () => void;
  commitEvents: (message: string) => void;
  push: () => void;
  pullRebase: () => void;
};

const EMPTY: SyncCounts = { new: 0, updated: 0, unchanged: 0, drafts: 0, rejected: [] };

export function buildSyncEvent(input: {
  handle: string;
  xUserId?: string;
  action: SyncAction;
  at?: string;
  draft?: { source?: string; text?: string; n?: number | null; replyToTweetId?: string; intentUrl?: string } | null;
  stageBefore: string;
  stageAfter: string;
  nextDue?: string;
  accCommit?: string;
  eventId?: string;
}): SyncEvent {
  const action = input.action;
  const side = action === "vb_replied" || action === "vb_dm" || action === "vb_sent_invite" || action === "vb_no_dm" || action === "vb_remind_later" || action === "dm_self_rating" ? "vb" : action === "they_replied" || action === "they_replied_dm" ? "them" : "";
  const draft = input.draft && (input.draft.text || input.draft.replyToTweetId)
    ? {
        source: input.draft.source === "suggestion" ? "suggestion" as const : "next_draft" as const,
        text: input.draft.text || "",
        n: input.draft.n ?? null,
        reply_to_tweet_id: input.draft.replyToTweetId || "",
        intent_url: action === "vb_dm" || action === "they_replied_dm" || action === "vb_sent_invite" || action === "skip" || action === "vb_no_dm" || action === "vb_remind_later" || action === "dm_self_rating" ? "" : input.draft.intentUrl || "",
      }
    : null;
  return {
    event_id: input.eventId || randomUUID(),
    handle: input.handle.replace(/^@/, ""),
    x_user_id: input.xUserId || "",
    action,
    side,
    at: input.at || istStamp(),
    draft_used: draft,
    stage_before: input.stageBefore,
    stage_after: input.stageAfter,
    next_due: input.nextDue || "",
    acc_commit: input.accCommit || currentCommit(),
  };
}

export function activeSyncEvents(events: SyncEvent[]): SyncEvent[] {
  const undone = new Set(events.filter((event) => event.action === "undo" && event.undoes_event_id).map((event) => event.undoes_event_id as string));
  return events.filter((event) => event.action !== "undo" && !undone.has(event.event_id));
}

export function buildUndoEvent(input: { handle: string; xUserId?: string; undoesEventId: string; eventId?: string; at?: string; accCommit?: string }): SyncEvent {
  return {
    event_id: input.eventId || randomUUID(),
    handle: input.handle.replace(/^@+/, ""),
    x_user_id: input.xUserId || "",
    action: "undo",
    side: "",
    at: input.at || istStamp(),
    draft_used: null,
    stage_before: "",
    stage_after: "",
    next_due: "",
    acc_commit: input.accCommit || currentCommit(),
    undoes_event_id: input.undoesEventId,
  };
}

export function outboxUndoes(eventId: string, file = OUTBOX_FILE): boolean {
  return readJsonl(file).some((event) => event.action === "undo" && event.undoes_event_id === eventId);
}

export function dropOutboxEvent(eventId: string, file = OUTBOX_FILE): boolean {
  if (syncTestMode() && samePath(file, OUTBOX_FILE)) throw new Error(TEST_PUSH_REFUSAL);
  const rows = readJsonl(file);
  const next = rows.filter((event) => event.event_id !== eventId);
  if (next.length === rows.length) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next.map((event) => JSON.stringify(event)).join("\n") + (next.length ? "\n" : ""));
  return true;
}

export function appendOutbox(event: SyncEvent, file = OUTBOX_FILE): boolean {
  if (syncTestMode() && samePath(file, OUTBOX_FILE)) throw new Error(TEST_PUSH_REFUSAL);
  const current = readJsonl(file);
  if (current.some((row) => row.event_id === event.event_id)) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(event)}\n`);
  return true;
}

export function outboxCount(file = OUTBOX_FILE): number {
  return readJsonl(file).length;
}

export function writeEvents(repoDir: string, events: SyncEvent[]): string[] {
  if (syncTestMode() && samePath(repoDir, SYNC_REPO)) throw new Error(TEST_PUSH_REFUSAL);
  const known = eventIdsIn(path.join(repoDir, "sync", "events"));
  const changed = new Set<string>();
  for (const event of events) {
    if (!event.event_id || known.has(event.event_id)) continue;
    const day = event.at.slice(0, 10) || "undated";
    const file = path.join(repoDir, "sync", "events", `${day}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(event)}\n`);
    known.add(event.event_id);
    changed.add(file);
  }
  return [...changed];
}

export async function pushOutbox(options: {
  outboxFile?: string;
  repoDir?: string;
  runner: GitRunner;
  delays?: number[];
  sleep?: (ms: number) => Promise<void>;
}): Promise<{ pushed: number; error: string }> {
  const outboxFile = options.outboxFile || OUTBOX_FILE;
  const repoDir = options.repoDir || SYNC_REPO;
  try {
    refuseRealSyncTarget(repoDir, outboxFile);
  } catch (error) {
    return { pushed: 0, error: error instanceof Error ? error.message : TEST_PUSH_REFUSAL };
  }
  const delays = options.delays || [1000, 2000, 4000];
  const sleep = options.sleep || delay;
  const snapshot = readJsonl(outboxFile);
  if (!snapshot.length) return { pushed: 0, error: "" };
  try {
    options.runner.ensure();
    const wrote = writeEvents(repoDir, snapshot);
    if (wrote.length) options.runner.commitEvents(`Record ${wrote.length} cadence ${wrote.length === 1 ? "event" : "events"}`);
    await pushWithRetry(options.runner, delays, sleep);
  } catch (error) {
    return { pushed: 0, error: error instanceof Error ? error.message : "Push failed." };
  }
  const pushed = new Set(snapshot.map((event) => event.event_id));
  const remain = readJsonl(outboxFile).filter((event) => !pushed.has(event.event_id));
  fs.mkdirSync(path.dirname(outboxFile), { recursive: true });
  fs.writeFileSync(outboxFile, remain.map((event) => JSON.stringify(event)).join("\n") + (remain.length ? "\n" : ""));
  return { pushed: snapshot.length, error: "" };
}

export async function pullFeed(db: DB, options: {
  repoDir?: string;
  fallback?: string;
  runner?: GitRunner;
  now?: Date;
} = {}): Promise<SyncCounts> {
  const repoDir = options.repoDir || SYNC_REPO;
  const fallback = options.fallback || LOCAL_FEED;
  const runner = options.runner || realRunner();
  let error = "";
  try {
    try {
      runner.ensure();
      runner.pullRebase();
    } catch (caught) {
      error = caught instanceof Error ? caught.message : "Pull failed.";
    }
    const remoteFeed = path.join(repoDir, "feed", "reply_guy_contacts.json");
    const source = fs.existsSync(remoteFeed) ? remoteFeed : fs.existsSync(fallback) ? fallback : "";
    if (!source || fileOlderThanReset(db, source)) {
      setSetting(db, "sync_pull_error", error || (source ? "Feed is older than the people reset." : "No feed file yet."));
      return EMPTY;
    }
    const result = syncPeopleJson(db, fs.readFileSync(source, "utf8"), options.now || new Date());
    setSetting(db, "sync_pulled_at", istStamp(options.now));
    setSetting(db, "sync_pull_error", error);
    setSetting(db, "feed_new", String(result.new));
    setSetting(db, "feed_updated", String(result.updated));
    setSetting(db, "feed_unchanged", String(result.unchanged));
    setSetting(db, "feed_drafts", String(result.drafts));
    setSetting(db, "feed_synced_at", (options.now || new Date()).toISOString());
    return result;
  } catch (caught) {
    rememberSyncError(db, "sync_pull_error", caught);
    return EMPTY;
  }
}

export function syncStatus(db: DB, file = OUTBOX_FILE): { pushedAt: string; pulledAt: string; outbox: number; pushError: string; pullError: string } {
  return {
    pushedAt: getSetting(db, "sync_pushed_at"),
    pulledAt: getSetting(db, "sync_pulled_at"),
    outbox: outboxCount(file),
    pushError: getSetting(db, "sync_push_error"),
    pullError: getSetting(db, "sync_pull_error"),
  };
}

export async function pushAccOutbox(db: DB | null, options: Parameters<typeof pushOutbox>[0] = { runner: realRunner() }): Promise<{ pushed: number; error: string }> {
  const result = await pushOutbox(options);
  if (db) {
    if (!result.error) setSetting(db, "sync_pushed_at", istStamp());
    setSetting(db, "sync_push_error", result.error);
  }
  return result;
}

let pushing: Promise<void> | null = null;

type SyncSlot = { started: boolean; timer?: ReturnType<typeof setInterval> };
type BootSlot = { booted: boolean };

const processState = globalThis as typeof globalThis & { __accSync?: SyncSlot; __accBoot?: BootSlot };

function syncSlot(): SyncSlot {
  if (!processState.__accSync) processState.__accSync = { started: false };
  return processState.__accSync;
}

export function resetAccSyncForTests(): void {
  const current = processState.__accSync;
  if (current?.timer) clearInterval(current.timer);
  processState.__accSync = { started: false };
  processState.__accBoot = { booted: false };
}

export function markPeopleFeedBooted(): boolean {
  if (!processState.__accBoot) processState.__accBoot = { booted: false };
  if (processState.__accBoot.booted) return false;
  processState.__accBoot.booted = true;
  return true;
}

function rememberSyncError(db: DB, key: "sync_pull_error" | "sync_push_error", error: unknown): void {
  const message = error instanceof Error ? error.message : String(error || "Sync failed.");
  console.error(`acc-sync ${key}: ${message}`);
  try {
    setSetting(db, key, message);
  } catch {
    // A closed database stays off the page render.
  }
}

function later<T>(work: () => T | Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    setTimeout(() => {
      Promise.resolve()
        .then(work)
        .then(resolve, reject);
    }, 0);
  });
}

export function schedulePush(db?: DB): void {
  if (process.env.ACC_SYNC === "off" || syncTestMode()) return;
  if (pushing) return;
  pushing = Promise.resolve()
    .then(() => pushAccOutbox(db || null))
    .then((result) => {
      if (!result.error && outboxCount() > 0) schedulePush(db);
    })
    .catch((error) => {
      if (db) rememberSyncError(db, "sync_push_error", error);
    })
    .finally(() => {
      pushing = null;
    });
}

export function startAccSync(db: DB, options: { runner?: GitRunner; repoDir?: string; fallback?: string } = {}): Promise<void> {
  if (process.env.ACC_SYNC === "off") return Promise.resolve();
  if (syncTestMode() && !options.runner) return Promise.resolve();
  const slot = syncSlot();
  if (slot.started) return Promise.resolve();
  slot.started = true;
  const use = options.runner || realRunner();
  const pull = () => pullFeed(db, { runner: use, repoDir: options.repoDir, fallback: options.fallback });
  const job = later(async () => {
    await Promise.resolve()
      .then(pull)
      .catch((error) => rememberSyncError(db, "sync_pull_error", error));
    await Promise.resolve()
      .then(() => pushAccOutbox(db, { runner: use, repoDir: options.repoDir }))
      .catch((error) => rememberSyncError(db, "sync_push_error", error));
  }).then(() => undefined, () => undefined);
  if (!options.runner) {
    if (slot.timer) clearInterval(slot.timer);
    slot.timer = setInterval(() => {
      void later(() => pullFeed(db)).catch((error) => rememberSyncError(db, "sync_pull_error", error));
    }, 10 * 60 * 1000);
    slot.timer.unref?.();
  }
  return job;
}

export function listLocalEvents(outboxFile = OUTBOX_FILE, repoDir = SYNC_REPO): SyncEvent[] {
  if (syncTestMode() && samePath(outboxFile, OUTBOX_FILE)) outboxFile = "";
  if (syncTestMode() && samePath(repoDir, SYNC_REPO)) repoDir = "";
  const events = outboxFile ? readJsonl(outboxFile) : [];
  if (!repoDir) return activeSyncEvents(events);
  const dir = path.join(repoDir, "sync", "events");
  if (fs.existsSync(dir)) {
    const seen = new Set(events.map((event) => event.event_id));
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith(".jsonl")) continue;
      for (const event of readJsonl(path.join(dir, name))) {
        if (event.event_id && seen.has(event.event_id)) continue;
        seen.add(event.event_id);
        events.push(event);
      }
    }
  }
  return activeSyncEvents(events);
}

export function enqueueCadenceTap(db: DB, input: {
  personId: number;
  action: SyncAction;
  draftId?: number;
  draftText?: string;
  stageBefore: string;
  stageAfter: string;
  nextDue: string;
  eventId?: string;
  tweetId?: string;
}, outbox = OUTBOX_FILE): SyncEvent | null {
  const person = get(db, "SELECT handle, x_user_id FROM people WHERE id = ?", [input.personId]);
  if (!person) return null;
  const draft = input.draftId
    ? get(db, "SELECT origin, body, slot, reply_to_tweet_id, intent_url FROM cadence_drafts WHERE id = ?", [input.draftId])
    : undefined;
  const event = buildSyncEvent({
    handle: str(person.handle),
    xUserId: str(person.x_user_id),
    action: input.action,
    draft: draft?.body
      ? {
          source: str(draft.origin) === "suggestion" ? "suggestion" : "next_draft",
          text: str(draft.body),
          n: Number(draft.slot || 0) || null,
          replyToTweetId: str(draft.reply_to_tweet_id) || input.tweetId || "",
          intentUrl: input.action === "vb_dm" || input.action === "they_replied_dm" || input.action === "vb_sent_invite" || input.action === "skip" ? "" : str(draft.intent_url),
        }
      : input.draftText || input.tweetId
        ? { source: "next_draft", text: input.draftText || "", n: null, replyToTweetId: input.tweetId || "", intentUrl: "" }
        : null,
    stageBefore: input.stageBefore,
    stageAfter: input.stageAfter,
    nextDue: input.nextDue,
    eventId: input.eventId,
  });
  appendOutbox(event, outbox);
  if (outbox === OUTBOX_FILE) schedulePush(db);
  return event;
}

export function nextDueOf(state: { status: string; stage: string; nextPublicOn?: string; day1Due?: string; day1SentOn?: string; day4Due?: string; day4SentOn?: string; followUpOn?: string }): string {
  if (state.status === "opt_out" || state.status === "dormant") return "";
  if (state.status === "in_conversation") return state.followUpOn || "";
  if (state.stage === "dm") return state.day1SentOn ? state.day4Due || "" : state.day1Due || "";
  return state.nextPublicOn || "";
}

export function stageMark(state: { status: string; stage: string }): string {
  if (state.status === "opt_out" || state.status === "dormant" || state.status === "in_conversation") return state.status;
  return state.stage;
}

function readJsonl(file: string): SyncEvent[] {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").map((line) => line.trim()).filter(Boolean).map((line) => JSON.parse(line) as SyncEvent);
}

function eventIdsIn(dir: string): Set<string> {
  const ids = new Set<string>();
  if (!fs.existsSync(dir)) return ids;
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith(".jsonl")) continue;
    for (const event of readJsonl(path.join(dir, name))) ids.add(event.event_id);
  }
  return ids;
}

async function pushWithRetry(runner: GitRunner, delays: number[], sleep: (ms: number) => Promise<void>): Promise<void> {
  let last: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      runner.push();
      return;
    } catch (error) {
      last = error;
      if (attempt === delays.length) break;
      try {
        runner.pullRebase();
      } catch {
        // The next push reports the original failure if the rebase also fails.
      }
      await sleep(delays[attempt] || 0);
    }
  }
  throw last instanceof Error ? last : new Error("Push failed.");
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let cachedCommit = "";

function currentCommit(): string {
  if (cachedCommit) return cachedCommit;
  try {
    cachedCommit = git(process.cwd(), ["rev-parse", "HEAD"]).trim();
  } catch {
    cachedCommit = "";
  }
  return cachedCommit;
}

export function realRunner(repoDir = SYNC_REPO, branch = ACC_SYNC_BRANCH): GitRunner {
  const block = () => {
    if (syncTestMode()) throw new Error(TEST_PUSH_REFUSAL);
  };
  return {
    ensure() {
      block();
      ensureRepo(repoDir, branch);
    },
    commitEvents(message: string) {
      block();
      git(repoDir, ["add", "sync/events"]);
      const status = git(repoDir, ["status", "--porcelain", "sync/events"]);
      if (!status.trim()) return;
      git(repoDir, ["commit", "-m", message]);
    },
    push() {
      block();
      git(repoDir, ["push", "origin", branch]);
    },
    pullRebase() {
      block();
      git(repoDir, ["pull", "--rebase", "origin", branch]);
    },
  };
}

function ensureRepo(repoDir: string, branch: string): void {
  const resolved = path.resolve(repoDir);
  if (fs.existsSync(path.join(resolved, ".git"))) return;
  const remote = git(process.cwd(), ["remote", "get-url", "origin"]).trim();
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  git(process.cwd(), ["clone", "--branch", branch, "--single-branch", remote, resolved]);
}

function git(cwd: string, args: string[]): string {
  const timeout = Number(process.env.ACC_SYNC_GIT_TIMEOUT_MS || 20000);
  const options = {
    cwd: path.resolve(cwd),
    encoding: "utf8" as const,
    timeout,
    windowsHide: true,
    env: gitEnv(),
    stdio: ["ignore", "pipe", "pipe"] as ["ignore", "pipe", "pipe"],
  };
  try {
    if (process.platform === "win32") {
      return execFileSync(["git", ...args.map(quoteGitArg)].join(" "), { ...options, shell: true });
    }
    return execFileSync("git", args, options);
  } catch (caught) {
    const error = caught as { stderr?: string; message?: string; killed?: boolean };
    const detail = error.killed
      ? "Git timed out. If it is waiting for a password, sign in and press Sync now."
      : String(error.stderr || error.message || caught);
    throw new Error(detail.trim());
  }
}

function quoteGitArg(value: string): string {
  if (!/[\s"&]/.test(value)) return value;
  return `"${value.replace(/"/g, '\\"')}"`;
}

function gitEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GCM_INTERACTIVE: "Never",
  };
}
