"use client";

import { useState } from "react";

export function CopyButton({ targetId, label = "Copy" }: { targetId: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      className="btn"
      onClick={async () => {
        const element = document.getElementById(targetId);
        const value = element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value : "";
        try {
          await navigator.clipboard.writeText(value);
        } catch {
          if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
            element.focus();
            element.select();
            document.execCommand("copy");
          }
        }
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? "Copied" : label}
    </button>
  );
}
