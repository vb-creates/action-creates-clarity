"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CadenceDeck } from "@/components/cadence-card";
import { EngageKeys } from "@/components/engage-keys";
import { SuggestReply } from "@/components/suggest-reply";
import { TapButton, TapProvider } from "@/components/people-taps";
import { addKeepAction, checkNetworkAction, commentDoneAction, engagedAction, networkActAction, noteAction, refreshCommentsAction, reviewDmAction } from "@/app/people/board-actions";
import type { CadenceCard } from "@/lib/dm-cadence";
import type { KeepPerson } from "@/lib/keep";
import type { EngageCard } from "@/lib/networking";
import type { CommentItem, PoolPerson } from "@/lib/network5";
import { peopleKeyIntent, type PeopleKeyMode } from "@/lib/people-keys";
import { goHref, httpsLink, type LinkHost } from "@/lib/queues";

const tabs = [
  ["new_today", "To reply", "terra", "mail"],
  ["waiting", "Waiting", "amber", "hour"],
  ["keep", "Keep engaging", "green", "sprout"],
  ["dm_day1_due", "DM review", "ink", "chat"],
  ["in_conversation", "In conversation", "ink", "chat"],
  ["dormant", "Dormant", "ink", "moon"],
  ["invited", "Invited", "ink", "mail"],
  ["network5", "Network 5", "terra", "spark"],
  ["comments", "Comments", "amber", "chat"],
] as const;

function Icon({ name }: { name: string }) {
  const common = { width: 16, height: 16, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, "aria-hidden": true as const };
  if (name === "sync") return <svg {...common}><path d="M21 12a9 9 0 0 1-15 6.7L3 16M3 12a9 9 0 0 1 15-6.7L21 8" /><path d="M21 3v5h-5M3 21v-5h5" /></svg>;
  if (name === "funnel") return <svg {...common}><path d="M3 4h18l-7 8v6l-4 2v-8z" /></svg>;
  if (name === "search") return <svg {...common}><circle cx="11" cy="11" r="7" /><path d="M20 20l-3-3" /></svg>;
  if (name === "mail") return <svg {...common}><path d="M3 6h18v12H3z" /><path d="M3 7l9 7 9-7" /></svg>;
  if (name === "hour") return <svg {...common}><path d="M8 3h8M8 21h8M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9" /></svg>;
  if (name === "sprout") return <svg {...common}><path d="M12 21V10" /><path d="M12 10c0-4 3-6 7-6-1 5-4 6-7 6zM12 13c0-3-3-5-7-5 1 4 4 5 7 5z" /></svg>;
  if (name === "spark") return <svg {...common}><path d="M12 3l1.5 5.5L19 10l-5.5 1.5L12 17l-1.5-5.5L5 10l5.5-1.5z" /></svg>;
  if (name === "chat") return <svg {...common}><path d="M5 6h14v9H8l-3 3z" /></svg>;
  if (name === "moon") return <svg {...common}><path d="M16 3a8 8 0 1 0 5 14 7 7 0 1 1-5-14z" /></svg>;
  if (name === "cal") return <svg {...common}><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M8 3v4M16 3v4M4 10h16" /></svg>;
  return <svg {...common}><circle cx="12" cy="12" r="8" /></svg>;
}

function prettyWhen(value: string): string {
  const raw = value.trim();
  if (!raw) return "";
  const day = raw.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}/.test(day)) return "";
  const withTime = /T\d{2}:\d{2}/.test(raw);
  const date = new Date(withTime ? raw : `${day}T12:00:00+05:30`);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: withTime ? "numeric" : undefined,
    minute: withTime ? "2-digit" : undefined,
    hourCycle: "h12",
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value || "";
  const dateText = `${part("day")} ${part("month")}`;
  if (!withTime) return dateText;
  const hour = part("hour").replace(/^0/, "");
  const minute = part("minute");
  const dayPeriod = (parts.find((item) => item.type === "dayPeriod")?.value || "").toUpperCase();
  return `${dateText}, ${hour}:${minute} ${dayPeriod}`.replace(/\s+/g, " ").trim();
}

function plain(value: string): string {
  return value
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})/g, (match) => prettyWhen(match))
    .replace(/growth_list/g, "your growth list")
    .replace(/relationship_pick/g, "a relationship you already have")
    .replace(/lead_list/g, "your lead list")
    .replace(/new_today/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function sourceWords(source: string): string {
  if (source === "growth_list") return "Found from your growth list today";
  if (source === "relationship_pick") return "From a relationship you already have";
  if (source === "lead_list") return "From your lead list";
  return "";
}

function stateLine(queue: string): string {
  if (queue === "new_today") return "Reply in public";
  if (queue === "waiting") return "Waiting on them";
  if (queue === "keep") return "Keep engaging publicly";
  if (queue === "network5") return "Engage in public";
  if (queue === "comments") return "Reply to this comment";
  if (queue === "dm_day1_due") return "Review whether a DM fits";
  if (queue === "in_conversation") return "In conversation";
  if (queue === "dormant") return "Dormant";
  if (queue === "invited") return "Invited";
  return "One next action";
}

export function PeopleBoard({
  queue,
  host,
  syncedAt,
  counts,
  cards,
  cadence,
  keep,
  network,
  networkLeft,
  networkNote,
  comments,
  showDone,
  evidenceOpen,
}: {
  queue: string;
  host: LinkHost;
  syncedAt: string;
  counts: Record<string, number>;
  cards: EngageCard[];
  cadence: CadenceCard[];
  keep: KeepPerson[];
  network: PoolPerson[];
  networkLeft: number;
  networkNote: string;
  comments: CommentItem[];
  showDone: boolean;
  evidenceOpen: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [evidence] = useState(evidenceOpen);
  const list = useMemo(() => rowsFor(queue, cards, cadence, keep, network, comments).filter((row) => row.label.toLowerCase().includes(query.trim().toLowerCase())), [queue, cards, cadence, keep, network, comments, query]);
  const at = list.length ? Math.min(index, list.length - 1) : 0;
  const current = list[at] || null;
  useEffect(() => {
    if (queue !== "network5" || network.length) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - started > 15 * 60 * 1000) {
        window.clearInterval(timer);
        return;
      }
      router.refresh();
    }, 60 * 1000);
    return () => window.clearInterval(timer);
  }, [queue, network.length, router]);

  function move(direction: 1 | -1) {
    if (!list.length) return;
    setIndex((list.length + at + direction) % list.length);
  }

  const shell = (
    <>
      <header className="people-head">
        <div>
          <h1>People</h1>
          <p className="lede">{queue === "network5" ? `${networkLeft} of 5 left today · 35 a week` : "One clear next action for each relationship."}</p>
        </div>
        <div className="head-tools">
          {syncedAt ? <span className="sync-line"><Icon name="sync" /> Last synced {syncedAt} IST</span> : null}
          <a href="/people/all"><Icon name="funnel" /> All people</a>
        </div>
      </header>
      <nav className="tab-row" aria-label="People">
        {tabs.map(([key, label, tone, icon]) => (
          <Link key={key} className="tab-pill" href={`/people?queue=${key}`} aria-current={key === queue ? "page" : undefined}>
            <Icon name={icon} />
            {label}
            <span className={`count-badge ${tone}`}>{counts[key] ?? 0}</span>
          </Link>
        ))}
      </nav>
      <div className="tool-row">
        {queue === "new_today" || queue === "waiting" ? (
          <>
            <TapButton intent="back" label="Back" />
            <TapButton intent="undo" label="Undo" />
            <TapButton intent="skip" label="Skip" />
            <TapButton intent="next" label="Next →" primary />
          </>
        ) : (
          <>
            <button type="button" className="btn" onClick={() => move(-1)}>Back</button>
            <button type="button" className="btn" onClick={() => move(1)}>Undo</button>
            <button type="button" className="btn" onClick={() => move(1)}>Skip</button>
            <button type="button" className="btn primary" onClick={() => move(1)}>Next →</button>
          </>
        )}
      </div>
      {networkNote && queue === "network5" ? <p className="chat-card">{networkNote}</p> : null}
      <div className="people-board">
        <aside className="people-list-col">
          <h2>People ({list.length})</h2>
          <label className="search-box">
            <Icon name="search" />
            <input aria-label="Search people" placeholder="Search" value={query} onChange={(event) => { setQuery(event.target.value); setIndex(0); }} />
          </label>
          <ol>
            {list.map((row, rowIndex) => (
              <li key={row.key}>
                <button type="button" className={rowIndex === at ? "person-row on" : "person-row"} onClick={() => setIndex(rowIndex)}>
                  <span className="avatar">{(row.label || "?").slice(0, 1).toUpperCase()}</span>
                  <span className="who"><strong>{row.label}</strong><span>@{row.handle}</span></span>
                  <span className={`state-badge ${row.badge}`}><Icon name={row.badge === "waiting" ? "hour" : row.badge === "keep" ? "sprout" : "mail"} /> {row.badge === "reply" ? "Reply" : row.badge === "waiting" ? "Waiting" : row.badge === "keep" ? "Keep" : row.badge}</span>
                </button>
              </li>
            ))}
          </ol>
        </aside>
        <section>
          {queue === "keep" ? <KeepCard person={current?.keep || null} /> : null}
          {queue === "network5" ? <NetworkCard person={current?.network || null} waiting={!network.length} /> : null}
          {queue === "comments" ? <CommentCard comment={current?.comment || null} showDone={showDone} /> : null}
          {queue === "new_today" || queue === "waiting" ? (
            <ReplyCard card={current?.card || null} queue={queue} host={host} index={at} total={list.length} onMove={move} embedded evidenceOpen={evidenceOpen} />
          ) : null}
          {["dm_day1_due", "in_conversation", "dormant", "invited"].includes(queue) ? (
            <CadenceDeck card={current?.cadence || null} index={at} total={list.length} queue={current?.cadence?.queue || queue} host={host} canUndo={false} onMove={move} onAct={() => move(1)} onUndo={() => undefined} />
          ) : null}
        </section>
        <aside className="people-side">
          <Recommend queue={queue} card={current?.card || null} network={current?.network || null} keep={current?.keep || null} comment={current?.comment || null} />
          {evidence && current?.network ? (
            <div className="chat-post">
              <p>Score {current.network.score}</p>
              <p>{(current.network.matched_terms || []).join(", ")}</p>
              {current.network.reasons.map((reason) => <p key={reason}>{reason}</p>)}
            </div>
          ) : null}
        </aside>
      </div>
    </>
  );
  if (queue === "new_today" || queue === "waiting") {
    return (
      <TapProvider personId={current?.card?.id || 0} canUndo={false} onMove={move} onAct={() => move(1)} onUndo={() => move(-1)}>
        {shell}
      </TapProvider>
    );
  }
  return shell;
}

export function ReplyCard({ card, queue, host, index, total, onMove, embedded = false, evidenceOpen = false }: { card: EngageCard | null; queue: string; host: LinkHost; index: number; total: number; onMove: (direction: 1 | -1) => void; embedded?: boolean; evidenceOpen?: boolean }) {
  const draft = card?.drafts.find((item) => item.kind !== "dm" && item.tweetId) || card?.drafts.find((item) => item.kind !== "dm");
  const tweetId = draft?.tweetId || "";
  const postUrl = draft?.href || (card?.fallbackPostUrl ? httpsLink(card.fallbackPostUrl, host) : "");
  const fields = { draftId: String(draft?.id || 0), draftText: draft?.text || "", tweetId, postUrl, queue };
  const mode: PeopleKeyMode = queue === "waiting" ? "waiting" : "reply";
  const [open, setOpen] = useState(evidenceOpen);
  const postText = card?.groups[0]?.target?.text || "";
  const talked = prettyWhen(card?.lastTalked || "");
  const source = sourceWords(card?.source || "");
  const body = (
      <article className="chat-card" data-person={card?.handle || ""}>
        {card ? <EngageKeys mode={mode} fields={fields} /> : null}
        {embedded ? null : (
          <div className="chat-tools">
            <span className="pill">{total ? `${index + 1} / ${total}` : "0 / 0"}</span>
            <div className="actions">
              <TapButton intent="back" label="Back" />
              <TapButton intent="undo" label="Undo" />
              <TapButton intent="skip" label="Later" />
              <TapButton intent="next" label="Next" />
            </div>
          </div>
        )}
        {card ? (
          <>
            <div className="identity">
              <span className="avatar lg">{(card.name || card.handle || "?").slice(0, 1).toUpperCase()}</span>
              <div>
                <h2>{card.name} <span className="hint">@{card.handle}</span></h2>
              </div>
              <span className="hint">⋯</span>
            </div>
            {source ? <div className="chips"><span>{source}</span></div> : null}
            {talked ? <p><Icon name="cal" /> Last public exchange: {talked}{plain(card.reason) ? ` · about ${plain(card.reason)}` : ""}</p> : null}
            {plain(card.reason) ? <div className="context-box">{plain(card.reason)}</div> : null}
            <div className="chat-post">
              <p className="kicker">Recent post</p>
              {postText ? <p>{postText}</p> : <p>Post text not saved, open on X</p>}
              {postUrl ? <a href={goHref(postUrl)} target="_blank" rel="noopener noreferrer">Open on X</a> : null}
            </div>
            {queue === "new_today" ? <SuggestReply text={draft?.text || ""} tweetId={tweetId} host={host} postUrl={postUrl} /> : (
              <div>
                <p className="wait-chip">Waiting for a response</p>
                <div className="last-action">
                  <p className="kicker">Last action</p>
                  <p>{card.lastReplied ? `You replied ${prettyWhen(card.lastReplied)}` : "Waiting on their reply."}</p>
                </div>
                <ol className="timeline">
                  {(card.timeline || []).map((item, itemIndex) => <li key={itemIndex}>{item.side === "vb" ? "You replied" : "They replied"} · {prettyWhen(item.date)}</li>)}
                  <li>Now — Waiting</li>
                </ol>
              </div>
            )}
            <div className="actions">
              {queue === "new_today" && !embedded ? <TapButton intent="replied" label="I replied" primary fields={fields} /> : null}
              {queue === "new_today" && !embedded ? <TapButton intent="skip" label="Later" /> : null}
              {queue === "waiting" ? <TapButton intent="they_replied" label="They replied" primary /> : null}
              {queue === "waiting" ? <TapButton intent="skip" label="Change reminder" /> : null}
              {queue === "waiting" ? <TapButton intent="opt_out" label="Close" /> : null}
            </div>
            <p className="hint">{queue === "waiting" ? "J next · B back · S skip · T they replied" : "J next · B back · S skip · I or D replied"}</p>
            <button type="button" className="btn" onClick={() => setOpen((value) => !value)}>{open ? "Hide evidence & history" : "Evidence & history"}</button>
            {open ? <p className="hint">{source || "No extra evidence stored."}{talked ? ` · ${talked}` : ""}</p> : null}
          </>
        ) : <p className="empty">Nothing in this queue.</p>}
      </article>
  );
  if (embedded) return body;
  return (
    <TapProvider personId={card?.id || 0} canUndo={false} onMove={onMove} onAct={() => onMove(1)} onUndo={() => undefined}>
      {body}
    </TapProvider>
  );
}

export function KeepCard({ person }: { person: KeepPerson | null }) {
  useKeys("keep");
  const [adding, setAdding] = useState(false);
  return (
    <article className="chat-card">
      <button type="button" className="btn" onClick={() => setAdding((value) => !value)}>+ Add to keep engaging</button>
      {adding ? (
        <form action={addKeepAction} className="add-panel">
          <input name="handle" aria-label="Handle" placeholder="@handle" />
          <input name="why" aria-label="Why they matter" placeholder="Why they matter" />
          <input name="interests" aria-label="Interests" placeholder="Interests" />
          <input name="remind" aria-label="Remind in days" placeholder="Remind in days" />
          <button className="btn primary" type="submit">Add to keep engaging</button>
        </form>
      ) : null}
      {person ? (
        <>
          <h2>{person.name} <span className="hint">@{person.handle}</span></h2>
          <p>{person.why}</p>
          {person.interests ? <p>{person.interests}</p> : null}
          <p>{person.lastEngagedOn ? `Last engaged ${person.lastEngagedOn}` : "No engagement date yet."}</p>
          {person.remindDays ? <p>Reminder every {person.remindDays} days.</p> : null}
          <p className="hint">Stay in the public conversation. ACC does not send a message for you.</p>
          <div className="actions">
            {person.handle ? <a className="btn" href={`https://x.com/${person.handle}`} target="_blank" rel="noopener noreferrer">Open X</a> : null}
            <form action={engagedAction}><input type="hidden" name="personId" value={person.id} /><button className="btn primary" type="submit">I engaged</button></form>
            <form action={reviewDmAction}><input type="hidden" name="personId" value={person.id} /><button className="btn" type="submit">Review DM fit</button></form>
          </div>
        </>
      ) : <p>Add someone when you want to keep talking in public.</p>}
    </article>
  );
}

function NetworkCard({ person, waiting }: { person: PoolPerson | null; waiting: boolean }) {
  useKeys("network", person?.username || "");
  if (waiting || !person) {
    return (
      <article className="chat-card">
        <h2>Finding today's 5…</h2>
        <form action={checkNetworkAction}><button className="btn" type="submit">Check again</button></form>
      </article>
    );
  }
  return (
    <article className="chat-card" data-person={person.username}>
      <h2>{person.name} <span className="hint">@{person.username}</span></h2>
      <p>{person.followers.toLocaleString("en-US")} followers</p>
      <p className="kicker">Why ACC picked them</p>
      <ul>{person.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
      <div className="chat-post">
        <p>{person.recent_post?.text || "No recent post stored."}</p>
        {person.recent_post?.url ? <a href={person.recent_post.url} target="_blank" rel="noopener noreferrer">Open post on X</a> : null}
      </div>
      <div className="actions">
        <form action={networkActAction}><input type="hidden" name="username" value={person.username} /><input type="hidden" name="action" value="n5_engaged" /><button className="btn primary" type="submit">Engaged</button></form>
        <form action={networkActAction}><input type="hidden" name="username" value={person.username} /><input type="hidden" name="action" value="n5_skip" /><button className="btn" type="submit">Skip</button></form>
        <form action={networkActAction}><input type="hidden" name="username" value={person.username} /><input type="hidden" name="action" value="n5_not_fit" /><button className="btn" type="submit">Not a fit</button></form>
      </div>
    </article>
  );
}

function CommentCard({ comment, showDone }: { comment: CommentItem | null; showDone: boolean }) {
  useKeys("comments");
  return (
    <article className="chat-card">
      <div className="actions">
        <form action={refreshCommentsAction}><button className="btn" type="submit">Refresh comments</button></form>
        <Link className="btn" href={showDone ? "/people?queue=comments" : "/people?queue=comments&done=1"}>{showDone ? "Hide done" : "Show done"}</Link>
      </div>
      {comment ? (
        <>
          <h2>{comment.author.name} <span className="hint">@{comment.author.username}</span></h2>
          <p>{comment.text}</p>
          <div className="chat-post">
            <p className="kicker">On your post</p>
            <p>{comment.on_post.text}</p>
          </div>
          <div className="actions">
            <a className="btn" href={comment.url} target="_blank" rel="noopener noreferrer">Open on X</a>
            <form action={commentDoneAction}><input type="hidden" name="commentId" value={comment.id} /><button className="btn primary" type="submit">Mark done</button></form>
          </div>
        </>
      ) : <p className="empty">No comments in the last 48 hours.</p>}
    </article>
  );
}

function Recommend({ queue, card, network, keep, comment }: { queue: string; card: EngageCard | null; network: PoolPerson | null; keep: KeepPerson | null; comment: CommentItem | null }) {
  const [noting, setNoting] = useState(false);
  const why = network?.reasons[0] || keep?.why || plain(card?.reason || "") || (comment ? "They replied on your post." : "");
  const posture = queue === "keep" ? "Stay in public" : queue === "waiting" ? "Waiting on them" : queue === "new_today" ? "Your reply is the next step" : "Stay in public";
  const actions = queue === "new_today" ? ["Reply in public", "Then mark I replied"] : queue === "waiting" ? ["Wait for their reply", "Or mark that they replied"] : queue === "network5" ? ["Open their post", "Engage, or skip"] : ["Read what they wrote", "Then decide"];
  const postUrl = network?.recent_post?.url || comment?.url || (card?.fallbackPostUrl ? card.fallbackPostUrl : card?.handle ? `https://x.com/${card.handle}` : "");
  return (
    <>
      <h2><Icon name="spark" /> ACC recommends</h2>
      <div className={`state-box ${queue === "waiting" ? "wait" : queue === "new_today" ? "reply" : ""}`}>{stateLine(queue)}</div>
      {why ? <p><span className="kicker">Why:</span> {why}</p> : null}
      <p><span className="kicker">Posture:</span> {posture}</p>
      <p className="kicker">Next best action:</p>
      <ul>{actions.map((item) => <li key={item}>{item}</li>)}</ul>
      {why ? <div className="matters"><strong>Why this matters:</strong> {why}</div> : null}
      <div className="side-actions">
        {postUrl ? <a className="btn" href={postUrl} target="_blank" rel="noopener noreferrer">Open on X</a> : null}
        {card ? <button type="button" className="btn" onClick={() => setNoting((value) => !value)}>Add note</button> : null}
        {queue === "new_today" && card ? <TapButton intent="replied" label="I replied" primary fields={{ queue, tweetId: card.drafts[0]?.tweetId || "", draftText: card.drafts[0]?.text || "" }} /> : null}
        {queue === "waiting" ? <TapButton intent="they_replied" label="They replied" primary /> : null}
        {keep ? <form action={engagedAction}><input type="hidden" name="personId" value={keep.id} /><button className="btn primary" type="submit">I engaged</button></form> : null}
      </div>
      {noting && card ? (
        <form action={noteAction}>
          <input type="hidden" name="personId" value={card.id} />
          <input type="hidden" name="queue" value={queue} />
          <input name="note" aria-label="Add note" placeholder="Add note" />
          <button className="btn" type="submit">Save note</button>
        </form>
      ) : null}
      {queue !== "network5" && queue !== "comments" ? <Link className="review-link" href="/people?queue=dm_day1_due">Review DM fit →</Link> : null}
    </>
  );
}

function Evidence({ queue, card, network, keep, comment }: { queue: string; card: EngageCard | null; network: PoolPerson | null; keep: KeepPerson | null; comment: CommentItem | null }) {
  return (
    <div className="chat-post">
      {network ? (
        <>
          <p>Score {network.score}</p>
          <p>Matched {(network.matched_terms || []).join(", ") || "none stored"}</p>
          <p>Last active {network.last_active || "unknown"}</p>
          {network.parts ? <p>{Object.entries(network.parts).map(([key, value]) => `${key} ${value}`).join(" · ")}</p> : null}
        </>
      ) : null}
      {card ? <p>Source {card.source || "not stored"} · last talk {card.lastTalked || "none"}</p> : null}
      {keep ? <p>Interests {keep.interests || "none stored"}</p> : null}
      {comment ? <p>Followers {comment.author.followers}</p> : null}
      {!network && !card && !keep && !comment ? <p>No evidence stored for this spot.</p> : null}
      <p className="hint">{queue}</p>
    </div>
  );
}

function History({ card, keep }: { card: EngageCard | null; keep: KeepPerson | null }) {
  const rows = card?.timeline || [];
  if (!rows.length && !keep) return <p>No history stored.</p>;
  return (
    <ol>
      {rows.map((item, index) => <li key={index}>{item.date.slice(0, 10)} · {item.side}{item.link ? ` · ${item.link}` : ""}</li>)}
      {keep ? <li>Added {keep.addedOn}{keep.lastEngagedOn ? ` · engaged ${keep.lastEngagedOn}` : ""}</li> : null}
    </ol>
  );
}

function useKeys(mode: PeopleKeyMode, username = "") {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      const intent = peopleKeyIntent(event.key, mode);
      if (!intent) return;
      event.preventDefault();
      if (intent === "next" || intent === "back") {
        document.dispatchEvent(new CustomEvent("acc-move", { detail: intent }));
      }
      if ((intent === "engaged" || intent === "skip") && username) {
        const action = intent === "engaged" ? "n5_engaged" : "n5_skip";
        const form = document.createElement("form");
        form.method = "post";
        form.action = "";
        document.body.appendChild(form);
        const data = new FormData();
        data.set("username", username);
        data.set("action", action);
        void fetch("/api/network", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, action }) }).then(() => window.location.assign("/people?queue=network5"));
      }
      if (intent === "comment_done") {
        document.querySelector<HTMLButtonElement>("button.btn.primary")?.click();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, username]);
}

type Row = { key: string; label: string; handle: string; badge: string; card?: EngageCard; cadence?: CadenceCard; keep?: KeepPerson; network?: PoolPerson; comment?: CommentItem };

function rowsFor(queue: string, cards: EngageCard[], cadence: CadenceCard[], keep: KeepPerson[], network: PoolPerson[], comments: CommentItem[]): Row[] {
  if (queue === "new_today" || queue === "waiting") {
    return cards.map((card) => ({ key: String(card.id), label: card.name || card.handle, handle: card.handle, badge: queue === "waiting" ? "waiting" : "reply", card }));
  }
  if (queue === "keep") return keep.map((person) => ({ key: String(person.id), label: person.name || person.handle, handle: person.handle, badge: "keep", keep: person }));
  if (queue === "network5") return network.map((person) => ({ key: person.user_id || person.username, label: person.name || person.username, handle: person.username, badge: "network", network: person }));
  if (queue === "comments") return comments.map((comment) => ({ key: comment.id, label: comment.author.name || comment.author.username, handle: comment.author.username, badge: "comment", comment }));
  return cadence.map((card) => ({ key: String(card.id), label: card.name || card.handle, handle: card.handle, badge: "dm", cadence: card }));
}
