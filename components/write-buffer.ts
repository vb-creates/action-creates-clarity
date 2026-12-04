"use client";

import { useEffect, useRef, useState } from "react";

// Keep edits made between explicit saves when navigating away from Write in this tab.
export function useWriteBuffer(scope: string, initial: string) {
  const [text, setText] = useState(initial);
  const [edited, setEdited] = useState(false);
  const [origin,setOrigin]=useState("");
  const [recovery, setRecovery] = useState("");
  const [warning, setWarning] = useState("");
  const editorRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      editorRef.current?.focus({ preventScroll: true });
      editorRef.current?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [scope]);
  const key = "acc.write.buffer:" + scope;
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) {
        const saved = JSON.parse(raw);
        if (typeof saved.text === "string") {
          if (saved.base === initial) { setText(saved.text); setOrigin(typeof saved.origin==="string" ? saved.origin : ""); setEdited(true); }
          else if (saved.text !== initial) setRecovery(saved.text);
        }
      }
    } catch { setWarning("Browser recovery is unavailable. Save this draft before leaving."); }
  }, [key, initial]);
  function edit(value: string, sourceId="") {
    setOrigin(sourceId);
    setEdited(true);
    setText(value);
    try { sessionStorage.setItem(key, JSON.stringify({ base: initial, text: value, origin:sourceId })); }
    catch { setWarning("Browser recovery is unavailable. Save this draft before leaving."); }
  }
  return { origin, editorRef, text, edit, edited, warning, recovery };
}
