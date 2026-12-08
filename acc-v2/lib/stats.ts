// Numbers for the Results page: activity per week and the funnel.

import { addDays, localDay, weekStart } from "./dates";
import { getDb, type DB } from "./db";
import { listAllEvents, listMyPosts } from "./store";
import type { EventKind, Funnel, WeekRow } from "./types";

type WeekCount = Exclude<keyof WeekRow, "weekStart" | "posts">;

const DEFAULT_WEEKS = 6;

const WEEK_COLUMN: Partial<Record<EventKind, WeekCount>> = {
  i_replied: "replies",
  they_replied: "repliesBack",
  dm_sent: "dms",
  they_dmed: "dmReplies",
  ask_sent: "asks",
  won: "wins",
};

const FUNNEL_STEP: Partial<Record<EventKind, keyof Funnel>> = {
  added: "added",
  i_replied: "replied",
  they_replied: "repliedBack",
  dm_sent: "dmed",
  they_dmed: "dmReplied",
  ask_sent: "asked",
  won: "won",
};

function emptyWeek(monday: string): WeekRow {
  return { weekStart: monday, replies: 0, repliesBack: 0, dms: 0, dmReplies: 0, asks: 0, wins: 0, posts: 0 };
}

/** One row per week, newest first, ending with the week of `today`. Quiet weeks are all zeros. */
export function weeklyStats(weeks: number = DEFAULT_WEEKS, today: string = localDay(), db: DB = getDb()): WeekRow[] {
  const thisWeek = weekStart(today);
  const rows = Array.from({ length: weeks }, (_, index) => emptyWeek(addDays(thisWeek, -7 * index)));
  const rowFor = (at: string) => rows.find((row) => row.weekStart === weekStart(localDay(at)));

  for (const event of listAllEvents(db)) {
    const column = WEEK_COLUMN[event.kind];
    const row = rowFor(event.at);
    if (column && row) row[column] += 1;
  }
  for (const post of listMyPosts("posted", db)) {
    const row = post.postedAt ? rowFor(post.postedAt) : undefined;
    if (row) row.posts += 1;
  }
  return rows;
}

/** How many people ever reached each step. Reviving someone does not erase their history. */
export function funnel(db: DB = getDb()): Funnel {
  const reached: Record<keyof Funnel, Set<number>> = {
    added: new Set(),
    replied: new Set(),
    repliedBack: new Set(),
    dmed: new Set(),
    dmReplied: new Set(),
    asked: new Set(),
    won: new Set(),
  };
  for (const event of listAllEvents(db)) {
    const step = FUNNEL_STEP[event.kind];
    if (step) reached[step].add(event.personId);
  }
  return {
    added: reached.added.size,
    replied: reached.replied.size,
    repliedBack: reached.repliedBack.size,
    dmed: reached.dmed.size,
    dmReplied: reached.dmReplied.size,
    asked: reached.asked.size,
    won: reached.won.size,
  };
}
