import Link from "next/link";
import { CadenceBrowser, ReplyBrowser } from "@/components/people-browser";
import { TapSync } from "@/components/people-taps";
import { Flash } from "@/components/flash";
import { DM_QUEUES, type DmQueue } from "@/lib/cadence";
import { cadenceDeck } from "@/lib/dm-cadence";
import { getDb } from "@/lib/db";
import { istDate } from "@/lib/ist";
import { leadFor, queueDeck } from "@/lib/networking";
import { linkHost, QUEUE_KEYS, type QueueKey } from "@/lib/queues";
import { getSetting } from "@/lib/sql";

export const metadata = { title: "People" };

const labels: Record<QueueKey, string> = {
  new_today: "To reply",
  waiting: "Waiting",
  my_comments: "My comments",
  followup_due: "Follow-ups due",
};

const cadenceLabels: Record<DmQueue, string> = {
  dm_day1_due: "DM Day 1 due",
  day4_due: "Day 4 follow-up due",
  in_conversation: "In conversation",
  dormant: "Dormant",
};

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
  return (
    <>
      <header className="engage-head">
        <div>
          <h1>People</h1>
          <p className="lede">One person at a time. The link opens in the browser. Press I replied after you reply.</p>
        </div>
        <Link className="btn" href="/people/all">All people</Link>
      </header>
      <Flash error={params.error} ok={params.saved === "cadence" ? "Marked done. You sent it yourself." : undefined} />
      <TapSync />
      <nav className="filters" aria-label="Queues">
        {QUEUE_KEYS.map((item) => (
          <Link key={item} href={`/people?queue=${item}`} aria-current={item === queue ? "page" : undefined}>
            {labels[item]} {deck.counts[item]}
          </Link>
        ))}
      </nav>
      <nav className="filters" aria-label="Cadence">
        {DM_QUEUES.map((item) => (
          <Link key={item} href={`/people?queue=${item}`} aria-current={item === cadenceKey ? "page" : undefined}>
            {cadenceLabels[item]} {cadence.counts[item]}
          </Link>
        ))}
      </nav>
      {cadenceKey ? (
        <CadenceBrowser cards={cadence.cards} initialIndex={index} queue={cadenceKey} host={host} />
      ) : (
        <ReplyBrowser
          items={deck.cards.map((card) => ({ card, leads: card.groups.map((_, groupIndex) => leadFor(card, groupIndex, host)) }))}
          initialIndex={index}
          initialPost={postIndex}
          queue={queue}
          host={host}
        />
      )}
    </>
  );
}
