"use client";

import React, { useEffect, useRef, useState } from "react";
import type { ArticleView } from "@/lib/article-status";

export function ExactField({
  saved, label, rows = 8, payload, storageKey, projectId, pick, onSaved,
}: {
  saved: string;
  label: string;
  rows?: number;
  payload: Record<string, string | number>;
  storageKey: string;
  projectId?: number;
  pick?: (view: ArticleView) => string;
  onSaved?: (text: string) => void;
}) {
  const [text, setText] = useState(saved);
  const [base, setBase] = useState(saved);
  const [state, setState] = useState("Saved");
  const textRef = useRef(saved);
  const baseRef = useRef(saved);
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function adopt(latest: string) {
    if (textRef.current !== baseRef.current || latest === textRef.current) return;
    textRef.current = latest;
    baseRef.current = latest;
    setText(latest);
    setBase(latest);
    setState("Saved");
  }

  async function persist(next: string, from: string) {
    const body = JSON.stringify({ ...payload, text: next, base: from });
    try {
      if (typeof sessionStorage !== "undefined") sessionStorage.setItem(storageKey, body);
    } catch { /* SQLite remains the saved copy. */ }
    setState("Saving");
    const response = await fetch("/api/article", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: body.length < 60000,
      signal: AbortSignal.timeout(15000),
    });
    if (response.status === 409) {
      setState("Save failed");
      return false;
    }
    if (!response.ok) {
      setState("Save failed");
      return false;
    }
    baseRef.current = next;
    setBase(next);
    setState("Saved");
    try { sessionStorage.removeItem(storageKey); } catch { /* optional */ }
    onSaved?.(next);
    return true;
  }

  useEffect(() => {
    if (textRef.current === baseRef.current && saved !== textRef.current) {
      textRef.current = saved;
      baseRef.current = saved;
      setText(saved);
      setBase(saved);
    }
  }, [saved]);

  useEffect(() => {
    if (!projectId || !pickRef.current) return;
    let cancel = false;
    async function pull() {
      const response = await fetch(`/api/article?id=${projectId}`, { cache: "no-store" });
      if (!response.ok || cancel) return;
      const view = await response.json() as ArticleView;
      const latest = pickRef.current?.(view);
      if (typeof latest === "string") adopt(latest);
    }
    void pull();
    const show = (event: PageTransitionEvent) => { if (event.persisted) void pull(); };
    const back = () => { void pull(); };
    window.addEventListener("pageshow", show);
    window.addEventListener("popstate", back);
    return () => {
      cancel = true;
      window.removeEventListener("pageshow", show);
      window.removeEventListener("popstate", back);
    };
  }, [projectId, storageKey]);

  useEffect(() => {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return;
    try {
      const pending = JSON.parse(raw) as { text?: string; base?: string };
      if (typeof pending.text === "string" && pending.text !== saved) {
        textRef.current = pending.text;
        setText(pending.text);
        void persist(pending.text, typeof pending.base === "string" ? pending.base : saved);
      }
    } catch { /* ignore a damaged local snapshot */ }
    // Recover once when this field mounts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storageKey]);

  function edit(next: string) {
    textRef.current = next;
    setText(next);
    setState("Saving");
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { void persist(next, baseRef.current); }, 350);
  }

  return <>
    <textarea className="article-editor" aria-label={label} rows={rows} value={text} onChange={(event) => edit(event.target.value)} onBlur={() => { clearTimeout(timer.current); if (textRef.current !== baseRef.current) void persist(textRef.current, baseRef.current); }} />
    <span className="hint" role="status">{state}{state === "Save failed" ? " — your text is still in the box." : ""}</span>
    {state === "Save failed" && <button type="button" className="btn" onClick={() => void persist(textRef.current, base)}>Retry save</button>}
  </>;
}
