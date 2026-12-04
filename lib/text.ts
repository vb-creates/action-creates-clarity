import type { PersonStatus } from "./types";

export const PERSON_STATUSES: Array<{ value: PersonStatus; label: string }> = [
  { value: "new", label: "New" },
  { value: "talking", label: "Talking" },
  { value: "warm", label: "Warm" },
  { value: "customer_conversation", label: "Customer conversation" },
  { value: "customer", label: "Customer" },
];

export function isPersonStatus(value: string): value is PersonStatus {
  return PERSON_STATUSES.some((status) => status.value === value);
}

export function statusLabel(value: string): string {
  return PERSON_STATUSES.find((status) => status.value === value)?.label ?? value;
}

export function errMsg(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return "Something went wrong.";
}

export function clip(text: string, max: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, Math.max(0, max - 1))}…`;
}

export function parseKeywords(text: string): string[] {
  return uniqueParts(text, 20, 60);
}

export function parseTags(text: string): string[] {
  return uniqueParts(text, 8, 24);
}

function uniqueParts(text: string, limit: number, maxLength: number): string[] {
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const piece of text.split(/[\n,]/)) {
    const value = piece.trim().replace(/\s+/g, " ");
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    parts.push(value.slice(0, maxLength));
    if (parts.length === limit) break;
  }
  return parts;
}

export const VB_USER_ID = "1841650704361881600";
export const VB_HANDLE = "vaibhavcreates";

export function isVbAccount(handle?: string, userId?: string): boolean {
  const name = (handle || "").trim().replace(/^@/, "").toLowerCase();
  return name === VB_HANDLE || userId === VB_USER_ID;
}

export function normalizeHandle(input: string): string {
  const handle = input.trim().replace(/^@/, "");
  if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) {
    throw new Error("Enter an X handle, like jane_doe.");
  }
  return handle.toLowerCase();
}

export function profileUrlFor(handle: string): string {
  return `https://x.com/${handle}`;
}

export function parseXPostUrl(input: string): { url: string; handle: string; statusId: string } {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    throw new Error("Enter a full post URL from X.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error("Enter a full post URL from X.");
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host !== "x.com" && host !== "twitter.com" && host !== "mobile.twitter.com") {
    throw new Error("Use a post link from x.com or twitter.com.");
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const statusAt = parts.findIndex((part) => part === "status" || part === "statuses");
  const handle = statusAt > 0 ? safeHandle(parts[statusAt - 1]) : null;
  const statusId = statusAt >= 0 && /^\d+$/.test(parts[statusAt + 1] || "") ? parts[statusAt + 1] : null;
  if (!handle || !statusId) {
    throw new Error("Paste a link to a single post. It looks like x.com/name/status/123.");
  }
  return { url: `https://x.com/${handle}/status/${statusId}`, handle, statusId };
}

function safeHandle(value: string): string | null {
  const handle = value.replace(/^@/, "");
  return /^[A-Za-z0-9_]{1,15}$/.test(handle) ? handle.toLowerCase() : null;
}

export function localISODate(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  date.setDate(date.getDate() + days);
  return localISODate(date);
}

export function parseDateField(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) throw new Error("Use a real follow-up date.");
  const [year, month, day] = trimmed.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw new Error("Use a real follow-up date.");
  }
  return trimmed;
}

export function followUpLabel(isoDate: string, today: string): string {
  const diff = dayDiff(today, isoDate);
  if (diff < 0) return diff === -1 ? "1 day overdue" : `${Math.abs(diff)} days overdue`;
  if (diff === 0) return "Due today";
  if (diff === 1) return "Tomorrow";
  return `In ${diff} days`;
}

function dayDiff(fromIso: string, toIso: string): number {
  const [y1, m1, d1] = fromIso.split("-").map(Number);
  const [y2, m2, d2] = toIso.split("-").map(Number);
  const start = Date.UTC(y1, m1 - 1, d1);
  const end = Date.UTC(y2, m2 - 1, d2);
  return Math.round((end - start) / 86400000);
}

export function formatShortDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function formatLongDate(date = new Date()): string {
  return date.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
}

export function formatWhen(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function parseModelJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fenced ? fenced[1] : trimmed).trim();
  try {
    return JSON.parse(body);
  } catch {
    const start = body.indexOf("{");
    const end = body.lastIndexOf("}");
    if (start >= 0 && end > start) return JSON.parse(body.slice(start, end + 1));
    throw new Error("AI did not return JSON.");
  }
}

export function suggestIdea(post: { authorHandle: string; text: string }): string {
  const flat = post.text.replace(/\s+/g, " ").trim();
  const sentence = flat.split(/(?<=[.!?])\s/)[0] || flat;
  const clipped = sentence.length > 160 ? `${sentence.slice(0, 157)}…` : sentence;
  return `A short post in your voice, sparked by @${post.authorHandle}: ${clipped}`;
}

export function keywordScore(text: string, keywords: string[]): { score: number; why: string } {
  if (!keywords.length) {
    return { score: 0, why: "No niche keywords yet. Add them in Setup to see why a post matches." };
  }
  const haystack = text.toLowerCase();
  const matched = keywords.filter((keyword) => haystack.includes(keyword.toLowerCase()));
  if (!matched.length) {
    return { score: 8, why: "Little overlap with your keywords. Kept because you added it." };
  }
  const score = Math.max(20, Math.round((matched.length / keywords.length) * 100));
  return { score, why: `Mentions ${matched.slice(0, 4).join(", ")}.` };
}

export function buildSearchQuery(keywords: string[]): string {
  const terms: string[] = [];
  const seen = new Set<string>();
  for (const keyword of keywords) {
    const cleaned = keyword.trim().replace(/["()]/g, "").replace(/\s+/g, " ");
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(/\s/.test(cleaned) ? `"${cleaned}"` : cleaned);
    if (terms.length === 8) break;
  }
  if (!terms.length) throw new Error("Add niche keywords in Setup before searching X.");
  return `(${terms.join(" OR ")}) -is:retweet`;
}

export function profileReady(profile: { whoHelp: string; keywords: string[]; voice: string }): boolean {
  return Boolean(profile.whoHelp.trim() && profile.keywords.length && profile.voice.trim());
}
