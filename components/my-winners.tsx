import React from "react";
import { CopyButton } from "./copy-button";
import { RewriteWatch } from "./rewrite-watch";
import { MyPostSyncWatch } from "./my-post-sync-watch";
import { XStudyCard } from "./x-post-card";
import { agoLabel } from "@/lib/content";
import { holdCopy, ratioCopy, REACH_WINDOWS, type WinnerCard, type WinnersBoard } from "@/lib/personal-posts";
import {
  checkRewriteAction,
  developPostAction,
  linkPostProjectAction,
  markPostAction,
  revisitPostAction,
  rewritePostAction,
  saveWinnerVisualAction,
} from "@/app/content/winner-actions";
import { syncPostsAction } from "@/app/content/actions";
import { getDb } from "@/lib/db";
import { winnerVisualOpportunities, winnerVisualReview } from "@/lib/winner-visual";

function count(value: number | null): string {
  return value == null ? "" : value.toLocaleString("en-US");
}

function winnerHref(board:WinnersBoard,postId?:string) {
  const query=new URLSearchParams({tab:"study",lens:"mine",window:String(board.window)});
  if (board.query) query.set("q",board.query);
  if (postId) query.set("post",postId);
  return "/content?"+query+(postId ? "#winner-post" : "");
}

function Card({ card, board }: { card: WinnerCard; board: WinnersBoard }) {
  const label=Array.from(card.text.replace(/\s+/gu," ").trim()).slice(0,65).join("");
  return <XStudyCard name="Vaibhav" handle="VaibhavCreates" avatarUrl={card.avatar} text={card.text} media={card.media}
    ago={agoLabel(card.createdAt,board.today)} likes={card.likes} reposts={card.reposts} href={card.url}
    badge={card.ratio==null ? "" : `${card.ratio.toFixed(1)}× usual reach`}
    openInAcc={{href:winnerHref(board,card.id),label:`Read your post in ACC: ${label}`}}>
    {card.worthwhile || card.due || card.textState!=="full" ? <p className="hint">
      {[card.worthwhile && "Marked worthwhile", card.due && "Due to revisit", card.textState!=="full" && "Full text unverified"].filter(Boolean).join(" · ")}
    </p> : null}
  </XStudyCard>;
}

function WinnerFields({card,board}:{card:WinnerCard;board:WinnersBoard}) {
  return <>
    <input type="hidden" name="postId" value={card.id}/>
    <input type="hidden" name="window" value={board.window}/>
    <input type="hidden" name="q" value={board.query}/>
  </>;
}

function ExpandedPost({card,board}:{card:WinnerCard;board:WinnersBoard}) {
  const db = getDb();
  const visual = card.presentation.photos ? winnerVisualReview(db,card.id,card.media) : undefined;
  const opportunities = visual?.current ? winnerVisualOpportunities(db,card.id,card.media) : [];
  return (
    <section className="stack winner-card" id="winner-post" aria-label="Your published post">
      <p><a className="text-link" href={winnerHref(board)}>Back to My winners</a></p>
      <XStudyCard expanded name="Vaibhav" handle="VaibhavCreates" avatarUrl={card.avatar} text={card.text} media={card.media}
        ago={agoLabel(card.createdAt,board.today)} likes={null} reposts={null} badge="" href={card.url}>
      {card.textState!=="full" && <p className="hint">Full text unverified</p>}
      {card.rank && <p className="hint">#{card.rank} in this window</p>}
      <div className="study-foot">
        {card.reach == null ? null : <span>{count(card.reach)} reach</span>}
        {card.replies == null ? null : <span>{count(card.replies)} replies</span>}
        {card.reposts == null ? null : <span>{count(card.reposts)} reposts</span>}
        {card.likes == null ? null : <span>{count(card.likes)} likes</span>}
        {card.bookmarks == null ? null : <span>{count(card.bookmarks)} bookmarks</span>}
        {card.ratio != null ? <span className="x-badge">{ratioCopy(card.ratio)}</span> : null}
        {card.worthwhile ? <span className="tag">Marked worthwhile</span> : null}
        {card.signups != null ? <span>{count(card.signups)} recorded signups, attribution unverified</span> : null}
      </div>
      <p className="hint">{card.measuredAt ? `Reach measured ${card.measuredAt}.` : "Measurement time was not recorded."} {card.hold ? holdCopy(card.hold) : null}</p>
      {card.revisitOn ? <p className="hint">{card.due ? "Due to revisit" : "Revisit"} {card.revisitOn}. Nothing is generated or posted on that date.</p> : null}
      {card.educationId ? <p className="hint">Educational project: {card.educationTitle}{card.educationAsset ? ` · future asset: ${card.educationAsset}` : ""}</p> : null}
      {card.note ? <p role="status">{card.note}</p> : null}
      {card.pending ? <p role="status">{card.pendingLabel} Nothing will be posted.</p> : null}
      {card.variations.length>0 && <details><summary>Published variations ({card.variations.length})</summary>
        <ul>{card.variations.map(variant=><li key={variant.postId}><a href={`https://x.com/VaibhavCreates/status/${variant.postId}`} target="_blank" rel="noopener noreferrer">X post</a> · <a href={`/content?tab=write&outline=${variant.draftId}#write-editor`}>Draft</a> · {variant.presentation ? variant.presentation + " · " : ""}{variant.comparison}
          {variant.measuredAt && <p className="hint">{[
            variant.reach == null ? "" : count(variant.reach)+" views",
            variant.bookmarks == null ? "" : count(variant.bookmarks)+" bookmarks",
            variant.reposts == null ? "" : count(variant.reposts)+" reposts",
          ].filter(Boolean).join(" · ")} · Measured {variant.measuredAt}</p>}
          <p className="hint">{variant.newsletter ? `${variant.newsletter.signups} signup(s) via the variation’s tagged link · ${variant.newsletter.confirmed} confirmed` : "No newsletter attribution observed for this variation."}</p></li>)}</ul>
      </details>}
      {card.presentation.photos > 0 && <section className="stack" aria-label="Learn from the visuals">
        <h3>What the visuals add</h3>
        <p className="hint">{card.presentation.label} · {card.presentation.photos} saved {card.presentation.photos === 1 ? "image" : "images"}. {visual?.current ? "Visual observations reviewed." : "The saved images are available for review."}</p>
        {visual && <div className="stack"><strong>{visual.format}</strong><p className="post-copy">{visual.notes}</p>
          {!visual.current && <p className="hint">The saved media changed since this review. Review the new images to reuse this evidence.</p>}</div>}
        <details><summary>{visual ? "Edit visual observations" : "Record visual observations"}</summary>
          <form action={saveWinnerVisualAction} className="stack">
            <WinnerFields card={card} board={board} />
            <label className="field">Reusable format <input className="input" name="format" defaultValue={visual?.format} maxLength={80} required /></label>
            <label className="field">What appears in the images and how it’s presented
              <textarea className="textarea" name="notes" rows={4} defaultValue={visual?.notes} maxLength={4000} required />
            </label>
            <button className="btn" type="submit">Save visual observations</button>
          </form>
        </details>
        {opportunities.length > 0 && <div className="stack">
          <h3>Visual ideas to explore</h3>
          {opportunities.map(idea => <article key={idea.id} className="card stack">
            <p className="hint">{idea.pillar}</p><strong>{idea.subject}</strong><p>{idea.design}</p>
            {idea.reading && <details><summary>Relevant Notion reading · {idea.reading.title}</summary>
              <p className="post-copy">{idea.reading.excerpt}</p>
              {idea.reading.url && <a href={idea.reading.url} target="_blank" rel="noopener noreferrer">Open source</a>}
            </details>}
            <form action={rewritePostAction}><WinnerFields card={card} board={board} />
              <button className="btn" name="opportunity" value={idea.id} type="submit" disabled={card.textState!=="full"}>Open visual draft</button>
            </form>
          </article>)}
        </div>}
      </section>}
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
            <WinnerFields card={card} board={board}/>
            <button className="btn primary" type="submit">Develop into an article</button>
          </form>
        )}
        <form action={rewritePostAction}>
          <WinnerFields card={card} board={board}/>
          <button className="btn" type="submit" disabled={card.textState!=="full"}>Rewrite from a different angle</button>
        </form>
        <form action={markPostAction}>
          <WinnerFields card={card} board={board}/>
          <input type="hidden" name="on" value={card.worthwhile ? "0" : "1"} />
          <button className="btn" type="submit">{card.worthwhile ? "Unmark" : "Mark worthwhile"}</button>
        </form>
      </div>
      <details className="stack"><summary>Revisit and educational project</summary>
      <form action={revisitPostAction} className="winner-actions">
        <WinnerFields card={card} board={board}/>
        <button className="btn" type="submit" name="days" value="4">Revisit in 4 days</button>
        <button className="btn" type="submit" name="days" value="5">Revisit in 5 days</button>
        <button className="btn" type="submit" name="days" value="7">Revisit in 7 days</button>
      </form>
      <form action={revisitPostAction} className="winner-actions">
        <WinnerFields card={card} board={board}/>
        <label className="field">Custom date <input type="date" name="day" defaultValue={card.revisitOn} /></label>
        <button className="btn" type="submit">Save revisit date</button>
        {card.revisitOn ? <button className="btn" type="submit" name="clear" value="1">Clear revisit</button> : null}
      </form>
      <form action={linkPostProjectAction} className="winner-actions">
        <WinnerFields card={card} board={board}/>
        <label className="field">Educational project
          <select name="educationId" defaultValue={String(card.educationId)}>
            <option value="0">None</option>
            {board.education.map((item) => <option key={item.id} value={item.id}>{item.title}{item.asset ? ` · ${item.asset}` : ""}{item.active ? " · current" : ""}</option>)}
          </select>
        </label>
        <button className="btn" type="submit">Associate with project</button>
      </form>
      </details>
      </XStudyCard>
    </section>
  );
}

function Group({ title, cards, board, empty }: { title: string; cards: WinnerCard[]; board: WinnersBoard; empty?: string }) {
  if (!cards.length && !empty) return null;
  return (
    <section className="stack">
      <h2>{title}</h2>
      {cards.length ? <div className="study-grid">{cards.map((card) => <Card key={card.id} card={card} board={board} />)}</div> : <p>{empty}</p>}
    </section>
  );
}

export function MyWinners({ board, feedError="", selected }: { board: WinnersBoard; feedError?:string; selected?:string }) {
  if (selected) {
    const card=[...board.due,...board.ranked,...board.held,...board.marked,...board.older].find(item=>item.id===selected);
    return card ? <ExpandedPost card={card} board={board}/> : <p>The saved post is unavailable in this view. <a href={winnerHref(board)}>Back to My winners</a></p>;
  }
  const above = [...board.due, ...board.ranked].some((card) => card.ratio != null && card.ratio >= 1);
  const visualPosts = [...board.ranked,...board.held,...board.due].filter(card=>card.presentation.photos && card.bookmarks)
    .sort((a,b)=>(b.bookmarks || 0)-(a.bookmarks || 0)).slice(0,3);
  return (
    <div className="stack">
      {board.pendingRequest ? <RewriteWatch requestId={board.pendingRequest.requestId} status={board.pendingRequest.status} /> : null}
      <div className="study-toolbar">
        <nav className="tab-row" aria-label="Reach window">
          {REACH_WINDOWS.map((days) => (
            <a key={days} className="tab-pill" href={`/content?tab=study&lens=mine&window=${days}${board.query ? `&q=${encodeURIComponent(board.query)}` : ""}`} aria-current={board.window === days ? "page" : undefined}>{days==="all" ? "All time" : `${days} days`}</a>
          ))}
        </nav>
        <form action={syncPostsAction}>
          <input type="hidden" name="lens" value="mine" />
          <input type="hidden" name="window" value={board.window} />
          <button className="btn" type="submit" disabled={board.sync.phase==="waiting"}>Sync now</button>
        </form>
        {board.sync.phase==="waiting" ? <MyPostSyncWatch waiting /> :
          <a className="btn" href={`/content?tab=study&lens=mine&window=${board.window}${board.query ? `&q=${encodeURIComponent(board.query)}` : ""}`}>Check results</a>}
      </div>
      <p role="status">{board.sync.message}</p>
      {board.automaticCheckedAt && <p className="hint">Automatic daily sync is on while ACC is running. Last feed check · {board.automaticCheckedAt}</p>}
      {board.automaticError && !feedError && <p role="alert">{board.automaticError}</p>}
      {feedError && <p role="alert">{feedError}</p>}
      <form action="/content" className="tool-row">
        <input type="hidden" name="tab" value="study"/><input type="hidden" name="lens" value="mine"/>
        <input type="hidden" name="window" value={board.window}/>
        <label>Search published posts <input type="search" name="q" defaultValue={board.query} maxLength={160}/></label>
        <button type="submit" className="btn">Search</button>
      </form>
      {board.measuredAt && <p className="hint">Last X metrics received · {board.measuredAt}</p>}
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
      {visualPosts.length > 0 && <Group title="Visual posts readers saved" cards={visualPosts} board={board} />}
      <section className="card stack">
        <h2>What has worked repeatedly</h2>
        <p className="hint">Repeated phrases suggest ideas. Structure labels describe visible features. Comparisons use your own 48-hour or 7-day reach, with at least five posts for each baseline. Group results need at least three posts and two thirds above usual.</p>
        {board.learning.ideas.length || board.learning.structures.length ? <>
          {([['Idea candidates',board.learning.ideas],['Writing structures',board.learning.structures]] as const).map(([title,items])=>items.length>0 && <div key={title}>
            <h3>{title}</h3><ul>{items.map(item=><li key={item.label}><strong>{item.label}</strong> · {item.above}/{item.count} above usual · {item.median.toFixed(1)}× median
              {item.examples.map((id,i)=><a key={id} href={winnerHref(board,id)}> · Example {i+1}</a>)}</li>)}</ul>
          </div>)}
        </> : <p>More posts with comparable measurements are needed to identify recurring winners.</p>}
      </section>
      <Group title={board.window==="all" ? "Best reach in your saved history" : `Best reach in the last ${board.window} days`} cards={board.ranked} board={board} empty={board.ranked.length || board.held.length ? "" : "No stored posts match this view."} />
      <Group title="Not comparable yet" cards={board.held} board={board} />
      <Group title="Marked worthwhile" cards={board.marked} board={board} />
      {board.older.length ? (
        <details>
          <summary>Older stored posts ({board.older.length})</summary>
          <div className="study-grid">{board.older.map((card) => <Card key={card.id} card={card} board={board} />)}</div>
        </details>
      ) : null}
    </div>
  );
}
