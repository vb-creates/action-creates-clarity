import { getDb } from "@/lib/db";
import { DM_QUEUES, type DmQueue } from "@/lib/cadence";
import { cadenceDeck } from "@/lib/dm-cadence";
import { pollFeed, syncedClock } from "@/lib/feed-poll";
import { istDate } from "@/lib/ist";
import { leadFor, queueDeck } from "@/lib/networking";
import { QUEUE_KEYS, linkHost, type QueueKey } from "@/lib/queues";
import { getSetting } from "@/lib/sql";

export async function POST(request: Request) {
  let queue = "new_today";
  try {
    const body = await request.json() as { queue?: string };
    if (body.queue) queue = body.queue;
  } catch {
    queue = "new_today";
  }
  const db = getDb();
  const polled = await pollFeed(db);
  const host = linkHost(getSetting(db, "link_host"));
  const syncedAt = polled.syncedAt || syncedClock(getSetting(db, "sync_pulled_at"));
  if (!polled.changed) {
    return Response.json({ changed: false, error: polled.error, syncedAt });
  }
  const replyKey = (QUEUE_KEYS as readonly string[]).includes(queue) ? queue as QueueKey : "new_today";
  const cadenceKey = (DM_QUEUES as readonly string[]).includes(queue) ? queue as DmQueue : "";
  const deck = queueDeck(db, replyKey, host);
  const cadence = cadenceDeck(db, cadenceKey || "dm_day1_due", host, istDate());
  return Response.json({
    changed: true,
    error: polled.error,
    syncedAt,
    counts: deck.counts,
    toReplyIds: deck.ids.new_today,
    cadenceCounts: cadence.counts,
    items: cadenceKey ? [] : deck.cards.map((card) => ({ card, leads: card.groups.map((_, groupIndex) => leadFor(card, groupIndex, host)) })),
    cards: cadenceKey ? cadence.cards : [],
  });
}
