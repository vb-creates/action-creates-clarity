import { getDb } from "@/lib/db";
import { countsOf, listFlow, markReplied } from "@/lib/people-flow";
import { optionsFor, readSuggestions } from "@/lib/suggested-replies";

export async function POST(request: Request) {
  const body = await request.json() as { personId?: number; text?: string };
  const db = getDb();
  const result = markReplied(db, Number(body.personId || 0), body.text || "");
  const file = readSuggestions();
  const map: Record<string, string[]> = {};
  for (const [id, row] of Object.entries(file.by_post_id || {})) map[id] = optionsFor(id, file);
  return Response.json({
    toast: result.toast,
    counts: { ...countsOf(db), comments: 0 },
    cards: listFlow(db, "to_reply", map),
    counts: { new_today: countsOf(db).to_reply, waiting: countsOf(db).waiting },
  });
}
