import React from "react";
import { parseXPostUrl } from "@/lib/text";
import { safeSourceUrl } from "@/lib/people-workspace/view";

export function XPost({ url, text, name, at, id, hotkey, compact, label }: {
  url: string; text: string; name?: string; at?: string; id?: string; hotkey?: string; compact?: boolean; label?: string;
}) {
  const date = at && Number.isFinite(Date.parse(at)) ? new Intl.DateTimeFormat("en-IN", {
    day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata",
  }).format(new Date(at)) : "";
  let post: ReturnType<typeof parseXPostUrl>;
  try {
    post = parseXPostUrl(url);
    if (id && post.statusId !== id) throw Error("Mismatched post");
  } catch {
    return <div className="stack-sm">
      {date && <time className="muted tiny" dateTime={at}>{date}</time>}
      <p className="pp-event-text small">{text}</p>
      {!id && safeSourceUrl(url) && <a href={url} target="_blank" rel="noopener noreferrer">Original link</a>}
    </div>;
  }
  return (
    <a className={compact ? "pp-x-post pp-x-post-preview" : "pp-x-post"} href={post.url} target="_blank"
      rel="noopener noreferrer" data-hotkey={hotkey} title={label ?? "Open this post on X"}>
      {!compact && <span className="pp-x-meta">
        <span><strong>{name || (post.handle === "i" ? "X post" : "@" + post.handle)}</strong>
          {name && post.handle !== "i" && <span className="muted"> · @{post.handle}</span>}
          {date && <time className="muted" dateTime={at}> · {date}</time>}
        </span>
        <span className="muted" aria-hidden="true">X ↗</span>
      </span>}
      <span className={compact ? "pp-x-text clamp-2" : "pp-x-text"}>{text.replace(/&amp;/g, "&")}</span>
    </a>
  );
}
