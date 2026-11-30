"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { runPeopleAction } from "@/app/people/workspace-actions";
import { SKIP_GROUPS } from "@/lib/taste-shared";

const initial = { ok: false, message: "" };

export function PeopleActionForm({ fields, children, label, primary = false, disabled = false, hotkey }: {
  fields: Record<string, string>; children?: React.ReactNode; label: string; primary?: boolean; disabled?: boolean; hotkey?: string;
}) {
  const [status, submit, pending] = useActionState(runPeopleAction, initial);
  return (
    <form action={submit} className="stack-sm">
      {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      {children}
      <button className={primary ? "btn btn-primary" : "btn"} type="submit" data-hotkey={hotkey} disabled={disabled || pending}>
        {pending ? "Working…" : label}
      </button>
      {status.message && <p role="status" className={status.ok ? "hint" : "banner banner-warn"}>{status.message}</p>}
    </form>
  );
}

export function SkipChoices({ fields }: { fields: Record<string, string> }) {
  return (
    <details>
      <summary>Skip</summary>
      <PeopleActionForm fields={fields} label="Confirm skip">
        <label className="field">
          Reason
          <select className="input" name="reason" defaultValue="" required>
            <option value="" disabled>Choose a reason</option>
            {SKIP_GROUPS.map(group => <optgroup key={group.id} label={group.label}>
              {group.reasons.map(reason => <option key={reason}>{reason}</option>)}
            </optgroup>)}
          </select>
        </label>
      </PeopleActionForm>
    </details>
  );
}

export function ReplyActions({ fields, suggestions }: { fields: Record<string, string>; suggestions: string[] }) {
  const key = "acc.people.reply:" + fields.personId + ":" + fields.postId;
  const [text, setText] = useState("");
  const [suggestion, setSuggestion] = useState("");
  const [status, submit, pending] = useActionState(runPeopleAction, initial);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    try { setText(sessionStorage.getItem(key) || ""); } catch { /* Optional page-session recovery. */ }
  }, [key]);
  useEffect(() => {
    if (!status.ok) return;
    try { sessionStorage.removeItem(key); } catch { /* Optional page-session recovery. */ }
    setText("");
    setSuggestion("");
  }, [status, key]);

  function edit(value: string) {
    setText(value);
    try { sessionStorage.setItem(key, value); } catch { /* The open editor still retains the text. */ }
  }
  const url = "https://x.com/intent/post?" + new URLSearchParams({ in_reply_to: fields.postId, text });
  return (
    <form action={submit} className="stack-sm">
      {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <input type="hidden" name="suggestion" value={suggestion} />
      {suggestions.length > 0 && <div className="pp-chips">
        {suggestions.map((option, index) => <button className="pp-chip" type="button" key={option} title={option}
          onClick={() => { setSuggestion(option); edit(option); ref.current?.focus(); }}>
          <span className="pp-chip-num">{index + 1}</span><span className="pp-chip-text">{option}</span>
        </button>)}
      </div>}
      <label className="field">Reply
        <textarea className="textarea pp-box" ref={ref} name="text" data-hotkey="e" value={text} maxLength={10000}
          onChange={event => edit(event.target.value)} required />
      </label>
      <div className="row">
        <a className="btn btn-primary" href={url} target="_blank" rel="noopener noreferrer" data-hotkey="o">Open reply on X</a>
        <button className="btn" type="submit" data-hotkey="d" disabled={!text.trim() || pending}>{pending ? "Recording…" : "I replied"}</button>
      </div>
      <p className="hint">Send on X, then confirm here using the exact words you sent.</p>
      {status.message && <p role="status" className={status.ok ? "hint" : "banner banner-warn"}>{status.message}</p>}
    </form>
  );
}
