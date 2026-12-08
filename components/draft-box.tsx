"use client";

import { useState, useTransition } from "react";
import { markSentAction } from "@/app/content/actions";
import { useWriteBuffer } from "./write-buffer";
import { postIntent } from "@/lib/post-link";

export function DraftBox({ initial, avatar, sentText = "", waiting = false, confirmedUrl = "" }: { initial: string; avatar?: string; sentText?: string; waiting?: boolean; confirmedUrl?: string }) {
  const { editorRef, text, edit, warning, recovery } = useWriteBuffer("main", initial);
  const [sentNow, setSentNow] = useState("");
  const [pending, start] = useTransition();
  const same = text.trim() === sentText.trim() && sentText.trim() !== "";
  const justSent = sentNow !== "" && text.trim() === sentNow;
  function post() {
    const body = text.trim();
    if (!body) return;
    window.open(postIntent(body), "_blank", "noopener,noreferrer");
    setSentNow(body);
    start(() => { void markSentAction(body); });
  }
  return (
    <div className="x-compose">
      <div className="identity">
        {avatar ? <img className="avatar" src={avatar} alt="" /> : <span className="avatar">V</span>}
        <div>
          <strong>Vaibhav</strong>
          <p className="hint">@VaibhavCreates</p>
        </div>
      </div>
      <textarea ref={editorRef} id="write-editor" name="draft" aria-label="My draft in my words" rows={8} value={text} onChange={(event) => edit(event.target.value)} />
      {recovery && <details><summary>Recover earlier unsaved text</summary><p className="post-copy">{recovery}</p></details>}
      {warning && <p role="alert">{warning}</p>}
      <p className="hint compose-count">{text.length} characters · no quota</p>
      <button className="btn primary" type="button" onClick={post} disabled={!text.trim() || pending}>Post on X</button>
      {!confirmedUrl && (justSent || (waiting && same)) ? <p className="hint">sent to X, waiting for sync</p> : null}
      {confirmedUrl && (same || justSent) ? <a href={confirmedUrl} target="_blank" rel="noopener noreferrer">{confirmedUrl}</a> : null}
      <p className="hint">ACC does not post. This opens X with your words so you can post them.</p>
    </div>
  );
}
