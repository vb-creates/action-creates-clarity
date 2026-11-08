import Link from "next/link";
import { addInboxAction, pullInboxAction } from "@/app/work-actions";
import { Flash } from "@/components/flash";
import { getDb } from "@/lib/db";
import { listInbox } from "@/lib/inbox";
import { xConnected } from "@/lib/xguard";

export const metadata = { title: "Replies" };

export default async function RepliesPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  const open = listInbox(db, "open");
  const connected = xConnected(db);

  return (
    <>
      <header className="page-head">
        <h1>Replies</h1>
        <p className="lede">Replies and mentions on your posts that you have not answered. Nothing sits only in X notifications.</p>
      </header>
      <Flash error={params.error} ok={params.saved === "pulled" ? "Mentions pulled. Read only." : undefined} />
      <div className="split">
        <section className="card stack">
          <h2>From X</h2>
          {connected ? (
            <form action={pullInboxAction}>
              <button className="btn primary" type="submit">Pull mentions</button>
            </form>
          ) : <p className="hint">Connect X in Settings for a read-only mentions pull, or paste a reply here.</p>}
        </section>
        <form action={addInboxAction} className="card stack">
          <h2>Paste a reply</h2>
          <label className="field">
            <span>Reply URL</span>
            <input name="url" type="url" required placeholder="https://x.com/name/status/123" />
          </label>
          <div className="pair">
            <label className="field">
              <span>Name</span>
              <input name="name" placeholder="Mina Ops" />
            </label>
            <label className="field">
              <span>Handle</span>
              <input name="handle" placeholder="minaops" />
            </label>
          </div>
          <label className="field">
            <span>What they wrote</span>
            <textarea name="text" rows={4} required placeholder="The reply or mention." />
          </label>
          <button className="btn primary" type="submit">Add to inbox</button>
        </form>
      </div>
      <div className="feed">
        {open.length === 0 ? <p className="empty">Inbox is clear.</p> : null}
        {open.map((item) => (
          <article key={item.id} className="card">
            <div className="who">
              <strong>{item.authorName}</strong>
              <a className="handle" href={`https://x.com/${item.authorHandle}`}>@{item.authorHandle}</a>
            </div>
            <p className="snippet">{item.text}</p>
            <Link className="btn primary" href={`/replies/${item.id}`}>Answer</Link>
          </article>
        ))}
      </div>
    </>
  );
}
