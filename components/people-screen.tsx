"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CadenceBrowser, ReplyBrowser, type ReplyItem } from "@/components/people-browser";
import type { CadenceCard } from "@/lib/dm-cadence";
import { FEED_POLL_MINUTES, freshToReply, pollDue } from "@/lib/feed-merge";
import type { LinkHost } from "@/lib/queues";

const labels = {
  new_today: "To reply",
  waiting: "Waiting",
  my_comments: "My comments",
  followup_due: "Follow-ups due",
};

const cadenceLabels = {
  dm_day1_due: "DM Day 1 due",
  day4_due: "Day 4 follow-up due",
  sell_due: "Newsletter invite due",
  in_conversation: "In conversation",
  dormant: "Dormant",
  invited: "Invited",
};

type Counts = Record<keyof typeof labels, number>;
type CadenceCounts = Record<keyof typeof cadenceLabels, number>;

export function PeopleScreen({
  queue,
  cadence,
  host,
  index,
  postIndex,
  counts: initialCounts,
  cadenceCounts: initialCadence,
  toReplyIds,
  syncedAt,
  syncedMs,
  items,
  cards,
}: {
  queue: string;
  cadence: boolean;
  host: LinkHost;
  index: number;
  postIndex: number;
  counts: Counts;
  cadenceCounts: CadenceCounts;
  toReplyIds: number[];
  syncedAt: string;
  syncedMs: number;
  items: ReplyItem[];
  cards: CadenceCard[];
}) {
  const [counts, setCounts] = useState(initialCounts);
  const [cadenceCounts, setCadenceCounts] = useState(initialCadence);
  const [clock, setClock] = useState(syncedAt);
  const [failed, setFailed] = useState(false);
  const [fresh, setFresh] = useState(0);
  const [deckCount, setDeckCount] = useState(cadence ? cards.length : items.length);
  const [patch, setPatch] = useState<{ token: number; items: ReplyItem[]; cards: CadenceCard[] } | null>(null);
  const known = useRef(toReplyIds);
  const lastPull = useRef(syncedMs || Date.now());
  const token = useRef(0);

  useEffect(() => {
    let stopped = false;
    async function pull() {
      lastPull.current = Date.now();
      try {
        const response = await fetch("/api/feed/poll", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ queue }),
        });
        const body = await response.json() as {
          changed?: boolean;
          error?: string;
          syncedAt?: string;
          counts?: Counts;
          cadenceCounts?: CadenceCounts;
          toReplyIds?: number[];
          items?: ReplyItem[];
          cards?: CadenceCard[];
        };
        if (stopped) return;
        if (body.syncedAt) setClock(body.syncedAt);
        setFailed(Boolean(body.error));
        if (!body.changed) return;
        if (body.counts) setCounts(body.counts);
        if (body.cadenceCounts) setCadenceCounts(body.cadenceCounts);
        const ids = body.toReplyIds || [];
        setFresh(freshToReply(known.current, ids));
        known.current = ids;
        token.current += 1;
        setPatch({ token: token.current, items: body.items || [], cards: body.cards || [] });
      } catch {
        if (!stopped) setFailed(true);
      }
    }
    function due() {
      if (pollDue(lastPull.current, Date.now())) void pull();
    }
    if (pollDue(lastPull.current, Date.now())) void pull();
    const timer = window.setInterval(() => void pull(), FEED_POLL_MINUTES * 60 * 1000);
    window.addEventListener("focus", due);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", due);
    };
  }, [queue]);

  return (
    <>
      <header className="engage-head">
        <div>
          <h1>People</h1>
          <p className="lede">One person at a time. The link opens in the browser. Press I replied after you reply.</p>
          <p className="hint">{clock ? `Last synced ${clock} IST` : "Last synced"}{failed ? ". Sync failed, retrying" : ""}</p>
        </div>
        <a className="btn" href="/people/all">All people</a>
      </header>
      <nav className="filters" aria-label="Queues">
        {(Object.keys(labels) as Array<keyof typeof labels>).map((item) => (
          <Link key={item} href={`/people?queue=${item}`} aria-current={item === queue ? "page" : undefined}>
            {labels[item]} {item === queue && !cadence ? deckCount : counts[item]}{item === "new_today" && fresh ? ` · ${fresh} new` : ""}
          </Link>
        ))}
      </nav>
      <nav className="filters" aria-label="Cadence">
        {(Object.keys(cadenceLabels) as Array<keyof typeof cadenceLabels>).map((item) => (
          <Link key={item} href={`/people?queue=${item}`} aria-current={item === queue ? "page" : undefined}>
            {cadenceLabels[item]} {item === queue && cadence ? deckCount : cadenceCounts[item]}
          </Link>
        ))}
      </nav>
      {cadence ? (
        <CadenceBrowser cards={cards} initialIndex={index} queue={queue} host={host} patch={patch} onCount={setDeckCount} />
      ) : (
        <ReplyBrowser items={items} initialIndex={index} initialPost={postIndex} queue={queue} host={host} patch={patch} onCount={setDeckCount} />
      )}
    </>
  );
}
