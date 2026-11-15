"use client";

import { useState } from "react";

export function CopyButton({ targetId, text, label = "Copy" }: { targetId?: string; text?: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      className="btn"
      onClick={async () => {
        const element = targetId ? document.getElementById(targetId) : null;
        const value = text ?? (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element.value : "");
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
