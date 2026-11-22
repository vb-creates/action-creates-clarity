import { PeopleV2 } from "@/components/people-v2";
import { getDb } from "@/lib/db";
import { syncedClock } from "@/lib/feed-poll";
import { istDate } from "@/lib/ist";
import { lastBatchClock, openDailyBatch, readComments, readPool, visibleComments } from "@/lib/network5";
import { advanceWaiting, countsOf, listFlow, syncPicks, type FlowQueue } from "@/lib/people-flow";
import { optionsFor, readSuggestions } from "@/lib/suggested-replies";
import { getSetting } from "@/lib/sql";
import { applyVbSync, readVbSync } from "@/lib/vb-sync";
import { ingestChats, listChats } from "@/lib/x-chat";

export const metadata = { title: "People" };

const FLOW: Record<string, FlowQueue> = {
  new_today: "to_reply",
  waiting: "waiting",
  keep: "keep",
  dm_review: "dm_review",
  in_conversation: "in_conversation" as FlowQueue,
  dormant: "dormant",
};

export default async function PeoplePage({ searchParams }: { searchParams: Promise<{ queue?: string }> }) {
  const params = await searchParams;
  const queue = params.queue || "new_today";
  const db = getDb();
  const batch = await openDailyBatch(db, process.env, fetch);
  const today = istDate();
  advanceWaiting(db, today);
  const file = readSuggestions();
  const map: Record<string, string[]> = {};
  for (const [id, row] of Object.entries(file.by_post_id || {})) map[id] = optionsFor(id, file, row.options || []);
  const vbSync = readVbSync();
  if (vbSync) applyVbSync(db, vbSync);
  const pool = readPool();
  const picked = syncPicks(db, pool?.date === today ? pool.pool : [], today, map);
  ingestChats(db);
  const flow = FLOW[queue] || "to_reply";
  const cards = flow === "in_conversation" || flow === "dormant" ? [] : listFlow(db, flow, map);
  const flowCounts = countsOf(db);
  const counts = {
    new_today: flowCounts.to_reply,
    waiting: flowCounts.waiting,
    keep: flowCounts.keep,
    dm_review: flowCounts.dm_review,
    in_conversation: listChats(db, "in_conversation").length,
    dormant: listChats(db, "dormant").length + flowCounts.dormant,
    comments: visibleComments(db, readComments()).length,
  };
  return (
    <PeopleV2
      queue={queue}
      syncedAt={syncedClock(getSetting(db, "sync_pulled_at"))}
      counts={counts}
      note={queue === "new_today" ? [picked.note, batch.note].filter(Boolean).join(" ") : ""}
      lastBatch={lastBatchClock(db)}
      xSync={getSetting(db, "vb_sync_at")}
      cards={cards}
      chats={queue === "in_conversation" || queue === "dormant" ? listChats(db, queue) : []}
      comments={queue === "comments" ? visibleComments(db, readComments()) : []}
    />
  );
}
