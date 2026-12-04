"use client";

import { useState } from "react";
import { trendAction } from "@/app/work-actions";

export function TrendCard({
  id,
  stage,
  title,
  summary,
  sources,
  draft,
  slotLabel,
}: {
  id: number;
  stage: string;
  title: string;
  summary: string;
  sources: string[];
  draft: string;
  slotLabel: string;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <article className="post-card trend-card">
      <div className="post-top">
        <span className={`stage ${stage.toLowerCase()}`}>{stage}</span>
        <time>{slotLabel}</time>
      </div>
      <h3>{title}</h3>
      <p className="post-body">{summary}</p>
      <ul className="sources">
        {sources.map((source) => <li key={source}>{source}</li>)}
      </ul>
      {editing ? (
        <form action={trendAction} className="stack">
          <input type="hidden" name="id" value={id} />
          <textarea name="final" rows={5} defaultValue={draft} required />
          <div className="post-actions">
            <button className="btn" type="submit" name="intent" value="save">Save</button>
            <button className="btn ghost" type="button" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      ) : (
        <p className="draft-line">{draft}</p>
      )}
      <div className="post-actions">
        <button className="text-btn" type="button" onClick={() => setEditing(true)}>Edit</button>
        <form action={trendAction}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="final" value={draft} />
          <button className="btn primary" type="submit" name="intent" value="open">Post on X</button>
        </form>
      </div>
    </article>
  );
}
