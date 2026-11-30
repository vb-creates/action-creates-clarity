"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { recordSent } from "@/lib/content";
import { getDb } from "@/lib/db";
import { dispatchArticle, refreshArticleRequest } from "@/lib/article-jobs";
import {
  addArticleVersion,
  approveArticle,
  articleView,
  chooseArticleVersion,
  confirmArticleKnowledge,
  createArticleProject,
  markArticleDeveloping,
  markArticleReady,
  recordArticleKnowledge,
  saveArticleDecision,
  saveEducation,
  setArticleEducation,
  setArticleFeedback,
  setArticleInstructions,
  setArticleIntended,
  setArticleTopic,
  skipArticleQuestion,
} from "@/lib/article-store";
import type { PieceKey } from "@/lib/article-status";
import { PIECE_KEYS } from "@/lib/article-status";

function stay(tab: string, id: number): never {
  revalidatePath("/content");
  redirect(`/content?tab=${tab}&article=${id}`);
}

export async function startArticleAction() {
  const id = createArticleProject(getDb());
  stay("journal", id);
}

export async function suggestArticleTopicsAction(form: FormData) {
  const id = Number(form.get("projectId"));
  const mode = String(form.get("mode") || "new");
  const refine = mode === "refine" ? { title: String(form.get("title") || ""), note: String(form.get("note") || "") } : undefined;
  await dispatchArticle(getDb(), process.env, fetch, { projectId: id, purpose: "topic_suggestions", refine });
  stay("journal", id);
}

export async function chooseArticleTopicAction(form: FormData) {
  setArticleTopic(getDb(), Number(form.get("projectId")), String(form.get("topic") || ""), String(form.get("why") || ""));
  stay("journal", Number(form.get("projectId")));
}

export async function askArticleQuestionsAction(form: FormData) {
  const id = Number(form.get("projectId"));
  setArticleInstructions(getDb(), id, String(form.get("instruction") ?? ""));
  await dispatchArticle(getDb(), process.env, fetch, { projectId: id, purpose: "interview_questions", count: 5 });
  stay("journal", id);
}

export async function skipArticleQuestionAction(form: FormData) {
  const id = Number(form.get("projectId"));
  skipArticleQuestion(getDb(), id, Number(form.get("questionId")));
  stay("journal", id);
}

export async function finishArticlePrepAction(form: FormData) {
  const id = Number(form.get("projectId"));
  const db = getDb();
  setArticleInstructions(db, id, String(form.get("instruction") ?? ""));
  if (markArticleReady(db, id)) await dispatchArticle(db, process.env, fetch, { projectId: id, purpose: "article_synthesis" });
  stay("journal", id);
}

export async function setArticleDateAction(form: FormData) {
  const id = Number(form.get("projectId"));
  setArticleIntended(getDb(), id, String(form.get("day") || ""));
  stay("journal", id);
}

export async function openArticleAction(form: FormData) {
  const id = Number(form.get("projectId"));
  markArticleDeveloping(getDb(), id);
  stay("write", id);
}

export async function decideArticlePieceAction(form: FormData) {
  const id = Number(form.get("projectId"));
  const key = String(form.get("key") || "");
  const state = String(form.get("state") || "");
  if (!PIECE_KEYS.includes(key as PieceKey)) stay("write", id);
  if (state !== "accepted" && state !== "edited" && state !== "challenged") stay("write", id);
  saveArticleDecision(getDb(), id, key as PieceKey, state, String(form.get("founder") ?? ""), String(form.get("challenge") ?? ""));
  stay("write", id);
}

export async function regenerateArticleAction(form: FormData) {
  const id = Number(form.get("projectId"));
  const purpose = String(form.get("purpose") || "");
  if (purpose !== "article_synthesis" && purpose !== "article_draft") stay("write", id);
  await dispatchArticle(getDb(), process.env, fetch, { projectId: id, purpose });
  stay(purpose === "article_synthesis" ? "journal" : "write", id);
}

export async function generateArticleDraftAction(form: FormData) {
  const id = Number(form.get("projectId"));
  await dispatchArticle(getDb(), process.env, fetch, { projectId: id, purpose: "article_draft" });
  stay("write", id);
}

export async function reviseArticleAction(form: FormData) {
  const id = Number(form.get("projectId"));
  await dispatchArticle(getDb(), process.env, fetch, {
    projectId: id, purpose: "article_revision", section: String(form.get("section") || ""), revisionNote: String(form.get("note") || ""),
  });
  stay("write", id);
}

export async function chooseArticleVersionAction(form: FormData) {
  const id = Number(form.get("projectId"));
  chooseArticleVersion(getDb(), id, Number(form.get("versionId")));
  stay("write", id);
}

export async function approveArticleAction(form: FormData) {
  const id = Number(form.get("projectId"));
  const versionId = Number(form.get("versionId"));
  approveArticle(getDb(), id, versionId);
  stay("write", id);
}

export async function requestSupportingAction(form: FormData) {
  const id = Number(form.get("projectId"));
  await dispatchArticle(getDb(), process.env, fetch, { projectId: id, purpose: "supporting_content" });
  stay("write", id);
}

export async function postArticleAction(form: FormData) {
  const id = Number(form.get("projectId"));
  const db = getDb();
  const view = articleView(db, id);
  const body = String(form.get("text") || "").trim();
  if (!view || !body) stay("write", id);
  recordSent(db, body);
  if (view.status === "approved") {
    addArticleVersion(db, id, "confirmed_published", "", view.topic, body, view.approvedVersionId, false);
    db.prepare("UPDATE article_projects SET status='posted', updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='approved'").run(id);
    recordArticleKnowledge(db, id);
  }
  revalidatePath("/content");
  redirect(`/content?tab=write&article=${id}`);
}

export async function saveEducationAction(form: FormData) {
  const id = saveEducation(getDb(), Number(form.get("id") || 0), {
    title: String(form.get("title") || ""),
    reader: String(form.get("reader") || ""),
    readerProblem: String(form.get("readerProblem") || ""),
    transformation: String(form.get("transformation") || ""),
    asset: String(form.get("asset") || ""),
    areas: String(form.get("areas") || ""),
    gaps: String(form.get("gaps") || ""),
    status: String(form.get("status") || "exploring"),
    active: form.get("active") === "on",
  });
  revalidatePath("/content");
  redirect(`/content?tab=journal${id ? `&education=${id}` : ""}`);
}

export async function setArticleEducationAction(form: FormData) {
  const id = Number(form.get("projectId"));
  setArticleEducation(getDb(), id, Number(form.get("educationId") || 0));
  stay("journal", id);
}

export async function reviewEducationAction(form: FormData) {
  const id = Number(form.get("id"));
  await dispatchArticle(getDb(), process.env, fetch, { projectId: 0, educationId: id, purpose: "project_synthesis" });
  revalidatePath("/content");
  redirect("/content?tab=journal");
}

export async function checkEducationReviewAction(form: FormData) {
  await refreshArticleRequest(getDb(), process.env, fetch, String(form.get("requestId") || ""));
  revalidatePath("/content");
  redirect("/content?tab=journal");
}

export async function setArticleFeedbackAction(form: FormData) {
  const id = Number(form.get("projectId"));
  setArticleFeedback(getDb(), id, String(form.get("feedback") ?? ""));
  stay("write", id);
}

export async function confirmArticleKnowledgeAction(form: FormData) {
  const id = Number(form.get("projectId"));
  confirmArticleKnowledge(getDb(), id);
  stay("write", id);
}
