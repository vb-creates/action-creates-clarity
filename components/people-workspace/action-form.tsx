"use client";

import React, { useActionState, useCallback, useEffect, useRef, useState } from "react";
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

export function ReplyActions({ fields, suggestions, writerEnabled, initialDraft = "", initialSent, startEditing = false }: {
  fields: Record<string, string>; suggestions: string[]; writerEnabled: boolean;
  initialDraft?: string; initialSent?: string; startEditing?: boolean;
}) {
  const key = "acc.people.reply.draft:" + fields.postId;
  const legacyKey = "acc.people.reply:" + (fields.personId || "discover") + ":" + fields.postId;
  const sentForm = "reply-sent-" + fields.postId;
  const [text, setText] = useState(initialDraft);
  const [suggestion, setSuggestion] = useState("");
  const [copyStatus, setCopyStatus] = useState("");
  const [recording, setRecording] = useState(startEditing);
  const [sentText, setSentText] = useState(initialSent ?? (startEditing ? initialDraft : ""));
  const [sentSuggestion, setSentSuggestion] = useState("");
  const [status, submit, pending] = useActionState(runPeopleAction, initial);
  const [requested, suggest, sending] = useActionState(suggestDiscoverReply, idleWriter);
  const [writer, setWriter] = useState<ReplyWriterState>(idleWriter);
  const ref = useRef<HTMLTextAreaElement>(null);
  const hasDraft = useRef(false);
  const check = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/people/reply?post=" + encodeURIComponent(fields.postId), {cache:"no-store",signal});
      if (response.ok) {
        const result = await response.json();
        if (!signal?.aborted) setWriter(result);
      }
    } catch { /* Keep the draft and allow the next status check. */ }
  }, [fields.postId]);
  useEffect(() => {
    const control = new AbortController();
    void check(control.signal);
    return () => control.abort();
  }, [check]);
  useEffect(() => { if (requested.phase !== "idle") setWriter(requested); }, [requested]);
  useEffect(() => {
    if (!["preparing","waiting"].includes(writer.phase)) return;
    const control = new AbortController();
    const timer = setInterval(() => { void check(control.signal); }, 8_000);
    return () => {clearInterval(timer);control.abort();};
  }, [check, writer.phase]);
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(key);
      if (saved !== null) {
        const draft = JSON.parse(saved);
        if (typeof draft.text === "string") {
          hasDraft.current = true;
          setText(draft.text);
          setSuggestion(typeof draft.suggestion === "string" ? draft.suggestion : "");
        }
      } else {
        const legacy = sessionStorage.getItem(legacyKey);
        if (legacy !== null) {
          hasDraft.current = true;
          setText(legacy);
        }
      }
    } catch { /* Optional page-session recovery. */ }
  }, [key, legacyKey]);
  useEffect(() => {
    if (!status.ok) return;
    try {
      sessionStorage.removeItem(key);
      sessionStorage.removeItem(legacyKey);
    } catch { /* Optional page-session recovery. */ }
    setText("");
    setSuggestion("");
    setCopyStatus("");
    setSentText("");
    setSentSuggestion("");
    setRecording(false);
  }, [status, key, legacyKey]);

  const edit = useCallback((value: string, selected: string) => {
    hasDraft.current = true;
    setText(value);
    setSuggestion(selected);
    setCopyStatus("");
    try { sessionStorage.setItem(key, JSON.stringify({text:value,suggestion:selected})); } catch { /* Keep the open editor. */ }
  }, [key]);
  useEffect(() => {
    if (writer.reply && !hasDraft.current) edit(writer.reply, writer.reply);
  }, [writer.reply, edit]);

  function select(option: string) {
    edit(option, option);
    ref.current?.focus();
  }
  async function copyReply() {
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus("Reply copied.");
    } catch {
      ref.current?.focus();
      ref.current?.select();
      setCopyStatus("Reply selected. Press Ctrl+C to copy.");
    }
  }
  return (
    <div className="stack-sm">
      <div className="row">
        <form action={suggest}>
          {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
          <button className="btn" type="submit"
            disabled={!writerEnabled || sending || ["preparing","waiting","delayed","ready"].includes(writer.phase)}>
            {sending || writer.phase === "preparing" ? "Preparing reply…" : writer.phase === "waiting" ? "Waiting for reply…" : "Suggest reply"}
          </button>
        </form>
        {(writer.phase === "waiting" || writer.phase === "delayed") && <button className="btn" type="button" onClick={() => void check()}>Check existing result</button>}
      </div>
      {!writerEnabled && <p className="hint">On-demand suggestions need the Business Buddy receiver update.</p>}
      {writer.message && <p role="status" className="hint">{writer.message}</p>}
      {writer.reply && <div className="stack-sm">
        {suggestion !== writer.reply && <details>
          <summary>Review generated suggestion</summary>
          <p className="quote small">{writer.reply}</p>
          <button className="btn" type="button" onClick={() => select(writer.reply!)}>Use suggestion</button>
        </details>}
        {writer.sources?.length ? <p className="hint">Sources used · {writer.sources.map(source => source.label).join(" · ")}</p> : null}
      </div>}
      {suggestions.length > 0 && <section aria-label="Reply suggestions" className="pp-chips">
        {suggestions.map((option, index) => <button className="pp-chip" type="button" key={option} title={option}
          onClick={() => select(option)}>
          <span className="pp-chip-num">{index + 1}</span><span className="pp-chip-text">{option}</span>
        </button>)}
      </section>}
      <label className="field">Reply
        <textarea id={"people-reply-" + fields.postId} className="textarea pp-box" ref={ref} data-hotkey="e" value={text} maxLength={10000}
          onChange={event => edit(event.target.value, suggestion)} />
      </label>
      <form id={sentForm} action={submit} hidden>
        {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        <input type="hidden" name="text" value={text} />
        <input type="hidden" name="suggestion" value={suggestion} />
      </form>
      <div className="row">
        <button className="btn btn-primary" type="button" onClick={() => void copyReply()} disabled={!text.trim()}>Copy reply</button>
        <button className="btn" type="submit" form={sentForm} data-hotkey="d" disabled={!text.trim() || pending}>
          {pending && !recording ? "Recording…" : "I replied"}
        </button>
        <button className="btn btn-ghost btn-sm" type="button" aria-expanded={recording} onClick={() => {
          setSentText(current => current.trim() ? current : text);
          setSentSuggestion(suggestion);
          setRecording(true);
        }}>
          I changed it on X
        </button>
      </div>
      {copyStatus && <p className="hint" role="status">{copyStatus}</p>}
      {recording && <form action={submit} className="stack-sm">
        {Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        <input type="hidden" name="suggestion" value={sentSuggestion} />
        <label className="field">What you sent on X
          <textarea autoFocus className="textarea pp-box" name="text" value={sentText} maxLength={10000}
            onChange={event => setSentText(event.target.value)} required />
        </label>
        <button className="btn btn-primary" type="submit" disabled={!sentText.trim() || pending}>
          {pending ? "Recording…" : "Record sent reply"}
        </button>
      </form>}
      <p className="hint">Click the post to open it on X. I replied records this draft. ACC also records the reply when it syncs.</p>
      {status.message && <p role="status" className={status.ok ? "hint" : "banner banner-warn"}>{status.message}</p>}
    </div>
  );
}
