"use client";

import { useState } from "react";

const TOAST = "Draft copied, paste it under the post";

export function DraftLabel({ href, prefilled, text, label }: { href: string; prefilled: string; text: string; label: string }) {
  const [toast, setToast] = useState("");
  const post = href;
  const filled = prefilled;

  async function copy() {
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      copied = copyWithCommand(text);
    }
    setToast(copied ? TOAST : "Could not copy the draft");
    window.setTimeout(() => setToast(""), 2500);
  }

  return (
    <>
      {post ? (
        <a className="draft-label" href={post} title={text} target="_blank" rel="noopener noreferrer" onClick={() => void copy()}>{label}</a>
      ) : (
        <button type="button" className="draft-label" onClick={() => void copy()}>{label}</button>
      )}
      {filled ? <a className="prefilled" href={filled} target="_blank" rel="noopener noreferrer" aria-label="Prefilled reply">prefilled</a> : null}
      {toast ? <span className="toast" role="status">{toast}</span> : null}
    </>
  );
}

function copyWithCommand(value: string): boolean {
  const area = document.createElement("textarea");
  area.value = value;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.left = "-9999px";
  document.body.appendChild(area);
  area.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  area.remove();
  return copied;
}
