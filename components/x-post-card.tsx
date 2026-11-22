import type { ReactNode } from "react";
import type { MediaItem } from "@/lib/content";
import { Face, PostText } from "@/components/post-text";

export function XStudyCard({
  name,
  handle,
  avatarUrl,
  text,
  media = [],
  posted,
  views,
  replies,
  reposts,
  likes,
  bookmarks,
  badge,
  pattern,
  href,
  measured,
  example = false,
  quoteHandle = "",
  children,
}: {
  name: string;
  handle: string;
  avatarUrl?: string;
  text: string;
  media?: MediaItem[];
  posted: string;
  views: number | null;
  replies: number | null;
  reposts: number | null;
  likes: number | null;
  bookmarks: number | null;
  badge: string;
  pattern: string;
  href: string;
  measured?: string;
  example?: boolean;
  quoteHandle?: string;
  children?: ReactNode;
}) {
  const counts = [
    ["replies", replies],
    ["reposts", reposts],
    ["likes", likes],
    ["views", views],
    ["bookmarks", bookmarks],
  ] as const;
  return (
    <article className="chat-card x-post" data-person={handle}>
      <div className="identity">
        <Face src={avatarUrl} name={name} />
        <div>
          <strong>{name}</strong>
          <p className="hint">@{handle}{posted ? ` · ${posted}` : ""}</p>
        </div>
      </div>
      <PostText text={text} />
      {quoteHandle ? <p className="hint">Quotes a post by @{quoteHandle}</p> : null}
      {media.length ? (
        <div className="x-media">
          {media.map((item) => item.type === "video" ? (
            <a key={item.preview || item.url} className="x-video" href={href} target="_blank" rel="noopener noreferrer">
              <img src={item.preview || item.url} alt="" />
              <span className="play" aria-hidden="true">▶</span>
            </a>
          ) : (
            <img key={item.url} src={item.url} alt="" />
          ))}
        </div>
      ) : null}
      <p className="x-actions">
        {counts.map(([label, value]) => value == null ? null : (
          <span key={label}>{value.toLocaleString("en-US")} {label}</span>
        ))}
      </p>
      {badge ? <p><span className="x-badge">{badge}</span>{example ? <span className="tag"> Example data</span> : null}</p> : null}
      {pattern ? <p>Pattern to borrow: {pattern}</p> : null}
      {href ? <a className="btn primary" href={href} target="_blank" rel="noopener noreferrer">Open on X</a> : null}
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
