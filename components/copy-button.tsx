"use client";

import React, { useState } from "react";

export function CopyButton({ targetId, text, label = "Copy", compact = false }: { targetId?: string; text?: string; label?: string; compact?: boolean }) {
  const [copied, setCopied] = useState(false);

  return (
    <button
      type="button"
      className={compact ? "icon-btn" : "btn"}
      aria-label={label}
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
      {copied ? "Copied" : compact ? (
        <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5" y="5" width="8" height="8" rx="1.2" fill="none" stroke="currentColor" strokeWidth="1.4" /><path d="M3 10.5V3.5h7" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
      ) : label}
    </button>
  );
}
