import { PeopleScreen } from "@/components/people-screen";
import { TapSync } from "@/components/people-taps";
import { Flash } from "@/components/flash";
import { DM_QUEUES, type DmQueue } from "@/lib/cadence";
import { cadenceDeck } from "@/lib/dm-cadence";
import { getDb } from "@/lib/db";
import { syncedClock } from "@/lib/feed-poll";
import { istDate } from "@/lib/ist";
import { leadFor, queueDeck } from "@/lib/networking";
import { linkHost, QUEUE_KEYS, type QueueKey } from "@/lib/queues";
import { getSetting } from "@/lib/sql";

export const metadata = { title: "People" };

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; queue?: string; at?: string; post?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  const host = linkHost(getSetting(db, "link_host"));
  const cadenceKey = (DM_QUEUES as readonly string[]).includes(params.queue || "") ? params.queue as DmQueue : "";
  const requested = (QUEUE_KEYS as readonly string[]).includes(params.queue || "") ? params.queue as QueueKey : "";
  const first = queueDeck(db, requested || "new_today", host);
  const queue = requested || (cadenceKey ? "" : QUEUE_KEYS.find((item) => first.counts[item] > 0) || "new_today");
  const deck = queue && queue === (requested || "new_today") ? first : queue ? queueDeck(db, queue, host) : first;
  const cadence = cadenceDeck(db, cadenceKey || "dm_day1_due", host, istDate());
  const total = cadenceKey ? cadence.cards.length : deck.cards.length;
  const rawIndex = Number(params.at);
  const index = total ? Math.min(Math.max(Number.isFinite(rawIndex) ? rawIndex : 0, 0), total - 1) : 0;
  const groups = cadenceKey ? 0 : deck.cards[index]?.groups.length || 0;
  const rawPost = Number(params.post);
  const postIndex = groups ? Math.min(Math.max(Number.isFinite(rawPost) ? rawPost : 0, 0), groups - 1) : 0;
  const pulled = getSetting(db, "sync_pulled_at");
  return (
    <>
      <Flash error={params.error} ok={params.saved === "cadence" ? "Marked done. You sent it yourself." : undefined} />
      <TapSync />
      <PeopleScreen
        queue={cadenceKey || queue}
        cadence={Boolean(cadenceKey)}
        host={host}
        index={index}
        postIndex={postIndex}
        counts={deck.counts}
        cadenceCounts={cadence.counts}
        toReplyIds={deck.ids.new_today}
        syncedAt={syncedClock(pulled)}
        syncedMs={Date.parse(pulled) || Date.now()}
        items={deck.cards.map((card) => ({ card, leads: card.groups.map((_, groupIndex) => leadFor(card, groupIndex, host)) }))}
        cards={cadence.cards}
      />
    </>
  );
}
