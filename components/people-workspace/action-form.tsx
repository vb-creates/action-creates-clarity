"use client";

import { useActionState, useCallback, useEffect, useRef, useState } from "react";
import { runPeopleAction, suggestDiscoverReply } from "@/app/people/workspace-actions";
import type { ReplyWriterState } from "@/lib/people-workspace/reply-writer";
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

const idleWriter: ReplyWriterState = {phase:"idle"};

export function ReplyActions({ fields, suggestions, writerEnabled }: { fields: Record<string, string>; suggestions: string[]; writerEnabled?: boolean }) {
  const discover = writerEnabled !== undefined;
  const key = "acc.people.reply:" + (fields.personId || "discover") + ":" + fields.postId;
  const [text, setText] = useState("");
  const [suggestion, setSuggestion] = useState("");
  const [status, submit, pending] = useActionState(runPeopleAction, initial);
  const [requested, suggest, sending] = useActionState(suggestDiscoverReply, idleWriter);
  const [writer, setWriter] = useState<ReplyWriterState>(idleWriter);
  const ref = useRef<HTMLTextAreaElement>(null);
  const check = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/people/reply?post=" + encodeURIComponent(fields.postId), {cache:"no-store",signal});
      if (response.ok) setWriter(await response.json());
    } catch { /* Keep the draft and allow the next status check. */ }
  }, [fields.postId]);
  useEffect(() => {
    if (!discover) return;
    const control = new AbortController();
    void check(control.signal);
    return () => control.abort();
  }, [discover, check]);
  useEffect(() => { if (requested.phase !== "idle") setWriter(requested); }, [requested]);
  useEffect(() => {
    if (!discover || !["preparing","waiting"].includes(writer.phase)) return;
    const control = new AbortController();
    const timer = setInterval(() => { void check(control.signal); }, 8_000);
    return () => {clearInterval(timer);control.abort();};
  }, [discover, check, writer.phase]);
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
  function select(option: string) {
    setSuggestion(option);
    edit(option);
    ref.current?.focus();
  }
  const url = "https://x.com/intent/post?" + new URLSearchParams({ in_reply_to: fields.postId, text });
  return (
    <form action={submit} className="stack-sm">
      {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <input type="hidden" name="suggestion" value={suggestion} />
      {discover && <div className="row">
        <button className="btn" type="submit" formAction={suggest} formNoValidate
          disabled={!writerEnabled || sending || ["preparing","waiting","delayed","ready"].includes(writer.phase)}>
          {sending || writer.phase === "preparing" ? "Preparing reply…" : writer.phase === "waiting" ? "Waiting for Business Buddy…" : "Suggest reply"}
        </button>
        {writer.phase === "delayed" && <button className="btn" type="button" onClick={() => void check()}>Check existing result</button>}
      </div>}
      {discover && !writerEnabled && <p className="hint">On-demand suggestions need the Business Buddy receiver update.</p>}
      {writer.message && <p role="status" className="hint">{writer.message}</p>}
      {writer.reply && <div className="stack-sm">
        <p className="quote small">{writer.reply}</p>
        <button className="btn" type="button" onClick={() => select(writer.reply!)}>Use suggestion</button>
        {writer.sources?.length ? <p className="hint">Sources used · {writer.sources.map(source => source.label).join(" · ")}</p> : null}
      </div>}
      {suggestions.length > 0 && <section aria-label="Reply suggestions" className="pp-chips">
        {suggestions.map((option, index) => <button className="pp-chip" type="button" key={option} title={option}
          onClick={() => select(option)}>
          <span className="pp-chip-num">{index + 1}</span><span className="pp-chip-text">{option}</span>
        </button>)}
      </section>}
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
