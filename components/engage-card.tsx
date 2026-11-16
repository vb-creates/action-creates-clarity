"use client";

import React from "react";
import { DraftLabel } from "@/components/draft-link";
import { EngageKeys } from "@/components/engage-keys";
import { TapButton, TapProvider } from "@/components/people-taps";
import type { EngageCard } from "@/lib/networking";
import { surfacedPhrase } from "@/lib/local-queue";
import { bareHandle, goHref, httpsLink, istClock, labelTarget, replyDraftNote, type LeadPart, type LinkHost } from "@/lib/queues";

export function EngageDeck({
  card,
  index,
  total,
  postIndex,
  queue,
  host,
  lead,
  canUndo,
  syncToken = 0,
  live = true,
  onMove,
  onAct,
  onUndo,
  onPost,
}: {
  card: EngageCard | null;
  index: number;
  total: number;
  postIndex: number;
  queue: string;
  host: LinkHost;
  lead: LeadPart[];
  canUndo: boolean;
  syncToken?: number;
  live?: boolean;
  onMove: (direction: 1 | -1) => void;
  onAct: (eventId: string, intent: string) => void;
  onUndo: () => void;
  onPost: (index: number) => void;
}) {
  const group = card?.groups[postIndex] || card?.groups[0] || null;
  const post = group?.dm ? null : group?.target || null;
  const postHref = post?.url ? httpsLink(post.url, host) : "";
  const doneDraft = group?.drafts.find((item) => !item.placeholder);
  const authorHandle = bareHandle(post?.authorHandle || card?.handle || "");
  const showPost = Boolean(post && (post.text || post.authorName || post.createdAt || post.parent));
  const note = replyDraftNote(group?.drafts.length || 0);
  const canReply = Boolean(card && !card.readOnly);
  const replyFields = { draftId: String(doneDraft?.id || 0), draftText: doneDraft?.text || "", postUrl: postHref, tweetId: post?.tweetId || doneDraft?.tweetId || "", queue };
  return (
    <TapProvider personId={card?.id || 0} canUndo={canUndo} syncToken={syncToken} onMove={onMove} onAct={onAct} onUndo={onUndo}>
    <article className="chat-card" data-person={card?.handle || ""} data-index={index}>
      {card && live ? <EngageKeys mode={canReply ? "reply" : "waiting"} fields={replyFields} /> : null}
      <div className="chat-tools">
        <span className="pill">{total ? `${index + 1} / ${total}` : "0 / 0"}</span>
        <div className="actions">
          <TapButton intent="back" label="Back" />
          <TapButton intent="undo" label="Undo" />
          {canReply ? (
            <TapButton id={`done-${card?.id || 0}`} intent="replied" label="I replied" primary fields={replyFields} />
          ) : null}
          <TapButton intent="skip" label="Skip" fields={{ tweetId: post?.tweetId || doneDraft?.tweetId || "", queue }} />
          <TapButton intent="next" label="Next" />
        </div>
      </div>
      {card?.surfacedAt && queue === "new_today" ? <p className="hint">{surfacedPhrase(card.surfacedAt)}</p> : null}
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
            <button key={item.key} type="button" className={itemIndex === postIndex ? "pill" : "btn"} onClick={() => onPost(itemIndex)}>{item.label}</button>
          ))}
        </div>
      ) : null}
      {note ? <p className="hint">{note}</p> : null}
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
      <p className="hint">J or N next · B back · U undo · S skip{canReply ? " · D I replied" : ""}</p>
      {card ? (
        <div className="actions">
          <TapButton intent="they_replied" label="They replied" ghost />
          <TapButton intent="opt_out" label="Opt-out" ghost />
        </div>
      ) : null}
    </article>
    </TapProvider>
  );
}
