import Link from "next/link";
import { EngageDeck } from "@/components/engage-card";
import { Flash } from "@/components/flash";
import { getDb } from "@/lib/db";
import { queueDeck } from "@/lib/networking";
import { linkHost, QUEUE_KEYS, type QueueKey } from "@/lib/queues";
import { getSetting } from "@/lib/sql";

export const metadata = { title: "People" };

const labels: Record<QueueKey, string> = {
  new_today: "New today",
  waiting: "Waiting",
  my_comments: "My comments",
  followup_due: "Follow-ups due",
};

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; queue?: string; at?: string; post?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  const requested = (QUEUE_KEYS as readonly string[]).includes(params.queue || "") ? params.queue as QueueKey : "";
  const host = linkHost(getSetting(db, "link_host"));
  const first = queueDeck(db, requested || "new_today", host);
  const queue = requested || QUEUE_KEYS.find((item) => first.counts[item] > 0) || "new_today";
  const deck = queue === (requested || "new_today") ? first : queueDeck(db, queue, host);
  const total = deck.cards.length;
  const rawIndex = Number(params.at);
  const index = total ? Math.min(Math.max(Number.isFinite(rawIndex) ? rawIndex : 0, 0), total - 1) : 0;
  const groups = deck.cards[index]?.groups.length || 0;
  const rawPost = Number(params.post);
  const postIndex = groups ? Math.min(Math.max(Number.isFinite(rawPost) ? rawPost : 0, 0), groups - 1) : 0;
  return (
    <>
      <header className="engage-head">
        <div>
          <h1>People</h1>
          <p className="lede">One person at a time. The link opens in the browser. Mark as done when you have replied.</p>
        </div>
        <Link className="btn" href="/people/all">All people</Link>
      </header>
      <Flash error={params.error} ok={params.saved === "cadence" ? "Marked done. You sent it yourself." : undefined} />
      <nav className="filters" aria-label="Queues">
        {QUEUE_KEYS.map((item) => (
          <Link key={item} href={`/people?queue=${item}`} aria-current={item === queue ? "page" : undefined}>
            {labels[item]} {deck.counts[item]}
          </Link>
        ))}
      </nav>
      <EngageDeck card={deck.cards[index] || null} index={index} total={total} postIndex={postIndex} queue={queue} host={host} />
    </>
  );
}
