import fs from "node:fs";
import path from "node:path";
import { SYNC_REPO } from "./acc-sync";
import type { DB } from "./db";
import { dayOffset, istDate } from "./ist";
import { isVbAccount } from "./text";
import { emptySkipCounts, noteResetSkips, tallyResetStamp } from "./discovery";
import { all, run, str } from "./sql";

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

export function readChatFile(repoDir = SYNC_REPO): ChatFile {
  for (const file of [path.join(repoDir, "feed", "x_chat_dms.json"), path.join("data", "import", "feed", "x_chat_dms.json")]) {
    if (!fs.existsSync(file)) continue;
    try {
      return JSON.parse(fs.readFileSync(file, "utf8")) as ChatFile;
    } catch {
      continue;
    }
  }
  return {};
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
    const chat: XChat = { ...raw, messages: Array.isArray(raw.messages) ? raw.messages : [], queue };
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
