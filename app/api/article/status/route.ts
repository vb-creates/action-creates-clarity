import { getDb } from "@/lib/db";
import { refreshArticleRequest } from "@/lib/article-jobs";
import { articleStatusLabel } from "@/lib/article-status";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("request") || "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response(null, { status: 400 });
  const row = await refreshArticleRequest(getDb(), process.env, fetch, id);
  if (!row) return new Response(null, { status: 404 });
  return Response.json({
    requestId: row.requestId,
    status: row.status,
    label: articleStatusLabel(row.status, row.errorDetail),
    error: row.errorDetail,
  }, { headers: { "Cache-Control": "no-store" } });
}
