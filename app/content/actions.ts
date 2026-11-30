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
import { approveEarlierStudyDraft, generateStudyDraft, selectStudyDraft, useStudyExample } from "@/lib/study-writer";
import { editorialEnabled,readScope } from "@/lib/editorial-scope";
import { normalizePreferences } from "@/lib/write-controls";
import { get, run } from "@/lib/sql";
import { requestWriteSample, todayJournal, resendEditorial, retryStudyStatus, releaseWriteSlot, cachedSample } from "@/lib/write-sample";
import { linkWritingSend, reviewWriting, writingTransaction } from "@/lib/writing-events";
import { getDb } from "@/lib/db";
import { istDate } from "@/lib/ist";
import { requestOutliers, requestMyPosts, requestTrending } from "@/lib/network5";

function back(tab: string) {
  revalidatePath("/content");
  redirect(`/content?tab=${tab}`);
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

export async function syncPostsAction(form: FormData) {
  await requestMyPosts(getDb(), process.env, fetch);
  revalidatePath("/content");
  const lens = String(form.get("lens") || "") === "mine" ? "&lens=mine" : "";
  const days = form.get("window");
  const window = lens && (days === "14" || days === "30") ? `&window=${days}` : "";
  redirect(`/content?tab=study${lens}${window}`);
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
    const ideaId = Number(form.get("idea") || 0);
    const id = process.env.STUDY_WRITE_V === "3" || process.env.STUDY_WRITE_LEARNING==="1"
      ? selectStudyDraft(db,process.env,link,normalizePreferences({ideaId}))
      : await useStudyExample(db,process.env,fetch,link,ideaId);
    back(`write&outline=${id}#write-editor`);
  }
  if (link) saveLibraryPattern(db, link);
  else usePattern(db, String(form.get("postId") || ""));
  back(String(form.get("next") || "") === "stay" ? "study" : "write#write-editor");
}

function protectDisplayedSample(db: ReturnType<typeof getDb>, id: number, previousRequest: string) {
  const sample=cachedSample(db,"study-outline:"+id);
  if (sample && previousRequest===sample.requestId) {
    run(db,"INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)",["study-editor-sample:"+id,JSON.stringify(sample)]);
  }
}

export async function configureStudyAction(form: FormData) {
  const db=getDb();
  const original=Number(form.get("outline"));
  const draft=get(db,"SELECT link FROM study_drafts WHERE id=?",[original]);
  if (!draft || process.env.STUDY_WRITE_V !== "3") back("write");
  const prefs=normalizePreferences({
    ...(form.has("scope") ? {editorial:{v:1 as const,scope:String(form.get("scope")) as import("@/lib/editorial-scope").Scope,evidence_rev:String(form.get("evidenceRevision")),
      ...(form.has("members") ? {members:String(form.get("members")).split(",")}:{})}}:{}),
    format:(String(form.get("format") || "") || undefined) as import("@/lib/study-formats").StudyFormat | undefined,
    subject:String(form.get("subject") || "").replace(/\r\n/g,"\n"), ideaId:Number(form.get("ideaId")), source:String(form.get("source") || "auto") as import("@/lib/write-controls").WritePreferences["source"],
    journalId:Number(form.get("journalId")), notionId:String(form.get("notionId") || ""),instructions:String(form.get("instructions") || "").replace(/\r\n/g,"\n"),
  });
  if (prefs.editorial && (!editorialEnabled(process.env) || readScope(db,String(draft!.link))?.revision!==prefs.editorial.evidence_rev))
    back(`write&outline=${original}&scopeChanged=1`);
  const id=selectStudyDraft(db,process.env,String(draft!.link),prefs);
  const intent=form.get("intent");
  if (intent==="generate" || intent==="new") {
    const replace=id===original && intent==="new" ? String(form.get("previousRequest") || "") : "";
    if (replace) protectDisplayedSample(db,id,replace);
    const recovered=await generateStudyDraft(db,process.env,fetch,id,Boolean(replace),replace);
    if (recovered) back(`write&outline=${recovered}#write-editor`);
  }
  back(`write&outline=${id}#write-editor`);
}

export async function newSampleAction() {
  await fillSample(true);
  back("write");
}

export async function retryStudyRequestAction(requestId:string, confirmResend=false) {
  const db=getDb();
  const job=get(db,"SELECT draft_id FROM study_writes WHERE request_id=?",[requestId]);
  if (!job) return "superseded";
  const id=Number(job.draft_id);
  const outcome=await retryStudyStatus(db,process.env,fetch,requestId);
  if (outcome==="pending" || outcome==="rejected") {revalidatePath("/content");return outcome;}
  if (outcome==="ready" || outcome==="superseded") return outcome;
  if (outcome==="uncertain" && !confirmResend) return outcome;
  if (!get(db,"SELECT 1 FROM study_writes WHERE draft_id=? AND request_id=?",[id,requestId])) return "superseded";
  if(outcome==="uncertain" && await resendEditorial(db,process.env,fetch,requestId)) {revalidatePath("/content");return "requested";}
  if(outcome==="uncertain") releaseWriteSlot(db,requestId,"Previous request released after explicit resend confirmation.");
  const old=cachedSample(db,"study-outline:"+id);
  const recovered=await generateStudyDraft(db,process.env,fetch,id,true,old?.requestId || "");
  if (recovered) back(`write&outline=${recovered}#write-editor`);
  revalidatePath("/content");
  return "requested";
}

export async function cancelWriteRequestAction(requestId:string) {
  releaseWriteSlot(getDb(),requestId,"Cancelled locally. A late delivery can still be recovered.");
  revalidatePath("/content");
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
  }, checks,new Date(),String(form.get("writingOrigin") || ""));
  back("write");
}

export async function markSentAction(text: string, origin="") {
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
  }, current.checks,new Date(),origin);
  writingTransaction(db,()=>linkWritingSend(db,"main",null,origin,recordSent(db,body)));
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
  // FormData uses CRLF on the wire; the textarea and its recovery buffer use LF.
  const body = String(form.get("draft") || "").replace(/\r\n/g,"\n");
  const db = getDb();
  if (saveStudyDraft(db, id, revision, body,String(form.get("writingOrigin") || ""))) back(`write&outline=${id}`);
  back(`write&outline=${preserveConflictingOutline(db, id, body)}&conflict=1`);
}

export async function newStudyInsightAction(id: number, previousRequest: string) {
  protectDisplayedSample(getDb(),id,previousRequest);
  const target=await generateStudyDraft(getDb(), process.env, fetch, id, true, previousRequest);
  back(`write&outline=${target ?? id}`);
}

export async function studySampleAction(id: number) {
  const target=await generateStudyDraft(getDb(), process.env, fetch, id, true);
  back(`write&outline=${target ?? id}`);
}

export async function approveEarlierStudyAction(id:number,previousRequest:string) {
  const db=getDb();
  protectDisplayedSample(db,id,previousRequest);
  const target=await approveEarlierStudyDraft(db,process.env,fetch,id,previousRequest);
  back(`write&outline=${target ?? id}`);
}

export async function sendStudyPost(id:number,body:string,origin="",revision?:number) {
  const db=getDb();
  if (body.trim()) writingTransaction(db,()=>linkWritingSend(db,"study-outline:"+id,revision ?? null,origin,recordSent(db,body)));
}

export async function reviewWritingAction(scope:string,requestId:string,decision:"approved"|"rejected",reason="") {
  const key=scope==="main" ? scope : "study-outline:"+Number(/^study:(\d+)$/.exec(scope)?.[1]);
  reviewWriting(getDb(),key,requestId,decision,reason);
  revalidatePath("/content");
}
