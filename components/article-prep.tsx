"use client";

import React, { useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import { ARTICLE_POLL_MS, type ArticlePendingView, type ArticleResume, type ArticleTurnView, type ArticleView } from "@/lib/article-status";
import { interviewProgress, withAnswer, withSkip } from "@/lib/article-reading";
import {
  askArticleQuestionsAction,
  chooseArticleTopicAction,
  finishArticlePrepAction,
  openArticleAction,
  setArticleDateAction,
  setArticleEducationAction,
  startArticleAction,
  suggestArticleTopicsAction,
} from "@/app/content/article-actions";
import { ExactField } from "./exact-field";

function Submit({ children, disabled, primary = false }: { children: string; disabled?: boolean; primary?: boolean }) {
  const { pending } = useFormStatus();
  return <button className={primary ? "btn primary" : "btn"} disabled={pending || disabled}>{pending ? "Sending…" : children}</button>;
}

export function GenerationStatus({ purpose, progress }: { purpose: string; progress: ArticlePendingView | null }) {
  if (!progress || progress.purpose !== purpose) return null;
  return <p role="status" data-generation={purpose}>{progress.label}</p>;
}

export function ArticlePrep({ view, resumes, education = [], notices = [] }: { view: ArticleView | null; resumes: ArticleResume[]; education?: { id: number; title: string }[]; notices?: string[] }) {
  const router = useRouter();
  const requestId = view?.pending?.requestId || view?.jobProgress?.requestId || "";
  const status = view?.pending?.status || view?.jobProgress?.status || "";
  const [turns, setTurns] = useState<ArticleTurnView[]>(view?.turns ?? []);
  useEffect(() => { setTurns(view?.turns ?? []); }, [view]);
  useEffect(() => {
    if (!requestId) return;
    let stop = false;
    async function look() {
      const response = await fetch(`/api/article/status?request=${encodeURIComponent(requestId)}`, { cache: "no-store" });
      if (!response.ok || stop) return;
      const data = await response.json() as { status?: string };
      if (data.status && data.status !== status) router.refresh();
    }
    void look();
    const poll = window.setInterval(() => { void look(); }, ARTICLE_POLL_MS);
    return () => { stop = true; window.clearInterval(poll); };
  }, [requestId, status, router]);

  async function skip(questionId: number) {
    if (!view) return;
    let previous: ArticleTurnView[] = [];
    setTurns((current) => {
      previous = current;
      return withSkip(current, questionId);
    });
    const response = await fetch("/api/article", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "skip", projectId: view.id, questionId }),
    });
    if (!response.ok) setTurns(previous);
  }

  return <ArticlePrepPanel
    view={view}
    resumes={resumes}
    education={education}
    turns={turns}
    onAnswer={(questionId, text) => setTurns((current) => withAnswer(current, questionId, text))}
    onSkip={(questionId) => { void skip(questionId); }}
    notices={notices}
  />;
}

export function ArticlePrepPanel({
  view, resumes, education = [], turns, onAnswer, onSkip, notices = [],
}: {
  view: ArticleView | null;
  resumes: ArticleResume[];
  education?: { id: number; title: string }[];
  turns: ArticleTurnView[];
  onAnswer: (questionId: number, text: string) => void;
  onSkip: (questionId: number) => void;
  notices?: string[];
}) {
  if (!view) {
    return <section className="card stack article-banner">
      <p className="kicker">Tomorrow's article</p>
      <h2>Prepare tomorrow's article</h2>
      <p>Pick a topic, answer one question at a time, and leave it ready for the morning. Your answers stay word for word.</p>
      {notices.length > 0 && <div className="stack" data-strategy-warning="true">{notices.map((notice) => <p key={notice} role="status">{notice}</p>)}</div>}
      <form action={startArticleAction}><Submit primary>Start a preparation</Submit></form>
      {resumes.length > 0 && <div className="stack">
        <h3>Unfinished</h3>
        {resumes.filter((item) => item.status === "preparing").map((item) => <p key={item.id}><a href={`/content?tab=journal&article=${item.id}`}>{item.topic || "No topic yet"} · {item.answered} answered</a></p>)}
      </div>}
    </section>;
  }

  const pairs: { question: ArticleTurnView; answer?: ArticleTurnView }[] = [];
  for (let index = 0; index < turns.length; index += 1) {
    const turn = turns[index];
    if (turn.sourceType !== "ai_question") continue;
    const next = turns[index + 1];
    pairs.push({ question: turn, answer: next?.sourceType === "founder_answer" ? next : undefined });
  }
  const progress = interviewProgress(turns, view.checkpoint, view.status, Boolean(view.pending));
  const busy = Boolean(view.pending);
  const locked = view.status === "approved" || view.status === "posted";
  const job = view.jobProgress;
  const readyToWrite = view.synthesisReady && (view.status === "ready" || view.status === "developing");

  return <section className="card stack article-banner">
    <p className="kicker">Tomorrow's article · {view.status} · intended {view.intendedDate}</p>
    <h2>{view.topic || "Prepare tomorrow's article"}</h2>
    {view.sourcePost ? <div className="stack">
      <p className="kicker">Developed from your post</p>
      <p className="post-copy">{view.sourcePost.text || "The original text is no longer stored."}</p>
      <p className="hint"><a href={view.sourcePost.url} target="_blank" rel="noopener noreferrer">Open the original on X</a>. The interview uses this post as source material. Nothing is posted from here.</p>
    </div> : null}
    {view.topicWhy && <p>{view.topicWhy}</p>}
    {view.writerNote && <p role="status">{view.writerNote}</p>}
    {notices.length > 0 && <div className="stack" data-strategy-warning="true">{notices.map((notice) => <p key={notice} role="status">{notice}</p>)}</div>}
    {view.pending && <p role="status">{view.pending.label} You can keep writing while this runs.</p>}
    {job && !view.pending && <p role="status">{job.label}</p>}
    {readyToWrite && <div className="stack" data-preparation="ready">
      <h2>Ready to write</h2>
      <p>The interview and the synthesis are complete. Next: write the article from this synthesis. You can start now. The intended date does not hold the draft.</p>
      <form action={openArticleAction}>
        <input type="hidden" name="projectId" value={view.id} />
        <button className="btn primary" type="submit">Continue writing now</button>
      </form>
    </div>}
    {!view.topic && <div className="stack" data-generation-for="topic_suggestions">
      <form action={suggestArticleTopicsAction} className="tool-row">
        <input type="hidden" name="projectId" value={view.id} />
        <input type="hidden" name="mode" value="new" />
        <Submit primary disabled={busy}>Suggest 3 topics</Submit>
        <GenerationStatus purpose="topic_suggestions" progress={job} />
      </form>
      {view.suggestions.length > 0 && view.suggestions.map((topic) => <form key={topic.title} action={chooseArticleTopicAction} className="stack">
        <input type="hidden" name="projectId" value={view.id} />
        <input type="hidden" name="topic" value={topic.title} />
        <input type="hidden" name="why" value={topic.why} />
        <strong>{topic.title}</strong>
        <p>{topic.why}</p>
        <Submit disabled={busy}>Use this topic</Submit>
      </form>)}
      {view.suggestions.length > 0 && <>
        <form action={suggestArticleTopicsAction}>
          <input type="hidden" name="projectId" value={view.id} />
          <input type="hidden" name="mode" value="different" />
          <Submit disabled={busy}>Suggest different topics</Submit>
        </form>
        <form action={suggestArticleTopicsAction} className="stack">
          <input type="hidden" name="projectId" value={view.id} />
          <input type="hidden" name="mode" value="refine" />
          <label className="field">Refine one suggestion
            <input name="title" placeholder="Topic to refine" />
          </label>
          <label className="field">What should change
            <input name="note" placeholder="Make it more specific" />
          </label>
          <Submit disabled={busy}>Refine</Submit>
        </form>
      </>}
      <form action={chooseArticleTopicAction} className="stack">
        <input type="hidden" name="projectId" value={view.id} />
        <label className="field">Or use your own topic
          <input name="topic" required placeholder="Your topic" />
        </label>
        <Submit>Use my topic</Submit>
      </form>
    </div>}
    {view.topic && pairs.map(({ question, answer }, index) => <div key={question.id} className="stack">
      <p className="article-q"><strong>{index + 1}. {question.text}</strong>{question.skipped ? " · skipped" : ""}</p>
      {answer && <ExactField saved={answer.text} label={`Answer ${index + 1}`} storageKey={`acc.article.answer.${answer.id}`} projectId={view.id} pick={(data) => data.turns.find((turn) => turn.id === answer.id)?.text ?? answer.text} payload={{ op: "answer", projectId: view.id, questionId: question.id }} onSaved={(text) => onAnswer(question.id, text)} />}
      {!question.skipped && !answer?.text.trim() && <button type="button" className="btn" disabled={busy} onClick={() => onSkip(question.id)}>Skip question</button>}
    </div>)}
    {view.topic && <ExactField saved={view.notes} label="Notes while you wait" rows={5} storageKey={`acc.article.notes.${view.id}`} projectId={view.id} pick={(data) => data.notes} payload={{ op: "notes", projectId: view.id }} />}
    {view.topic && !locked && <form action={askArticleQuestionsAction} className="stack">
      <input type="hidden" name="projectId" value={view.id} />
      <label className="field">Instruction for the next questions
        <textarea name="instruction" rows={3} defaultValue={view.instructions} aria-label="Instruction for the next questions" onBlur={(event) => {
          void fetch("/api/article", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "instructions", projectId: view.id, text: event.target.value }) });
        }} />
      </label>
      {progress.showBatch && <p>Five answers are in. The session keeps every one of them.</p>}
      <div className="tool-row" data-generation-for="interview_questions">
        {progress.showAsk && <Submit primary disabled={busy}>{progress.askLabel}</Submit>}
        <GenerationStatus purpose="interview_questions" progress={job} />
      </div>
      <div className="tool-row" data-generation-for="article_synthesis">
        <button className="btn" formAction={finishArticlePrepAction} disabled={busy}>{progress.showBatch ? "Enough for today — prepare tomorrow's article" : "Stop early — prepare tomorrow's article"}</button>
        <GenerationStatus purpose="article_synthesis" progress={job} />
      </div>
    </form>}
    {education.length > 0 && <form action={setArticleEducationAction} className="tool-row">
      <input type="hidden" name="projectId" value={view.id} />
      <label className="field">Educational project
        <select name="educationId" defaultValue={String(view.educationId)}>
          <option value="0">None</option>
          {education.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select>
      </label>
      <Submit>Save association</Submit>
    </form>}
    <form action={setArticleDateAction} className="tool-row">
      <input type="hidden" name="projectId" value={view.id} />
      <label className="field">Intended publication date
        <input type="date" name="day" defaultValue={view.intendedDate} />
      </label>
      <Submit>Save date</Submit>
    </form>
    <p className="hint" data-answered={progress.answered}>{progress.answered} questions answered · prepared {view.preparationDate}. <a href={`/content?tab=history&q=${encodeURIComponent(view.topic)}`}>Find this project in History</a></p>
  </section>;
}
