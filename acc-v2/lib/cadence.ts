// When to do what for one person. Pure: no database and no clock; `today` is passed in.

import { addDays, daysBetween, localDay, shortDay } from "./dates";
import type { EventKind, NextKind, PersonEvent, PersonState } from "./types";

const REPLY_GAP_DAYS = 3;
const MAX_REPLIES = 3;
const FIRST_DM_DELAY_DAYS = 1;
const DM_GAP_DAYS = 4;
const ASK_WAIT_DAYS = 14;

const ACTIONABLE: NextKind[] = ["reply", "find_post", "dm1", "dm2", "ask"];

type Step = Pick<PersonState, "stage" | "next" | "due" | "reason">;

/** What happened since the last revive, as sorted local days per kind. */
interface History {
  today: string;
  hasOpenTarget: boolean;
  won: boolean;
  theyDmed: boolean;
  topicTouched: boolean;
  askDays: string[];
  dmDays: string[];
  repliedBackDays: string[];
  replyDays: string[];
}

export function deriveState(events: PersonEvent[], hasOpenTarget: boolean, today: string): PersonState {
  const history = readHistory(events, hasOpenTarget, today);
  const optedOut = events.some((event) => event.kind === "opted_out");
  const step = optedOut ? stop("opted_out", "They opted out. Do not contact them again.") : chooseStep(history);
  return {
    ...step,
    publicTouches: history.replyDays.length,
    dmsSent: history.dmDays.length,
    theyRepliedPublic: history.repliedBackDays.length > 0,
    theyDmed: history.theyDmed,
    topicTouched: history.topicTouched,
    lastActivityAt: lastActivityAt(events),
  };
}

export function isDue(state: PersonState, today: string): boolean {
  return ACTIONABLE.includes(state.next) && state.due !== null && state.due <= today;
}

function readHistory(events: PersonEvent[], hasOpenTarget: boolean, today: string): History {
  const lastRevive = events.map((event) => event.kind).lastIndexOf("revived");
  const current = events.slice(lastRevive + 1);
  const daysOf = (kind: EventKind) =>
    current
      .filter((event) => event.kind === kind)
      .map((event) => localDay(event.at))
      .sort();
  return {
    today,
    hasOpenTarget,
    won: daysOf("won").length > 0,
    theyDmed: daysOf("they_dmed").length > 0,
    topicTouched: daysOf("topic_touched").length > 0,
    askDays: daysOf("ask_sent"),
    dmDays: daysOf("dm_sent"),
    repliedBackDays: daysOf("they_replied"),
    replyDays: daysOf("i_replied"),
  };
}

function lastActivityAt(events: PersonEvent[]): string | null {
  const times = events.filter((event) => event.kind !== "note").map((event) => event.at);
  return times.length > 0 ? times.reduce((latest, at) => (at > latest ? at : latest)) : null;
}

function chooseStep(history: History): Step {
  if (history.won) return stop("won", "Goal reached.");
  if (history.askDays.length > 0) return afterAsk(history);
  if (history.theyDmed) return inDms(history);
  if (history.dmDays.length > 0) return afterDms(history);
  if (history.repliedBackDays.length > 0) return firstDm(history);
  if (history.replyDays.length > 0) return afterReplies(history);
  return { stage: "new", next: publicNext(history), due: history.today, reason: firstReplyReason(history) };
}

function afterAsk({ askDays, today }: History): Step {
  const until = addDays(last(askDays), ASK_WAIT_DAYS);
  if (today > until) return stop("dormant", `No answer to your ask after ${ASK_WAIT_DAYS} days.`);
  return { stage: "asked", next: "wait", due: until, reason: `Waiting for their answer until ${shortDay(until)}.` };
}

function inDms({ topicTouched, today }: History): Step {
  if (topicTouched) {
    return { stage: "in_dms", next: "ask", due: today, reason: "You talked about your topic. Make the ask." };
  }
  return { stage: "in_dms", next: "chat", due: null, reason: "You are talking in DMs. Keep the conversation going." };
}

function afterDms({ dmDays, today }: History): Step {
  if (dmDays.length === 1) {
    const due = addDays(dmDays[0], DM_GAP_DAYS);
    const reason =
      due <= today ? "No reply yet. Send a follow-up DM." : `Waiting for a reply. Follow up ${when(due, today)}.`;
    return { stage: "dm_sent", next: "dm2", due, reason };
  }
  const until = addDays(last(dmDays), DM_GAP_DAYS);
  if (today > until) return stop("dormant", "No reply to your follow-up DM.");
  return { stage: "dm_sent", next: "wait", due: until, reason: `Waiting for a reply until ${shortDay(until)}.` };
}

function firstDm({ repliedBackDays, today }: History): Step {
  const due = addDays(repliedBackDays[0], FIRST_DM_DELAY_DAYS);
  return { stage: "talking", next: "dm1", due, reason: `Send the first DM ${when(due, today)}.` };
}

function afterReplies(history: History): Step {
  const { replyDays, today } = history;
  const due = addDays(last(replyDays), REPLY_GAP_DAYS);
  if (replyDays.length >= MAX_REPLIES) {
    if (today > due) return stop("dormant", "No reply after three tries.");
    return { stage: "engaging", next: "wait", due, reason: `Waiting for a reply until ${shortDay(due)}.` };
  }
  const reason = due <= today ? nextReplyReason(history) : `Waiting for a reply. Reply again ${when(due, today)}.`;
  return { stage: "engaging", next: publicNext(history), due, reason };
}

function publicNext({ hasOpenTarget }: History): NextKind {
  return hasOpenTarget ? "reply" : "find_post";
}

function firstReplyReason({ hasOpenTarget }: History): string {
  return hasOpenTarget ? "Reply to their post." : "Find a post of theirs to reply to.";
}

function nextReplyReason({ hasOpenTarget }: History): string {
  return hasOpenTarget
    ? "No reply yet. Reply to their new post."
    : "No reply yet. Find another post of theirs to reply to.";
}

/** A stage with nothing left to do. */
function stop(stage: "won" | "dormant" | "opted_out", reason: string): Step {
  return { stage, next: "none", due: null, reason };
}

function when(day: string, today: string): string {
  const daysAway = daysBetween(today, day);
  if (daysAway <= 0) return "today";
  return daysAway === 1 ? "tomorrow" : `on ${shortDay(day)}`;
}

function last(days: string[]): string {
  return days[days.length - 1];
}
