import { getDb } from "@/lib/db";
import { pullAccFeed } from "@/lib/feed-issues";
import { ingestPeopleConversations, PEOPLE_RESULT_ISSUES, settleDiscoveryDelivery } from "@/lib/people-workspace/sync";

const checkInterval = 60_000;

export async function POST() {
  if (process.env.ACC_UNIFIED_SHELL !== "1") return new Response(null, {status:404});
  const db = getDb();
  const now = new Date();
  const check = db.prepare("INSERT INTO settings(key,value) VALUES('people_result_check_at',?) " +
    "ON CONFLICT(key) DO UPDATE SET value=excluded.value WHERE settings.value<=?").run(
      now.toISOString(), new Date(now.getTime()-checkInterval).toISOString());
  if (!check.changes) return Response.json({checked:false});
  const send: typeof fetch = (input, init) => fetch(input,{...init,signal:AbortSignal.timeout(10000)});
  const result = await pullAccFeed({db, env:process.env, onlyIssues:PEOPLE_RESULT_ISSUES, fetchImpl:send});
  const checkedAt = new Date();
  ingestPeopleConversations(db, {now: checkedAt});
  settleDiscoveryDelivery(db, result.applied, {now: checkedAt});
  return Response.json({checked:true,error:result.error || undefined});
}
