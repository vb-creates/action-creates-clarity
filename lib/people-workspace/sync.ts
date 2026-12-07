import path from "node:path";
import type { DB } from "../db";
import { pullFeed, realRunner, type GitRunner } from "../acc-sync";
import { pullAccFeed } from "../feed-issues";
import { generatedBeforeReset } from "../discovery";
import { istDate } from "../ist";
import { getSetting, setSetting } from "../sql";
import { applyVbSync, readVbSync } from "../vb-sync";
import { ingestChats, readChatFile } from "../x-chat";
import { cachedDiscoveryPool, discoverSnapshot, peopleSnapshot } from "./store";
import { optionsFor, readSuggestions } from "../suggested-replies";

const poolIssue = "acc-feed/network5_pool.json";
const suggestionsIssue = "acc-feed/suggested_replies.json";
const incomingIssue = "acc-feed/vb_replies_sync.json";
export const PEOPLE_RESULT_ISSUES = [poolIssue, suggestionsIssue, incomingIssue] as const;

type SyncOptions = {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  now?: Date;
  root?: string;
  runner?: GitRunner;
  outbox?: string;
};

export function ingestPeopleConversations(db: DB, options: Pick<SyncOptions, "root" | "now" | "outbox"> = {}) {
  const now = options.now ?? new Date();
  const root = options.root ?? process.cwd();
  const repo = path.join(root, "data", "sync-repo");
  const today = istDate(now);
  const file = readVbSync(repo, root);
  const generatedAt = Date.parse(file?.generated_at || "");
  const lastImported = Date.parse(getSetting(db, "vb_sync_at")) || 0;
  let replies = 0;
  if (file && generatedAt > lastImported && generatedAt <= now.getTime() && !generatedBeforeReset(db, file.generated_at)) {
    const imported = applyVbSync(db, file, options.outbox);
    replies = imported.waiting + imported.marked + imported.kept;
    setSetting(db, "vb_sync_day", istDate(new Date(generatedAt)));
  }
  const chats = ingestChats(db, readChatFile(repo, root), today);
  return { file, replies, chats };
}

export async function refreshPeopleResults(db: DB, options: SyncOptions = {}) {
  const env = options.env ?? process.env;
  const now = options.now ?? new Date();
  const root = options.root ?? process.cwd();
  const repoDir = path.join(root, "data", "sync-repo");
  const pulled = await pullAccFeed({
    db, env, root, fetchImpl: options.fetchImpl, onlyIssues: PEOPLE_RESULT_ISSUES,
  });
  // Conversations arrive through the existing acc-sync checkout. Pull only;
  // refreshing results never invokes the Business Buddy webhook.
  if (env.ACC_SYNC !== "off") {
    await pullFeed(db, {
      now, repoDir, runner: options.runner ?? realRunner(repoDir),
      fallback: path.join(root, "data", "import", "feed", "reply_guy_contacts.json"),
    });
  }

  const { file, replies, chats } = ingestPeopleConversations(db, { ...options, now, root });

  const pool = cachedDiscoveryPool(root);
  const suggestions = readSuggestions(repoDir, root);
  const eligible = discoverSnapshot(db, pool, now, peopleSnapshot(db, now, { pool, sync: file }), suggestions);
  const missing = eligible.filter(post => !optionsFor(post.tweetId, suggestions).length).length;
  const requestedAt = Date.parse(getSetting(db, "network_batch_at"));
  const poolAt = Date.parse(pool?.generated_at || "");
  const current = Number.isFinite(requestedAt) && poolAt >= requestedAt;
  if (current && missing === 0 && getSetting(db, "feed_awaiting") === "1") setSetting(db, "feed_awaiting", "0");
  let discovery = "No newer discovery results yet.";
  if (current || pulled.applied.includes(poolIssue)) {
    discovery = missing
      ? "Discovery results available. Reply suggestions are still missing for " + missing + " posts."
      : "Discovery results and reply suggestions are ready.";
  } else if (pulled.applied.includes(suggestionsIssue)) {
    discovery = "Reply suggestions updated. Waiting for the new discovery list.";
  }
  const errors = [pulled.error];
  if (env.ACC_SYNC !== "off") {
    const branchError = getSetting(db, "sync_pull_error");
    if (branchError && branchError !== "No feed file yet.") errors.push("Could not refresh the conversation feed. Cached conversations were kept.");
  }
  return {
    ok: !errors.some(Boolean),
    message: [discovery, replies ? "Imported " + replies + " reply updates." : "",
      chats.length ? "Checked " + chats.length + " DM conversations." : "", ...errors].filter(Boolean).join(" "),
  };
}
