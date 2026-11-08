import type { DB } from "./db";
import { getLog, recordVisit } from "./checkin";
import { listPending } from "./handoff";
import { istDate, offsetPhrase, dayOffset, shiftDay } from "./ist";
import { getDirection } from "./onboarding";
import { readySlots } from "./posts";
import { get, str } from "./sql";

export function hareKrishna(name: string): string {
  return `Hare Krishna, ${name.trim() || "VB"}`;
}

export function istLongDate(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Asia/Kolkata",
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value || "";
  return `${part("weekday")}, ${part("day")} ${part("month")}`;
}

export function dayMark(db: DB, now = new Date()): { day: number; of: number; width: number } {
  const visit = recordVisit(db, now);
  const direction = getDirection(db);
  const of = direction.duration || 90;
  const day = visit.journeyDay;
  return { day, of, width: Math.max(4, Math.min(100, Math.round((day / of) * 100))) };
}

export function oneLineRecap(db: DB, now = new Date()): string {
  const today = istDate(now);
  const yesterday = shiftDay(today, -1);
  const posted = Number(
    get(
      db,
      "SELECT COUNT(*) AS n FROM post_slots WHERE day = ? AND status IN ('opened', 'published')",
      [yesterday],
    )?.n || 0,
  );
  const met = Number(
    get(db, "SELECT COUNT(*) AS n FROM people WHERE substr(created_at, 1, 10) = ?", [yesterday])?.n || 0,
  );
  const bits: string[] = [];
  if (posted) bits.push(`posted ${posted} of 5`);
  if (met) bits.push(`met ${met} new ${met === 1 ? "person" : "people"}`);
  if (bits.length) return `Yesterday you ${bits.join(" and ")}. What's on your mind?`;
  const decision = get(
    db,
    "SELECT day, decisions FROM daily_logs WHERE decisions != '' AND day < ? ORDER BY day DESC LIMIT 1",
    [today],
  );
  if (decision) {
    return `${offsetPhrase(dayOffset(str(decision.day), today))} we decided ${str(decision.decisions)} What's on your mind?`;
  }
  return "What's on your mind?";
}

export type FocusRow = {
  id: string;
  label: string;
  href: string;
  done: boolean;
  jump: string;
};

export function focusRows(db: DB, now = new Date()): FocusRow[] {
  const today = istDate(now);
  const pending = listPending(db).map((item) => ({
    id: `h-${item.id}`,
    label: item.instruction,
    href: `/handoff/${item.id}`,
    done: false,
    jump: "Your turn",
  }));
  const ready = readySlots(db, today).length;
  const meeting = Number(get(db, "SELECT COUNT(*) AS n FROM conversations WHERE status = 'new' AND verdict = ''")?.n || 0);
  const waiting = Number(get(db, "SELECT COUNT(*) AS n FROM inbox WHERE status = 'open'")?.n || 0);
  const due = get(
    db,
    `SELECT id, name FROM people WHERE next_follow_up IS NOT NULL AND next_follow_up <= ? ORDER BY next_follow_up ASC LIMIT 1`,
    [today],
  );
  const dueCount = Number(
    get(db, "SELECT COUNT(*) AS n FROM people WHERE next_follow_up IS NOT NULL AND next_follow_up <= ?", [today])?.n || 0,
  );
  return [
    ...pending,
    {
      id: "checkin",
      label: "Morning check-in",
      href: "/#checkin",
      done: Boolean(getLog(db, today)),
      jump: "Done",
    },
    {
      id: "posts",
      label: `${ready} ready ${ready === 1 ? "post" : "posts"}`,
      href: "/posts",
      done: false,
      jump: "Posts",
    },
    {
      id: "discover",
      label: `${meeting} ${meeting === 1 ? "person" : "people"} worth meeting`,
      href: "/discover",
      done: false,
      jump: "Discover",
    },
    {
      id: "replies",
      label: `${waiting} ${waiting === 1 ? "reply" : "replies"} waiting`,
      href: "/replies",
      done: false,
      jump: "Replies",
    },
    due
      ? {
          id: "follow",
          label: `${dueCount} follow-up${dueCount === 1 ? "" : "s"} due · ${str(due.name)}`,
          href: `/people?due=1#p-${str(due.id)}`,
          done: false,
          jump: "People",
        }
      : {
          id: "follow",
          label: "No follow-up due",
          href: "/people",
          done: true,
          jump: "People",
        },
  ];
}

export function journeyChips(db: DB, now = new Date()): string[] {
  const today = istDate(now);
  const weekAgo = shiftDay(today, -7);
  const chips: string[] = [];
  const followersNow = snapshot(db, today, "followers");
  const followersThen = snapshot(db, weekAgo, "followers");
  if (followersNow != null && followersThen != null && followersNow !== followersThen) {
    const diff = followersNow - followersThen;
    chips.push(`${diff > 0 ? "+" : ""}${compact(diff)} followers this week`);
  }
  const impressions = sumImpressions(db, weekAgo, today);
  if (impressions) chips.push(`+${compact(impressions)} impressions`);
  const warm = Number(get(db, "SELECT COUNT(*) AS n FROM people WHERE warm = 1")?.n || 0);
  if (warm) chips.push(`+${warm} warm ${warm === 1 ? "relationship" : "relationships"}`);
  return chips;
}

function snapshot(db: DB, day: string, column: "followers" | "impressions"): number | null {
  const row = get(
    db,
    `SELECT ${column} AS n FROM stat_snapshots WHERE day <= ? AND ${column} IS NOT NULL ORDER BY day DESC LIMIT 1`,
    [day],
  );
  if (!row || row.n == null) return null;
  return Number(row.n);
}

function sumImpressions(db: DB, start: string, end: string): number | null {
  const row = get(
    db,
    "SELECT SUM(impressions) AS n FROM post_slots WHERE impressions IS NOT NULL AND day > ? AND day <= ?",
    [start, end],
  );
  if (!row || row.n == null) return null;
  return Number(row.n);
}

function compact(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1000) {
    const scaled = abs / 1000;
    const text = scaled >= 10 ? scaled.toFixed(0) : scaled.toFixed(1).replace(/\.0$/, "");
    return `${value < 0 ? "-" : ""}${text}k`;
  }
  return String(value);
}
