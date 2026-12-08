// Short words for dates and next steps on the people screens.
import { addDays, daysBetween, localDay, shortDay } from "@/lib/people-workspace/dates";
import type { GoalInfo, NextKind, PersonState } from "@/lib/people-workspace/types";
/** "today", "yesterday", "3 d ago". */
export function daysAgo(iso: string, today: string): string {
    const days = daysBetween(localDay(iso), today);
    if (days <= 0)
        return "today";
    if (days === 1)
        return "yesterday";
    return `${days} d ago`;
}
/** When the next step is due, in a word or two. Late steps are flagged. */
export function dueLabel(due: string | null, today: string): {
    text: string;
    late: boolean;
} {
    if (!due)
        return { text: "", late: false };
    if (due < today)
        return { text: `${daysBetween(due, today)} d late`, late: true };
    if (due === today)
        return { text: "Today", late: false };
    if (due === addDays(today, 1))
        return { text: "Tomorrow", late: false };
    return { text: shortDay(due), late: false };
}
export function nextLabel(next: NextKind, goal: GoalInfo): string {
    switch (next) {
        case "reply":
            return "Reply";
        case "find_post":
            return "Find a post";
        case "dm1":
            return "Review DM";
        case "dm2":
            return "Follow-up DM";
        case "ask":
            return goal.askLabel;
        case "chat":
            return "Keep talking";
        case "wait":
            return "Wait";
        case "none":
            return "No scheduled action";
    }
}
/** Public replies plus DMs the user sent. */
export function touches(state: PersonState): number {
    return state.publicTouches + state.dmsSent;
}
