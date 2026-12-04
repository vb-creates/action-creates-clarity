"use client";

import { useState } from "react";

/** Copies `text` (or the current value of the field with id `fromId`) to the clipboard. */
export function CopyButton({
  text,
  fromId,
  label = "Copy",
  className = "btn btn-sm",
}: {
  text?: string;
  fromId?: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    const field = fromId ? (document.getElementById(fromId) as HTMLTextAreaElement | null) : null;
    const value = field ? field.value : (text ?? "");
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <button type="button" className={className} onClick={copy}>
      {copied ? "Copied" : label}
    </button>
  );
}
