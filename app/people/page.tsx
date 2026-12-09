import { Workspace } from "@/components/people-workspace/workspace";
import { readWorkspace } from "@/lib/people-workspace/store";
import { PeopleV2 } from "@/components/people-v2";
import { pullAccFeed } from "@/lib/feed-issues";
import { getDb } from "@/lib/db";
import { syncedClock } from "@/lib/feed-poll";
import { istDate } from "@/lib/ist";
import { lastBatchClock, openDailyBatch, readComments, readPool, visibleComments } from "@/lib/network5";
import { advanceWaiting, peopleBoard, syncPicks } from "@/lib/people-flow";
import { optionsFor, readSuggestions } from "@/lib/suggested-replies";
import { getSetting, setSetting } from "@/lib/sql";
import { recordSyncedDiscoverReplies } from "@/lib/people-workspace/discover-replies";
import { ingestMorningReplies, readVbSync } from "@/lib/vb-sync";
import { signalCounts } from "@/lib/taste";
import { cadenceArchived, discoveryHeld } from "@/lib/discovery";
import { ingestChats, listChats } from "@/lib/x-chat";

export const metadata = { title: "People" };
export const dynamic = "force-dynamic";

export default async function PeoplePage({ searchParams }: { searchParams: Promise<Record<string,string|string[]|undefined>> }) {
  const params = await searchParams;
  if(process.env.ACC_UNIFIED_SHELL==="1") {
    const live = getDb();
    const synced = readVbSync();
    if (synced) recordSyncedDiscoverReplies(live, synced);
    return readWorkspace(db=>Workspace({db,query:params}));
  }
  const queue = typeof params.queue === "string" ? params.queue : "new_today";
  const db = getDb();
  const batch = await openDailyBatch(db, process.env, fetch);
  const pulled = await pullAccFeed({ env: process.env, fetchImpl: fetch });
  if (pulled.applied.length) setSetting(db, "feed_awaiting", "0");
  const today = istDate();
  advanceWaiting(db, today);
  const file = readSuggestions();
  const map: Record<string, string[]> = {};
  for (const [id, row] of Object.entries(file.by_post_id || {})) map[id] = optionsFor(id, file, row.options || []);
  const morningReplies = readVbSync();
  ingestMorningReplies(db, today, morningReplies);
  if (morningReplies) recordSyncedDiscoverReplies(db, morningReplies);
  const pool = readPool();
  const picked = syncPicks(db, pool?.date === today ? pool.pool : [], today, map, pool?.date === today ? pool.generated_at || "" : "", pool?.discovery_mode);
  ingestChats(db);
  const conversationChats = listChats(db, "in_conversation");
  const dormantChats = listChats(db, "dormant");
  const commentItems = visibleComments(db, readComments()).map((item) => ({ ...item, suggestions: map[item.id] || [] }));
  const board = peopleBoard(db, map, { inConversationChats: conversationChats.length, dormantChats: dormantChats.length, comments: commentItems.length });
  const tab = (queue in board.flow ? queue : "new_today") as keyof typeof board.flow;
  const cards = queue === "comments" ? [] : board.flow[tab];
  return (
    <PeopleV2
      key={queue}
      queue={queue}
      syncedAt={syncedClock(getSetting(db, "sync_pulled_at"))}
      counts={board.counts}
      note={queue === "new_today" ? [picked.note, batch.note].filter(Boolean).join(" ") : ""}
      feedError={pulled.error}
      awaiting={getSetting(db, "feed_awaiting") === "1"}
      lastBatch={lastBatchClock(db)}
      xSync={getSetting(db, "vb_sync_at")}
      cards={cards}
      chats={queue === "in_conversation" ? conversationChats : queue === "dormant" ? dormantChats : []}
      comments={queue === "comments" ? commentItems : []}
      learning={signalCounts(db)}
      discoveryHeld={discoveryHeld(db)}
      showCadence={!cadenceArchived(db)}
    />
  );
}
