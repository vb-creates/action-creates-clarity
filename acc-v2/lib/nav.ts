// Small numbers for the rail: one pass over today's plan, one count of found posts.
import { countCandidates } from "./discover";
import { listPeople } from "./store";
import { buildToday } from "./today";

export interface NavCounts {
  queue: number;
  hot: number;
  discover: number;
  people: number;
}

export function navCounts(): NavCounts {
  const plan = buildToday();
  return {
    queue: plan.hot.length + plan.replyItems.length + plan.dmItems.length,
    hot: plan.hot.length,
    discover: countCandidates("new"),
    people: listPeople().length,
  };
}
