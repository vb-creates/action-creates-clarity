import { createPerson, getPersonByHandle, type DB } from "./db";
import { normalizeHandle, parseXPostUrl } from "./text";
import { all, get, getSetting, run, str } from "./sql";
import { assertCanCall, recordCall, xConnected } from "./xguard";

export type InboxItem = {
  id: number;
  externalId: string;
  authorName: string;
  authorHandle: string;
  text: string;
  url: string;
  status: string;
  replyDraft: string;
  replyFinal: string;
};

export function listInbox(db: DB, status?: "open" | "answered"): InboxItem[] {
  const sql = status
    ? "SELECT * FROM inbox WHERE status = ? ORDER BY created_at DESC"
    : "SELECT * FROM inbox ORDER BY created_at DESC";
  return all(db, sql, status ? [status] : []).map(inboxFrom);
}

export function getInbox(db: DB, id: number): InboxItem | null {
  const row = get(db, "SELECT * FROM inbox WHERE id = ?", [id]);
  return row ? inboxFrom(row) : null;
}

export function addInboxItem(
  db: DB,
  input: { url: string; text: string; name?: string; handle?: string },
  now = new Date(),
): InboxItem {
  const parsed = parseXPostUrl(input.url);
  const handle = input.handle?.trim() ? normalizeHandle(input.handle) : parsed.handle;
  const text = input.text.trim();
  if (!text) throw new Error("Paste the reply text.");
  let info = 0;
  try {
    info = run(
      db,
      `INSERT INTO inbox (external_id, author_name, author_handle, text, url, in_reply_to, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`,
      [parsed.statusId, (input.name || handle).slice(0, 80), handle, text, parsed.url, "", now.toISOString()],
    );
  } catch (error) {
    if (error instanceof Error && /UNIQUE/i.test(error.message)) throw new Error("That reply is already in the inbox.");
    throw error;
  }
  considerWarm(db, handle, text, (input.name || handle).slice(0, 80), now);
  const item = getInbox(db, info);
  if (!item) throw new Error("Could not save that reply.");
  return item;
}

export function markInboxOpened(db: DB, id: number): void {
  run(db, "UPDATE inbox SET status = 'opened' WHERE id = ? AND status = 'open'", [id]);
}

export function markInboxAnswered(db: DB, id: number, reply: string): InboxItem {
  const text = reply.trim();
  if (!text) throw new Error("Write the reply first.");
  run(db, "UPDATE inbox SET status = 'answered', reply_final = ? WHERE id = ?", [text, id]);
  const item = getInbox(db, id);
  if (!item) throw new Error("Reply not found.");
  return item;
}

export function saveInboxDraft(db: DB, id: number, draft: string): void {
  run(db, "UPDATE inbox SET reply_draft = ? WHERE id = ?", [draft, id]);
}

export function markWarm(db: DB, handle: string, reason: string, now = new Date(), name?: string): void {
  const existing = getPersonByHandle(db, handle);
  const person = existing || createPerson(db, { name: name || handle, handle }, now);
  if (existing && name && existing.name === existing.handle && name.toLowerCase() !== existing.handle) {
    run(db, "UPDATE people SET name = ? WHERE id = ?", [name.slice(0, 80), existing.id]);
  }
  run(db, "UPDATE people SET warm = 1, warm_reason = ?, updated_at = ? WHERE id = ?", [
    reason.slice(0, 240),
    now.toISOString(),
    person.id,
  ]);
}

export function considerWarm(db: DB, handle: string, text: string, name: string, now = new Date()): void {
  const count = Number(get(db, "SELECT COUNT(*) AS n FROM inbox WHERE author_handle = ?", [handle])?.n || 0);
  if (count >= 2) {
    markWarm(db, handle, "Replied more than once.", now, name);
    return;
  }
  if (asksAboutBuilding(text)) markWarm(db, handle, "Asked about what you're building.", now, name);
}

export function asksAboutBuilding(text: string): boolean {
  return /what are you (building|working on)|how does (it|acc) work|tell me about (your|the) (product|build|app)/i.test(text);
}

export async function pullMentions(
  db: DB,
  fetchImpl: typeof fetch = fetch,
  now = new Date(),
): Promise<number> {
  if (!xConnected(db)) throw new Error("Connect X in Settings for the replies inbox, or paste a reply.");
  assertCanCall(db, "read", now);
  const token = getSetting(db, "x_access_token");
  const userId = getSetting(db, "x_user_id");
  if (!userId) throw new Error("X is connected but the user id is missing. Connect again.");
  recordCall(db, "read", now);
  const endpoint = new URL(`https://api.twitter.com/2/users/${userId}/mentions`);
  endpoint.searchParams.set("max_results", "20");
  endpoint.searchParams.set("tweet.fields", "created_at,author_id,text,conversation_id");
  endpoint.searchParams.set("expansions", "author_id");
  endpoint.searchParams.set("user.fields", "name,username");
  const response = await fetchImpl(endpoint, { headers: { Authorization: `Bearer ${token}` } });
  const payload = (await response.json().catch(() => null)) as {
    data?: Array<{ id?: string; text?: string; author_id?: string }>;
    includes?: { users?: Array<{ id?: string; name?: string; username?: string }> };
    detail?: string;
    title?: string;
  } | null;
  if (!response.ok) throw new Error(payload?.detail || payload?.title || `X mentions failed (${response.status}).`);
  const users = new Map((payload?.includes?.users || []).map((user) => [user.id, user]));
  let added = 0;
  for (const tweet of payload?.data || []) {
    const user = tweet.author_id ? users.get(tweet.author_id) : undefined;
    if (!tweet.id || !tweet.text || !user?.username) continue;
    const existing = get(db, "SELECT id FROM inbox WHERE external_id = ?", [tweet.id]);
    if (existing) continue;
    addInboxItem(
      db,
      { url: `https://x.com/${user.username}/status/${tweet.id}`, text: tweet.text, name: user.name, handle: user.username },
      now,
    );
    added += 1;
  }
  return added;
}

function inboxFrom(row: Record<string, unknown>): InboxItem {
  return {
    id: Number(row.id),
    externalId: str(row.external_id),
    authorName: str(row.author_name),
    authorHandle: str(row.author_handle),
    text: str(row.text),
    url: str(row.url),
    status: str(row.status),
    replyDraft: str(row.reply_draft),
    replyFinal: str(row.reply_final),
  };
}
