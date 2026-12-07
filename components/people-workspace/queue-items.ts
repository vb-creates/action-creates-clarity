// The queue as one flat, ordered list, and the small words each row shows.
import { daysBetween, localDay } from "@/lib/people-workspace/dates";
import type { NextKind, PersonView, TodayPlan } from "@/lib/people-workspace/types";
export type QueueSection = "hot" | "replies" | "dms";
export interface QueueItem {
    person: PersonView;
    section: QueueSection;
    /** Position in the flat list; carried in the URL as ?i= so selection survives an action. */
    index: number;
}
export const SECTION_TITLES: Record<QueueSection, string> = {
    hot: "Replied to you",
    replies: "Recent posts",
    dms: "Incoming DMs",
};
const NEXT_LABELS: Partial<Record<NextKind, string>> = {
    reply: "Reply",
    chat: "Open conversation",
    find_post: "Find a post",
    dm1: "Review DM",
    dm2: "Follow-up DM",
    ask: "Ask",
};
/** Hot first, then replies, then DMs. A person appears once, in the first section that has them. */
export function flattenQueue(plan: TodayPlan): QueueItem[] {
    const groups: [
        QueueSection,
        PersonView[]
    ][] = [
        ["hot", plan.hot],
        ["replies", plan.replyItems],
        ["dms", plan.dmItems],
    ];
    const seen = new Set<number>();
    const items: QueueItem[] = [];
    for (const [section, people] of groups) {
        for (const person of people) {
            if (seen.has(person.id))
                continue;
            seen.add(person.id);
            items.push({ person, section, index: items.length });
        }
    }
    return items;
}
/** The person asked for, else whoever now sits at their old place, else the first. */
export function pickSelected(items: QueueItem[], personId: number | null, index: number | null): QueueItem | null {
    const byId = personId === null ? undefined : items.find((item) => item.person.id === personId);
    if (byId)
        return byId;
    if (items.length === 0)
        return null;
    return items[Math.min(index ?? 0, items.length - 1)];
}
export function itemHref(item: QueueItem): string {
    return `/people?section=queue&p=${item.person.id}&i=${item.index}`;
}
export function nextLabel(item: QueueItem): string {
    if (item.section === "hot")
        return "Reply back";
    return NEXT_LABELS[item.person.state.next] ?? "";
}
/** "due today", "2 d late", or for people who just replied, when they did. */
export function timing(item: QueueItem, today: string): string {
    const { state } = item.person;
    const at = item.person.openTarget?.createdAt || state.lastActivityAt;
    if (at) {
        const ago = daysBetween(localDay(at), today);
        return ago <= 0 ? "today" : ago === 1 ? "yesterday" : `${ago} d ago`;
    }
    if (!state.due)
        return "In working queue";
    const late = daysBetween(state.due, today);
    return late <= 0 ? "due today" : `${late} d late`;
}
