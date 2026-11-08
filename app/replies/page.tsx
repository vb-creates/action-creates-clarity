import Link from "next/link";
import { replyInboxAction } from "@/app/feed-actions";
import { ReplyBox } from "@/components/reply-box";
import { Flash } from "@/components/flash";
import { getDb } from "@/lib/db";
import { inboxOpen, sampleBanner } from "@/lib/feed";
import { talkingPoints } from "@/lib/prompts";
import { xConnected } from "@/lib/xguard";

export const metadata = { title: "Replies" };

export default async function RepliesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  const card = inboxOpen(db);
  const connected = xConnected(db);

  return (
    <>
      {sampleBanner(db) ? <p className="sample-flag">Sample content</p> : null}
      <header className="page-head">
        <h1>Replies</h1>
        <p className="lede">Someone wrote back. The reply box is a starting point. You edit it, then post it on X yourself.</p>
      </header>
      <Flash error={params.error} ok={params.saved === "handled" ? "Marked handled." : params.saved === "saved" ? "Saved to People." : undefined} />
      {!card && !connected ? (
        <section className="empty-connect">
          <p>Connect X to fill this automatically.</p>
          <Link className="btn primary" href="/settings">Connect X</Link>
        </section>
      ) : null}
      {!card && connected ? <p className="empty">Nothing waiting.</p> : null}
      {card ? (
        <div className="feed">
          <div>
            <article className="x-post">
              {card.original ? (
                <blockquote className="thread">
                  <p className="meta">Your post</p>
                  <p>{card.original}</p>
                </blockquote>
              ) : null}
              <div className="post-author">
                <span className="avatar">{card.name.slice(0, 1)}</span>
                <div>
                  <strong>{card.name}</strong>
                  <span className="handle">@{card.handle}</span>
                </div>
              </div>
              <p className="post-body">{card.text}</p>
              <a href={card.url} target="_blank" rel="noreferrer">Open on X</a>
            </article>
            <ReplyBox action={replyInboxAction} id={card.id} suggested={card.suggested} />
          </div>
          <aside className="about-col">
            <h2>About them</h2>
            <p>{card.about || "No note stored yet."}</p>
            {card.relationship ? <p>{card.relationship}</p> : null}
            <h2>Why connect</h2>
            <ul><li>{card.why || "They replied to you."}</li></ul>
            <h2>Talking points from their post</h2>
            <ul>{(talkingPoints(card.text).length ? talkingPoints(card.text) : [card.text.slice(0, 120)]).map((point) => <li key={point}>{point}</li>)}</ul>
            <div className="side-actions">
              <a className="btn" href={card.url} target="_blank" rel="noreferrer">Open on X</a>
              <form action={replyInboxAction}><input type="hidden" name="id" value={card.id} /><button className="btn" type="submit" name="intent" value="save">Save to People</button></form>
              <form action={replyInboxAction}><input type="hidden" name="id" value={card.id} /><button className="text-btn" type="submit" name="intent" value="handled">Mark handled</button></form>
            </div>
          </aside>
        </div>
      ) : null}
    </>
  );
}
