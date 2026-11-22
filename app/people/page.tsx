import { PeopleBoard } from "@/components/people-board";
import { TapSync } from "@/components/people-taps";
import { Flash } from "@/components/flash";
import { cadenceDeck } from "@/lib/dm-cadence";
import { getDb } from "@/lib/db";
import { syncedClock } from "@/lib/feed-poll";
import { listKeep } from "@/lib/keep";
import { istDate } from "@/lib/ist";
import { queueDeck } from "@/lib/networking";
import { maybeDailyWebhook, readComments, readPool, remainingFive, todaysFive, visibleComments } from "@/lib/network5";
import { linkHost } from "@/lib/queues";
import { getSetting } from "@/lib/sql";

export const metadata = { title: "People" };

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; queue?: string; saved?: string; done?: string; evidence?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  const host = linkHost(getSetting(db, "link_host"));
  const requested = params.queue || "new_today";
  const queue = requested;
  const reply = queueDeck(db, queue === "waiting" ? "waiting" : "new_today", host);
  const day = istDate();
  const day1 = cadenceDeck(db, "dm_day1_due", host, day);
  const day4 = cadenceDeck(db, "day4_due", host, day);
  const talking = cadenceDeck(db, "in_conversation", host, day);
  const dormant = cadenceDeck(db, "dormant", host, day);
  const invited = cadenceDeck(db, "invited", host, day);
  const sell = cadenceDeck(db, "sell_due", host, day);
  const cadenceCards = queue === "dm_day1_due" ? [...day1.cards, ...day4.cards] : queue === "in_conversation" ? talking.cards : queue === "dormant" ? dormant.cards : queue === "invited" ? [...invited.cards, ...sell.cards] : [];
  const keep = listKeep(db);
  let networkNote = "";
  try {
    const routine = await maybeDailyWebhook(db, process.env, fetch);
    networkNote = routine.note;
  } catch {
    networkNote = "The routine request failed. Use Check again in a minute. Nothing was posted.";
  }
  const picked = todaysFive(db, readPool());
  const network = remainingFive(db, picked.people);
  const comments = visibleComments(db, readComments(), new Date(), params.done === "1");
  const pulled = getSetting(db, "sync_pulled_at");
  const counts: Record<string, number> = {
    ...reply.counts,
    dm_day1_due: day1.counts.dm_day1_due + day4.counts.day4_due,
    in_conversation: talking.counts.in_conversation,
    dormant: dormant.counts.dormant,
    invited: invited.counts.invited + sell.counts.sell_due,
    keep: keep.length,
    network5: network.length,
    comments: comments.length,
  };
  return (
    <>
      <Flash error={params.error} ok={params.saved === "cadence" ? "Marked done. You sent it yourself." : undefined} />
      <TapSync />
      <PeopleBoard
        queue={queue}
        host={host}
        syncedAt={syncedClock(pulled)}
        counts={counts}
        cards={queue === "waiting" || queue === "new_today" ? reply.cards : []}
        cadence={cadenceCards}
        keep={keep}
        network={network}
        networkLeft={network.length}
        networkNote={picked.waiting ? networkNote || "Finding today's 5…" : networkNote}
        comments={comments}
        showDone={params.done === "1"}
        evidenceOpen={params.evidence === "1"}
      />
    </>
  );
}
