import { getDb } from "@/lib/db";
import { applyUndo } from "@/lib/person-tap";

export async function POST(request: Request) {
  let fields: Record<string, string> = {};
  try {
    const body = await request.json() as { eventId?: string; undoEventId?: string; personId?: number };
    fields = { eventId: body.eventId || "", undoEventId: body.undoEventId || "", personId: String(body.personId || "") };
  } catch {
    return Response.json({ ok: false, error: "Could not read that undo." }, { status: 400 });
  }
  const result = applyUndo(getDb(), fields);
  return Response.json(result, { status: result.ok ? 200 : 500 });
}
