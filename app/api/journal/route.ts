import { getDb } from "@/lib/db";
import { listJournal } from "@/lib/content";
import { JournalConflict, persistJournal, validChange } from "@/lib/journal-store";

export const dynamic = "force-dynamic";
export function GET() {
  return Response.json(listJournal(getDb()), { headers: { "Cache-Control": "no-store" } });
}
export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response(null, { status: 415 });
  const input: unknown = await request.json().catch(() => null);
  if (!validChange(input)) return new Response(null, { status: 400 });
  try {
    return Response.json({ id: persistJournal(getDb(), input) });
  } catch (error) {
    return new Response(null, { status: error instanceof JournalConflict ? 409 : 500 });
  }
}
