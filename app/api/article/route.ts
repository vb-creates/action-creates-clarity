import { getDb } from "@/lib/db";
import { articleView, saveArticleAnswer, saveArticleNotes, saveSupportEdits, saveWorkingDraft, setArticleInstructions, skipArticleQuestion } from "@/lib/article-store";

export const dynamic = "force-dynamic";

export function GET(request: Request) {
  const id = Number(new URL(request.url).searchParams.get("id") || 0);
  const view = articleView(getDb(), id);
  if (!view) return new Response(null, { status: 404 });
  return Response.json(view, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!request.headers.get("content-type")?.startsWith("application/json")) return new Response(null, { status: 415 });
  const body = await request.json().catch(() => null) as { op?: string; projectId?: number; text?: string; base?: string; questionId?: number; fromVersionId?: number; caption?: string; posts?: { angle: string; text: string }[]; cues?: string } | null;
  if (!body || !Number.isSafeInteger(body.projectId)) return new Response(null, { status: 400 });
  const db = getDb();
  const text = typeof body.text === "string" ? body.text : "";
  const base = typeof body.base === "string" ? body.base : "";
  if (body.op === "answer") {
    const saved = saveArticleAnswer(db, body.projectId!, Number(body.questionId), text, base);
    return Response.json(saved, { status: saved.ok ? 200 : saved.conflict ? 409 : 400 });
  }
  if (body.op === "skip") {
    const ok = skipArticleQuestion(db, body.projectId!, Number(body.questionId));
    const view = articleView(db, body.projectId!);
    return Response.json({ ok, answered: view?.answered ?? 0, showBatch: view?.showBatch ?? false }, { status: ok ? 200 : 400 });
  }
  if (body.op === "notes") {
    const saved = saveArticleNotes(db, body.projectId!, text, base);
    return Response.json(saved, { status: saved.ok ? 200 : saved.conflict ? 409 : 400 });
  }
  if (body.op === "instructions") {
    setArticleInstructions(db, body.projectId!, text);
    return Response.json({ ok: true });
  }
  if (body.op === "draft") {
    const saved = saveWorkingDraft(db, body.projectId!, Number(body.fromVersionId), text, base);
    return Response.json(saved, { status: saved.ok ? 200 : saved.conflict ? 409 : 400 });
  }
  if (body.op === "support") {
    const posts = Array.isArray(body.posts) ? body.posts.filter((post) => post && typeof post.text === "string").map((post) => ({ angle: String(post.angle || ""), text: post.text })) : [];
    const ok = saveSupportEdits(db, body.projectId!, { script: text, caption: String(body.caption || ""), posts, cues: String(body.cues || "") });
    return Response.json({ ok }, { status: ok ? 200 : 400 });
  }
  return new Response(null, { status: 400 });
}
