"use client";

import { useEffect } from "react";
import { useTap } from "@/components/people-taps";
import { peopleKeyIntent, type PeopleKeyMode } from "@/lib/people-keys";

export function EngageKeys({ mode, fields = {} }: { mode: PeopleKeyMode; fields?: Record<string, string> }) {
  const tap = useTap();
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || target?.isContentEditable) return;
      const intent = peopleKeyIntent(event.key, mode);
      if (!intent) return;
      event.preventDefault();
      tap?.go(intent, fields);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fields, mode, tap]);
  return null;
}
