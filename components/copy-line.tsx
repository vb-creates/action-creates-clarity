"use client";

import { useState } from "react";

export function CopyLine({ text }: { text: string }) {
  const [note, setNote] = useState("");
  return (
    <p>
      <code>{text}</code>{" "}
      <button type="button" className="btn" onClick={() => {
        const area = document.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.left = "-9999px";
        document.body.appendChild(area);
        area.select();
        document.execCommand("copy");
        area.remove();
        void navigator.clipboard?.writeText(text);
        setNote("Copied");
      }}>Copy</button>
      {note ? <span className="hint"> {note}</span> : null}
    </p>
  );
}
