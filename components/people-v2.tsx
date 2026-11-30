"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import type { FlowCard } from "@/lib/people-flow";
import type { XChat } from "@/lib/x-chat";
import type { CommentItem } from "@/lib/network5";
import { findMoreAction, refreshCommentsAction, startDmAction } from "@/app/people/board-actions";
import { SKIP_GROUPS } from "@/lib/taste-shared";

const tabs = [
  ["new_today", "To reply"],
  ["waiting", "Waiting"],
  ["keep", "Keep engaging"],
  ["dm_review", "DM review"],
  ["in_conversation", "In conversation"],
  ["dormant", "Dormant"],
  ["comments", "Comments"],
] as const;

export function PeopleV2({
  queue,
  syncedAt,
  counts,
  note,
  feedError = "",
  awaiting = false,
  lastBatch,
  xSync = "",
  cards,
  chats,
  comments,
  learning = { replied: 0, skipped: 0 },
  discoveryHeld = false,
  showCadence = true,
}: {
  queue: string;
  syncedAt: string;
  counts: Record<string, number>;
  note: string;
  feedError?: string;
  awaiting?: boolean;
  lastBatch: string;
  xSync?: string;
  cards: FlowCard[];
  chats: XChat[];
  comments: CommentItem[];
  learning?: { replied: number; skipped: number };
  discoveryHeld?: boolean;
  showCadence?: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [text, setText] = useState("");
  const [suggestion, setSuggestion] = useState("");
  const [learned, setLearned] = useState(learning);
  const [toast, setToast] = useState("");
  const [finding, setFinding] = useState(false);
  const [liveCards, setLiveCards] = useState(cards);
  const [liveCounts, setLiveCounts] = useState(counts);
  useEffect(() => {
    setLiveCards(cards);
    setLiveCounts(counts);
    setIndex(0);
    setText("");
    setSuggestion("");
    setLearned(learning);
  }, [queue, cards, counts, learning]);
  const mixed = queue === "in_conversation" || queue === "dormant";
  const flowRows = liveCards.map((card) => ({ key: String(card.id), label: card.name, handle: card.handle }));
  const chatRows = chats.map((chat) => ({ key: chat.conversation_id, label: chat.participant.name, handle: chat.participant.username }));
  const commentRows = comments.map((item) => ({ key: item.id, label: item.author.name, handle: item.author.username }));
  const shown = queue === "comments" ? commentRows : mixed ? [...flowRows, ...chatRows] : flowRows;
  const at = shown.length ? Math.min(index, shown.length - 1) : 0;
  const card = mixed ? (at < liveCards.length ? liveCards[at] : null) : liveCards[at] || null;
  const chat = mixed && at >= liveCards.length ? chats[at - liveCards.length] || null : null;
  const active = queue === "new_today" || queue === "waiting" || queue === "keep" || queue === "dm_review" ? card : null;

  async function postFlow(body: { personId: number; text?: string; skip?: boolean; reason?: string; suggestion?: string }) {
    const response = await fetch("/api/people/flow", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = await response.json() as { toast?: string; counts?: Record<string, number>; cards?: FlowCard[]; learning?: { replied: number; skipped: number } };
    if (payload.toast) setToast(payload.toast);
    if (payload.counts) setLiveCounts((current) => ({ ...current, new_today: payload.counts?.new_today ?? current.new_today, waiting: payload.counts?.waiting ?? current.waiting }));
    if (payload.learning) setLearned(payload.learning);
    if (payload.cards) {
      setLiveCards(payload.cards);
      setText("");
      setSuggestion("");
      setIndex(Math.min(at, Math.max(payload.cards.length - 1, 0)));
    }
    if (payload.toast) window.setTimeout(() => setToast(""), 2200);
  }

  return (
    <>
      <header className="people-head">
        <div>
          <h1>People</h1>
          <p className="lede">One clear next action for each relationship.</p>
          <p className="hint">ACC is learning: {learned.replied} replied, {learned.skipped} skipped</p>
          {xSync ? <p className="hint">synced from X, last sync {syncClock(xSync)} IST</p> : null}
          {note ? <p className="hint">{note}</p> : null}
          {feedError ? <p className="hint">{feedError}</p> : null}
          {awaiting ? <a className="text-link" href={queue === "new_today" ? "/people" : `/people?queue=${queue}`}>Check for results</a> : null}
          {queue === "new_today" ? (
            <form action={findMoreAction} onSubmit={() => setFinding(true)}>
              <button className="btn" type="submit" disabled={finding || discoveryHeld}>{discoveryHeld ? "Discovery is paused" : "Find more"}</button>
              {lastBatch ? <span className="hint"> Last batch {lastBatch} IST</span> : null}
            </form>
          ) : null}
        </div>
        <div className="head-tools">{syncedAt ? <span>Last synced {syncedAt} IST</span> : null}{showCadence ? <a href="/people/all">All people</a> : null}</div>
      </header>
      <nav className="tab-row" aria-label="People">
        {tabs.map(([key, label]) => (
          <Link key={key} className="tab-pill" href={`/people?queue=${key}`} aria-current={key === queue ? "page" : undefined}>
            {label} <span className="count-badge terra">{liveCounts[key] ?? counts[key] ?? 0}</span>
          </Link>
        ))}
      </nav>
      {toast ? <p className="chat-card" role="status">{toast}</p> : null}
      <div className="people-board">
        <aside className="people-list-col">
          <h2>People ({shown.length})</h2>
          <ol>
            {shown.map((row, rowIndex) => (
              <li key={row.key}><button type="button" className={rowIndex === at ? "person-row on" : "person-row"} onClick={() => { setIndex(rowIndex); setText(""); setSuggestion(""); }}><strong>{row.label}</strong><span>@{row.handle}</span></button></li>
            ))}
          </ol>
        </aside>
        <section>
          {active ? <XCard card={active} text={text} setText={setText} onPick={(option) => { setSuggestion(option); setText(option); }} onReplied={() => void postFlow({ personId: active.id, text, suggestion })} onSkip={queue === "new_today" ? (reason) => void postFlow({ personId: active.id, skip: true, reason }) : undefined} /> : null}
          {mixed && card && queue === "dormant" ? <XCard card={card} text="" setText={() => undefined} onReplied={() => undefined} /> : null}
          {mixed && card && queue === "in_conversation" ? <RecordCard card={card} /> : null}
          {mixed && !card ? <ChatCard chat={chat} /> : null}
          {queue === "comments" ? <CommentCard comment={comments[at] || null} /> : null}
          {!active && !mixed && queue !== "comments" ? <p className="chat-card">Nothing in this queue.</p> : null}
        </section>
        {active || card || chat || comments[at] ? (
          <aside className="people-side">
            <h2>ACC recommends</h2>
            <p>{nextStep(queue, active?.name || card?.name || chat?.participant.name || comments[at]?.author.name || "")}</p>
          </aside>
        ) : null}
      </div>
    </>
  );
}

function XHead({ name, handle, at, avatarUrl }: { name: string; handle: string; at: string; avatarUrl?: string }) {
  const initial = name.slice(0, 1) || handle.slice(0, 1) || "?";
  return (
    <div className="identity">
      {avatarUrl ? <img className="avatar lg" src={avatarUrl} alt="" /> : <span className="avatar lg">{initial}</span>}
      <div>
        <strong>{name}</strong>
        <p className="hint">@{handle} · {when(at)}</p>
      </div>
    </div>
  );
}

function XCard({ card, text, setText, onPick, onReplied, onSkip }: { card: FlowCard; text: string; setText: (value: string) => void; onPick?: (option: string) => void; onReplied: () => void; onSkip?: (reason: string) => void }) {
  const [askSkip, setAskSkip] = useState(false);
  useEffect(() => { setAskSkip(false); }, [card.id]);
  const href = /^\d+$/.test(card.postId) ? `https://x.com/intent/post?in_reply_to=${card.postId}&text=${encodeURIComponent(text)}` : "";
  return (
    <article className="chat-card x-post" data-person={card.handle}>
      <XHead name={card.name} handle={card.handle} at={card.postCreatedAt} avatarUrl={card.avatarUrl} />
      {card.profileUrl ? <p className="hint"><a href={card.profileUrl}>Profile</a>{card.pillar ? ` · ${card.pillar}${card.topicId ? ` · ${card.topicId}` : ""}` : ""}</p> : null}
      {card.bio ? <p className="hint">{card.bio}</p> : null}
      {card.whyMatch ? <p>{card.whyMatch}</p> : null}
      <p>{card.postText}</p>
      {card.lastReplyText ? <p className="hint">You replied {when(card.lastReplyAt)}: {card.lastReplyText}</p> : null}
      {card.replyUrl ? <a href={card.replyUrl}>Your reply on X</a> : null}
      <p className="metrics">{metric("replies", card.metrics.replies)} {metric("reposts", card.metrics.reposts)} {metric("likes", card.metrics.likes)} {metric("views", card.metrics.views)}</p>
      {card.queue === "to_reply" || card.queue === "keep" || card.queue === "waiting" ? (
        <>
          <p className="kicker">ACC suggests · edit before sending</p>
          <div className="chips">
            {(card.queue === "waiting" ? [] : card.suggestions).map((option) => <button key={option} type="button" className="btn" onClick={() => (onPick ? onPick(option) : setText(option))}>{option}</button>)}
          </div>
          {card.queue === "waiting" ? null : <textarea aria-label="ACC suggests · edit before sending" value={text} onChange={(event) => setText(event.target.value)} rows={3} />}
        </>
      ) : null}
      {href && card.queue !== "dm_review" && card.queue !== "dormant" ? <a className="btn primary" href={href} target="_blank" rel="noopener noreferrer">Open on X</a> : null}
      {card.queue === "to_reply" || card.queue === "keep" ? <button type="button" className="btn" onClick={onReplied}>I replied</button> : null}
      {onSkip ? (askSkip ? (
        <div aria-label="Why skip">
          {SKIP_GROUPS.map((group) => (
            <div key={group.id} className="skip-group">
              <p className="kicker">{group.label}</p>
              <p className="hint">{group.detail}</p>
              <div className="chips">
                {group.reasons.map((reason) => <button key={reason} type="button" className="btn" onClick={() => onSkip(reason)}>{reason}</button>)}
              </div>
            </div>
          ))}
        </div>
      ) : <button type="button" className="text-link" onClick={() => setAskSkip(true)}>Skip</button>) : null}
      {card.queue === "waiting" ? <form action="/api/people/they" method="post"><input type="hidden" name="personId" value={card.id} /><button className="btn" type="submit">They replied</button></form> : null}
      {card.queue === "dm_review" ? (
        <form action={startDmAction}><input type="hidden" name="personId" value={card.id} /><button className="btn" type="submit">Move to In conversation</button></form>
      ) : null}
    </article>
  );
}

function RecordCard({ card }: { card: FlowCard }) {
  return (
    <article className="chat-card" data-person={card.handle}>
      <h2>{card.name} <span className="hint">@{card.handle}</span></h2>
      <p>DM started {when(card.dmStartedAt) || card.dmStartedAt}. ACC did not write a message.</p>
    </article>
  );
}

function ChatCard({ chat }: { chat: XChat | null }) {
  if (!chat) return <p className="chat-card">No chats yet.</p>;
  return (
    <article className="chat-card">
      <h2>{chat.participant.name} <span className="hint">@{chat.participant.username}</span></h2>
      <div className="xchat">
        {chat.messages.map((message) => (
          <p key={message.id} className={message.sender === "vb" ? "mine" : "theirs"}>{message.text}<span className="hint"> {when(message.created_at)}</span></p>
        ))}
      </div>
    </article>
  );
}

function CommentCard({ comment }: { comment: CommentItem | null }) {
  const [text, setText] = useState("");
  const refresh = <form action={refreshCommentsAction}><button className="btn" type="submit">Refresh comments</button></form>;
  if (!comment) return <article className="chat-card x-post">{refresh}<p>No comments in the last 48 hours.</p></article>;
  const href = /^\d+$/.test(comment.id) ? `https://x.com/intent/post?in_reply_to=${comment.id}&text=${encodeURIComponent(text)}` : "";
  return (
    <article className="chat-card x-post" data-person={comment.author.username}>
      {refresh}
      {comment.on_post.text ? <blockquote className="quote">{comment.on_post.text}</blockquote> : null}
      <XHead name={comment.author.name} handle={comment.author.username} at={comment.created_at} avatarUrl={comment.author.avatar_url} />
      <p>{comment.text}</p>
      <p className="kicker">ACC suggests · edit before sending</p>
      <div className="chips">
        {(comment.suggestions || []).map((option) => <button key={option} type="button" className="btn" onClick={() => setText(option)}>{option}</button>)}
      </div>
      <textarea aria-label="ACC suggests · edit before sending" value={text} onChange={(event) => setText(event.target.value)} rows={3} />
      {href ? <a className="btn primary" href={href} target="_blank" rel="noopener noreferrer">Open on X</a> : null}
      <form className="inline" action="/api/people/comment" method="post"><input type="hidden" name="commentId" value={comment.id} /><button className="text-link" type="submit">Mark done</button></form>
    </article>
  );
}

function syncClock(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
}

function nextStep(queue: string, name: string): string {
  const who = name || "them";
  if (queue === "new_today" || queue === "keep") return `Reply to ${who} in public, then mark I replied.`;
  if (queue === "waiting") return `Wait for ${who}. If they reply, move them to Keep engaging.`;
  if (queue === "dm_review") return `Decide whether a DM fits ${who}. ACC will not send it.`;
  if (queue === "in_conversation") return `Read the chat with ${who} and answer it yourself.`;
  if (queue === "dormant") return `${who} has gone quiet. Leave the chat unless you want to reopen it.`;
  if (queue === "comments") return `Reply to ${who} under your post, or mark it done.`;
  return "";
}

function metric(label: string, value: number | undefined): string {
  if (value == null) return "";
  return `${value} ${label}`;
}

function when(value: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "";
  const hours = (Date.now() - time) / 3600000;
  if (hours >= 0 && hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  if (hours >= 0 && hours < 48) return `${Math.max(1, Math.round(hours))}h`;
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "Asia/Kolkata" }).format(new Date(time));
}
