import { dayOffset } from "./ist";
import type { QueueKey } from "./queues";

export const TO_REPLY_WINDOW_DAYS = 3;

export type ToReplySuggestion = { kind: string; surfacedAt: string; tweetIds: string[] };

export type LocalAct = { action: string; at: string; tweetId: string };
export type LocalExchange = { side: string; date: string };

const HIDE_NEW = new Set(["vb_replied", "done", "skip", "opt_out"]);
const HIDE_POST = new Set(["vb_replied", "done", "skip"]);

export function bareHandle(value: string): string {
  return value.trim().replace(/^@+/, "").toLowerCase();
}

export function normalizeAct(action: string): string {
  if (action === "replied" || action === "done") return "vb_replied";
  return action;
}

export function hiddenTweetIds(acts: LocalAct[]): Set<string> {
  const hidden = new Set<string>();
  for (const act of acts) {
    const action = normalizeAct(act.action);
    if (HIDE_POST.has(action) && /^\d+$/.test(act.tweetId)) hidden.add(act.tweetId);
  }
  return hidden;
}

export function applyLocalQueue(input: {
  feedQueue: QueueKey | null;
  acts: LocalAct[];
  exchanges?: LocalExchange[];
  draftTweetIds?: string[];
}): { queue: QueueKey | null; hidden: Set<string> } {
  const acts = input.acts.map((act) => ({ ...act, action: normalizeAct(act.action) }));
  const hidden = hiddenTweetIds(acts);
  const blocking = acts.filter((act) => HIDE_NEW.has(act.action) && act.at);
  if (!blocking.length) return { queue: input.feedQueue, hidden };
  if (blocking.some((act) => act.action === "opt_out")) return { queue: null, hidden };
  const latest = blocking.map((act) => act.at).sort().at(-1) || "";
  const themAfter = (input.exchanges || []).some((item) => item.side === "them" && isAfter(item.date, latest));
  const newTweets = (input.draftTweetIds || []).filter((id) => /^\d+$/.test(id) && !hidden.has(id));
  if (themAfter) return { queue: "my_comments", hidden };
  if (input.feedQueue === "followup_due") return { queue: "followup_due", hidden };
  if (newTweets.length) return { queue: input.feedQueue === "waiting" || input.feedQueue === "my_comments" || input.feedQueue === "followup_due" ? input.feedQueue : "new_today", hidden };
  if (blocking.some((act) => act.action === "skip")) return { queue: null, hidden };
  if (blocking.some((act) => act.action === "vb_replied")) return { queue: "waiting", hidden };
  if (input.feedQueue === "new_today") return { queue: null, hidden };
  return { queue: input.feedQueue, hidden };
}

export function toReplySurfaced(suggestions: ToReplySuggestion[], exchanges: LocalExchange[], today: string): string {
  let oldest = "";
  for (const item of suggestions) {
    if (item.kind !== "new_person" && item.kind !== "followup") continue;
    const day = item.surfacedAt.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
    const age = dayOffset(day, today);
    if (age < 0 || age > TO_REPLY_WINDOW_DAYS) continue;
    const opened = stamp(item.surfacedAt);
    const talkedAfter = exchanges.some((exchange) => stamp(exchange.date) > opened);
    if (talkedAfter) continue;
    if (!oldest || item.surfacedAt < oldest) oldest = item.surfacedAt;
  }
  return oldest;
}

export function surfacedPhrase(value: string): string {
  const day = value.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return "";
  const date = new Date(`${day}T12:00:00+05:30`);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    weekday: "short",
    day: "numeric",
    month: "short",
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value || "";
  return `from ${part("weekday")} ${part("day")} ${part("month")}`;
}

function isAfter(later: string, earlier: string): boolean {
  const left = stamp(later);
  const right = stamp(earlier);
  return left > 0 && right > 0 && left > right;
}

function stamp(value: string): number {
  const raw = value.trim();
  if (!raw) return 0;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return Date.parse(`${raw}T00:00:00+05:30`);
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
}
