"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  addIdea,
  saveCompass,
  saveDraft,
  saveJournal,
  saveLibraryPattern,
  draftOf,
  recordSent,
  saveOutline,
  saveProfileChecks,
  saveWeekly,
  sendOutlineToWrite,
  usePattern,
  removeSavedPost,
} from "@/lib/content";
import { getDb } from "@/lib/db";
import { istDate } from "@/lib/ist";
import { requestMyPosts, requestOutliers, requestTrending } from "@/lib/network5";

function back(tab: string) {
  revalidatePath("/content");
  redirect(tab === "home" ? "/content" : `/content?tab=${tab}`);
}

export async function compassAction(form: FormData) {
  saveCompass(getDb(), {
    reach: String(form.get("reach") || ""),
    struggle: String(form.get("struggle") || ""),
    bring: String(form.get("bring") || ""),
    newsletter: String(form.get("newsletter") || ""),
    mine: String(form.get("mine") || ""),
    proof: String(form.get("proof") || ""),
    page: String(form.get("page") || ""),
    profile: String(form.get("profile") || ""),
  });
  back("home");
}

export async function journalAction(form: FormData) {
  const db = getDb();
  const id = Number(form.get("id") || 0);
  const body = String(form.get("body") || "");
  const saved = saveJournal(db, body, id || undefined);
  if (String(form.get("intent") || "") === "pull") {
    addIdea(db, String(form.get("selected") || ""), "journal", `journal ${istDate()}`);
  }
  if (String(form.get("intent") || "") === "new") {
    saveJournal(db, "");
  }
  revalidatePath("/content");
  redirect(`/content?tab=journal&entry=${saved}`);
}

export async function ideaAction(form: FormData) {
  addIdea(getDb(), String(form.get("text") || ""), "you", "you");
  back("journal");
}

export async function syncPostsAction() {
  await requestMyPosts(getDb(), process.env, fetch);
  back("study");
}

export async function outliersAction() {
  await requestOutliers(getDb(), process.env, fetch);
  back("study");
}

export async function trendingAction() {
  await requestTrending(getDb(), process.env, fetch);
  back("study");
}

export async function patternAction(form: FormData) {
  const db = getDb();
  const link = String(form.get("link") || "");
  if (link) saveLibraryPattern(db, link);
  else usePattern(db, String(form.get("postId") || ""));
  back(String(form.get("next") || "") === "stay" ? "study" : "write");
}

export async function removePostAction(form: FormData) {
  removeSavedPost(getDb(), String(form.get("postId") || ""));
  back("study");
}

export async function draftAction(form: FormData) {
  const checks = [0, 1, 2, 3, 4, 5].map((index) => form.get(`check${index}`) === "on");
  saveDraft(getDb(), {
    reader: String(form.get("reader") || ""),
    thought: String(form.get("thought") || ""),
    source: String(form.get("source") || ""),
    pattern: String(form.get("pattern") || ""),
    opening: String(form.get("opening") || ""),
    draft: String(form.get("draft") || ""),
    learn: String(form.get("learn") || ""),
    cta: String(form.get("cta") || "none"),
  }, checks);
  back("write");
}

export async function markSentAction(text: string) {
  const db = getDb();
  const body = text.trim();
  if (!body) return;
  const current = draftOf(db);
  saveDraft(db, {
    reader: current.reader,
    thought: current.thought,
    source: current.source,
    pattern: current.pattern,
    opening: current.opening,
    draft: body,
    learn: current.learn,
    cta: current.cta || "none",
  }, current.checks);
  recordSent(db, body);
  revalidatePath("/content");
}

export async function discardDraftAction() {
  saveDraft(getDb(), { reader: "", thought: "", source: "", pattern: "", opening: "", draft: "", learn: "", cta: "none" }, []);
  back("write");
}

export async function profileAction(form: FormData) {
  const checks = [0, 1, 2, 3, 4, 5].map((index) => form.get(`check${index}`) === "on");
  saveProfileChecks(getDb(), checks);
  back("home");
}

export async function weeklyAction(form: FormData) {
  saveWeekly(getDb(), istDate(), {
    attention: String(form.get("attention") || ""),
    conversations: String(form.get("conversations") || ""),
    wrong: String(form.get("wrong") || ""),
    surprised: String(form.get("surprised") || ""),
    testNext: String(form.get("testNext") || ""),
    evidence: String(form.get("evidence") || ""),
    stop: String(form.get("stop") || ""),
    review: String(form.get("review") || ""),
  });
  back("weekly");
}

export async function outlineAction(form: FormData) {
  const postId = String(form.get("postId") || "");
  const kind = String(form.get("kind") || "thread");
  const slots = [0, 1, 2, 3, 4, 5].map((index) => String(form.get(`slot${index}`) || ""));
  saveOutline(getDb(), postId, kind, slots);
  if (String(form.get("intent") || "") === "write") sendOutlineToWrite(getDb(), postId, kind);
  back(String(form.get("intent") || "") === "write" ? "write" : "repurpose");
}
