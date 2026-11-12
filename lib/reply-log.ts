import type { DB } from "./db";
import { all, get, run, str } from "./sql";
import { parseXPostUrl } from "./text";

export const REPLY_LOG_STATUSES = ["drafted", "posted", "skipped", "they_replied"] as const;

export type ReplyLogStatus = (typeof REPLY_LOG_STATUSES)[number];

export type ReplyLogEntry = {
  id: number;
  postUrl: string;
  authorHandle: string;
  postText: string;
  whyItFits: string;
  replyText: string;
  status: ReplyLogStatus;
  entryDate: string;
  followUpDate: string;
};

export type ReplyLogInput = {
  postUrl: string;
  authorHandle: string;
  postText: string;
  whyItFits?: string;
  replyText?: string;
  status?: string;
  entryDate: string;
  followUpDate?: string;
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function replyLogStatusLabel(status: ReplyLogStatus): string {
  if (status === "they_replied") return "they replied";
  return status;
}

export function addReplyLog(db: DB, input: ReplyLogInput, now = new Date()): ReplyLogEntry {
  const entry = clean(input);
  const stamp = now.toISOString();
  const id = run(
    db,
    `INSERT INTO reply_log (
      post_url, author_handle, post_text, why_it_fits, reply_text, status, entry_date, follow_up_date, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [entry.postUrl, entry.authorHandle, entry.postText, entry.whyItFits, entry.replyText, entry.status, entry.entryDate, entry.followUpDate, stamp, stamp],
  );
  return must(db, id);
}

export function updateReplyLog(
  db: DB,
  id: number,
  patch: { replyText?: string; status?: string; followUpDate?: string },
  now = new Date(),
): ReplyLogEntry {
  const current = must(db, id);
  const status = patch.status == null ? current.status : asStatus(patch.status);
  const replyText = patch.replyText == null ? current.replyText : clip(patch.replyText, 4000);
  const followUpDate = patch.followUpDate == null ? current.followUpDate : optionalDate(patch.followUpDate, "Follow-up date");
  run(
    db,
    "UPDATE reply_log SET reply_text = ?, status = ?, follow_up_date = ?, updated_at = ? WHERE id = ?",
    [replyText, status, followUpDate, now.toISOString(), id],
  );
  return must(db, id);
}

export function listReplyLogs(db: DB): ReplyLogEntry[] {
  return all(db, "SELECT * FROM reply_log ORDER BY entry_date DESC, id DESC").map(fromRow);
}

function clean(input: ReplyLogInput): Omit<ReplyLogEntry, "id"> {
  const postUrl = cleanPostUrl(input.postUrl);
  const authorHandle = cleanHandle(input.authorHandle);
  const postText = input.postText.replace(/\r\n/g, "\n").trim();
  if (!postText) throw new Error("Paste the post text.");
  if (postText.length > 8000) throw new Error("That post text is too long to store.");
  return {
    postUrl,
    authorHandle,
    postText,
    whyItFits: clip(input.whyItFits || "", 2000),
    replyText: clip(input.replyText || "", 4000),
    status: asStatus(input.status || "drafted"),
    entryDate: requiredDate(input.entryDate, "Date"),
    followUpDate: optionalDate(input.followUpDate || "", "Follow-up date"),
  };
}

export function cleanPostUrl(input: string): string {
  const parsed = parseXPostUrl(input);
  const url = new URL(input.trim());
  url.protocol = "https:";
  url.hostname = "x.com";
  url.search = "";
  url.hash = "";
  const parts = url.pathname.split("/").filter(Boolean);
  const statusAt = parts.findIndex((part) => part === "status" || part === "statuses");
  if (statusAt < 1) return parsed.url;
  parts[statusAt] = "status";
  parts[statusAt + 1] = parsed.statusId;
  url.pathname = `/${parts.slice(0, statusAt + 2).join("/")}`;
  return url.toString();
}

function cleanHandle(input: string): string {
  const handle = input.trim().replace(/^@/, "");
  if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) throw new Error("Enter an X handle, like BradleyrJacobs.");
  return handle;
}

function asStatus(value: string): ReplyLogStatus {
  const status = value.trim().toLowerCase().replace(/\s+/g, "_");
  if ((REPLY_LOG_STATUSES as readonly string[]).includes(status)) return status as ReplyLogStatus;
  throw new Error("Status is drafted, posted, skipped, or they replied.");
}

function requiredDate(value: string, label: string): string {
  const date = value.trim();
  if (!DATE.test(date)) throw new Error(`${label} needs a day, like 2026-11-12.`);
  return date;
}

function optionalDate(value: string, label: string): string {
  const date = value.trim();
  if (!date) return "";
  return requiredDate(date, label);
}

function clip(value: string, max: number): string {
  return value.replace(/\r\n/g, "\n").trim().slice(0, max);
}

function must(db: DB, id: number): ReplyLogEntry {
  const row = get(db, "SELECT * FROM reply_log WHERE id = ?", [id]);
  if (!row) throw new Error("That reply log entry is gone.");
  return fromRow(row);
}

function fromRow(row: Record<string, unknown>): ReplyLogEntry {
  return {
    id: Number(row.id),
    postUrl: str(row.post_url),
    authorHandle: str(row.author_handle),
    postText: str(row.post_text),
    whyItFits: str(row.why_it_fits),
    replyText: str(row.reply_text),
    status: asStatus(str(row.status)),
    entryDate: str(row.entry_date),
    followUpDate: str(row.follow_up_date),
  };
}
