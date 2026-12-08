import React, { type ReactNode } from "react";
import type { MediaItem } from "@/lib/content";
import { Face, PostText } from "@/components/post-text";

export function XStudyCard({
  id,
  name,
  handle,
  avatarUrl,
  text,
  media = [],
  ago,
  likes,
  reposts,
  badge,
  href,
  measured,
  example = false,
  quoteHandle = "",
  openInAcc,
  expanded = false,
  children,
}: {
  id?: string;
  name: string;
  handle: string;
  avatarUrl?: string;
  text: string;
  media?: MediaItem[];
  ago: string;
  likes: number | null;
  reposts: number | null;
  badge: string;
  href: string;
  measured?: string;
  example?: boolean;
  quoteHandle?: string;
  openInAcc?: {href:string;label:string};
  expanded?: boolean;
  children?: ReactNode;
}) {
  const shot = media[0];
  return (
    <article id={id} className={expanded ? "study-card study-card-expanded" : "study-card"} data-person={handle}>
      {openInAcc ? <a className="card-open" href={openInAcc.href} aria-label={openInAcc.label} /> : !expanded && href ? <a className="card-open" href={href} target="_blank" rel="noopener noreferrer" aria-label={`Open @${handle} on X`} /> : null}
      <div className="identity">
        <Face src={avatarUrl} name={name} />
        <div>
          <strong>{name}</strong>
          <p className="hint">@{handle}{ago ? ` · ${ago}` : ""}</p>
        </div>
      </div>
      {expanded || openInAcc ? <p className={expanded ? "post-copy" : "post-copy clamp"}>{text}</p> : <PostText text={text} />}
      {quoteHandle ? <p className="hint">Quotes a post by @{quoteHandle}</p> : null}
      {shot ? (
        <div className={expanded ? undefined : "study-shot"}>
          {shot.type === "video" ? (
            <a className="x-video" href={href} target="_blank" rel="noopener noreferrer">
              <img src={shot.preview || shot.url} alt="" />
              <span className="play" aria-hidden="true">▶</span>
            </a>
          ) : (
            <div className="x-media">
              {media.filter((item) => item.type === "photo").map((item) => <img key={item.url} src={item.url} alt="" />)}
            </div>
          )}
        </div>
      ) : null}
      <div className="study-foot">
        {likes == null ? null : <span>{compact(likes)} likes</span>}
        {reposts == null ? null : <span>{compact(reposts)} reposts</span>}
        {badge ? <span className="x-badge">{badge}</span> : null}
        {example ? <span className="tag">Example data</span> : null}
        {href ? <a className="icon-btn" href={href} target="_blank" rel="noopener noreferrer" aria-label="Open on X">𝕏</a> : null}
      </div>
      {children}
      {measured ? (
        <details className="how-measured">
          <summary>how measured</summary>
          <p>{measured}</p>
        </details>
      ) : null}
    </article>
  );
}

function compact(value: number): string {
  if (value < 1000) return String(value);
  const thousands = value / 1000;
  const shown = thousands >= 10 ? String(Math.round(thousands)) : String(Math.round(thousands * 10) / 10);
  return `${shown}K`;
}
