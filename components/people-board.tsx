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
  ["new_today", "To reply"],
  ["waiting", "Waiting"],
  ["keep", "Keep engaging"],
  ["dm_day1_due", "DM review"],
  ["in_conversation", "In conversation"],
  ["dormant", "Dormant"],
  ["invited", "Invited"],
  ["network5", "Network 5"],
  ["comments", "Comments"],
] as const;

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
  const [evidence, setEvidence] = useState(evidenceOpen);
  const [history, setHistory] = useState(false);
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

  return (
    <>
      <header className="engage-head">
        <div>
          <h1>People</h1>
          <p className="lede">{queue === "network5" ? `${networkLeft} of 5 left today · 35 a week` : "One person at a time. You send every reply yourself."}</p>
          <p className="hint">{syncedAt ? `Last synced ${syncedAt} IST` : "Last synced"}</p>
        </div>
        <a className="btn" href="/people/all">All people</a>
      </header>
      <nav className="filters" aria-label="People">
        {tabs.map(([key, label]) => (
          <Link key={key} href={`/people?queue=${key}`} aria-current={key === queue ? "page" : undefined}>
            {label} {counts[key] ?? 0}
          </Link>
        ))}
      </nav>
      {networkNote && queue === "network5" ? <p className="chat-card">{networkNote}</p> : null}
      <div className="people-board">
        <aside className="people-list-col">
          <input aria-label="Search people" placeholder="Search" value={query} onChange={(event) => { setQuery(event.target.value); setIndex(0); }} />
          <ol>
            {list.map((row, rowIndex) => (
              <li key={row.key}>
                <button type="button" className={rowIndex === at ? "on" : ""} onClick={() => setIndex(rowIndex)}>
                  <strong>{row.label}</strong>
                  <span className="pill">{row.badge}</span>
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
            <ReplyCard card={current?.card || null} queue={queue} host={host} index={at} total={list.length} onMove={move} />
          ) : null}
          {["dm_day1_due", "in_conversation", "dormant", "invited"].includes(queue) ? (
            <CadenceDeck card={current?.cadence || null} index={at} total={list.length} queue={current?.cadence?.queue || queue} host={host} canUndo={false} onMove={move} onAct={() => move(1)} onUndo={() => undefined} />
          ) : null}
        </section>
        <aside className="people-side">
          <p className="kicker">ACC recommends</p>
          <Recommend queue={queue} card={current?.card || null} network={current?.network || null} keep={current?.keep || null} comment={current?.comment || null} />
          <button type="button" className="btn" onClick={() => setEvidence((value) => !value)}>{evidence ? "Hide evidence" : "Evidence"}</button>
          <button type="button" className="btn" onClick={() => setHistory((value) => !value)}>{history ? "Hide history" : "History"}</button>
          {evidence ? <Evidence queue={queue} card={current?.card || null} network={current?.network || null} keep={current?.keep || null} comment={current?.comment || null} /> : null}
          {history ? <History card={current?.card || null} keep={current?.keep || null} /> : null}
        </aside>
      </div>
    </>
  );
}

export function ReplyCard({ card, queue, host, index, total, onMove }: { card: EngageCard | null; queue: string; host: LinkHost; index: number; total: number; onMove: (direction: 1 | -1) => void }) {
  const draft = card?.drafts.find((item) => item.kind !== "dm" && item.tweetId) || card?.drafts.find((item) => item.kind !== "dm");
  const tweetId = draft?.tweetId || "";
  const postUrl = draft?.href || (card?.fallbackPostUrl ? httpsLink(card.fallbackPostUrl, host) : "");
  const fields = { draftId: String(draft?.id || 0), draftText: draft?.text || "", tweetId, postUrl, queue };
  const mode: PeopleKeyMode = queue === "waiting" ? "waiting" : "reply";
  return (
    <TapProvider personId={card?.id || 0} canUndo={false} onMove={onMove} onAct={() => onMove(1)} onUndo={() => undefined}>
      <article className="chat-card" data-person={card?.handle || ""}>
        {card ? <EngageKeys mode={mode} fields={fields} /> : null}
        <div className="chat-tools">
          <span className="pill">{total ? `${index + 1} / ${total}` : "0 / 0"}</span>
          <div className="actions">
            <TapButton intent="back" label="Back" />
            <TapButton intent="undo" label="Undo" />
            <TapButton intent="skip" label="Later" />
            <TapButton intent="next" label="Next" />
          </div>
        </div>
        {card ? (
          <>
            <h2>{card.name} <span className="hint">@{card.handle}</span></h2>
            {card.source ? <p className="pill">{card.source}</p> : null}
            <p>{card.lastTalked ? `Last public exchange ${card.lastTalked.slice(0, 10)}` : "No public exchange stored."}</p>
            {card.reason ? <p>{card.reason}</p> : null}
            <div className="chat-post">
              <p className="kicker">Recent post</p>
              <p>{card.groups[0]?.target?.text || "No post text stored."}</p>
              {postUrl ? <a href={goHref(postUrl)} target="_blank" rel="noopener noreferrer">Open on X</a> : null}
            </div>
            {queue === "new_today" ? <SuggestReply text={draft?.text || ""} tweetId={tweetId} host={host} postUrl={postUrl} /> : (
              <div>
                <p className="kicker">Last action</p>
                <p>{card.lastReplied ? `You replied ${card.lastReplied.slice(0, 10)}` : "Waiting on their reply."}</p>
                <ol>{(card.timeline || []).map((item, itemIndex) => <li key={itemIndex}>{item.date.slice(0, 10)} · {item.side}</li>)}</ol>
              </div>
            )}
            <div className="actions">
              {queue === "new_today" ? <TapButton intent="replied" label="I replied" primary fields={fields} /> : null}
              {queue === "new_today" ? <TapButton intent="skip" label="Later" /> : null}
              {queue === "waiting" ? <TapButton intent="they_replied" label="They replied" primary /> : null}
              {queue === "waiting" ? <TapButton intent="skip" label="Change reminder" /> : null}
              {queue === "waiting" ? <TapButton intent="opt_out" label="Close" /> : null}
            </div>
            <p className="hint">{queue === "waiting" ? "J next · B back · S later · T they replied" : "J next · B back · S later · I replied · D replied"}</p>
          </>
        ) : <p className="empty">Nothing in this queue.</p>}
      </article>
    </TapProvider>
  );
}

export function KeepCard({ person }: { person: KeepPerson | null }) {
  useKeys("keep");
  return (
    <article className="chat-card">
      <h2>Keep engaging</h2>
      <form action={addKeepAction} className="stack">
        <input name="handle" aria-label="Handle" placeholder="@handle" />
        <input name="why" aria-label="Why they matter" placeholder="Why they matter" />
        <input name="interests" aria-label="Interests" placeholder="Interests" />
        <input name="remind" aria-label="Remind in days" placeholder="Remind in days" />
        <button className="btn primary" type="submit">Add to keep engaging</button>
      </form>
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
  const state = tabs.find((item) => item[0] === queue)?.[1] || queue;
  const why = network?.reasons[0] || keep?.why || card?.reason || (comment ? "They replied on your post." : "No reason stored.");
  return (
    <>
      <p>State: {state}</p>
      <p>WHY {why}</p>
      <p>POSTURE {queue === "keep" ? "Public only" : queue === "waiting" ? "Waiting on them" : "Your move"}</p>
      <p>NEXT BEST ACTION {queue === "new_today" ? "Reply in public" : queue === "waiting" ? "Wait, or mark that they replied" : queue === "network5" ? "Engage on their post, or skip" : "Read, then decide"}</p>
      <p>Why this matters {why}</p>
      {card ? (
        <form action={noteAction}>
          <input type="hidden" name="personId" value={card.id} />
          <input type="hidden" name="queue" value={queue} />
          <input name="note" aria-label="Add note" placeholder="Add note" />
          <button className="btn" type="submit">Add note</button>
        </form>
      ) : null}
      {queue !== "keep" && queue !== "network5" && queue !== "comments" ? <Link href="/people?queue=dm_day1_due">Review DM fit</Link> : null}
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

type Row = { key: string; label: string; badge: string; card?: EngageCard; cadence?: CadenceCard; keep?: KeepPerson; network?: PoolPerson; comment?: CommentItem };

function rowsFor(queue: string, cards: EngageCard[], cadence: CadenceCard[], keep: KeepPerson[], network: PoolPerson[], comments: CommentItem[]): Row[] {
  if (queue === "new_today" || queue === "waiting") {
    return cards.map((card) => ({ key: String(card.id), label: card.name || card.handle, badge: queue === "waiting" ? "waiting" : "reply", card }));
  }
  if (queue === "keep") return keep.map((person) => ({ key: String(person.id), label: person.name || person.handle, badge: "keep", keep: person }));
  if (queue === "network5") return network.map((person) => ({ key: person.user_id || person.username, label: person.name || person.username, badge: "network", network: person }));
  if (queue === "comments") return comments.map((comment) => ({ key: comment.id, label: comment.author.name || comment.author.username, badge: "comment", comment }));
  return cadence.map((card) => ({ key: String(card.id), label: card.name || card.handle, badge: "dm", cadence: card }));
}
