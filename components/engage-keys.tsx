"use client";

import { useEffect } from "react";

export function EngageKeys({ nextHref, doneId }: { nextHref: string; doneId: string }) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable) return;
      const key = event.key.toLowerCase();
      if (key === "j" || key === "n" || key === "s") {
        event.preventDefault();
        window.location.assign(nextHref);
      } else if (key === "d") {
        event.preventDefault();
        document.getElementById(doneId)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nextHref, doneId]);
  return null;
}
