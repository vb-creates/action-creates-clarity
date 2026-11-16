import type { DB } from "./db";
import { dmComposeUrl } from "./cadence";
import { dayOffset, istDate } from "./ist";
import { run } from "./sql";
import { replyIntent } from "./xguard";

export const QUEUE_KEYS = ["new_today", "my_comments", "followup_due", "waiting"] as const;
export type QueueKey = (typeof QUEUE_KEYS)[number];

const NEW_SOURCES = new Set(["growth_list", "relationship_pick", "lead_list"]);

export type ReplyParent = { url: string; authorHandle: string; text: string };
export type ReplyTarget = {
  tweetId: string;
  url: string;
  authorHandle: string;
  authorName: string;
  text: string;
  createdAt: string;
  parent: ReplyParent | null;
};

export type LinkHost = "x.com" | "twitter.com";

export function linkHost(value: string): LinkHost {
  return value === "x.com" ? "x.com" : "twitter.com";
}

export function stripStyleNumber(style: string): string {
  return style.replace(/^\s*\d+\s*[·.]?\s*/, "").replace(/^\s*\d+\s+/, "").trim();
}

export function draftLabel(draft: {
  label?: unknown;
  variation?: unknown;
  n?: unknown;
  situation?: unknown;
  style?: unknown;
  angle?: unknown;
  origin?: string;
}): string {
  const given = text(draft.label);
  if (given) return given;
  const style = stripStyleNumber(text(draft.style)) || text(draft.angle);
  if (style) return style;
  return `Draft ${num(draft.variation) || num(draft.n) || 1}`;
}

export function replyDraftNote(count: number): string {
  return count === 1 ? "Only 1 draft from Reply guy" : "";
}

export function stepIndex(index: number, total: number, direction: 1 | -1): number {
  if (!total) return 0;
  return (index + direction + total) % total;
}

export type LeadPart = { text: string; href?: string };

export function firstWords(value: string, count = 6): string {
  return value.replace(/\s+/g, " ").trim().split(" ").filter(Boolean).slice(0, count).join(" ");
}

export function daysSince(value: string, today: string): number | null {
  const day = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim())?.[1] || "";
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  const diff = dayOffset(day, today);
  return diff < 0 ? null : diff;
}

export function istDay(value: string): string {
  const day = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim())?.[1] || "";
  if (!day) return value.trim();
  const clock = istClock(`${day}T12:00:00+05:30`);
  return clock.replace(/,?\s*\d{2}:\d{2}$/, "").trim() || day;
}

export function cardLead(input: {
  queue: string;
  name: string;
  handle: string;
  reason: string;
  source: string;
  profileUrl: string;
  yourPost: { text: string; url: string } | null;
  theirPostUrl: string;
  daysSinceTalk: number | null;
  daysSinceReply: number | null;
  nudge: string;
}): LeadPart[] {
  const handle = bareHandle(input.handle);
  const name = input.name || handle;
  const who: LeadPart[] = [
    input.profileUrl ? { text: name, href: input.profileUrl } : { text: name },
    { text: ` (@${handle})` },
  ];
  if (input.queue === "my_comments") {
    const words = input.yourPost?.text ? firstWords(input.yourPost.text) : "";
    if (words) {
      return [...who, { text: " commented on your '" }, input.yourPost?.url ? { text: words, href: input.yourPost.url } : { text: words }, { text: "' tweet" }];
    }
    const post = input.yourPost?.url ? { text: "your post", href: input.yourPost.url } : { text: "your post" };
    return [...who, { text: " commented on " }, post];
  }
  if (input.queue === "followup_due") {
    if (input.daysSinceTalk == null) return covered(input.reason, who);
    return [...who, { text: ` is a follow-up, ${dayPhrase(input.daysSinceTalk)} since you last talked. Here's ${name}'s ` }, input.theirPostUrl ? { text: "new post", href: input.theirPostUrl } : { text: "new post" }];
  }
  if (input.queue === "waiting") {
    if (input.daysSinceReply == null) return covered(input.reason, who);
    const parts = [...who, { text: `, you replied ${dayPhrase(input.daysSinceReply)} ago, no answer yet` }];
    if (input.nudge) parts.push({ text: `. Next nudge ${istDay(input.nudge)}` });
    return parts;
  }
  if (input.queue === "new_today") {
    if (!input.source) return covered(input.reason, who);
    return [...who, { text: ` is in To reply, found via ${input.source}. Here's ` }, input.theirPostUrl ? { text: "their post", href: input.theirPostUrl } : { text: "their post" }];
  }
  return covered(input.reason, who);
}

function dayPhrase(days: number): string {
  return days === 1 ? "1 day" : `${days} days`;
}

function covered(reason: string, who: LeadPart[]): LeadPart[] {
  return reason ? [...who, { text: `. ${reason}` }] : who;
}

export function bareHandle(value: string): string {
  return value.trim().replace(/^@+/, "");
}

export function readReplyTarget(raw: unknown, fallbackUrl = ""): ReplyTarget | null {
  const row = objectOf(raw);
  const target = objectOf(row?.reply_target) || objectOf(row);
  const parentRaw = objectOf(target?.parent_post) || objectOf(row?.parent_post);
  const tweetId = text(target?.tweet_id) || text(row?.reply_to_tweet_id);
  const url = text(target?.url) || text(row?.reply_to_url) || text(row?.post_url) || fallbackUrl;
  const authorHandle = bareHandle(text(target?.author_handle) || text(row?.post_author_handle));
  const authorName = text(target?.author_name) || text(row?.post_author_name);
  const body = text(target?.text) || text(row?.post_text);
  const createdAt = text(target?.created_at) || text(row?.posted_at);
  const parent = parentRaw
    ? { url: text(parentRaw.url), authorHandle: bareHandle(text(parentRaw.author_handle)), text: text(parentRaw.text) }
    : null;
  if (!tweetId && !url && !body && !authorHandle && !parent) return null;
  return { tweetId, url, authorHandle, authorName, text: body, createdAt, parent: parent && (parent.url || parent.text || parent.authorHandle) ? parent : null };
}

export function httpsLink(raw: string, host: LinkHost = "x.com"): string {
  const value = raw.trim();
  if (!value || /^(x|twitter):/i.test(value)) return "";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "";
  }
  if (url.protocol !== "https:") return "";
  const name = url.hostname.replace(/^www\./, "");
  const xHost = name === "x.com" || name === "twitter.com" || name === "mobile.twitter.com";
  if (!xHost) return value;
  const switched = (host === "twitter.com" && url.pathname === "/intent/post") || (host === "x.com" && url.pathname === "/intent/tweet") || (name === "mobile.twitter.com") || (name === "x.com" && host === "twitter.com") || (name === "twitter.com" && host === "x.com");
  if (!switched) return value;
  url.protocol = "https:";
  url.hostname = host;
  if (host === "twitter.com" && url.pathname === "/intent/post") url.pathname = "/intent/tweet";
  if (host === "x.com" && url.pathname === "/intent/tweet") url.pathname = "/intent/post";
  return url.toString();
}

export function statusUrl(handle: string, tweetId: string, host: LinkHost = "twitter.com"): string {
  const name = bareHandle(handle);
  if (!name || !/^\d+$/.test(tweetId)) return "";
  return httpsLink(`https://x.com/${name}/status/${tweetId}`, host);
}

export const INTENT_URL_LIMIT = 4000;

export function replyComposerUrl(text: string, tweetId: string, host: LinkHost = "twitter.com"): string {
  if (!/^\d+$/.test(tweetId)) return "";
  const base = host === "x.com" ? "https://x.com/intent/post" : "https://twitter.com/intent/tweet";
  const url = `${base}?in_reply_to=${tweetId}&text=${encodeURIComponent(text).replace(/\+/g, "%2B")}`;
  return composerMatches(url, tweetId, text) ? url : "";
}

export function prefilledUrl(input: { intentUrl?: string; tweetId?: string; text?: string }, host: LinkHost = "twitter.com"): string {
  return replyComposerUrl(input.text || "", input.tweetId || "", host);
}

export function labelTarget(draft: { prefilled: string; href: string; kind: string }): { url: string; mode: "reply" | "post" | "copy" } {
  if (draft.kind !== "dm" && draft.prefilled && draft.prefilled.length <= INTENT_URL_LIMIT && safeGoUrl(draft.prefilled)) {
    return { url: draft.prefilled, mode: "reply" };
  }
  if (draft.kind !== "dm" && draft.href && safeGoUrl(draft.href) && !composePath(draft.href)) {
    return { url: draft.href, mode: "post" };
  }
  return { url: "", mode: "copy" };
}

export function safeGoUrl(raw: string): string {
  const value = raw.trim();
  if (!value || /^(x|twitter):/i.test(value)) return "";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "";
  }
  const name = url.hostname.replace(/^www\./, "");
  const xHost = name === "x.com" || name === "twitter.com" || name === "mobile.twitter.com";
  if (url.protocol !== "https:" || url.username || url.password || !xHost) return "";
  if (url.pathname === "/messages/compose") {
    if ((url.searchParams.get("text") || "").trim()) return "";
    if (!/^\d+$/.test(url.searchParams.get("recipient_id") || "")) return "";
    return value;
  }
  if (composePath(value)) {
    const id = url.searchParams.get("in_reply_to") || "";
    if (!/^\d+$/.test(id)) return "";
  }
  return value;
}

export function goHref(url: string): string {
  const safe = safeGoUrl(url);
  return safe ? `/go?u=${encodeURIComponent(safe)}` : "";
}

function composerMatches(url: string, tweetId: string, text: string): boolean {
  try {
    const parsed = new URL(url);
    const id = parsed.searchParams.get("in_reply_to") || "";
    return /^\d+$/.test(id) && id === tweetId && parsed.searchParams.get("text") === text;
  } catch {
    return false;
  }
}

function composePath(raw: string): boolean {
  try {
    const path = new URL(raw).pathname;
    return path === "/intent/tweet" || path === "/intent/post" || path.includes("/compose");
  } catch {
    return false;
  }
}

export function intentHref(input: { intentUrl?: string; tweetId?: string; text?: string; handle?: string; xUserId?: string; kind?: string }, host: LinkHost = "x.com"): string {
  const given = input.intentUrl ? httpsLink(input.intentUrl, host) : "";
  if (given) return given;
  if (input.kind === "dm") return httpsLink(dmComposeUrl(input.handle || "", input.xUserId || "", input.text || ""), host);
  if (input.tweetId && /^\d+$/.test(input.tweetId)) {
    try {
      return httpsLink(replyIntent(input.text || "", input.tweetId), host);
    } catch {
      return "";
    }
  }
  if (input.handle) return httpsLink(`https://x.com/${input.handle.replace(/^@/, "")}`, host);
  return "";
}

export function assertHttps(url: string): void {
  if (!url) return;
  if (/^(x|twitter):/i.test(url) || !url.startsWith("https://")) {
    throw new Error(`Link must be https: ${url}`);
  }
}

type Suggestion = { source?: unknown; kind?: unknown; surfaced_at?: unknown; post_url?: unknown; drafts?: unknown };

export function assignQueue(person: Record<string, unknown>, schemaVersion: number, today: string, cadence?: { day1Due?: string; day1Sent?: string; day4Due?: string; day4Sent?: string; nextPublicOn?: string }): { queue: QueueKey | null; reason: string; sort: string } {
  if (schemaVersion >= 2) {
    const queue = text(person.queue);
    const known = (QUEUE_KEYS as readonly string[]).includes(queue) ? queue as QueueKey : null;
    return { queue: known, reason: text(person.queue_reason), sort: sortKey(person, known, cadence) };
  }
  const suggestions = suggestionsOf(person);
  const exchanges = Array.isArray(person.exchanges) ? person.exchanges : [];
  const ordered = exchanges
    .filter((item) => item && typeof item === "object" && (text((item as Record<string, unknown>).side) === "vb" || text((item as Record<string, unknown>).side) === "them"))
    .map((item) => item as Record<string, unknown>)
    .sort((a, b) => text(a.date).localeCompare(text(b.date)));
  const last = ordered.length ? text(ordered[ordered.length - 1].side) : "";
  const interacted = ordered.length > 0;
  const comments = text(person.stage) === "awaiting_vb_reply" || person.pending_vb_reply === true || suggestions.some((item) => text(item.source) === "comments_watch" && text(item.kind) === "awaiting_reply");
  const follow = suggestions.some((item) => text(item.kind) === "followup") || due(cadence?.day1Due, cadence?.day1Sent, today) || due(cadence?.day4Due, cadence?.day4Sent, today) || due(cadence?.nextPublicOn, "", today);
  const waiting = last === "vb";
  const fresh = suggestions.some((item) => {
    if (text(item.kind) !== "new_person" || !NEW_SOURCES.has(text(item.source))) return false;
    const surfaced = text(item.surfaced_at);
    if (surfaced.startsWith(today)) return true;
    if (surfaced) return false;
    const added = text(person.first_contact_date) || text(person.updated_at);
    return added.startsWith(today);
  }) && !interacted;
  const queue: QueueKey | null = comments ? "my_comments" : follow ? "followup_due" : waiting ? "waiting" : fresh ? "new_today" : null;
  const reason = queue === "my_comments" ? "They commented and a reply is waiting." : queue === "followup_due" ? "A cadence touch is due." : queue === "waiting" ? "You replied last." : queue === "new_today" ? "Surfaced today." : "";
  return { queue, reason, sort: sortKey(person, queue, cadence) };
}

export function queueCounts(people: Array<{ queue: QueueKey | null }>): Record<QueueKey, number> {
  const counts = { new_today: 0, waiting: 0, my_comments: 0, followup_due: 0 };
  for (const person of people) if (person.queue) counts[person.queue] += 1;
  return counts;
}

export function saveFeedPlacement(db: DB, personId: number, person: Record<string, unknown>, schemaVersion: number, today: string, cadence?: { day1Due?: string; day1Sent?: string; day4Due?: string; day4Sent?: string; nextPublicOn?: string }): void {
  const placed = assignQueue(person, schemaVersion, today, cadence);
  run(db, "UPDATE cadence SET feed_queue = ?, queue_reason = ?, feed_sort = ?, feed_source = ?, feed_post_url = ? WHERE person_id = ?", [
    placed.queue || "",
    placed.reason,
    placed.sort,
    feedSource(person),
    feedPostUrl(person),
    personId,
  ]);
}

export function feedSource(person: Record<string, unknown>): string {
  const listed = Array.isArray(person.source) ? person.source.map(text).filter(Boolean) : [];
  const suggested = suggestionsOf(person).map((item) => text(item.source)).filter(Boolean);
  const values = [...listed, ...suggested];
  const reason = text(person.queue_reason);
  const named = values.find((item) => reason.includes(`(${item})`));
  if (named) return named;
  return values.find((item) => NEW_SOURCES.has(item)) || values.find((item) => item !== "people_json" && item !== "awaiting") || "";
}

export function feedPostUrl(person: Record<string, unknown>): string {
  const suggested = suggestionsOf(person).map((item) => text(item.post_url)).find(Boolean);
  if (suggested) return suggested;
  const next = objectOf(person.next_draft);
  const target = objectOf(next?.reply_target);
  return text(target?.url) || text(next?.post_url) || text(next?.reply_to_url);
}

export function istClock(value: string): string {
  const raw = value.trim();
  if (!raw) return "";
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

function due(day: string | undefined, sent: string | undefined, today: string): boolean {
  return Boolean(day && day <= today && !sent);
}

function sortKey(person: Record<string, unknown>, queue: QueueKey | null, cadence?: { day1Due?: string; day4Due?: string; nextPublicOn?: string }): string {
  const suggestions = suggestionsOf(person);
  const surfaced = suggestions.map((item) => text(item.surfaced_at)).filter(Boolean).sort()[0] || "";
  const exchanges = Array.isArray(person.exchanges) ? person.exchanges : [];
  const dated = exchanges.map((item) => text((item as Record<string, unknown>)?.date)).filter(Boolean).sort();
  const last = dated[0] || text(person.first_contact_date) || text(person.updated_at);
  if (queue === "followup_due") return cadence?.day1Due || cadence?.day4Due || cadence?.nextPublicOn || surfaced || last || "9999";
  return surfaced || last || "9999";
}

function suggestionsOf(person: Record<string, unknown>): Suggestion[] {
  return Array.isArray(person.suggestions) ? person.suggestions.filter((item) => item && typeof item === "object") as Suggestion[] : [];
}

function objectOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  if (value == null) return "";
  return String(value).trim();
}

function num(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function todayFromGenerated(value: unknown, now = new Date()): string {
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(text(value));
  return match ? match[1] : istDate(now);
}
