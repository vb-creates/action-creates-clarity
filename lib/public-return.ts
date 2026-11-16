import type { DB } from "./db";
import { replyIntent } from "./xguard";
import { istStamp } from "./ist";
import { get, run, str } from "./sql";

export type CachedPost = { tweetId: string; url: string; text: string; at: string };

export function queuePublicReturn(db: DB, personId: number): CachedPost | null {
  const post = cachedPost(db, personId);
  const now = istStamp();
  if (!post) {
    run(db, `INSERT INTO public_return (person_id, tweet_id, post_url, post_text, surfaced_at, waiting_next, draft_id)
      VALUES (?, '', '', '', ?, 1, 0)
      ON CONFLICT(person_id) DO UPDATE SET tweet_id = '', post_url = '', post_text = '', surfaced_at = excluded.surfaced_at, waiting_next = 1`, [personId, now]);
    return null;
  }
  const draftId = ensureDraft(db, personId, post);
  run(db, `INSERT INTO public_return (person_id, tweet_id, post_url, post_text, surfaced_at, waiting_next, draft_id)
    VALUES (?, ?, ?, ?, ?, 0, ?)
    ON CONFLICT(person_id) DO UPDATE SET tweet_id = excluded.tweet_id, post_url = excluded.post_url, post_text = excluded.post_text,
      surfaced_at = excluded.surfaced_at, waiting_next = 0, draft_id = excluded.draft_id`, [personId, post.tweetId, post.url, post.text, now, draftId]);
  return post;
}

export function refreshWaitingReturn(db: DB, personId: number): void {
  const row = get(db, "SELECT waiting_next FROM public_return WHERE person_id = ?", [personId]);
  if (!row || Number(row.waiting_next) !== 1) return;
  if (cachedPost(db, personId)) queuePublicReturn(db, personId);
}

export function clearPublicReturn(db: DB, personId: number): void {
  const row = get(db, "SELECT draft_id FROM public_return WHERE person_id = ?", [personId]);
  const draftId = Number(row?.draft_id || 0);
  if (draftId) run(db, "DELETE FROM cadence_drafts WHERE id = ? AND person_id = ? AND origin = 'public_return'", [draftId, personId]);
  run(db, "DELETE FROM public_return WHERE person_id = ?", [personId]);
}

export function activePublicReturn(db: DB, personId: number): { tweetId: string; surfacedAt: string } | null {
  const row = get(db, "SELECT tweet_id, surfaced_at, waiting_next FROM public_return WHERE person_id = ?", [personId]);
  if (!row || Number(row.waiting_next) === 1) return null;
  const tweetId = str(row.tweet_id);
  if (!/^\d+$/.test(tweetId)) return null;
  return { tweetId, surfacedAt: str(row.surfaced_at) };
}

function cachedPost(db: DB, personId: number): CachedPost | null {
  const handle = str(get(db, "SELECT handle FROM people WHERE id = ?", [personId])?.handle).replace(/^@+/, "");
  const feed = parseFeed(str(get(db, "SELECT feed_dm FROM cadence WHERE person_id = ?", [personId])?.feed_dm));
  const brain = feed.dm_brain && typeof feed.dm_brain === "object" ? feed.dm_brain as Record<string, unknown> : {};
  const fromPosts = newest(readPosts(brain.recent_posts), handle);
  if (fromPosts) return fromPosts;
  const record = brain.record && typeof brain.record === "object" ? brain.record as Record<string, unknown> : {};
  const fromHistory = newest(readHistory(record.history, handle), handle);
  if (fromHistory) return fromHistory;
  const draft = get(db, `SELECT reply_to_tweet_id, post_url, reply_to_url FROM cadence_drafts
    WHERE person_id = ? AND reply_to_tweet_id != '' ORDER BY id DESC LIMIT 1`, [personId]);
  const draftId = str(draft?.reply_to_tweet_id);
  if (/^\d+$/.test(draftId)) {
    const url = str(draft?.post_url) || str(draft?.reply_to_url) || `https://x.com/${handle}/status/${draftId}`;
    return { tweetId: draftId, url, text: "", at: "" };
  }
  return null;
}

function ensureDraft(db: DB, personId: number, post: CachedPost): number {
  const existing = get(db, `SELECT id FROM cadence_drafts
    WHERE person_id = ? AND reply_to_tweet_id = ? AND active = 1 AND used_on = '' AND trim(body) != ''
    ORDER BY id DESC LIMIT 1`, [personId, post.tweetId]);
  if (existing) return 0;
  const handle = str(get(db, "SELECT handle FROM people WHERE id = ?", [personId])?.handle).replace(/^@+/, "");
  const intent = replyIntent("", post.tweetId);
  const meta = JSON.stringify({
    label: "Reply",
    reply_target: { tweet_id: post.tweetId, url: post.url, text: post.text, author_handle: handle },
  });
  run(db, `INSERT INTO cadence_drafts (
      person_id, kind, body, reply_to_url, reply_to_tweet_id, drafted_at, drafted_by, used_on,
      intent_url, situation, style, slot, origin, post_url, active, meta
    ) VALUES (?, 'public_reply', '', ?, ?, ?, 'acc', '', ?, '', '', 1, 'public_return', ?, 1, ?)`, [
    personId, post.url, post.tweetId, istStamp(), intent, post.url, meta,
  ]);
  return Number(get(db, "SELECT last_insert_rowid() AS id")?.id || 0);
}

function newest(posts: CachedPost[], handle: string): CachedPost | null {
  const theirs = posts.filter((post) => !handle || post.url.toLowerCase().includes(`/${handle.toLowerCase()}/status/`) || post.url.toLowerCase().includes(`/${handle.toLowerCase()}/status`.toLowerCase()));
  const list = theirs.length ? theirs : posts.filter((post) => /\/status\/\d+/.test(post.url));
  return list.sort((a, b) => b.at.localeCompare(a.at))[0] || null;
}

function readPosts(value: unknown): CachedPost[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (!item || typeof item !== "object") return null;
    const row = item as Record<string, unknown>;
    const url = String(row.url || "");
    const tweetId = statusId(url);
    if (!tweetId) return null;
    return { tweetId, url, text: String(row.text || ""), at: String(row.date || "") };
  }).filter((item): item is CachedPost => Boolean(item));
}

function readHistory(value: unknown, handle: string): CachedPost[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (!item || typeof item !== "object") return null;
    const row = item as Record<string, unknown>;
    const url = String(row.url || "");
    const tweetId = statusId(url);
    if (!tweetId) return null;
    const type = String(row.type || "");
    const theirs = type.startsWith("their") || url.toLowerCase().includes(`/${handle.toLowerCase()}/status/`);
    if (!theirs) return null;
    return { tweetId, url, text: String(row.note || ""), at: String(row.date || "") };
  }).filter((item): item is CachedPost => Boolean(item));
}

function statusId(url: string): string {
  return /\/status\/(\d+)/.exec(url)?.[1] || "";
}

function parseFeed(raw: string): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}
