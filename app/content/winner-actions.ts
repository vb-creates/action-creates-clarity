"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { dispatchArticle, refreshArticleRequest } from "@/lib/article-jobs";
import { getDb } from "@/lib/db";
import { shiftDay, istDate } from "@/lib/ist";
import { developPost, linkPostEducation, reachWindow, setPostNote, setRevisit, setWorthwhile } from "@/lib/personal-posts";

function stay(form: FormData, windowValue = String(form.get("window") || "")): never {
  revalidatePath("/content");
  redirect(`/content?tab=study&lens=mine&window=${reachWindow(windowValue)}`);
}

export async function markPostAction(form: FormData) {
  setWorthwhile(getDb(), String(form.get("postId") || ""), String(form.get("on") || "") !== "0");
  stay(form);
}

export async function revisitPostAction(form: FormData) {
  const days = Number(form.get("days") || 0);
  const custom = String(form.get("day") || "");
  const day = form.get("clear") ? "" : days > 0 ? shiftDay(istDate(), days) : custom;
  setRevisit(getDb(), String(form.get("postId") || ""), day);
  stay(form);
}

export async function linkPostProjectAction(form: FormData) {
  linkPostEducation(getDb(), String(form.get("postId") || ""), Number(form.get("educationId") || 0));
  stay(form);
}

export async function developPostAction(form: FormData) {
  const id = developPost(getDb(), String(form.get("postId") || ""));
  revalidatePath("/content");
  if (!id) stay(form);
  redirect(`/content?tab=journal&article=${id}`);
}

export async function rewritePostAction(form: FormData) {
  const db = getDb();
  const postId = String(form.get("postId") || "");
  const result = await dispatchArticle(db, process.env, fetch, { projectId: 0, purpose: "post_rewrite", postId });
  if (!result.ok) setPostNote(db, postId, result.message);
  stay(form);
}

export async function checkRewriteAction(form: FormData) {
  const requestId = String(form.get("requestId") || "");
  if (/^[0-9a-f-]{36}$/i.test(requestId)) await refreshArticleRequest(getDb(), process.env, fetch, requestId);
  stay(form);
}
