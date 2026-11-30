import assert from "node:assert/strict";
import { test } from "node:test";

import { deriveState, isDue } from "../lib/cadence";
import { addDays, daysBetween, localDay, shortDay, weekStart } from "../lib/dates";
import type { EventKind, PersonEvent } from "../lib/types";

const TODAY = "2026-12-01";

/** Noon local time, so the local day is the same in every time zone. */
function noon(day: string): string {
  return new Date(`${day}T12:00:00`).toISOString();
}

/** Builds events from [kind, days before TODAY] pairs, in the order given. */
function history(...steps: [EventKind, number][]): PersonEvent[] {
  return steps.map(([kind, daysAgo], index) => ({
    id: index + 1,
    personId: 1,
    kind,
    text: "",
    draftText: "",
    url: "",
    at: noon(addDays(TODAY, -daysAgo)),
  }));
}

function stateOf(steps: [EventKind, number][], hasOpenTarget = false) {
  return deriveState(history(...steps), hasOpenTarget, TODAY);
}

test("dates: day arithmetic, week start and short form", () => {
  assert.equal(localDay("2026-12-01"), "2026-12-01");
  assert.equal(localDay(noon("2026-12-01")), "2026-12-01");
  assert.equal(localDay(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
  assert.equal(addDays("2026-12-30", 3), "2027-01-02");
  assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  assert.equal(daysBetween("2026-11-28", "2026-12-01"), 3);
  assert.equal(daysBetween("2026-12-01", "2026-11-28"), -3);
  assert.equal(weekStart("2026-11-30"), "2026-11-30");
  assert.equal(weekStart("2026-12-06"), "2026-11-30");
  assert.equal(weekStart("2026-12-07"), "2026-12-07");
  assert.equal(shortDay("2026-12-04"), "4 Dec");
});

test("new person with a saved post: reply today", () => {
  const state = stateOf([["added", 5]], true);
  assert.equal(state.stage, "new");
  assert.equal(state.next, "reply");
  assert.equal(state.due, TODAY);
  assert.equal(state.reason, "Reply to their post.");
  assert.equal(isDue(state, TODAY), true);
});

test("new person without a saved post: find a post today", () => {
  const state = stateOf([["added", 0]]);
  assert.equal(state.stage, "new");
  assert.equal(state.next, "find_post");
  assert.equal(state.due, TODAY);
  assert.equal(state.reason, "Find a post of theirs to reply to.");
  assert.equal(isDue(state, TODAY), true);
});

test("no events at all is still a new person", () => {
  const state = deriveState([], false, TODAY);
  assert.equal(state.stage, "new");
  assert.equal(state.lastActivityAt, null);
});

test("notes never change state or activity", () => {
  const withNote = stateOf([["added", 5], ["i_replied", 4], ["note", 0]]);
  const without = stateOf([["added", 5], ["i_replied", 4]]);
  assert.deepEqual(withNote, without);
  assert.equal(withNote.lastActivityAt, noon(addDays(TODAY, -4)));
});

test("engaging: the next reply is due three days after the last one", () => {
  const waiting = stateOf([["added", 9], ["i_replied", 2]]);
  assert.equal(waiting.stage, "engaging");
  assert.equal(waiting.next, "find_post");
  assert.equal(waiting.due, "2026-12-02");
  assert.equal(waiting.publicTouches, 1);
  assert.equal(waiting.reason, "Waiting for a reply. Reply again tomorrow.");
  assert.equal(isDue(waiting, TODAY), false);

  const later = stateOf([["added", 9], ["i_replied", 0]]);
  assert.equal(later.reason, "Waiting for a reply. Reply again on 4 Dec.");

  const dueToday = stateOf([["added", 9], ["i_replied", 6], ["i_replied", 3]], true);
  assert.equal(dueToday.stage, "engaging");
  assert.equal(dueToday.next, "reply");
  assert.equal(dueToday.due, TODAY);
  assert.equal(dueToday.publicTouches, 2);
  assert.equal(dueToday.reason, "No reply yet. Reply to their new post.");
  assert.equal(isDue(dueToday, TODAY), true);

  const overdue = stateOf([["added", 9], ["i_replied", 8]]);
  assert.equal(overdue.next, "find_post");
  assert.equal(overdue.reason, "No reply yet. Find another post of theirs to reply to.");
  assert.equal(isDue(overdue, TODAY), true);
});

test("engaging: after three replies, wait three days and then go dormant", () => {
  const lastDay = stateOf([["i_replied", 9], ["i_replied", 6], ["i_replied", 3]], true);
  assert.equal(lastDay.stage, "engaging");
  assert.equal(lastDay.next, "wait");
  assert.equal(lastDay.due, TODAY);
  assert.equal(lastDay.reason, "Waiting for a reply until 1 Dec.");
  assert.equal(isDue(lastDay, TODAY), false);

  const dayAfter = stateOf([["i_replied", 10], ["i_replied", 7], ["i_replied", 4]], true);
  assert.equal(dayAfter.stage, "dormant");
  assert.equal(dayAfter.next, "none");
  assert.equal(dayAfter.due, null);
  assert.equal(dayAfter.reason, "No reply after three tries.");
  assert.equal(dayAfter.publicTouches, 3);
});

test("talking: the first DM is due the day after their first reply", () => {
  const sameDay = stateOf([["i_replied", 2], ["they_replied", 0]]);
  assert.equal(sameDay.stage, "talking");
  assert.equal(sameDay.next, "dm1");
  assert.equal(sameDay.due, "2026-12-02");
  assert.equal(sameDay.reason, "Send the first DM tomorrow.");
  assert.equal(sameDay.theyRepliedPublic, true);
  assert.equal(isDue(sameDay, TODAY), false);

  const nextDay = stateOf([["i_replied", 3], ["they_replied", 1]]);
  assert.equal(nextDay.due, TODAY);
  assert.equal(nextDay.reason, "Send the first DM today.");
  assert.equal(isDue(nextDay, TODAY), true);

  const twoReplies = stateOf([["i_replied", 6], ["they_replied", 5], ["i_replied", 1], ["they_replied", 0]]);
  assert.equal(twoReplies.due, "2026-11-27");
  assert.equal(isDue(twoReplies, TODAY), true);
});

test("dm_sent: one DM means a follow-up four days later", () => {
  const waiting = stateOf([["they_replied", 6], ["dm_sent", 3]]);
  assert.equal(waiting.stage, "dm_sent");
  assert.equal(waiting.next, "dm2");
  assert.equal(waiting.due, "2026-12-02");
  assert.equal(waiting.dmsSent, 1);
  assert.equal(waiting.reason, "Waiting for a reply. Follow up tomorrow.");
  assert.equal(isDue(waiting, TODAY), false);

  const fresh = stateOf([["they_replied", 2], ["dm_sent", 1]]);
  assert.equal(fresh.reason, "Waiting for a reply. Follow up on 4 Dec.");

  const dueToday = stateOf([["they_replied", 6], ["dm_sent", 4]]);
  assert.equal(dueToday.next, "dm2");
  assert.equal(dueToday.due, TODAY);
  assert.equal(dueToday.reason, "No reply yet. Send a follow-up DM.");
  assert.equal(isDue(dueToday, TODAY), true);
});

test("dm_sent: after two DMs, wait four days and then go dormant", () => {
  const lastDay = stateOf([["dm_sent", 8], ["dm_sent", 4]]);
  assert.equal(lastDay.stage, "dm_sent");
  assert.equal(lastDay.next, "wait");
  assert.equal(lastDay.due, TODAY);
  assert.equal(lastDay.dmsSent, 2);
  assert.equal(lastDay.reason, "Waiting for a reply until 1 Dec.");
  assert.equal(isDue(lastDay, TODAY), false);

  const dayAfter = stateOf([["dm_sent", 9], ["dm_sent", 5]]);
  assert.equal(dayAfter.stage, "dormant");
  assert.equal(dayAfter.next, "none");
  assert.equal(dayAfter.reason, "No reply to your follow-up DM.");
});

test("in_dms: chat until the topic comes up, then ask", () => {
  const chatting = stateOf([["dm_sent", 9], ["dm_sent", 5], ["they_dmed", 4]]);
  assert.equal(chatting.stage, "in_dms");
  assert.equal(chatting.next, "chat");
  assert.equal(chatting.due, null);
  assert.equal(chatting.theyDmed, true);
  assert.equal(chatting.topicTouched, false);
  assert.equal(isDue(chatting, TODAY), false);

  const ready = stateOf([["dm_sent", 9], ["they_dmed", 4], ["topic_touched", 2]]);
  assert.equal(ready.stage, "in_dms");
  assert.equal(ready.next, "ask");
  assert.equal(ready.due, TODAY);
  assert.equal(ready.topicTouched, true);
  assert.equal(ready.reason, "You talked about your topic. Make the ask.");
  assert.equal(isDue(ready, TODAY), true);
});

test("topic_touched without a DM from them does not unlock the ask", () => {
  const state = stateOf([["dm_sent", 1], ["topic_touched", 0]]);
  assert.equal(state.stage, "dm_sent");
  assert.equal(state.next, "dm2");
});

test("asked: wait fourteen days and then go dormant", () => {
  const lastDay = stateOf([["they_dmed", 20], ["topic_touched", 16], ["ask_sent", 14]]);
  assert.equal(lastDay.stage, "asked");
  assert.equal(lastDay.next, "wait");
  assert.equal(lastDay.due, TODAY);
  assert.equal(lastDay.reason, "Waiting for their answer until 1 Dec.");
  assert.equal(isDue(lastDay, TODAY), false);

  const justAsked = stateOf([["they_dmed", 3], ["ask_sent", 0]]);
  assert.equal(justAsked.due, "2026-12-15");
  assert.equal(justAsked.reason, "Waiting for their answer until 15 Dec.");

  const dayAfter = stateOf([["they_dmed", 20], ["ask_sent", 15]]);
  assert.equal(dayAfter.stage, "dormant");
  assert.equal(dayAfter.next, "none");
  assert.equal(dayAfter.due, null);
  assert.equal(dayAfter.reason, "No answer to your ask after 14 days.");
});

test("won beats an open ask, however old", () => {
  const state = stateOf([["ask_sent", 30], ["won", 1]]);
  assert.equal(state.stage, "won");
  assert.equal(state.next, "none");
  assert.equal(state.due, null);
  assert.equal(isDue(state, TODAY), false);
});

test("revive: only what happened after it counts", () => {
  const dormant: [EventKind, number][] = [["added", 30], ["i_replied", 20], ["i_replied", 16], ["i_replied", 12]];
  assert.equal(stateOf(dormant).stage, "dormant");

  const revived = stateOf([...dormant, ["revived", 0]], true);
  assert.equal(revived.stage, "new");
  assert.equal(revived.next, "reply");
  assert.equal(revived.due, TODAY);
  assert.equal(revived.publicTouches, 0);
  assert.equal(revived.lastActivityAt, noon(TODAY));

  const again = stateOf([...dormant, ["revived", 5], ["i_replied", 1]]);
  assert.equal(again.stage, "engaging");
  assert.equal(again.publicTouches, 1);
  assert.equal(again.due, "2026-12-03");
});

test("revive also clears an old win or ask", () => {
  const state = stateOf([["ask_sent", 40], ["won", 30], ["revived", 1]]);
  assert.equal(state.stage, "new");
});

test("opted out always wins, even over a win or a later revive", () => {
  for (const steps of [
    [["i_replied", 9], ["opted_out", 8]],
    [["won", 9], ["opted_out", 8]],
    [["opted_out", 8], ["revived", 2], ["they_replied", 1]],
  ] as [EventKind, number][][]) {
    const state = stateOf(steps, true);
    assert.equal(state.stage, "opted_out");
    assert.equal(state.next, "none");
    assert.equal(state.due, null);
    assert.equal(isDue(state, TODAY), false);
  }
});

test("later steps outrank earlier ones", () => {
  assert.equal(stateOf([["i_replied", 5], ["they_replied", 4], ["i_replied", 3]]).stage, "talking");
  assert.equal(stateOf([["they_replied", 4], ["dm_sent", 3]]).stage, "dm_sent");
  assert.equal(stateOf([["dm_sent", 3], ["they_dmed", 2]]).stage, "in_dms");
  assert.equal(stateOf([["they_dmed", 2], ["topic_touched", 2], ["ask_sent", 1]]).stage, "asked");
});

test("lastActivityAt is the newest event, whatever order they arrive in", () => {
  const events = history(["they_replied", 1], ["added", 9], ["i_replied", 4]);
  assert.equal(deriveState(events, false, TODAY).lastActivityAt, noon(addDays(TODAY, -1)));
});

test("isDue: only steps the user can act on, and only once the day has come", () => {
  const base = stateOf([["added", 0]]);
  assert.equal(isDue({ ...base, next: "dm2", due: addDays(TODAY, -3) }, TODAY), true);
  assert.equal(isDue({ ...base, next: "dm1", due: addDays(TODAY, 1) }, TODAY), false);
  assert.equal(isDue({ ...base, next: "wait", due: TODAY }, TODAY), false);
  assert.equal(isDue({ ...base, next: "chat", due: null }, TODAY), false);
  assert.equal(isDue({ ...base, next: "none", due: null }, TODAY), false);
});
