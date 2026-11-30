import fs from "node:fs";
import path from "node:path";
import { SYNC_REPO } from "./acc-sync";
import type { DB } from "./db";
import { dayOffset, istDate } from "./ist";
import { isVbAccount } from "./text";
import { emptySkipCounts, noteResetSkips, tallyResetStamp } from "./discovery";
import { all, get, run, str } from "./sql";

export type ChatMessage = { id: string; sender: "vb" | "them"; text: string; created_at: string };
export type XChat = {
  conversation_id: string;
  participant: { id: string; name: string; username: string; avatar_url: string; followers_count: number };
  unread: boolean;
  last_message_at: string;
  last_sender: "vb" | "them";
  exchange_count: number;
  messages: ChatMessage[];
  queue: "in_conversation" | "dormant";
};

type ChatFile = { synced_at?: string; conversations?: Array<Omit<XChat, "queue">> };

export function readChatFile(repoDir = SYNC_REPO, root = process.cwd()): ChatFile {
  const conversations = new Map<string, NonNullable<ChatFile["conversations"]>[number]>();
  for (const file of [path.join(repoDir, "feed", "x_chat_dms.json"), path.join(root, "data", "import", "feed", "x_chat_dms.json")]) {
    if (!fs.existsSync(file)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as ChatFile;
      for (const chat of parsed.conversations || []) {
        const previous = conversations.get(chat.conversation_id);
        if (!previous || Date.parse(chatActivityStamp(chat)) >= Date.parse(chatActivityStamp(previous))) {
          conversations.set(chat.conversation_id, chat);
        }
      }
    } catch {
      continue;
    }
  }
  return { conversations: [...conversations.values()] };
}

function chatActivityStamp(raw: { last_message_at?: string; messages?: ChatMessage[] }): string {
  const messages = Array.isArray(raw.messages) ? raw.messages : [];
  if (messages.length) {
    let best = "";
    let bestMs = -Infinity;
    for (const message of messages) {
      const text = String(message?.created_at || "").trim();
      const ms = Date.parse(text);
      if (!text || !Number.isFinite(ms)) continue;
      if (ms >= bestMs) {
        bestMs = ms;
        best = text;
      }
    }
    return best;
  }
  return String(raw.last_message_at || "").trim();
}

export function ingestChats(db: DB, file = readChatFile(), today = istDate()): XChat[] {
  const chats: XChat[] = [];
  const skipped = emptySkipCounts();
  for (const raw of file.conversations || []) {
    if (!raw?.conversation_id || !raw.participant?.username) continue;
    if (isVbAccount(raw.participant.username, raw.participant.id)) continue;
    if (!tallyResetStamp(db, chatActivityStamp(raw), skipped)) continue;
    const parsed = new Date(raw.last_message_at || "");
    const day = Number.isNaN(parsed.getTime()) ? "" : istDate(parsed);
    const age = /^\d{4}-\d{2}-\d{2}$/.test(day) ? dayOffset(day, today) : 99;
    const queue: XChat["queue"] = age <= 14 ? "in_conversation" : "dormant";
    const previous = get(db, "SELECT payload FROM x_chats WHERE conversation_id = ?", [raw.conversation_id]);
    let saved: XChat | undefined;
    try { if (previous) saved = JSON.parse(str(previous.payload)) as XChat; } catch { /* Ignore invalid cached data. */ }
    if (saved && Date.parse(chatActivityStamp(saved)) > Date.parse(chatActivityStamp(raw))) continue;
    const messages = new Map((saved?.messages ?? []).map(message => [message.id, message]));
    for (const message of Array.isArray(raw.messages) ? raw.messages : []) messages.set(message.id, message);
    const chat: XChat = { ...raw, messages: [...messages.values()].sort((a, b) => a.created_at.localeCompare(b.created_at)), queue };
    chats.push(chat);
    run(db, "INSERT INTO x_chats (conversation_id, queue, payload) VALUES (?, ?, ?) ON CONFLICT(conversation_id) DO UPDATE SET queue = excluded.queue, payload = excluded.payload", [
      chat.conversation_id, queue, JSON.stringify(chat),
    ]);
  }
  noteResetSkips(db, "x_chats", skipped);
  return chats;
}

export function listChats(db: DB, queue: XChat["queue"]): XChat[] {
  return all(db, "SELECT payload FROM x_chats WHERE queue = ? ORDER BY conversation_id", [queue]).map((row) => JSON.parse(str(row.payload)) as XChat).filter((chat) => !isVbAccount(chat.participant?.username, chat.participant?.id));
}
