// The plan for one day: what is done, who is due, and the streak.

import { isDue } from "./cadence";
import { addDays, localDay } from "./dates";
import { getDb, type DB } from "./db";
import { getProfile, listAllEvents, listMyPosts, listPeople } from "./store";
import { BUDGETS, type EventKind, type MyPost, type NextKind, type PersonEvent, type PersonView, type TodayPlan } from "./types";

const REPLY_ORDER: NextKind[] = ["reply", "find_post"];
const DM_ORDER: NextKind[] = ["ask", "dm1", "dm2"];
/** What the user does themselves; these keep the streak alive. */
const ACTION_KINDS: EventKind[] = ["i_replied", "dm_sent", "ask_sent"];

export function buildToday(today: string = localDay(), db: DB = getDb()): TodayPlan {
  const budget = BUDGETS[getProfile(db).minutes];
  const people = listPeople(today, db);
  const actions = listAllEvents(db).filter((event) => ACTION_KINDS.includes(event.kind));
  const posted = listMyPosts("posted", db);
  const done = countDone(actions, posted, today);
  return {
    day: today,
    budget,
    done,
    hot: people.filter((person) => person.state.stage === "talking" && !isDue(person.state, today)),
    replyItems: dueItems(people, REPLY_ORDER, today).slice(0, Math.max(0, budget.replies - done.replies)),
    dmItems: dueItems(people, DM_ORDER, today).slice(0, Math.max(0, budget.dms - done.dms)),
    postDraft: listMyPosts("draft", db)[0] ?? null,
    streak: countStreak(actionDays(actions, posted), today),
    empty: people.length === 0,
  };
}

function countDone(actions: PersonEvent[], posted: MyPost[], today: string): TodayPlan["done"] {
  const todays = actions.filter((event) => localDay(event.at) === today);
  const replies = todays.filter((event) => event.kind === "i_replied").length;
  return {
    replies,
    dms: todays.length - replies,
    posts: posted.filter((post) => postedDay(post) === today).length,
  };
}

/** Due people whose next step is in `order`: by that order, then oldest due first. */
function dueItems(people: PersonView[], order: NextKind[], today: string): PersonView[] {
  const rank = (person: PersonView) => order.indexOf(person.state.next);
  const due = (person: PersonView) => person.state.due ?? today;
  return people
    .filter((person) => rank(person) >= 0 && isDue(person.state, today))
    .sort((a, b) => rank(a) - rank(b) || due(a).localeCompare(due(b)));
}

function postedDay(post: MyPost): string | null {
  return post.postedAt ? localDay(post.postedAt) : null;
}

function actionDays(actions: PersonEvent[], posted: MyPost[]): Set<string | null> {
  return new Set([...actions.map((event) => localDay(event.at)), ...posted.map(postedDay)]);
}

/** Days in a row with an action, ending today, or yesterday when today has none yet. */
function countStreak(days: Set<string | null>, today: string): number {
  let day = days.has(today) ? today : addDays(today, -1);
  let streak = 0;
  while (days.has(day)) {
    streak += 1;
    day = addDays(day, -1);
  }
  return streak;
}
