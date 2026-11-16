export const FEED_POLL_MINUTES = 5;

export function pollDue(lastAtMs: number, nowMs: number): boolean {
  return nowMs - lastAtMs >= FEED_POLL_MINUTES * 60 * 1000;
}

export function mergePeople<T>(input: { current: T[]; incoming: T[]; index: number; id: (item: T) => number }): { items: T[]; index: number; added: number[] } {
  const incomingById = new Map(input.incoming.map((item) => [input.id(item), item]));
  const currentIds = new Set(input.current.map((item) => input.id(item)));
  const held = input.current[input.index];
  const heldId = held ? input.id(held) : 0;
  const kept: T[] = [];
  for (const item of input.current) {
    const next = incomingById.get(input.id(item));
    if (next) kept.push(next);
    else if (held && input.id(item) === heldId) kept.push(item);
  }
  const added = input.incoming.filter((item) => !currentIds.has(input.id(item)));
  const items = [...kept, ...added];
  const index = heldId ? Math.max(items.findIndex((item) => input.id(item) === heldId), 0) : 0;
  return { items, index, added: added.map((item) => input.id(item)) };
}

export function advanceDeck<T>(items: T[], index: number): { items: T[]; index: number; count: number } {
  const kept = items.filter((_, itemIndex) => itemIndex !== index);
  const next = kept.length ? Math.min(index, kept.length - 1) : 0;
  return { items: kept, index: next, count: kept.length };
}

export function freshToReply(previous: number[], next: number[]): number {
  const seen = new Set(previous);
  return next.filter((id) => !seen.has(id)).length;
}
