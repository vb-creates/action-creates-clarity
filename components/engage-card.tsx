import React from "react";
import { personCadenceAction } from "@/app/cadence/actions";
import { CopyButton } from "@/components/copy-button";
import { EngageKeys } from "@/components/engage-keys";
import type { EngageCard } from "@/lib/networking";
import { bareHandle, httpsLink, istClock, type LinkHost } from "@/lib/queues";

const names: Record<string, string> = {
  new_today: "New today",
  waiting: "Waiting",
  my_comments: "My comments",
  followup_due: "Follow-ups due",
};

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
  const personHandle = card ? bareHandle(card.handle) : "";
  const profile = personHandle ? httpsLink(`https://x.com/${personHandle}`, host) : "";
  const authorHandle = bareHandle(post?.authorHandle || personHandle);
  const authorName = post?.authorName && bareHandle(post.authorHandle || "") !== personHandle ? post.authorName : card?.name || "";
  const doneDraft = group?.drafts.find((item) => !item.placeholder);
  return (
    <section className="engage-split">
      <article className="card stack">
        {card ? (
          <>
            <div className="post-author">
              <span className="avatar" aria-hidden="true">{(authorName || card.name).slice(0, 1)}</span>
              <div>
                <strong>{authorName || card.name}</strong>
                <span className="engage-meta">
                  {profile ? <a href={profile} target="_blank" rel="noopener noreferrer">@{authorHandle || personHandle}</a> : null}
                  {post?.createdAt ? <span> · {istClock(post.createdAt)}</span> : null}
                </span>
              </div>
            </div>
            {card.reason ? <p className="hint">{card.reason}</p> : null}
            {group?.dm ? <p className="hint">Direct message. There is no post to open.</p> : null}
            {!group?.dm && post?.parent ? (
              <div className="parent-post">
                <p className="hint">Replying to @{bareHandle(post.parent.authorHandle) || "them"}</p>
                {post.parent.text ? <p>{post.parent.text}</p> : null}
              </div>
            ) : null}
            {group?.dm ? null : (
              <>
                <p className="post-body">{post?.text || "Post text not in feed yet"}</p>
                {postHref ? <p><a className="open-post" href={postHref} target="_blank" rel="noopener noreferrer">Open post</a></p> : null}
              </>
            )}
            {card.readOnly && card.nudge ? <p className="hint">Next nudge {card.nudge}</p> : null}
          </>
        ) : <p className="empty">Nothing in this queue.</p>}
      </article>
      <article className="card stack engage-panel">
        {card ? <EngageKeys nextHref={nextHref} doneId={`done-${card.id}`} /> : null}
        <div className="engage-tools">
          <h2>{names[queue] || "People"}</h2>
          <span className="pill">{total ? `${index + 1} / ${total}` : "0 / 0"}</span>
          <div className="actions">
            {card && !card.readOnly ? (
              <form action={personCadenceAction}>
                <input type="hidden" name="personId" value={card.id} />
                <input type="hidden" name="returnTo" value={nextHref} />
                <input type="hidden" name="draftId" value={doneDraft?.id || 0} />
                <input type="hidden" name="draftText" value={doneDraft?.text || ""} />
                <input type="hidden" name="postUrl" value={postHref} />
                <button className="btn primary" id={`done-${card.id}`} type="submit" name="intent" value="replied">Mark as done</button>
              </form>
            ) : null}
            <a className="btn" href={nextHref}>Skip</a>
            <a className="btn" href={nextHref}>Next</a>
          </div>
        </div>
        {card && card.groups.length > 1 ? (
          <div className="actions" aria-label="Posts">
            {card.groups.map((item, itemIndex) => (
              <a key={item.key} className={itemIndex === postIndex ? "pill" : "btn"} href={`/people?queue=${queue}&at=${index}&post=${itemIndex}`}>{item.label}</a>
            ))}
          </div>
        ) : null}
        {group?.drafts.length ? group.drafts.map((draft) => (
          <div className="draft-row" key={draft.id}>
            <div className="draft-line">
              {draft.placeholder || !draft.href ? (
                <span className="draft-label muted">{draft.label}</span>
              ) : (
                <a className="draft-label" href={draft.href} target="_blank" rel="noopener noreferrer">
                  {draft.label}
                  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3.5h8.5V12M12.5 3.5 3.5 12.5" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
                </a>
              )}
              <CopyButton text={draft.text} label="Copy draft" compact />
            </div>
            <p className={draft.placeholder ? "hint" : ""}>{draft.text}</p>
          </div>
        )) : <p className="empty">{card?.readOnly ? "No reply needed until they answer." : "No drafts in the feed yet."}</p>}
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
    </section>
  );
}
