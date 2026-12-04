"use client";

import React, { useEffect, useReducer, useRef, useState } from "react";
import { pullJournalIdea } from "@/app/content/actions";
import { JournalWriter, type Draft } from "@/lib/journal-writer";
import { istDate } from "@/lib/ist";

type Entry = { id: number; day: string; body: string; source: string };
const pendingKey = "acc.journal.pending.v1";
const activeKey = "acc.journal.active.v1";
const keyOf = (row: Entry) => row.source.startsWith("draft:") ? row.source : `id:${row.id}`;
const fresh = (body = ""): Draft => ({ key: "draft:" + crypto.randomUUID(), base: null, body });
type Session = { writer: JournalWriter; entries: Entry[]; edited: boolean };
let current: Session | undefined;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((fn) => fn());

function stored(key: string) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}
function start(draft: Draft, entries: Entry[], edited = false) {
  const session: Session = { entries, edited, writer: new JournalWriter(draft, async (change) => {
    const body = JSON.stringify(change);
    const response = await fetch("/api/journal", {
      method: "POST", headers: { "Content-Type": "application/json" }, body,
      signal: AbortSignal.timeout(15000), keepalive: new Blob([body]).size < 60000,
    });
    if (!response.ok) throw new Error(response.status === 409 ? "conflict" : "save");
    const { id } = await response.json();
    if (!Number.isSafeInteger(id) || id <= 0) throw new Error("save");
    const previous = session.entries.find((row) => row.id === id);
    session.entries = [{ id, day: previous?.day ?? istDate(), source: previous?.source ?? change.key, body: change.body },
      ...session.entries.filter((row) => row.id !== id)];
  }, () => {
    if (session !== current) return;
    try {
      if (session.writer.state === "Saved") sessionStorage.removeItem(pendingKey);
      else sessionStorage.setItem(pendingKey, JSON.stringify(draft));
    } catch { /* SQLite saves still run when browser storage is unavailable. */ }
    notify();
  }) };
  current = session;
  try { sessionStorage.setItem(activeKey, draft.key); } catch { /* optional recovery storage */ }
  notify();
  return session;
}
function openEntry(row: Entry | undefined, entries: Entry[]) {
  return start(row ? { key: keyOf(row), base: row.body, body: row.body } : fresh(), entries);
}
function dirty(s: Session) { return s.edited && s.writer.state !== "Saved"; }

export function JournalPad({ requestedId, past, ideaForm }: { requestedId?: number; past: Entry[]; ideaForm: React.ReactNode }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const [ready, setReady] = useState(false);
  const [selected, setSelected] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    let cancelled = false;
    setReady(false);
    listeners.add(redraw);
    async function load() {
      let rows = past;
      try {
        const response = await fetch("/api/journal", { cache: "no-store" });
        if (response.ok) rows = await response.json();
      } catch { /* The server-rendered list is a database snapshot. */ }
      if (cancelled) return;
      if (!current || !dirty(current)) {
        const raw = stored(pendingKey);
        let pending: Draft | undefined;
        if (raw) { try { pending = JSON.parse(raw); } catch { /* no usable snapshot */ } }
        if (pending && typeof pending.body === "string" && typeof pending.key === "string") {
          void start(pending, rows, true).writer.flush();
        } else {
          openEntry(rows.find((row) => row.id === requestedId) ??
            rows.find((row) => keyOf(row) === stored(activeKey)) ?? rows[0], rows);
        }
      }
      setReady(true);
    }
    void load();
    const flush = () => { if (current && dirty(current)) void current.writer.flush(); };
    const hidden = () => { if (document.visibilityState === "hidden") flush(); };
    const leaving = (event: BeforeUnloadEvent) => {
      if (current && dirty(current)) { flush(); event.preventDefault(); event.returnValue = ""; }
    };
    const navigate = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || link.origin !== location.origin || link.target ||
        event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !current || !dirty(current)) return;
      event.preventDefault();
      event.stopPropagation();
      void current.writer.flush().then((ok) => { if (ok) location.assign(link.href); });
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", leaving);
    document.addEventListener("visibilitychange", hidden);
    document.addEventListener("click", navigate, true);
    return () => {
      cancelled = true; listeners.delete(redraw);
      window.removeEventListener("pagehide", flush); window.removeEventListener("beforeunload", leaving);
      document.removeEventListener("visibilitychange", hidden); document.removeEventListener("click", navigate, true);
      flush();
    };
  }, [requestedId, past]);
  const session = ready ? current : undefined;
  const writer = session?.writer;
  async function choose(row?: Entry) {
    if (!session || (dirty(session) && !(await session.writer.flush()))) return;
    setSelected("");
    const url = new URL(location.href);
    url.searchParams.delete("entry");
    if (url.href !== location.href) window.history.replaceState(window.history.state, "", url);
    if (row) openEntry(session.entries.find((item) => item.id === row.id) ?? row, session.entries);
    else await start(fresh(), session.entries, true).writer.flush();
  }
  return <>
    <section className="card stack">
      <p className="kicker">Journal entry</p>
      <h2>What's on your mind?</h2>
      <textarea ref={box} aria-label="What's on your mind?" rows={10} disabled={!session}
        value={writer?.draft.body ?? ""} onChange={(event) => {
          if (session) { session.edited = true; session.writer.edit(event.target.value); }
        }} onSelect={() => { const el = box.current; setSelected(el?.value.slice(el.selectionStart, el.selectionEnd) ?? ""); }} />
      <span className="hint" role="status">{writer?.state ?? "Loading"}</span>
      {writer?.state === "Save failed" && (writer.conflict
        ? <button className="btn" onClick={() => { if (session) void start(fresh(writer.draft.body), session.entries, true).writer.flush(); }}>Keep my text as a separate entry</button>
        : <button className="btn" onClick={() => void writer.flush()}>Retry save</button>)}
      <div className="tool-row">
        <button className="btn primary" disabled={!selected} onClick={async () => {
          if (writer && await writer.flush()) await pullJournalIdea(selected);
        }}>Pull selected text into Idea Bank</button>
        <button className="btn" disabled={!session} onClick={() => void choose()}>New entry</button>
      </div>
      {ideaForm}
    </section>
    <aside className="stack"><section className="card"><h2>Past entries</h2>
      {(session?.entries ?? past).map((item) => <p key={item.id}><button className="text-link" onClick={() => void choose(item)}>{item.day} · {item.body.slice(0, 90) || "Blank entry"}</button></p>)}
      {!(session?.entries ?? past).length && <p className="hint">Your saved entries appear here.</p>}
    </section></aside>
  </>;
}
