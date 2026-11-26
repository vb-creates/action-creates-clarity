import { getDb } from "@/lib/db";
import { builtFrom, cachedSample, pendingSample, readSampleLive } from "@/lib/write-sample";
import { get, str } from "@/lib/sql";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const expected = new URL(request.url).searchParams.get("id");
  const db = getDb();
  const live = !expected || pendingSample(db)?.requestId === expected ? await readSampleLive(db, process.env, fetch) : null;
  if (expected && (!live || live.phase === "idle")) {
    const row = get(db,"SELECT cache_key FROM content_samples WHERE request_id=?",[expected]);
    const hit = row && cachedSample(db,str(row.cache_key));
    if (hit?.requestId === expected) return Response.json({phase:"ready",v3:!!get(db,"SELECT 1 FROM study_write_v3 WHERE request_id=?",[expected]),sample:hit.sample,sources:builtFrom(hit.sources)});
    const note = str(get(db,"SELECT note FROM study_writes WHERE request_id=?", [expected])?.note);
    return Response.json(note ? {phase:"failed",note} : { phase: "idle" });
  }
  return Response.json(live);
}
