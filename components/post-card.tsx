"use client";

import { useState } from "react";
import { confirmPostedAction, dismissSlotAction, postSlotAction } from "@/app/work-actions";

export function PostCard({
  id,
  name,
  handle,
  avatarUrl,
  text,
  purpose,
  slotLabel,
  awaiting,
}: {
  id: number;
  name: string;
  handle: string;
  avatarUrl: string;
  text: string;
  purpose: string;
  slotLabel: string;
  awaiting: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const long = text.length > 280;
  const shown = !long || open ? text : `${text.slice(0, 280).trim()}…`;

  return (
    <article className="post-card">
      <div className="post-top">
        <div className="post-author">
          {avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="avatar" src={avatarUrl} alt="" />
          ) : (
            <span className="avatar" aria-hidden="true">{(name || "?").slice(0, 1).toUpperCase()}</span>
          )}
          <div>
            <strong>{name || "You"}</strong>
            {handle ? <div className="handle">@{handle}</div> : null}
          </div>
        </div>
        <form action={dismissSlotAction}>
          <input type="hidden" name="id" value={id} />
          <button className="dismiss" type="submit" aria-label="Dismiss">×</button>
        </form>
      </div>
      {editing ? (
        <form action={postSlotAction} className="stack">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="draft" value={text} />
          <textarea name="final" rows={8} defaultValue={text} required />
          <div className="actions">
            <button className="btn" type="submit" name="intent" value="save">Save</button>
            <button className="btn quiet" type="button" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      ) : (
        <p className="post-body">
          {shown}{" "}
          {long ? (
            <button className="text-btn" type="button" onClick={() => setOpen((value) => !value)}>
              {open ? "Show less" : "Show more"}
            </button>
          ) : null}
        </p>
      )}
      <div className="post-meta">
        <span className="chip">{purpose}</span>
        <span className="chip quiet">{slotLabel}</span>
      </div>
      {awaiting ? (
        <form action={confirmPostedAction} className="confirm">
          <input type="hidden" name="id" value={id} />
          <span>Did you post it?</span>
          <button className="btn primary" type="submit" name="answer" value="yes">Yes</button>
          <button className="btn" type="submit" name="answer" value="no">Not yet</button>
        </form>
      ) : (
        <div className="post-actions">
          <button className="btn" type="button" onClick={() => setEditing(true)}>Edit</button>
          <form action={postSlotAction}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="draft" value={text} />
            <input type="hidden" name="final" value={text} />
            <button className="btn primary" type="submit" name="intent" value="open">Post on X</button>
          </form>
        </div>
      )}
    </article>
  );
}
