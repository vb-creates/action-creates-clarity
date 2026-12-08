"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { refreshArticleRequest } from "@/lib/article-jobs";
import { getDb } from "@/lib/db";
import { shiftDay, istDate } from "@/lib/ist";
import { developPost, linkPostEducation, reachWindow, setPostNote, setRevisit, setWorthwhile } from "@/lib/personal-posts";
import { openWinnerVariation } from "@/lib/study-writer";
import { saveWinnerVisualReview } from "@/lib/winner-visual";

function stay(form: FormData, windowValue = String(form.get("window") || "")): never {
  revalidatePath("/content");
  const params=new URLSearchParams({tab:"study",lens:"mine",window:String(reachWindow(windowValue))});
  const query=String(form.get("q") || "").trim().slice(0,160);
  const post=String(form.get("postId") || "");
  if (query) params.set("q",query);
  if (/^\d+$/u.test(post)) params.set("post",post);
  redirect("/content?"+params+(params.has("post") ? "#winner-post" : ""));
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
  const result = openWinnerVariation(db, process.env, postId, String(form.get("opportunity") || ""));
  if (result.id) redirect(`/content?tab=write&outline=${result.id}#write-editor`);
  if (result.message) setPostNote(db, postId, result.message);
  stay(form);
}

export async function saveWinnerVisualAction(form: FormData) {
  const db = getDb(), postId = String(form.get("postId") || "");
  try {
    saveWinnerVisualReview(db, postId, String(form.get("format") || ""), String(form.get("notes") || ""));
    setPostNote(db, postId, "Visual observations saved.");
  } catch (error) {
    if (/^\d+$/u.test(postId)) setPostNote(db, postId, error instanceof Error ? error.message : "Could not save visual observations.");
  }
  stay(form);
}

export async function checkRewriteAction(form: FormData) {
  const requestId = String(form.get("requestId") || "");
  if (/^[0-9a-f-]{36}$/i.test(requestId)) await refreshArticleRequest(getDb(), process.env, fetch, requestId);
  stay(form);
}
