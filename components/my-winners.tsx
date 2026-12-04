import React from "react";
import { CopyButton } from "./copy-button";
import { RewriteWatch } from "./rewrite-watch";
import { holdCopy, ratioCopy, type WinnerCard, type WinnersBoard } from "@/lib/personal-posts";
import {
  checkRewriteAction,
  developPostAction,
  linkPostProjectAction,
  markPostAction,
  revisitPostAction,
  rewritePostAction,
} from "@/app/content/winner-actions";
import { syncPostsAction } from "@/app/content/actions";

function count(value: number | null): string {
  return value == null ? "" : value.toLocaleString("en-US");
}

function snippet(text: string): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > 180 ? `${clean.slice(0, 180)}…` : clean;
}

function Card({ card, board }: { card: WinnerCard; board: WinnersBoard }) {
  return (
    <article className="card stack winner-card" id={`post-${card.id}`} data-post={card.id} data-hold={card.hold} data-rank={card.rank ?? ""}>
      <div className="identity">
        <span className="avatar">V</span>
        <div>
          <strong>Vaibhav</strong>
          <p className="hint">@VaibhavCreates{card.rank ? ` · #${card.rank} in this window` : ""}</p>
        </div>
      </div>
      <p className="post-copy">{snippet(card.text)}</p>
      <div className="study-foot">
        {card.reach == null ? null : <span>{count(card.reach)} reach</span>}
        {card.replies == null ? null : <span>{count(card.replies)} replies</span>}
        {card.reposts == null ? null : <span>{count(card.reposts)} reposts</span>}
        {card.likes == null ? null : <span>{count(card.likes)} likes</span>}
        {card.bookmarks == null ? null : <span>{count(card.bookmarks)} bookmarks</span>}
        {card.ratio != null ? <span className="x-badge">{ratioCopy(card.ratio)}</span> : null}
        {card.worthwhile ? <span className="tag">Marked worthwhile</span> : null}
        {card.signups != null ? <span>{count(card.signups)} recorded signups, not attributed to this reach</span> : null}
      </div>
      <p className="hint">{card.measuredAt ? `Reach measured ${card.measuredAt}.` : "Measurement time was not recorded."} {card.hold ? holdCopy(card.hold) : null}</p>
      {card.url ? <p className="hint"><a href={card.url} target="_blank" rel="noopener noreferrer">Open the original on X</a></p> : null}
      {card.revisitOn ? <p className="hint">{card.due ? "Due to revisit" : "Revisit"} {card.revisitOn}. Nothing is generated or posted on that date.</p> : null}
      {card.educationId ? <p className="hint">Educational project: {card.educationTitle}{card.educationAsset ? ` · future asset: ${card.educationAsset}` : ""}</p> : null}
      {card.note ? <p role="status">{card.note}</p> : null}
      {card.pending ? <p role="status">{card.pendingLabel} Nothing will be posted.</p> : null}
      {card.rewrites[0] ? <div className="stack">
        <p className="kicker">Rewrite · {card.rewrites[0].angle}</p>
        <p className="post-copy">{card.rewrites[0].text}</p>
        <p className="hint">A new draft from the same idea. It was not posted.</p>
        <CopyButton text={card.rewrites[0].text} label="Copy rewrite" />
        {card.rewrites.length > 1 ? <details><summary>Earlier rewrites ({card.rewrites.length - 1})</summary>
          {card.rewrites.slice(1).map((item) => <section key={item.createdAt + item.angle}><p className="hint">{item.createdAt} · {item.angle}</p><p className="post-copy">{item.text}</p></section>)}
        </details> : null}
      </div> : null}
      <div className="winner-actions">
        {card.articleId ? <a className="btn" href={`/content?tab=journal&article=${card.articleId}`}>Open article preparation</a> : (
          <form action={developPostAction}>
            <input type="hidden" name="postId" value={card.id} />
            <input type="hidden" name="window" value={board.window} />
            <button className="btn primary" type="submit">Develop into an article</button>
          </form>
        )}
        <form action={rewritePostAction}>
          <input type="hidden" name="postId" value={card.id} />
          <input type="hidden" name="window" value={board.window} />
          <button className="btn" type="submit" disabled={card.pending || Boolean(board.pendingRequest)}>Rewrite from a different angle</button>
        </form>
        <form action={markPostAction}>
          <input type="hidden" name="postId" value={card.id} />
          <input type="hidden" name="window" value={board.window} />
          <input type="hidden" name="on" value={card.worthwhile ? "0" : "1"} />
          <button className="btn" type="submit">{card.worthwhile ? "Unmark" : "Mark worthwhile"}</button>
        </form>
      </div>
      <form action={revisitPostAction} className="winner-actions">
        <input type="hidden" name="postId" value={card.id} />
        <input type="hidden" name="window" value={board.window} />
        <button className="btn" type="submit" name="days" value="4">Revisit in 4 days</button>
        <button className="btn" type="submit" name="days" value="5">Revisit in 5 days</button>
        <button className="btn" type="submit" name="days" value="7">Revisit in 7 days</button>
      </form>
      <form action={revisitPostAction} className="winner-actions">
        <input type="hidden" name="postId" value={card.id} />
        <input type="hidden" name="window" value={board.window} />
        <label className="field">Custom date <input type="date" name="day" defaultValue={card.revisitOn} /></label>
        <button className="btn" type="submit">Save revisit date</button>
        {card.revisitOn ? <button className="btn" type="submit" name="clear" value="1">Clear revisit</button> : null}
      </form>
      <form action={linkPostProjectAction} className="winner-actions">
        <input type="hidden" name="postId" value={card.id} />
        <input type="hidden" name="window" value={board.window} />
        <label className="field">Educational project
          <select name="educationId" defaultValue={String(card.educationId)}>
            <option value="0">None</option>
            {board.education.map((item) => <option key={item.id} value={item.id}>{item.title}{item.asset ? ` · ${item.asset}` : ""}{item.active ? " · current" : ""}</option>)}
          </select>
        </label>
        <button className="btn" type="submit">Associate with project</button>
      </form>
    </article>
  );
}

function Group({ title, cards, board, empty }: { title: string; cards: WinnerCard[]; board: WinnersBoard; empty?: string }) {
  if (!cards.length && !empty) return null;
  return (
    <section className="stack">
      <h2>{title}</h2>
      {cards.length ? cards.map((card) => <Card key={card.id} card={card} board={board} />) : <p>{empty}</p>}
    </section>
  );
}

export function MyWinners({ board }: { board: WinnersBoard }) {
  const above = [...board.due, ...board.ranked].some((card) => card.ratio != null && card.ratio >= 1);
  return (
    <div className="stack">
      {board.pendingRequest ? <RewriteWatch requestId={board.pendingRequest.requestId} status={board.pendingRequest.status} /> : null}
      <div className="study-toolbar">
        <nav className="tab-row" aria-label="Reach window">
          {[7, 14, 30].map((days) => (
            <a key={days} className="tab-pill" href={`/content?tab=study&lens=mine&window=${days}`} aria-current={board.window === days ? "page" : undefined}>{days} days</a>
          ))}
        </nav>
        <form action={syncPostsAction}>
          <input type="hidden" name="lens" value="mine" />
          <input type="hidden" name="window" value={board.window} />
          <button className="btn" type="submit">Sync now</button>
        </form>
      </div>
      <p>{board.baselineNote} A post measured before it was 24 hours old stays visible and is not ranked. A worthwhile mark is your choice and does not require an outlier.</p>
      {!board.education.length ? <p className="hint">No educational project yet. Create one from Journal, then associate an idea with it. The project’s asset is the future lead magnet, guide or course.</p> : null}
      {board.canRank && board.ranked.length > 0 && !above ? <p>None of the comparable posts in this window are above usual reach.</p> : null}
      {board.pendingRequest ? (
        <form action={checkRewriteAction}>
          <input type="hidden" name="requestId" value={board.pendingRequest.requestId} />
          <input type="hidden" name="window" value={board.window} />
          <button className="btn" type="submit">Check for the rewrite</button>
        </form>
      ) : null}
      <Group title="Due to revisit" cards={board.due} board={board} />
      <Group title={`Best reach in the last ${board.window} days`} cards={board.ranked} board={board} empty={board.ranked.length || board.held.length ? "" : `No stored posts in the last ${board.window} days.`} />
      <Group title="Not comparable yet" cards={board.held} board={board} />
      <Group title="Marked worthwhile" cards={board.marked} board={board} />
      {board.older.length ? (
        <details>
          <summary>Older stored posts ({board.older.length})</summary>
          <div className="stack">{board.older.map((card) => <Card key={card.id} card={card} board={board} />)}</div>
        </details>
      ) : null}
    </div>
  );
}
