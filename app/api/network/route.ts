import { getDb } from "@/lib/db";
import { actOnFive, markCommentDone, readComments } from "@/lib/network5";

export async function POST(request: Request) {
  const body = await request.json() as { username?: string; action?: string; commentId?: string };
  const db = getDb();
  if (body.action === "n5_engaged" || body.action === "n5_skip" || body.action === "n5_not_fit") {
    actOnFive(db, { username: body.username || "", action: body.action });
    return Response.json({ ok: true });
  }
  if (body.action === "comment_done" && body.commentId) {
    const comment = readComments().find((item) => item.id === body.commentId);
    if (comment) markCommentDone(db, comment);
    return Response.json({ ok: true });
  }
  return Response.json({ ok: false }, { status: 400 });
}
