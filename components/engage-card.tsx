import React from "react";
import { personCadenceAction } from "@/app/cadence/actions";
import { DraftLabel } from "@/components/draft-link";
import { EngageKeys } from "@/components/engage-keys";
import { leadFor, type EngageCard } from "@/lib/networking";
import { bareHandle, goHref, httpsLink, istClock, labelTarget, type LinkHost } from "@/lib/queues";

export function EngageDeck({
  card,
  index,
  total,
  postIndex,
  queue,
  host,
}: {
  card: EngageCard | null;
  index: number;
  total: number;
  postIndex: number;
  queue: string;
  host: LinkHost;
}) {
  const next = total ? (index + 1) % total : 0;
  const nextHref = `/people?queue=${queue}&at=${next}`;
  const group = card?.groups[postIndex] || card?.groups[0] || null;
  const post = group?.dm ? null : group?.target || null;
  const postHref = post?.url ? httpsLink(post.url, host) : "";
  const lead = card ? leadFor(card, postIndex, host) : [];
  const doneDraft = group?.drafts.find((item) => !item.placeholder);
  const authorHandle = bareHandle(post?.authorHandle || card?.handle || "");
  const showPost = Boolean(post && (post.text || post.authorName || post.createdAt || post.parent));
  return (
    <article className="chat-card">
      {card ? <EngageKeys nextHref={nextHref} doneId={`done-${card.id}`} /> : null}
      <div className="chat-tools">
        <span className="pill">{total ? `${index + 1} / ${total}` : "0 / 0"}</span>
        <div className="actions">
          {card && !card.readOnly ? (
            <form action={personCadenceAction}>
              <input type="hidden" name="personId" value={card.id} />
              <input type="hidden" name="returnTo" value={nextHref} />
              <input type="hidden" name="draftId" value={doneDraft?.id || 0} />
              <input type="hidden" name="draftText" value={doneDraft?.text || ""} />
              <input type="hidden" name="postUrl" value={postHref} />
              <button className="btn primary" id={`done-${card.id}`} type="submit" name="intent" value="replied">I replied</button>
            </form>
          ) : null}
          <a className="btn" href={nextHref}>Skip</a>
          <a className="btn" href={nextHref}>Next</a>
        </div>
      </div>
      {card ? (
        <p className="chat-lead">
          {lead.map((part, partIndex) => part.href ? (
            <a key={partIndex} href={goHref(part.href)} target="_blank" rel="noopener noreferrer">{part.text}</a>
          ) : <span key={partIndex}>{part.text}</span>)}
        </p>
      ) : <p className="empty">Nothing in this queue.</p>}
      {post?.parent ? (
        <div className="chat-parent">
          <p className="hint">
            Replying to {post.parent.url ? (
              <a href={goHref(httpsLink(post.parent.url, host))} target="_blank" rel="noopener noreferrer">@{bareHandle(post.parent.authorHandle) || "them"}</a>
            ) : <span>@{bareHandle(post.parent.authorHandle) || "them"}</span>}
          </p>
          {post.parent.text ? <p>{post.parent.text}</p> : null}
        </div>
      ) : null}
      {showPost && post ? (
        <div className="chat-post">
          <p className="chat-by">
            {[post.authorName || card?.name, authorHandle ? `@${authorHandle}` : "", post.createdAt ? istClock(post.createdAt) : ""].filter(Boolean).join(" · ")}
          </p>
          {post.text ? <p>{post.text}</p> : null}
        </div>
      ) : null}
      {card && card.groups.length > 1 ? (
        <div className="actions chat-pills" aria-label="Posts">
          {card.groups.map((item, itemIndex) => (
            <a key={item.key} className={itemIndex === postIndex ? "pill" : "btn"} href={`/people?queue=${queue}&at=${index}&post=${itemIndex}`}>{item.label}</a>
          ))}
        </div>
      ) : null}
      {group?.drafts.length ? (
        <ul className="draft-list">
          {group.drafts.map((draft) => {
            const target = labelTarget(draft);
            return (
              <li key={draft.id}>
                <DraftLabel href={goHref(target.url)} text={draft.text} label={draft.label} mode={target.mode} />
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className="hint">J or N next · S skip · D done</p>
      {card ? (
        <form action={personCadenceAction} className="actions">
          <input type="hidden" name="personId" value={card.id} />
          <input type="hidden" name="returnTo" value={`/people?queue=${queue}&at=${index}&post=${postIndex}`} />
          <button className="btn ghost" type="submit" name="intent" value="they_replied">They replied</button>
          <button className="btn ghost" type="submit" name="intent" value="opt_out">Opt-out</button>
        </form>
      ) : null}
    </article>
  );
}
