import type { DB } from "../db";
import { DISCOVERY_WINDOW_MS, acceptsDiscoveryDelivery, archivedDiscoveryPosts, generatedBeforeReset } from "../discovery";
import type { readComments, PoolFile } from "../network5";
import { all, get, str } from "../sql";
import { assessConversation } from "../../scripts/network5/discovery-focus.mjs";
import { isVbAccount, parseXPostUrl } from "../text";
import type { VbSyncFile } from "../vb-sync";

type Post = { id: string; handle: string; userId: string; text: string; url: string; at: string };
type Reply = Post & { parentId: string; direction: "sent" | "received" };
export type QueuePost = Post & { kind: "incoming" | "fresh" | "staged" };
export type ReplyContext = { id: string; url: string; text: string; speaker: "You" | "They"; at?: string };
export type QueueInputs = { sync?: VbSyncFile | null; comments?: ReturnType<typeof readComments>; pool?: PoolFile | null };
const idPattern = /^\d+$/u;
const normalized = (handle: string) => handle.replace(/^@+/u, "").toLowerCase();

function valid(post: Post, verifyAuthor = true) {
  if (typeof post.id !== "string" || !idPattern.test(post.id) || typeof post.text !== "string" || !post.text.trim()
    || !Number.isFinite(Date.parse(post.at))) return false;
  try {
    const source = parseXPostUrl(post.url);
    return source.statusId === post.id && (!verifyAuthor || source.handle.toLowerCase() === normalized(post.handle));
  } catch { return false; }
}

function ownPost(url: string, id: string) {
  try {
    const source = parseXPostUrl(url);
    return source.statusId === id && isVbAccount(source.handle);
  } catch { return false; }
}

export function replyEvidence(file: VbSyncFile) {
  const sent: Reply[] = (file.vb_replies || []).flatMap(item => {
    const row: Reply = { id: item.reply_id, parentId: item.in_reply_to_post_id, handle: normalized(item.author?.username || ""),
      userId: item.author?.id || item.in_reply_to_user_id || "", text: item.reply_text || "", url: item.reply_url || "", at: item.reply_created_at, direction: "sent" };
    return idPattern.test(row.parentId) && ownPost(row.url, row.id) &&
      !isVbAccount(row.handle, row.userId) && valid(row, false) ? [row] : [];
  });
  const received: Reply[] = (file.replies_to_vb || []).flatMap(item => {
    const row: Reply = { id: item.post_id, parentId: item.in_reply_to_post_id || "", handle: normalized(item.author?.username || ""),
      userId: item.author?.id || "", text: item.text || "", url: item.url || "", at: item.created_at || "", direction: "received" };
    return idPattern.test(row.parentId) && !isVbAccount(row.handle, row.userId) && valid(row) ? [row] : [];
  });
  return [...sent, ...received];
}

export function rememberPublicReplies(db: DB, file: VbSyncFile, allow: (at: string) => boolean = () => true) {
  const upsert = db.prepare(`INSERT INTO people_public_replies(post_id,parent_id,handle,author_id,direction,body,url,at)
    VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(post_id) DO NOTHING`);
  for (const row of replyEvidence(file)) {
    if (allow(row.at)) upsert.run(row.id,row.parentId,row.handle,row.userId,row.direction,row.text,row.url,row.at);
  }
}

export function recentQueueActivity(db: DB, now: Date, inputs: QueueInputs) {
  const clock = now.getTime();
  const recent = (at: string) => {
    const age = clock - Date.parse(at);
    return age >= 0 && age <= DISCOVERY_WINDOW_MS;
  };
  const records = new Map<string, Reply>();
  if (get(db, "SELECT 1 FROM sqlite_master WHERE type='table' AND name='people_public_replies'")) {
    for (const row of all(db, "SELECT * FROM people_public_replies")) {
      const post: Reply = { id: str(row.post_id), parentId: str(row.parent_id), handle: str(row.handle),
        userId: str(row.author_id), text: str(row.body), url: str(row.url), at: str(row.at),
        direction: row.direction === "sent" ? "sent" : "received" };
      records.set(post.id, post);
    }
  }
  const feed = inputs.sync;
  if (feed) for (const row of replyEvidence(feed)) if (!records.has(row.id)) records.set(row.id, row);
  const ownerPosts = new Set(all(db, "SELECT id FROM content_posts WHERE example=0 AND removed=0").map(row => str(row.id)));
  const originalPosts = new Map<string, ReplyContext>();
  for (const reply of feed?.vb_replies || []) {
    const original = reply.original_post;
    if (!original?.text || !original.url || original.id !== reply.in_reply_to_post_id) continue;
    try {
      const post = parseXPostUrl(original.url);
      if (post.statusId === original.id) originalPosts.set(original.id, {
        id: original.id, url: post.url, text: original.text, speaker: isVbAccount(post.handle) ? "You" : "They", at: original.created_at,
      });
    } catch { /* An unverified link is not conversation context. */ }
  }
  const answered = new Set(all(db, "SELECT post_id FROM taste_signals WHERE signal='replied'").map(row => str(row.post_id)));
  for (const row of all(db, "SELECT post_url FROM reply_log WHERE status IN ('posted','they_replied')")) {
    try { answered.add(parseXPostUrl(str(row.post_url)).statusId); } catch { /* No verifiable target. */ }
  }
  for (const row of records.values()) if (row.direction === "sent") answered.add(row.parentId);

  const incoming: Post[] = [...records.values()].filter(row => {
    if (row.direction !== "received") return false;
    const parent = records.get(row.parentId);
    return ownerPosts.has(row.parentId) || (parent?.direction === "sent" && Date.parse(row.at) >= Date.parse(parent.at));
  });
  const comments = inputs.comments ?? [];
  for (const item of comments) {
    const row: Post = { id: item.id, handle: normalized(item.author?.username || ""), userId: "", text: item.text || "",
      url: item.url || "", at: item.created_at };
    if ((ownerPosts.has(item.on_post?.id) || ownPost(item.on_post?.url, item.on_post?.id))
      && valid(row) && !isVbAccount(row.handle) && !incoming.some(r => r.id === row.id)) incoming.push(row);
  }
  const blockedPosts = archivedDiscoveryPosts(db);
  for (const row of all(db, "SELECT post_id FROM taste_signals WHERE signal='skip'")) blockedPosts.add(str(row.post_id));
  const fresh: Post[] = [];
  const pool = inputs.pool;
  if (pool && recent(pool.generated_at) && !generatedBeforeReset(db, pool.generated_at)
    && acceptsDiscoveryDelivery(db, pool.generated_at, pool.discovery_mode)) {
    for (const row of pool.pool) {
      const post: Post = { id: row.recent_post?.id || "", handle: normalized(row.username || ""), userId: row.user_id || "",
        text: row.recent_post?.text || "", url: row.recent_post?.url || "", at: row.recent_post?.created_at || "" };
      if (recent(post.at) && valid(post) && assessConversation(post.text)) fresh.push(post);
    }
  }
  const matches = (post: Post, handle: string, id: string) => post.userId && id ? post.userId === id : post.handle === normalized(handle);
  const newest = (a: Post, b: Post) => Date.parse(b.at) - Date.parse(a.at);
  const available = (post: Post) => recent(post.at) && !answered.has(post.id) && !blockedPosts.has(post.id);
  const activities = {
    recent,
    context(postId: string, root?: Post): ReplyContext[] {
      const chain: ReplyContext[] = [];
      const seen = new Set([postId]);
      let parent = records.get(postId)?.parentId;
      while (parent && !seen.has(parent)) {
        seen.add(parent);
        const previous = records.get(parent);
        if (!previous) {
          const original = originalPosts.get(parent);
          if (root?.id === parent && valid(root)) chain.unshift({id:root.id,url:root.url,text:root.text,speaker:"They",at:root.at});
          else if (original) chain.unshift(original);
          else if (ownerPosts.has(parent)) {
            const saved = get(db,"SELECT text,created_at FROM content_posts WHERE id=?",[parent]);
            if (saved && str(saved.text).trim()) chain.unshift({id:parent,url:"https://x.com/i/status/"+parent,text:str(saved.text),speaker:"You",at:str(saved.created_at)});
          }
          break;
        }
        chain.unshift({id:previous.id,url:previous.url,text:previous.text,speaker:previous.direction === "sent" ? "You" : "They",at:previous.at});
        parent = previous.parentId;
      }
      return chain;
    },
    evidence: (handle: string, id: string) => [...records.values()].filter(row => matches(row, handle, id)),
    next(handle: string, id: string, staged: Post | undefined, lastSentAt: string, relationship: boolean): QueuePost | undefined {
      const sent = Date.parse(lastSentAt);
      const afterLast = (post: Post) => !Number.isFinite(sent) || Date.parse(post.at) > sent;
      // An exact incoming reply takes precedence over a new thread or a saved post.
      const reply = incoming.filter(post => matches(post, handle, id) && available(post)).sort(newest)[0];
      if (reply) return { ...reply, kind: "incoming" };
      if (staged && valid(staged) && available(staged) && afterLast(staged)) return { ...staged, kind: "staged" };
      const current = relationship && fresh.filter(post => matches(post, handle, id) && available(post) && afterLast(post)).sort(newest)[0];
      return current ? { ...current, kind: "fresh" } : undefined;
    },
  };
  return {
    ...activities,
    recentThread(evidence: Reply[], root?: Post): ReplyContext[] | undefined {
      const replies = [...evidence].sort(newest);
      let fallback: ReplyContext[] | undefined;
      for (const reply of replies) {
        const context = activities.context(reply.id, root);
        const last: ReplyContext = { id:reply.id, url:reply.url, text:reply.text, at:reply.at, speaker:reply.direction === "sent" ? "You" : "They" };
        if (context.length) return [...context, last];
        fallback ??= [last];
      }
      return fallback;
    },
  };
}
