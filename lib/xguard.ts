import { istMonth } from "./ist";
import { get, run, str, getSetting, setSetting } from "./sql";
import type { DB } from "./db";

export const CALL_CENTS = { search: 10, read: 5 } as const;
export type XCall = keyof typeof CALL_CENTS;

const DEFAULT_CAP_CENTS = 500;

export function spendCapCents(db: DB): number {
  const raw = getSetting(db, "x_spend_cap_cents");
  if (!raw) return DEFAULT_CAP_CENTS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed) : DEFAULT_CAP_CENTS;
}

export function setSpendCapCents(db: DB, cents: number): void {
  if (!Number.isFinite(cents) || cents < 0 || cents > 100000) {
    throw new Error("Set the monthly cap between $0 and $1000.");
  }
  setSetting(db, "x_spend_cap_cents", String(Math.round(cents)));
}

export function usageThisMonth(db: DB, now = new Date()): { month: string; calls: number; cents: number; capCents: number } {
  const month = istMonth(now);
  const row = get(db, "SELECT calls, cents FROM x_usage WHERE month = ?", [month]);
  return {
    month,
    calls: Number(row?.calls || 0),
    cents: Number(row?.cents || 0),
    capCents: spendCapCents(db),
  };
}

export function assertCanCall(db: DB, kind: XCall, now = new Date()): void {
  const usage = usageThisMonth(db, now);
  const next = usage.cents + CALL_CENTS[kind];
  if (next > usage.capCents) {
    throw new Error(
      `Monthly X cap is $${(usage.capCents / 100).toFixed(2)} and this call would pass it. Raise the cap in Settings, or keep pasting posts by hand.`,
    );
  }
}

export function recordCall(db: DB, kind: XCall, now = new Date()): void {
  const month = istMonth(now);
  const cents = CALL_CENTS[kind];
  run(
    db,
    `INSERT INTO x_usage (month, calls, cents) VALUES (?, 1, ?)
     ON CONFLICT(month) DO UPDATE SET calls = calls + 1, cents = cents + ?`,
    [month, cents, cents],
  );
}

export function postIntent(text: string): string {
  // VB's approved exception for new posts (Nov 22 2026): Open on X may use
  // https://x.com/intent/post?text= with no in_reply_to. Replies keep in_reply_to.
  const url = new URL("https://x.com/intent/post");
  url.searchParams.set("text", text.trim().slice(0, 1500));
  return url.toString();
}

export function replyIntent(text: string, tweetId: string): string {
  if (!/^\d+$/.test(tweetId)) throw new Error("That post has no X id to reply to.");
  const url = new URL("https://x.com/intent/post");
  url.searchParams.set("text", text.trim().slice(0, 1500));
  url.searchParams.set("in_reply_to", tweetId);
  return url.toString();
}

export function xConnected(db: DB): boolean {
  return Boolean(getSetting(db, "x_access_token"));
}

export function xUsername(db: DB): string {
  return getSetting(db, "x_username");
}

export function notionToken(env: { ACC_NOTION_TOKEN?: string } | NodeJS.ProcessEnv = process.env): string {
  return env.ACC_NOTION_TOKEN?.trim() || "";
}

export function dollars(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function usageLabel(db: DB, now = new Date()): string {
  const usage = usageThisMonth(db, now);
  return `${dollars(usage.cents)} of ${dollars(usage.capCents)} this month · ${usage.calls} X call${usage.calls === 1 ? "" : "s"}`;
}

export function storedToken(db: DB, key: string): string {
  return str(get(db, "SELECT value FROM settings WHERE key = ?", [key])?.value);
}
