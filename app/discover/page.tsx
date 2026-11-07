import Link from "next/link";
import { addManualAction, dismissAction, pullFromXAction } from "@/app/actions";
import { Flash } from "@/components/flash";
import { getDb, listConversations } from "@/lib/db";
import { xConfigured } from "@/lib/env";
import { clip, formatWhen } from "@/lib/text";

export const metadata = { title: "Discover" };

export default async function DiscoverPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; added?: string; tab?: string }>;
}) {
  const params = await searchParams;
  const tab = params.tab === "replied" ? "replied" : "new";
  const conversations = listConversations(getDb(), tab);
  const xOn = xConfigured();
  let ok = "";
  if (params.saved === "dismissed") ok = "Conversation dismissed.";
  if (params.added !== undefined && /^\d+$/.test(params.added)) {
    const added = Number(params.added);
    ok = added === 0
      ? "No new conversations. Anything already saved is still here."
      : `Added ${added} conversation${added === 1 ? "" : "s"}.`;
  }

  return (
    <>
      <header className="page-head">
        <h1>Discover</h1>
        <p className="lede">Conversations worth joining. Search X when a token is set, or paste a post you found yourself.</p>
      </header>
      <Flash error={params.error} ok={ok || undefined} />
      <div className="split">
        <section className="card stack">
          <h2>Search X</h2>
          {xOn ? (
            <form action={pullFromXAction} className="stack">
              <p className="hint">Pulls recent posts from your niche keywords. Nothing is posted.</p>
              <button className="btn primary" type="submit">Pull today’s conversations</button>
            </form>
          ) : (
            <p className="hint">No X token yet. Add ACC_X_BEARER_TOKEN to search, or paste a post on the right. The rest of ACC works either way.</p>
          )}
        </section>
        <section className="card stack">
          <h2>Paste a post</h2>
          <form action={addManualAction} className="stack">
            <label className="field">
              <span>Post URL</span>
              <input name="url" type="url" required placeholder="https://x.com/name/status/123" />
            </label>
            <div className="pair">
              <label className="field">
                <span>Author name</span>
                <input name="name" placeholder="Ada Founder" />
              </label>
              <label className="field">
                <span>Handle</span>
                <input name="handle" placeholder="adafounder" />
                <small>Optional if the URL includes it.</small>
              </label>
            </div>
            <label className="field">
              <span>Post text</span>
              <textarea name="text" rows={5} required placeholder="Paste the post, in their words." />
            </label>
            <button className="btn primary" type="submit">Add to Discover</button>
          </form>
        </section>
      </div>
      <nav className="filters" aria-label="Conversation status">
        <Link href="/discover" aria-current={tab === "new" ? "page" : undefined}>Open</Link>
        <Link href="/discover?tab=replied" aria-current={tab === "replied" ? "page" : undefined}>Replied</Link>
      </nav>
      <div className="feed">
        {conversations.length === 0 ? (
          <p className="empty">{tab === "new" ? "No open conversations yet." : "No replies logged yet."}</p>
        ) : null}
        {conversations.map((conversation) => (
          <article key={conversation.id} className="card">
            <div className="who">
              <strong>{conversation.authorName}</strong>
              <span className="meta">{formatWhen(conversation.discoveredAt)}</span>
            </div>
            <a className="handle" href={`https://x.com/${conversation.authorHandle}`} target="_blank" rel="noreferrer">
              @{conversation.authorHandle}
            </a>
            <p className="snippet">{conversation.text}</p>
            <p className="why"><span>Why it matters.</span> {conversation.why}</p>
            <div className="actions">
              <Link className="btn primary" href={`/discover/${conversation.id}`}>
                {conversation.status === "replied" ? "View reply" : "Write a reply"}
              </Link>
              <a className="btn" href={conversation.url} target="_blank" rel="noreferrer">Open on X</a>
              {conversation.status === "new" ? (
                <form action={dismissAction}>
                  <input type="hidden" name="id" value={conversation.id} />
                  <button className="btn quiet" type="submit">Dismiss</button>
                </form>
              ) : null}
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
