"use client";

import { useEffect } from "react";

const keys: Record<string, string> = {
  r: "act-reply",
  f: "act-follow",
  s: "act-save",
  n: "act-skip",
  x: "act-reject",
  l: "act-like",
  h: "act-handled",
};

export function EngageKeys() {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      const id = keys[event.key.toLowerCase()];
      if (!id) return;
      event.preventDefault();
      document.getElementById(id)?.click();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}
