import { PeopleV2 } from "@/components/people-v2";
import { pullAccFeed } from "@/lib/feed-issues";
import { getDb } from "@/lib/db";
import { syncedClock } from "@/lib/feed-poll";
import { istDate } from "@/lib/ist";
import { lastBatchClock, openDailyBatch, readComments, readPool, visibleComments } from "@/lib/network5";
import { advanceWaiting, listFlow, syncPicks, type FlowQueue } from "@/lib/people-flow";
import { optionsFor, readSuggestions } from "@/lib/suggested-replies";
import { getSetting, setSetting } from "@/lib/sql";
import { ingestMorningReplies, readVbSync } from "@/lib/vb-sync";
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
  const pulled = await pullAccFeed({ env: process.env, fetchImpl: fetch });
  if (pulled.applied.length) setSetting(db, "feed_awaiting", "0");
  const today = istDate();
  advanceWaiting(db, today);
  const file = readSuggestions();
  const map: Record<string, string[]> = {};
  for (const [id, row] of Object.entries(file.by_post_id || {})) map[id] = optionsFor(id, file, row.options || []);
  ingestMorningReplies(db, today, readVbSync());
  const pool = readPool();
  const picked = syncPicks(db, pool?.date === today ? pool.pool : [], today, map, pool?.date === today ? pool.generated_at || "" : "");
  ingestChats(db);
  const flow = FLOW[queue] || "to_reply";
  const conversationCards = listFlow(db, "in_conversation", map);
  const dormantCards = listFlow(db, "dormant", map);
  const conversationChats = listChats(db, "in_conversation");
  const dormantChats = listChats(db, "dormant");
  const commentItems = visibleComments(db, readComments()).map((item) => ({ ...item, suggestions: map[item.id] || [] }));
  const cards = queue === "comments" ? [] : flow === "in_conversation" ? conversationCards : flow === "dormant" ? dormantCards : listFlow(db, flow, map);
  const counts = {
    new_today: listFlow(db, "to_reply", map).length,
    waiting: listFlow(db, "waiting", map).length,
    keep: listFlow(db, "keep", map).length,
    dm_review: listFlow(db, "dm_review", map).length,
    in_conversation: conversationCards.length + conversationChats.length,
    dormant: dormantCards.length + dormantChats.length,
    comments: commentItems.length,
  };
  return (
    <PeopleV2
      queue={queue}
      syncedAt={syncedClock(getSetting(db, "sync_pulled_at"))}
      counts={counts}
      note={queue === "new_today" ? [picked.note, batch.note].filter(Boolean).join(" ") : ""}
      feedError={pulled.error}
      awaiting={getSetting(db, "feed_awaiting") === "1"}
      lastBatch={lastBatchClock(db)}
      xSync={getSetting(db, "vb_sync_at")}
      cards={cards}
      chats={queue === "in_conversation" ? conversationChats : queue === "dormant" ? dormantChats : []}
      comments={queue === "comments" ? commentItems : []}
    />
  );
}
