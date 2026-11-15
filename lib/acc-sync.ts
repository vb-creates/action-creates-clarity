import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DB } from "./db";
import { syncPeopleJson, type SyncCounts } from "./import-people";
import { istStamp } from "./ist";
import { get, getSetting, setSetting, str } from "./sql";

export const ACC_SYNC_BRANCH = "acc-sync";
export const OUTBOX_FILE = path.join("data", "sync-outbox.jsonl");
export const SYNC_REPO = path.join("data", "sync-repo");
export const LOCAL_FEED = path.join("data", "import", "feed", "reply_guy_contacts.json");

export type SyncAction = "vb_replied" | "they_replied" | "opt_out";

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
  const side = action === "vb_replied" ? "vb" : action === "they_replied" ? "them" : "";
  const draft = input.draft?.text
    ? {
        source: input.draft.source === "suggestion" ? "suggestion" as const : "next_draft" as const,
        text: input.draft.text,
        n: input.draft.n ?? null,
        reply_to_tweet_id: input.draft.replyToTweetId || "",
        intent_url: input.draft.intentUrl || "",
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

export function appendOutbox(event: SyncEvent, file = OUTBOX_FILE): boolean {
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

export function pullFeed(db: DB, options: {
  repoDir?: string;
  fallback?: string;
  runner: GitRunner;
  now?: Date;
} = { runner: realRunner() }): SyncCounts {
  const repoDir = options.repoDir || SYNC_REPO;
  const fallback = options.fallback || LOCAL_FEED;
  let error = "";
  try {
    options.runner.ensure();
    options.runner.pullRebase();
  } catch (caught) {
    error = caught instanceof Error ? caught.message : "Pull failed.";
  }
  const remoteFeed = path.join(repoDir, "feed", "reply_guy_contacts.json");
  const source = fs.existsSync(remoteFeed) ? remoteFeed : fs.existsSync(fallback) ? fallback : "";
  if (!source) {
    setSetting(db, "sync_pull_error", error || "No feed file yet.");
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
let timer: ReturnType<typeof setInterval> | undefined;
let started = false;

export function schedulePush(db?: DB): void {
  if (process.env.ACC_SYNC === "off") return;
  if (pushing) return;
  pushing = pushAccOutbox(db || null)
    .then((result) => {
      if (!result.error && outboxCount() > 0) schedulePush(db);
    })
    .catch(() => undefined)
    .finally(() => {
      pushing = null;
    });
}

export function startAccSync(db: DB): void {
  if (started || process.env.ACC_SYNC === "off") return;
  started = true;
  const runner = realRunner();
  void pullFeed(db, { runner }).catch(() => undefined);
  void pushAccOutbox(db, { runner }).catch(() => undefined);
  timer = setInterval(() => {
    void pullFeed(db, { runner: realRunner() }).catch(() => undefined);
  }, 10 * 60 * 1000);
  timer.unref?.();
}

export function enqueueCadenceTap(db: DB, input: {
  personId: number;
  action: SyncAction;
  draftId?: number;
  stageBefore: string;
  stageAfter: string;
  nextDue: string;
}): SyncEvent | null {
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
          replyToTweetId: str(draft.reply_to_tweet_id),
          intentUrl: str(draft.intent_url),
        }
      : null,
    stageBefore: input.stageBefore,
    stageAfter: input.stageAfter,
    nextDue: input.nextDue,
  });
  appendOutbox(event);
  schedulePush(db);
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
    cachedCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: process.cwd(), encoding: "utf8" }).trim();
  } catch {
    cachedCommit = "";
  }
  return cachedCommit;
}

export function realRunner(repoDir = SYNC_REPO, branch = ACC_SYNC_BRANCH): GitRunner {
  return {
    ensure() {
      ensureRepo(repoDir, branch);
    },
    commitEvents(message: string) {
      git(repoDir, ["add", "sync/events"]);
      const status = git(repoDir, ["status", "--porcelain", "sync/events"]);
      if (!status.trim()) return;
      git(repoDir, ["commit", "-m", message]);
    },
    push() {
      git(repoDir, ["push", "origin", branch]);
    },
    pullRebase() {
      git(repoDir, ["pull", "--rebase", "origin", branch]);
    },
  };
}

function ensureRepo(repoDir: string, branch: string): void {
  if (fs.existsSync(path.join(repoDir, ".git"))) return;
  const remote = git(process.cwd(), ["remote", "get-url", "origin"]).trim();
  fs.mkdirSync(path.dirname(repoDir), { recursive: true });
  execFileSync("git", ["clone", "--branch", branch, "--single-branch", remote, repoDir], { stdio: "pipe" });
}

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}
