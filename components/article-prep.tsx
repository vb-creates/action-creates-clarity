"use client";

import { useEffect } from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import { ARTICLE_POLL_MS, type ArticleResume, type ArticleView } from "@/lib/article-status";
import {
  askArticleQuestionsAction,
  chooseArticleTopicAction,
  finishArticlePrepAction,
  setArticleDateAction,
  setArticleEducationAction,
  skipArticleQuestionAction,
  startArticleAction,
  suggestArticleTopicsAction,
} from "@/app/content/article-actions";
import { ExactField } from "./exact-field";

function Submit({ children, disabled, primary = false, mode }: { children: string; disabled?: boolean; primary?: boolean; mode?: string }) {
  const { pending } = useFormStatus();
  return <button className={primary ? "btn primary" : "btn"} name={mode ? "mode" : undefined} value={mode} disabled={pending || disabled}>{pending ? "Sending…" : children}</button>;
}

const basisLabel = { demand_led: "Demand-led", audience_led: "Audience-led", knowledge_led: "Knowledge-led", project_led: "Project-led" };

export function ArticlePrep({ view, resumes, education = [] }: { view: ArticleView | null; resumes: ArticleResume[]; education?: { id: number; title: string }[] }) {
  const router = useRouter();
  const requestId = view?.pending?.requestId || "";
  const status = view?.pending?.status || "";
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

  if (!view) {
    return <section className="card stack article-banner">
      <p className="kicker">Tomorrow's article</p>
      <h2>Prepare tomorrow's article</h2>
      <p>Pick a topic, answer one question at a time, and leave it ready for the morning. Your answers stay word for word.</p>
      <form action={startArticleAction}><Submit primary>Start a preparation</Submit></form>
      {resumes.length > 0 && <div className="stack">
        <h3>Unfinished</h3>
        {resumes.filter((item) => item.status === "preparing").map((item) => <p key={item.id}><a href={`/content?tab=journal&article=${item.id}`}>{item.topic || "No topic yet"} · {item.answered} answered</a></p>)}
      </div>}
    </section>;
  }

  const pairs: { question: ArticleView["turns"][number]; answer?: ArticleView["turns"][number] }[] = [];
  for (let index = 0; index < view.turns.length; index += 1) {
    const turn = view.turns[index];
    if (turn.sourceType !== "ai_question") continue;
    const next = view.turns[index + 1];
    pairs.push({ question: turn, answer: next?.sourceType === "founder_answer" ? next : undefined });
  }
  const busy = Boolean(view.pending);
  const locked = view.status === "approved" || view.status === "posted";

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
    {view.pending && <p role="status">{view.pending.label} You can keep writing while this runs.</p>}
    {!view.topic && <>
      <form action={suggestArticleTopicsAction} className="tool-row">
        <input type="hidden" name="projectId" value={view.id} />
        <Submit primary disabled={busy} mode="new">Suggest 3 topics</Submit>
        {view.activeEducationTitle && <Submit disabled={busy} mode="project">Suggest topics for active project</Submit>}
      </form>
      {view.discoveryLimitations?.length ? <details>
        <summary>Discovery evidence limits</summary>
        <ul>{view.discoveryLimitations.map((item) => <li key={item}>{item}</li>)}</ul>
      </details> : null}
      {view.suggestions.length > 0 && view.suggestions.map((topic) => <form key={topic.title} action={chooseArticleTopicAction} className="stack">
        <input type="hidden" name="projectId" value={view.id} />
        <input type="hidden" name="topic" value={topic.title} />
        <input type="hidden" name="why" value={topic.why} />
        <strong>{topic.title}</strong>
        {topic.basis && <p className="hint">{basisLabel[topic.basis]}</p>}
        {topic.central_idea && <p><strong>Central idea</strong> {topic.central_idea}</p>}
        <p>{topic.central_idea && <strong>Why now </strong>}{topic.why}</p>
        {topic.reader_change && <p><strong>What readers will understand </strong>{topic.reader_change}</p>}
        {topic.unique_perspective && <p><strong>Your perspective </strong>{topic.unique_perspective}</p>}
        {topic.evidence?.length ? <details><summary>Supporting evidence</summary><ul>{topic.evidence.map((item) =>
          <li key={item.id}>
            {item.url ? <a href={item.url} target="_blank" rel="noopener noreferrer">{item.label}</a> : item.label}
            {item.excerpt && <p>{item.excerpt}</p>}
          </li>)}</ul></details>
          : <p className="hint">No supporting sources were supplied with this recommendation.</p>}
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
    </>}
    {view.topic && pairs.map(({ question, answer }, index) => <div key={question.id} className="stack">
      <p className="article-q"><strong>{index + 1}. {question.text}</strong>{question.skipped ? " · skipped" : ""}</p>
      {answer && <ExactField saved={answer.text} label={`Answer ${index + 1}`} storageKey={`acc.article.answer.${answer.id}`} projectId={view.id} pick={(data) => data.turns.find((turn) => turn.id === answer.id)?.text ?? answer.text} payload={{ op: "answer", projectId: view.id, questionId: question.id }} />}
      {!question.skipped && !answer?.text.trim() && <form action={skipArticleQuestionAction}>
        <input type="hidden" name="projectId" value={view.id} />
        <input type="hidden" name="questionId" value={question.id} />
        <Submit disabled={busy}>Skip question</Submit>
      </form>}
    </div>)}
    {view.topic && <ExactField saved={view.notes} label="Notes while you wait" rows={5} storageKey={`acc.article.notes.${view.id}`} projectId={view.id} pick={(data) => data.notes} payload={{ op: "notes", projectId: view.id }} />}
    {view.topic && !locked && <form action={askArticleQuestionsAction} className="stack">
      <input type="hidden" name="projectId" value={view.id} />
      <label className="field">Instruction for the next questions
        <textarea name="instruction" rows={3} defaultValue={view.instructions} aria-label="Instruction for the next questions" onBlur={(event) => {
          void fetch("/api/article", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "instructions", projectId: view.id, text: event.target.value }) });
        }} />
      </label>
      {view.showBatch && <p>Five answers are in. The session keeps every one of them.</p>}
      <div className="tool-row">
        {(pairs.length === 0 || view.showBatch || pairs.every(({ question, answer }) => question.skipped || Boolean(answer?.text.trim()))) && <Submit primary disabled={busy}>{pairs.length === 0 ? "Ask 5 questions" : "Ask 5 more questions"}</Submit>}
        <button className="btn" formAction={finishArticlePrepAction} disabled={busy}>{view.showBatch ? "Enough for today — prepare tomorrow's article" : "Stop early — prepare tomorrow's article"}</button>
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
    <p className="hint">{view.answered} questions answered · prepared {view.preparationDate}. <a href={`/content?tab=history&q=${encodeURIComponent(view.topic)}`}>Find this project in History</a></p>
  </section>;
}
