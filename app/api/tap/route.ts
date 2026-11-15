import { getDb } from "@/lib/db";
import { applyPersonTap } from "@/lib/person-tap";
import { revalidatePath } from "next/cache";

export async function POST(request: Request) {
  let fields: Record<string, string> = {};
  try {
    const body = await request.json() as { fields?: Record<string, string>; eventId?: string; personId?: number; action?: string };
    fields = { ...(body.fields || {}), eventId: body.eventId || body.fields?.eventId || "", personId: String(body.personId || body.fields?.personId || ""), intent: body.action || body.fields?.intent || "" };
  } catch {
    return Response.json({ ok: false, error: "Could not read that tap." }, { status: 400 });
  }
  const result = applyPersonTap(getDb(), fields);
  if (result.ok) {
    revalidatePath("/people");
    revalidatePath(`/people/${fields.personId}`);
  }
  return Response.json(result, { status: result.ok ? 200 : 500 });
}
