import Link from "next/link";
import { replyInboxAction } from "@/app/feed-actions";
import { EngageKeys } from "@/components/engage-keys";
import { Flash } from "@/components/flash";
import { getDb } from "@/lib/db";
import { inboxOpen, readsToday, sampleBanner } from "@/lib/feed";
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
      <EngageKeys />
      <header className="engage-head">
        <h1>Replies</h1>
        <p className="hint">{readsToday(db)} reads today</p>
      </header>
      <Flash error={params.error} ok={params.saved === "handled" ? "Marked handled." : undefined} />
      {sampleBanner(db) ? <p className="sample-banner">Sample. Not from your X account.</p> : null}
      {!card && !connected ? (
        <section className="empty-connect">
          <p>Connect X to fill this automatically.</p>
          <Link className="btn primary" href="/settings">Connect X</Link>
        </section>
      ) : null}
      {!card && connected ? <p className="empty">Nothing waiting.</p> : null}
      {card ? (
        <div className="engage">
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
                <div className="handle">@{card.handle}</div>
              </div>
            </div>
            <p className="post-body">{card.text}</p>
            <a href={card.url} target="_blank" rel="noreferrer">Open on X</a>
          </article>
          <aside className="about-col">
            <h2>About them</h2>
            <p>{card.about}</p>
            {card.relationship ? <p className="note">{card.relationship}</p> : null}
            <h2>Why reply</h2>
            <p>{card.why}</p>
            <form action={replyInboxAction} className="stack">
              <input type="hidden" name="id" value={card.id} />
              <label className="field">
                <span>Reply</span>
                <textarea name="reply" rows={5} defaultValue={card.suggested} />
              </label>
              <div className="actions">
                <button className="btn primary" id="act-reply" type="submit" name="intent" value="reply">Reply on X</button>
                <a className="btn" id="act-like" href={card.url} target="_blank" rel="noreferrer">Like on X</a>
                <button className="btn" id="act-save" type="submit" name="intent" value="save">Save to People</button>
                <button className="btn" id="act-handled" type="submit" name="intent" value="handled">Mark handled</button>
                <button className="btn quiet" id="act-skip" type="submit" name="intent" value="skip">Skip</button>
              </div>
            </form>
          </aside>
        </div>
      ) : null}
      <p className="hint keys">R reply · L like · S save · H handled · N skip</p>
    </>
  );
}
