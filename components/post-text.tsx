"use client";

import React, { useState } from "react";

export function PostText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 280;
  return (
    <div>
      <p className={long && !open ? "post-copy clamp" : "post-copy"}>{text}</p>
      {long ? (
        <button type="button" className="text-link" onClick={() => setOpen((value) => !value)}>
          {open ? "Show less" : "Show more"}
        </button>
      ) : null}
    </div>
  );
}

export function Face({ src, name }: { src?: string; name: string }) {
  const [failed, setFailed] = useState(!src);
  if (failed) return <span className="avatar lg">{name.slice(0, 1) || "?"}</span>;
  return <img className="avatar lg" src={src} alt="" onError={() => setFailed(true)} />;
}
