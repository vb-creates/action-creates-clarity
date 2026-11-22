import type { ReactNode } from "react";

export function XStudyCard({
  name,
  handle,
  avatarUrl,
  text,
  images = [],
  posted,
  views,
  replies,
  reposts,
  likes,
  bookmarks,
  badge,
  pattern,
  flag,
  href,
  measured,
  example = false,
  children,
}: {
  name: string;
  handle: string;
  avatarUrl?: string;
  text: string;
  images?: string[];
  posted: string;
  views: number | null;
  replies: number | null;
  reposts: number | null;
  likes: number | null;
  bookmarks: number | null;
  badge: string;
  pattern: string;
  flag?: string;
  href: string;
  measured?: string;
  example?: boolean;
  children?: ReactNode;
}) {
  const initial = name.slice(0, 1) || handle.slice(0, 1) || "?";
  const counts = [
    replies == null ? "" : `${replies.toLocaleString("en-US")} replies`,
    reposts == null ? "" : `${reposts.toLocaleString("en-US")} reposts`,
    likes == null ? "" : `${likes.toLocaleString("en-US")} likes`,
    bookmarks == null ? "" : `${bookmarks.toLocaleString("en-US")} bookmarks`,
  ].filter(Boolean);
  return (
    <article className="chat-card x-post" data-person={handle}>
      <div className="identity">
        {avatarUrl ? <img className="avatar lg" src={avatarUrl} alt="" /> : <span className="avatar lg">{initial}</span>}
        <div>
          <strong>{name}</strong>
          <p className="hint">@{handle}</p>
        </div>
      </div>
      <p className="post-copy">{text}</p>
      {images.length ? (
        <div className="x-media">
          {images.map((src) => <img key={src} src={src} alt="" />)}
        </div>
      ) : null}
      <p className="hint">{[posted, views == null ? "" : `${views.toLocaleString("en-US")} views`].filter(Boolean).join(" · ")}</p>
      {counts.length ? <p className="metrics">{counts.join(" · ")}</p> : null}
      {badge ? <p><span className="x-badge">{badge}</span>{example ? <span className="tag"> Example data</span> : null}</p> : null}
      {pattern ? <p>Pattern to borrow: {pattern}</p> : null}
      {flag ? <p className="hint">{flag}</p> : null}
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
