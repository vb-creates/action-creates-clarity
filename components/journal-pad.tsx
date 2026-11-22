"use client";

import React, { useRef, useState } from "react";
import { journalAction } from "@/app/content/actions";

export function JournalPad({ id, body }: { id: number; body: string }) {
  const box = useRef<HTMLTextAreaElement>(null);
  const [selected, setSelected] = useState("");
  function capture() {
    const el = box.current;
    if (!el) return;
    setSelected(el.value.slice(el.selectionStart, el.selectionEnd));
  }
  return (
    <form action={journalAction} className="stack">
      <input type="hidden" name="id" value={id || ""} />
      <input type="hidden" name="selected" value={selected} />
      <textarea
        ref={box}
        name="body"
        aria-label="What's on your mind?"
        rows={10}
        defaultValue={body}
        onSelect={capture}
      />
      <div className="tool-row">
        <button className="btn primary" type="submit" name="intent" value="pull">Pull selected text into Idea Bank</button>
        <button className="btn" type="submit" name="intent" value="new">New entry</button>
        <span className="hint">No length limit. Highlight a line, then pull it. Highlighted lines that are already ideas stay once.</span>
      </div>
    </form>
  );
}
