"use client";

import { useState } from "react";

const toastFor = {
  reply: "Draft copied and opened as a reply",
  post: "Draft copied, paste it under the post",
  copy: "Draft copied",
};

export function DraftLabel({ href, text, label, mode }: { href: string; text: string; label: string; mode: "reply" | "post" | "copy" }) {
  const [toast, setToast] = useState("");

  async function copy() {
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      copied = copyWithCommand(text);
    }
    setToast(copied ? toastFor[mode] : "Could not copy the draft");
    window.setTimeout(() => setToast(""), 2500);
  }

  return (
    <>
      {href ? (
        <a className="draft-label" href={href} title={text} target="_blank" rel="noopener noreferrer" onClick={() => void copy()}>{label}</a>
      ) : (
        <button type="button" className="draft-label" onClick={() => void copy()}>{label}</button>
      )}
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
