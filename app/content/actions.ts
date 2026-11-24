"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  addIdea,
  saveCompass,
  saveDraft,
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
import { refreshNotionNotes } from "@/lib/knowledge";
import { preserveConflictingOutline, saveStudyDraft } from "@/lib/study";
import { generateStudyDraft, useStudyExample } from "@/lib/study-writer";
import { get, run } from "@/lib/sql";
import { requestWriteSample, todayJournal } from "@/lib/write-sample";
import { getDb } from "@/lib/db";
import { istDate } from "@/lib/ist";
import { requestOutliers, requestMyPosts, requestTrending } from "@/lib/network5";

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

export async function pullJournalIdea(selected: string) {
  addIdea(getDb(), selected, "journal", `journal ${istDate()}`);
  revalidatePath("/content");
}

export async function ideaAction(form: FormData) {
  addIdea(getDb(), String(form.get("text") || ""), "you", "you");
  back("journal");
}

export async function findStudyAction() {
  await requestOutliers(getDb(),process.env,fetch);
  back("study");
}

export async function syncPostsAction() {
  await requestMyPosts(getDb(), process.env, fetch);
  back("study");
}

export async function trendingAction() {
  await requestTrending(getDb(), process.env, fetch);
  back("study");
}

async function fillSample(again = false): Promise<void> {
  const db = getDb();
  const draft = draftOf(db);
  if (!draft.pattern) return;
  const journal = todayJournal(db);
  await requestWriteSample(db, process.env, fetch, {
    pattern: draft.pattern,
    example: draft.source,
    journal_today: Boolean(journal),
    journal_id: journal?.id || 0,
  }, again);
}

export async function patternAction(form: FormData) {
  const db = getDb();
  const link = String(form.get("link") || "");
  if (link && get(db, "SELECT 1 FROM study_examples WHERE link=?", [link])) {
    if (form.get("next") === "stay") {
      run(db, "UPDATE study_examples SET kept=1 WHERE link=?", [link]);
      back("study");
    }
    const id = await useStudyExample(db, process.env, fetch, link, Number(form.get("idea") || 0));
    back(`write&outline=${id}#write-editor`);
  }
  if (link) saveLibraryPattern(db, link);
  else usePattern(db, String(form.get("postId") || ""));
  back(String(form.get("next") || "") === "stay" ? "study" : "write#write-editor");
}

export async function newSampleAction() {
  await fillSample(true);
  back("write");
}

export async function retrySampleAction() {
  await fillSample(true);
  back("write");
}

export async function syncNotesAction() {
  await refreshNotionNotes(getDb(), process.env, fetch, istDate(), true);
  back("write");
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
  const answers: Record<string, string> = {};
  const notes: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    const text = String(value || "");
    if (key.startsWith("answer_")) answers[key.slice("answer_".length)] = text;
    if (key.startsWith("note_")) notes[key.slice("note_".length)] = text;
  }
  saveWeekly(getDb(), istDate(), { answers, notes });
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

export async function saveStudyAction(id: number, revision: number, form: FormData) {
  const body = String(form.get("draft") || "");
  const db = getDb();
  if (saveStudyDraft(db, id, revision, body)) back(`write&outline=${id}`);
  back(`write&outline=${preserveConflictingOutline(db, id, body)}&conflict=1`);
}

export async function newStudyInsightAction(id: number, previousRequest: string) {
  await generateStudyDraft(getDb(), process.env, fetch, id, true, previousRequest);
  back(`write&outline=${id}`);
}

export async function studySampleAction(id: number) {
  await generateStudyDraft(getDb(), process.env, fetch, id, true);
  back(`write&outline=${id}`);
}

export async function sendStudyPost(body: string) {
  if (body.trim()) recordSent(getDb(), body.trim());
}
