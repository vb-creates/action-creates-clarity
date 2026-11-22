import { getDb } from "@/lib/db";
import { readSampleLive } from "@/lib/write-sample";

export const dynamic = "force-dynamic";

export async function GET() {
  const live = await readSampleLive(getDb(), process.env, fetch);
  return Response.json(live);
}
