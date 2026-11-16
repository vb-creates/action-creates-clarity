"use client";

import { useEffect } from "react";
import { useTap } from "@/components/people-taps";

export function EngageKeys({ doneId }: { doneId: string }) {
  const tap = useTap();
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable) return;
      const key = event.key.toLowerCase();
      if (key === "j" || key === "n") {
        event.preventDefault();
        tap?.go("next");
      } else if (key === "b" || key === "k") {
        event.preventDefault();
        tap?.go("back");
      } else if (key === "s") {
        event.preventDefault();
        tap?.go("skip");
      } else if (key === "u") {
        event.preventDefault();
        tap?.go("undo");
      } else if (key === "d") {
        event.preventDefault();
        document.getElementById(doneId)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [doneId, tap]);
  return null;
}
