// Numbers for the Insights page: headline rates, what works, and daily activity.
// Reads only through the store; every rate is null until it rests on at least 3 cases.

import { addDays, daysBetween, localDay } from "./dates";
import { getDb, type DB } from "./db";
import { listAllEvents, listMyPosts, listPeople } from "./store";
import type { Breakdown, EventKind, Kpis, PersonEvent, PersonView, Stage } from "./types";

const MIN_CASES = 3;
const DEFAULT_TOP_PEOPLE = 5;
const DEFAULT_DAYS = 56;

/** What the user does themselves: touches on a person. The same kinds keep the Queue streak alive. */
const OWN_ACTIONS: EventKind[] = ["i_replied", "dm_sent", "ask_sent"];
const ANSWERS: EventKind[] = ["they_replied", "they_dmed"];
const ACTIVE_STAGES: Stage[] = ["talking", "dm_sent", "in_dms", "asked"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** One public reply of the user's, and whether that person answered before the next one. */
interface ReplyOutcome {
  event: PersonEvent;
  hit: boolean;
}

function rate(hits: number, total: number): number | null {
  return total < MIN_CASES ? null : hits / total;
}

function eventsByPerson(events: PersonEvent[]): Map<number, PersonEvent[]> {
  const groups = new Map<number, PersonEvent[]>();
  for (const event of events) {
    const group = groups.get(event.personId) ?? [];
    group.push(event);
    groups.set(event.personId, group);
  }
  return groups;
}

/**
 * Every `i_replied`. A hit is a `they_replied` or `they_dmed` from that
 * person after it and before their next `i_replied`.
 */
function replyOutcomes(db: DB): ReplyOutcome[] {
  const outcomes: ReplyOutcome[] = [];
  for (const events of eventsByPerson(listAllEvents(db)).values()) {
    let open: ReplyOutcome | null = null;
    for (const event of events) {
      if (event.kind === "i_replied") {
        open = { event, hit: false };
        outcomes.push(open);
      } else if (open && ANSWERS.includes(event.kind)) {
        open.hit = true;
      }
    }
  }
  return outcomes;
}

/** Rows in the given label order, including empty ones. */
function breakdown(labels: string[], outcomes: ReplyOutcome[], labelOf: (event: PersonEvent) => string | null): Breakdown[] {
  const rows = labels.map((label) => ({ label, total: 0, hits: 0 }));
  for (const { event, hit } of outcomes) {
    const row = rows.find((candidate) => candidate.label === labelOf(event));
    if (!row) continue;
    row.total += 1;
    if (hit) row.hits += 1;
  }
  return rows.map((row) => ({ ...row, rate: rate(row.hits, row.total) }));
}

function firstAt(events: PersonEvent[], kinds: EventKind[]): PersonEvent | undefined {
  return events.find((event) => kinds.includes(event.kind));
}

/** Share of people who did `start` and then, at any later point, `outcome`. */
function personRate(groups: Map<number, PersonEvent[]>, start: EventKind[], outcome: EventKind[]): number | null {
  let total = 0;
  let hits = 0;
  for (const events of groups.values()) {
    const first = firstAt(events, start);
    if (!first) continue;
    total += 1;
    if (events.slice(events.indexOf(first) + 1).some((event) => outcome.includes(event.kind))) hits += 1;
  }
  return rate(hits, total);
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Days from the first public reply to the first win, for each person who has both. */
function daysToWinEach(groups: Map<number, PersonEvent[]>): number[] {
  const days: number[] = [];
  for (const events of groups.values()) {
    const reply = firstAt(events, ["i_replied"]);
    const win = firstAt(events, ["won"]);
    if (reply && win && win.at >= reply.at) days.push(daysBetween(localDay(reply.at), localDay(win.at)));
  }
  return days;
}

export function kpis(db: DB = getDb()): Kpis {
  const groups = eventsByPerson(listAllEvents(db));
  const winners = [...groups.values()].filter((events) => events.some((event) => event.kind === "won"));
  return {
    replyBackRate: personRate(groups, ["i_replied"], ANSWERS),
    dmReplyRate: personRate(groups, ["dm_sent"], ["they_dmed"]),
    winRate: personRate(groups, ["ask_sent"], ["won"]),
    daysToWin: median(daysToWinEach(groups)),
    activeConversations: listPeople(localDay(), db).filter((person) => ACTIVE_STAGES.includes(person.state.stage)).length,
    wins: winners.length,
  };
}

function lengthBucket(event: PersonEvent): string | null {
  const length = [...event.text.trim()].length;
  if (length === 0) return null; // marked as sent without the text; its length is unknown
  if (length < 80) return "Under 80";
  if (length < 160) return "80 to 160";
  if (length <= 240) return "160 to 240";
  return "Over 240";
}

/** Public replies by length in characters. Replies saved without their text are left out. */
export function byReplyLength(db: DB = getDb()): Breakdown[] {
  return breakdown(["Under 80", "80 to 160", "160 to 240", "Over 240"], replyOutcomes(db), lengthBucket);
}

function draftUse(event: PersonEvent): string {
  if (!event.draftText.trim()) return "Wrote my own";
  return event.text.trim() === event.draftText.trim() ? "Sent as drafted" : "Edited the draft";
}

export function byDraftUse(db: DB = getDb()): Breakdown[] {
  return breakdown(["Sent as drafted", "Edited the draft", "Wrote my own"], replyOutcomes(db), draftUse);
}

/** Local weekday, Monday first. */
function weekday(event: PersonEvent): string {
  return WEEKDAYS[(new Date(event.at).getDay() + 6) % 7];
}

export function byWeekday(db: DB = getDb()): Breakdown[] {
  return breakdown(WEEKDAYS, replyOutcomes(db), weekday);
}

const HOUR_LABELS = ["Morning, 5 to 12", "Afternoon, 12 to 17", "Evening, 17 to 22", "Night, 22 to 5"];

/** Local hour of the reply. */
function partOfDay(event: PersonEvent): string {
  const hour = new Date(event.at).getHours();
  if (hour >= 5 && hour < 12) return HOUR_LABELS[0];
  if (hour >= 12 && hour < 17) return HOUR_LABELS[1];
  if (hour >= 17 && hour < 22) return HOUR_LABELS[2];
  return HOUR_LABELS[3];
}

export function byHour(db: DB = getDb()): Breakdown[] {
  return breakdown(HOUR_LABELS, replyOutcomes(db), partOfDay);
}

/**
 * People who answered most, then those you touched most. Touches are your replies, DMs
 * and asks; their replies are public replies and DM answers. People with neither are left out.
 */
export function topPeople(
  limit: number = DEFAULT_TOP_PEOPLE,
  db: DB = getDb(),
): { person: PersonView; touches: number; theirReplies: number }[] {
  const count = (person: PersonView, kinds: EventKind[]) =>
    person.events.filter((event) => kinds.includes(event.kind)).length;
  return listPeople(localDay(), db)
    .map((person) => ({ person, touches: count(person, OWN_ACTIONS), theirReplies: count(person, ANSWERS) }))
    .filter((row) => row.touches + row.theirReplies > 0)
    .sort((a, b) => b.theirReplies - a.theirReplies || b.touches - a.touches)
    .slice(0, limit);
}

/** Your own actions per local day (replies, DMs, asks, posts), oldest first, ending with `today`. */
export function dailyActivity(
  days: number = DEFAULT_DAYS,
  today: string = localDay(),
  db: DB = getDb(),
): { day: string; actions: number }[] {
  const counts = new Map<string, number>();
  const bump = (day: string) => counts.set(day, (counts.get(day) ?? 0) + 1);
  for (const event of listAllEvents(db)) {
    if (OWN_ACTIONS.includes(event.kind)) bump(localDay(event.at));
  }
  for (const post of listMyPosts("posted", db)) {
    if (post.postedAt) bump(localDay(post.postedAt));
  }
  return Array.from({ length: days }, (_, index) => {
    const day = addDays(today, index - days + 1);
    return { day, actions: counts.get(day) ?? 0 };
  });
}
