import { getDb } from "@/lib/db";
import { listFlow, markReplied, skipCard } from "@/lib/people-flow";
import { optionsFor, readSuggestions } from "@/lib/suggested-replies";

export async function POST(request: Request) {
  const body = await request.json() as { personId?: number; text?: string; skip?: boolean };
  const db = getDb();
  const personId = Number(body.personId || 0);
  const result = body.skip ? { ...skipCard(db, personId), toast: "" } : markReplied(db, personId, body.text || "");
  const file = readSuggestions();
  const map: Record<string, string[]> = {};
  for (const [id, row] of Object.entries(file.by_post_id || {})) map[id] = optionsFor(id, file, row.options || []);
  const counts = { to_reply: listFlow(db, "to_reply", map).length, waiting: listFlow(db, "waiting", map).length };
  return Response.json({
    toast: result.toast,
    cards: listFlow(db, "to_reply", map),
    counts: { new_today: counts.to_reply, waiting: counts.waiting },
  });
}
