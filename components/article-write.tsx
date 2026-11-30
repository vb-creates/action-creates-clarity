"use client";

import React, { useEffect } from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import { ARTICLE_POLL_MS, type ArticleView } from "@/lib/article-status";
import {
  approveArticleAction,
  chooseArticleVersionAction,
  confirmArticleKnowledgeAction,
  decideArticlePieceAction,
  generateArticleDraftAction,
  regenerateArticleAction,
  postArticleAction,
  requestSupportingAction,
  reviseArticleAction,
  setArticleFeedbackAction,
} from "@/app/content/article-actions";
import { CopyButton } from "./copy-button";
import { ExactField } from "./exact-field";
import { GenerationStatus } from "./article-prep";
import { postIntent } from "@/lib/post-link";

function Submit({ children, disabled, primary = false }: { children: string; disabled?: boolean; primary?: boolean }) {
  const { pending } = useFormStatus();
  return <button className={primary ? "btn primary" : "btn"} disabled={pending || disabled}>{pending ? "Sending…" : children}</button>;
}

export function ArticleWrite({ view }: { view: ArticleView }) {
  const router = useRouter();
  const requestId = view.pending?.requestId || view.jobProgress?.requestId || "";
  const status = view.pending?.status || view.jobProgress?.status || "";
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
  return <ArticleWritePanel view={view} />;
}

export function ArticleWritePanel({ view }: { view: ArticleView }) {
  const drafts = view.versions.filter((version) => version.sourceType !== "ai_summary" && version.sourceType !== "confirmed_published");
  const current = drafts.find((version) => version.id === view.currentVersionId) || drafts.at(-1);
  const approved = view.versions.find((version) => version.id === view.approvedVersionId);
  const answers = view.turns.filter((turn) => turn.sourceType === "founder_answer" && turn.text.trim());
  const busy = Boolean(view.pending);
  const outline = view.pieces.find((piece) => piece.key === "outline");
  const sections = (outline?.founder || outline?.proposed || "").split("\n").map((line) => line.trim()).filter(Boolean);
  const job = view.jobProgress;
  const draftGaps = current ? view.gapWarnings.filter((warning) => current.body.includes(warning)) : view.gapWarnings;

  return <section className="card stack article-banner">
    <p className="kicker">Article project {view.id} · {view.status}</p>
    <h2>{view.topic || "Untitled article"}</h2>
    {view.pending && <p role="status">{view.pending.label} Your text stays where you left it.</p>}
    {job && !view.pending && <p role="status">{job.label}</p>}
    {view.writerNote && <p role="status">{view.writerNote}</p>}
    {draftGaps.length > 0 && <p role="status" data-gap-warning="true">This draft still has a [gap:] placeholder for you. The text was kept. {draftGaps.join(" ")}</p>}
    <details>
      <summary>Your answers · {answers.length}</summary>
      {answers.map((answer, index) => <p key={answer.id} className="article-q">{index + 1}. {answer.text}</p>)}
      <a href={`/content?tab=journal&article=${view.id}`}>Reopen the questions</a>
    </details>
    {view.pieces.map((piece) => <form key={piece.key} action={decideArticlePieceAction} className="stack">
      <input type="hidden" name="projectId" value={view.id} />
      <input type="hidden" name="key" value={piece.key} />
      <h3>{piece.label}</h3>
      {piece.key === "outline" && view.outlineMoves.length > 0 ? <ol>{view.outlineMoves.map((move) => <li key={`${move.tag}-${move.text}`}>{move.tag ? <span data-outline-tag={move.tag}>{move.tag}</span> : null} {move.text}</li>)}</ol> : <p className="article-q">{piece.proposed}</p>}
      {piece.key === "central_argument" && view.method && <p data-method={view.method.name}>Method: {view.method.name} because {view.method.because}</p>}
      <p className="hint">{piece.state === "proposed" ? "Proposed. Not your belief until you accept or edit it." : piece.state}</p>
      <label className="field">Your version
        <textarea name="founder" rows={4} defaultValue={piece.founder || piece.proposed} />
      </label>
      <label className="field">Challenge
        <input name="challenge" defaultValue={piece.challenge} placeholder="What is wrong with this" />
      </label>
      <div className="tool-row">
        <button className="btn" name="state" value="accepted">Accept</button>
        <button className="btn" name="state" value="edited">Save my edit</button>
        <button className="btn" name="state" value="challenged">Challenge</button>
      </div>
    </form>)}
    {view.resources.length > 0 && <div className="stack">
      <h3>Future resources</h3>
      <ul>{view.resources.map((item) => <li key={item}>{item}</li>)}</ul>
    </div>}
    {view.status !== "approved" && view.status !== "posted" && view.synthesisReady && <form action={regenerateArticleAction} className="tool-row">
      <input type="hidden" name="projectId" value={view.id} />
      <input type="hidden" name="purpose" value="article_synthesis" />
      <Submit>Regenerate synthesis</Submit>
    </form>}
    {view.status !== "approved" && view.status !== "posted" && <form action={generateArticleDraftAction} className="tool-row" data-generation-for="article_draft">
      <input type="hidden" name="projectId" value={view.id} />
      <Submit primary disabled={busy || !view.topic}>{view.versions.some((version) => version.sourceType === "ai_draft") ? "Regenerate draft" : "Generate a draft"}</Submit>
      <GenerationStatus purpose="article_draft" progress={job} />
    </form>}
    {view.versions.length > 0 && <div className="stack">
      <h3>Versions</h3>
      {view.versions.map((version) => <form key={version.id} action={chooseArticleVersionAction} className="tool-row">
        <input type="hidden" name="projectId" value={view.id} />
        <input type="hidden" name="versionId" value={version.id} />
        <span>{version.sourceType} · {version.createdAt.slice(0, 16)} · {version.body.slice(0, 80) || "Empty"}</span>
        {view.currentVersionId === version.id ? <span className="hint">Current</span> : view.approvedVersionId === 0 && version.sourceType !== "ai_summary" && <Submit>Use this version</Submit>}
      </form>)}
    </div>}
    {current && view.approvedVersionId === 0 && <div className="stack">
      <h3>Draft</h3>
      <p className="hint">Editing saves your copy. A later revision is a new version and does not replace this text.</p>
      <ExactField saved={current.body} label="Article draft" rows={16} storageKey={`acc.article.draft.${current.id}`} projectId={view.id} pick={(data) => data.versions.find((version) => version.id === data.currentVersionId)?.body ?? current.body} payload={{ op: "draft", projectId: view.id, fromVersionId: current.id }} />
      <form action={reviseArticleAction} className="stack">
        <input type="hidden" name="projectId" value={view.id} />
        <label className="field">Revision instruction
          <textarea name="note" rows={3} placeholder="Challenge the argument, or name the section to change" />
        </label>
        {sections.length > 0 && <label className="field">Section
          <select name="section"><option value="">Whole article</option>{sections.map((section) => <option key={section}>{section}</option>)}</select>
        </label>}
        <div className="tool-row" data-generation-for="article_revision">
          <Submit disabled={busy}>Revise as a new version</Submit>
          <GenerationStatus purpose="article_revision" progress={job} />
        </div>
      </form>
      <form action={approveArticleAction}>
        <input type="hidden" name="projectId" value={view.id} />
        <input type="hidden" name="versionId" value={current.id} />
        <Submit primary disabled={busy}>Approve final article</Submit>
      </form>
    </div>}
    {approved && <div className="stack">
      <h3>Approved article</h3>
      <p className="article-q">{approved.body}</p>
      <CopyButton text={approved.body} label="Copy article" />
      <form action={postArticleAction} className="tool-row">
        <input type="hidden" name="projectId" value={view.id} />
        <input type="hidden" name="text" value={approved.body} />
        <a className="btn" href={postIntent(approved.body)} target="_blank" rel="noopener noreferrer">Open on X</a>
        <Submit>I posted this</Submit>
      </form>
      {view.sendStatus === "waiting" && <p className="hint">sent to X, waiting for sync</p>}
      {view.sendStatus === "confirmed" && view.sendUrl && <a href={view.sendUrl}>{view.sendUrl}</a>}
      <form action={setArticleFeedbackAction} className="stack">
        <input type="hidden" name="projectId" value={view.id} />
        <label className="field">Audience feedback
          <textarea name="feedback" rows={2} defaultValue={view.feedback} placeholder="What you heard after it was published" />
        </label>
        <Submit>Save feedback</Submit>
      </form>
      {view.proposedInsights.length > 0 && <form action={confirmArticleKnowledgeAction}>
        <input type="hidden" name="projectId" value={view.id} />
        <p className="hint">Proposed insights, not confirmed: {view.proposedInsights.join(" · ")}</p>
        <Submit>These insights are mine</Submit>
      </form>}
      {view.status === "approved" && !view.support && <form action={requestSupportingAction} className="tool-row" data-generation-for="supporting_content">
        <input type="hidden" name="projectId" value={view.id} />
        <Submit disabled={busy}>Prepare supporting content from this version</Submit>
        <GenerationStatus purpose="supporting_content" progress={job} />
      </form>}
    </div>}
    {view.support && <SupportEditor view={view} />}
  </section>;
}

function SupportEditor({ view }: { view: ArticleView }) {
  const support = view.support!;
  return <div className="stack">
    <h3>Supporting content</h3>
    <p className="hint">From the approved article. Edit any piece. Nothing here is published for you.</p>
    <label className="field">Speaking script
      <textarea id="article-script" className="article-editor" rows={8} defaultValue={support.script} readOnly={false} />
    </label>
    <CopyButton targetId="article-script" label="Copy script" />
    {support.cues && <p className="article-q">{support.cues}</p>}
    <label className="field">X caption
      <textarea id="article-caption" rows={3} defaultValue={support.caption} />
    </label>
    <CopyButton targetId="article-caption" label="Copy caption" />
    {support.posts.map((post, index) => <div key={`${post.angle}-${index}`} className="stack">
      <p className="kicker">{post.angle}</p>
      <textarea id={`article-post-${index}`} rows={4} defaultValue={post.text} />
      <CopyButton targetId={`article-post-${index}`} label="Copy post" />
    </div>)}
    <SupportSave view={view} />
  </div>;
}

function SupportSave({ view }: { view: ArticleView }) {
  async function save() {
    const script = (document.getElementById("article-script") as HTMLTextAreaElement | null)?.value || "";
    const caption = (document.getElementById("article-caption") as HTMLTextAreaElement | null)?.value || "";
    const cues = view.support?.cues || "";
    const posts = (view.support?.posts || []).map((post, index) => ({
      angle: post.angle,
      text: (document.getElementById(`article-post-${index}`) as HTMLTextAreaElement | null)?.value || post.text,
    }));
    await fetch("/api/article", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op: "support", projectId: view.id, text: script, caption, posts, cues }),
    });
  }
  return <button type="button" className="btn" onClick={() => void save()}>Save supporting edits</button>;
}
