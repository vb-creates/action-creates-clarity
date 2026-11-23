"use client";

import { useEffect, useState } from "react";

// Keep edits made between explicit saves when navigating away from Write in this tab.
export function useWriteBuffer(scope: string, initial: string) {
  const [text, setText] = useState(initial);
  const [edited, setEdited] = useState(false);
  const [recovery, setRecovery] = useState("");
  const [warning, setWarning] = useState("");
  const key = "acc.write.buffer:" + scope;
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) {
        const saved = JSON.parse(raw);
        if (typeof saved.text === "string") {
          if (saved.base === initial) { setText(saved.text); setEdited(true); }
          else if (saved.text !== initial) setRecovery(saved.text);
        }
      }
    } catch { setWarning("Browser recovery is unavailable. Save this draft before leaving."); }
  }, [key, initial]);
  function edit(value: string) {
    setEdited(true);
    setText(value);
    try { sessionStorage.setItem(key, JSON.stringify({ base: initial, text: value })); }
    catch { setWarning("Browser recovery is unavailable. Save this draft before leaving."); }
  }
  return { text, edit, edited, warning, recovery };
}
