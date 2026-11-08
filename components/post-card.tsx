"use client";

import { useState } from "react";
import { dismissSlotAction, postSlotAction } from "@/app/work-actions";

export function PostCard({
  id,
  name,
  handle,
  text,
  purpose,
  slotLabel,
}: {
  id: number;
  name: string;
  handle: string;
  text: string;
  purpose: string;
  slotLabel: string;
}) {
  const [editing, setEditing] = useState(false);

  return (
    <article className="post-card">
      <div className="post-top">
        <div className="post-author">
          <span className="avatar">{(name || "V").slice(0, 2).toUpperCase() === "VB" ? "VB" : (name || "?").slice(0, 1)}</span>
          <div>
            <strong>{name || "You"}</strong>
            {handle ? <span className="handle">@{handle}</span> : null}
          </div>
        </div>
        <time>{slotLabel}</time>
      </div>
      {editing ? (
        <form action={postSlotAction} className="stack">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="draft" value={text} />
          <textarea name="final" rows={7} defaultValue={text} required />
          <div className="post-actions">
            <button className="btn" type="submit" name="intent" value="save">Save</button>
            <button className="btn ghost" type="button" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      ) : (
        <p className="post-body">{text}</p>
      )}
      <div className="post-actions">
        <span className="chip">{purpose}</span>
        <span className="action-cluster">
          <button className="text-btn" type="button" onClick={() => setEditing(true)}>Edit</button>
          <form action={postSlotAction}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="draft" value={text} />
            <input type="hidden" name="final" value={text} />
            <button className="btn primary" type="submit" name="intent" value="open">Post on X</button>
          </form>
          <form action={dismissSlotAction}>
            <input type="hidden" name="id" value={id} />
            <button className="dismiss" type="submit" aria-label="Dismiss">×</button>
          </form>
        </span>
      </div>
    </article>
  );
}
