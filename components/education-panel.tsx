import {
  activeEducation,
  educationArticles,
  educationHistory,
  educationPrompt,
  listEducation,
  openEducationRequest,
  postedEducationCount,
} from "@/lib/article-store";
import { checkEducationReviewAction, reviewEducationAction, saveEducationAction } from "@/app/content/article-actions";
import { getDb } from "@/lib/db";
import Link from "next/link";

export function EducationPanel({ editing = 0, fresh = false }: { editing?: number; fresh?: boolean }) {
  const db = getDb();
  const projects = listEducation(db);
  const active = activeEducation(db);
  const articles = active ? educationArticles(db, active.id) : [];
  const posted = active ? postedEducationCount(db, active.id) : 0;
  const pending = active ? openEducationRequest(db, active.id) : null;
  const gaps = active?.gaps.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 3) || [];
  const chosen = fresh ? null : projects.find((item) => item.id === editing) || active;
  return <details className="card" open={fresh || editing > 0}>
    <summary className="education-summary">
      {active ? <>
        <strong>Educational project · {active.title}</strong>
        <span>{active.transformation ? `Desired transformation: ${active.transformation}` : "Desired transformation not set."}</span>
        <span className="hint">{posted} published {posted === 1 ? "article" : "articles"} · {educationPrompt(posted)}</span>
      </> : projects.length ? "Create or select an educational project" : "Create an educational project"}
    </summary>
    <div className="stack">
      {active && gaps.length > 0 && <p>Knowledge gaps: {gaps.join(" · ")}</p>}
      {active && <form action={reviewEducationAction}>
        <input type="hidden" name="id" value={active.id} />
        <button className="btn" type="submit" disabled={Boolean(pending)}>Review this project</button>
      </form>}
      {pending && <form action={checkEducationReviewAction}>
        <input type="hidden" name="requestId" value={pending.requestId} />
        <p className="hint">{pending.status}. Nothing runs until you ask.</p>
        <button className="btn" type="submit">Check for the review</button>
      </form>}
      {active?.note && <p role="status">{active.note}</p>}
      {active?.synthesis && <Synthesis text={active.synthesis} />}
      <form action={saveEducationAction} className="stack">
        <input type="hidden" name="id" value={chosen?.id || 0} />
        <label className="field">Title<input name="title" defaultValue={chosen?.title || ""} required /></label>
        <label className="field">Intended reader<input name="reader" defaultValue={chosen?.reader || ""} /></label>
        <label className="field">Reader problem<textarea name="readerProblem" rows={2} defaultValue={chosen?.readerProblem || ""} /></label>
        <label className="field">Desired transformation<textarea name="transformation" rows={2} defaultValue={chosen?.transformation || ""} /></label>
        <label className="field">Possible asset<input name="asset" defaultValue={chosen?.asset || ""} placeholder="guide, course, workbook, book, or your own words" /></label>
        <label className="field">Knowledge areas<textarea name="areas" rows={2} defaultValue={chosen?.areas || ""} /></label>
        <label className="field">Unexplored questions and gaps<textarea name="gaps" rows={3} defaultValue={chosen?.gaps || ""} /></label>
        <label className="field">Status<select name="status" defaultValue={chosen?.status || "exploring"}><option value="exploring">Exploring</option><option value="paused">Paused</option><option value="ready">Ready</option></select></label>
        <label className="check-row"><input type="checkbox" name="active" defaultChecked={chosen ? chosen.active : true} /> <span>Active project</span></label>
        <button className="btn" type="submit">{chosen ? "Save project" : "Create project"}</button>
      </form>
      {articles.length > 0 && <ul>{articles.map((article) => <li key={article.id}><Link href={`/content?tab=journal&article=${article.id}`}>{article.topic || "Untitled"} · {article.status}</Link></li>)}</ul>}
      {active && <p><Link href="/content?tab=journal&education=new">New project</Link></p>}
      {projects.filter((item) => item.id !== chosen?.id).map((item) => <p key={item.id} className="hint"><Link href={`/content?tab=journal&education=${item.id}`}>{item.title}</Link> · {item.status}{item.active ? " · active" : ""}</p>)}
      {chosen && <History id={chosen.id} />}
    </div>
  </details>;
}

function Synthesis({ text }: { text: string }) {
  let parsed: { readiness?: { note?: string }; recurring_themes?: string[]; missing_knowledge?: string[]; next_topics?: { title: string }[] } = {};
  try { parsed = JSON.parse(text); } catch { return null; }
  return <div className="stack">
    {parsed.readiness?.note && <p>{parsed.readiness.note}</p>}
    {parsed.recurring_themes?.length ? <p className="hint">Themes: {parsed.recurring_themes.slice(0, 3).join(" · ")}</p> : null}
    {parsed.missing_knowledge?.length ? <p className="hint">Missing: {parsed.missing_knowledge.slice(0, 3).join(" · ")}</p> : null}
    {parsed.next_topics?.length ? <p className="hint">Possible next topics: {parsed.next_topics.slice(0, 3).map((topic) => topic.title).join(" · ")}</p> : null}
  </div>;
}

function History({ id }: { id: number }) {
  const rows = educationHistory(getDb(), id);
  if (!rows.length) return null;
  return <details><summary>Direction changes</summary>{rows.slice(0, 5).map((row) => <p key={row.id} className="hint">{row.at.slice(0, 16)} · {row.after}</p>)}</details>;
}
