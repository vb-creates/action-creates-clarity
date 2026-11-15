import React from "react";
import { personCadenceAction } from "@/app/cadence/actions";
import { CopyButton } from "@/components/copy-button";
import { EngageKeys } from "@/components/engage-keys";
import type { EngageCard } from "@/lib/networking";
import { httpsLink, istClock, type LinkHost } from "@/lib/queues";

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
  queue,
  host,
}: {
  card: EngageCard | null;
  index: number;
  total: number;
  queue: string;
  host: LinkHost;
}) {
  const next = total ? (index + 1) % total : 0;
  const nextHref = `/people?queue=${queue}&at=${next}`;
  const post = card?.target;
  const postHref = post?.url ? httpsLink(post.url, host) : "";
  const profile = card ? httpsLink(`https://x.com/${card.handle}`, host) : "";
  return (
    <section className="engage-split">
      <article className="card stack">
        {card ? (
          <>
            <div className="post-author">
              <span className="avatar" aria-hidden="true">{card.name.slice(0, 1)}</span>
              <div>
                <strong>{card.name}</strong>
                {profile ? <a className="handle" href={profile} target="_blank" rel="noopener noreferrer">@{card.handle}</a> : <span className="handle">@{card.handle}</span>}
              </div>
            </div>
            {card.reason ? <p className="hint">{card.reason}</p> : null}
            {card.dm ? <p className="hint">Direct message. There is no post to open.</p> : null}
            {!card.dm && post?.parent ? (
              <div className="parent-post">
                <p className="hint">Replying to @{post.parent.authorHandle || "them"}</p>
                {post.parent.text ? <p>{post.parent.text}</p> : null}
              </div>
            ) : null}
            {card.dm ? null : (
              <>
                <p className="hint">
                  {[post?.authorName, post?.authorHandle ? `@${post.authorHandle}` : "", post?.createdAt ? istClock(post.createdAt) : ""].filter(Boolean).join(" · ") || names[queue]}
                </p>
                <p className="post-body">{post?.text || "Post text not in feed yet"}</p>
                {postHref ? <p><a href={postHref} target="_blank" rel="noopener noreferrer">{postHref}</a></p> : null}
              </>
            )}
            {card.readOnly && card.nudge ? <p className="hint">Next nudge {card.nudge}</p> : null}
          </>
        ) : <p className="empty">Nothing in this queue.</p>}
      </article>
      <article className="card stack">
        <div className="post-top">
          <h2>{names[queue] || "People"}</h2>
          <span className="pill">{total ? `${index + 1} / ${total}` : "0 / 0"}</span>
        </div>
        {card?.drafts.length ? card.drafts.map((draft) => (
          <div className="draft-row" key={draft.id}>
            {draft.placeholder || !draft.href ? (
              <span className="draft-label muted">{draft.label}</span>
            ) : (
              <a className="draft-label" href={draft.href} target="_blank" rel="noopener noreferrer">{draft.label}</a>
            )}
            <CopyButton text={draft.text} label="Copy" />
            <p className={draft.placeholder ? "hint" : ""}>{draft.text}</p>
          </div>
        )) : <p className="empty">{card?.readOnly ? "No reply needed until they answer." : "No drafts in the feed yet."}</p>}
        {card ? (
          <>
            <EngageKeys nextHref={nextHref} doneId={`done-${card.id}`} />
            <div className="actions">
              {card.readOnly ? null : (
                <form action={personCadenceAction}>
                  <input type="hidden" name="personId" value={card.id} />
                  <input type="hidden" name="returnTo" value={nextHref} />
                  <input type="hidden" name="draftId" value={card.drafts.find((item) => !item.placeholder)?.id || 0} />
                  <input type="hidden" name="draftText" value={card.drafts.find((item) => !item.placeholder)?.text || ""} />
                  <input type="hidden" name="postUrl" value={postHref} />
                  <button className="btn primary" id={`done-${card.id}`} type="submit" name="intent" value="replied">Mark as done</button>
                </form>
              )}
              <a className="btn" href={nextHref}>Skip</a>
              <a className="btn" href={nextHref}>Next</a>
            </div>
            <p className="hint">J or N next · S skip · D done</p>
            <form action={personCadenceAction} className="actions">
                <input type="hidden" name="personId" value={card.id} />
                <input type="hidden" name="returnTo" value={`/people?queue=${queue}&at=${index}`} />
                <button className="btn ghost" type="submit" name="intent" value="they_replied">They replied</button>
                <button className="btn ghost" type="submit" name="intent" value="opt_out">Opt-out</button>
              </form>
          </>
        ) : null}
      </article>
    </section>
  );
}
