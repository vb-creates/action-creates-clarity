import Link from "next/link";
import { notFound } from "next/navigation";
import { draftRepliesAction, markRepliedAction } from "@/app/actions";
import { CopyButton } from "@/components/copy-button";
import { Flash } from "@/components/flash";
import { getConversation, getDb, getPersonByHandle } from "@/lib/db";
import { aiConfigured } from "@/lib/env";
import { formatWhen } from "@/lib/text";

export const metadata = { title: "Reply" };

export default async function ReplyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string; notice?: string }>;
}) {
  const { id: raw } = await params;
  const query = await searchParams;
  const id = Number(raw);
  if (!Number.isInteger(id)) notFound();
  const db = getDb();
  const conversation = getConversation(db, id);
  if (!conversation) notFound();
  const person = getPersonByHandle(db, conversation.authorHandle);
  const ai = aiConfigured();
  const options = conversation.replyOptions;
  const ok = query.saved === "drafts" ? "Drafts are ready. Edit one, copy it, post it on X, then mark replied." : undefined;
  const notice = query.notice === "manual" ? "Manual mode is on. Write the reply yourself, then mark it after you post it." : undefined;

  return (
    <>
      <p><Link className="back" href="/discover">← Discover</Link></p>
      <header className="page-head">
        <p className="kicker">Reply</p>
        <h1>{conversation.authorName}</h1>
        <p className="lede">Add something useful. No pitch. You post it yourself.</p>
      </header>
      <Flash error={query.error} ok={ok || notice} />
      <div className="split">
        <article className="card quote stack">
          <a className="handle" href={`https://x.com/${conversation.authorHandle}`} target="_blank" rel="noreferrer">
            @{conversation.authorHandle}
          </a>
          <p className="snippet">{conversation.text}</p>
          <p className="why"><span>Why it matters.</span> {conversation.why}</p>
          <p className="meta">Saved {formatWhen(conversation.discoveredAt)}</p>
          <a className="btn" href={conversation.url} target="_blank" rel="noreferrer">Open on X</a>
        </article>
        <section className="stack">
          {conversation.status === "replied" ? (
            <article className="card stack">
              <h2>You marked this replied</h2>
              <p className="snippet">{conversation.replyText}</p>
              {person ? <Link className="btn primary" href={`/people/${person.id}`}>Open @{person.handle} in People</Link> : null}
            </article>
          ) : (
            <>
              {ai ? (
                <form action={draftRepliesAction} className="card stack">
                  <input type="hidden" name="id" value={conversation.id} />
                  <button className="btn primary" type="submit">{options.length ? "Draft again" : "Draft replies"}</button>
                  <p className="hint">Two or three short replies in your voice. Edit them before you copy.</p>
                </form>
              ) : (
                <p className="banner">Manual mode. Write the reply yourself. ACC does not post it.</p>
              )}
              {(options.length ? options : [""]).map((reply, index) => {
                const fieldId = `reply-${conversation.id}-${index}`;
                return (
                  <form key={fieldId} action={markRepliedAction} className="card stack">
                    <input type="hidden" name="id" value={conversation.id} />
                    <label className="field">
                      <span>{options.length ? `Option ${index + 1}` : "Your reply"}</span>
                      <textarea id={fieldId} name="reply" rows={4} defaultValue={reply} required maxLength={2000} />
                    </label>
                    <input type="hidden" name="draft" value={reply} />
                    <div className="actions">
                      <CopyButton targetId={fieldId} />
                      <button className="btn primary" type="submit" name="intent" value="open">Reply on X</button>
                      <button className="btn" type="submit" name="intent" value="sent">I sent it</button>
                    </div>
                    <p className="hint">Reply on X opens the post with this text filled in. You click Post there.</p>
                  </form>
                );
              })}
            </>
          )}
        </section>
      </div>
    </>
  );
}
