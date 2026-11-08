import Link from "next/link";
import { notFound } from "next/navigation";
import { answerInboxAction, draftInboxAction } from "@/app/work-actions";
import { CopyButton } from "@/components/copy-button";
import { Flash } from "@/components/flash";
import { getDb } from "@/lib/db";
import { aiConfigured } from "@/lib/env";
import { getInbox } from "@/lib/inbox";

export const metadata = { title: "Answer" };

export default async function InboxItemPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const { id: raw } = await params;
  const query = await searchParams;
  const id = Number(raw);
  if (!Number.isInteger(id)) notFound();
  const item = getInbox(getDb(), id);
  if (!item) notFound();
  const ok = query.saved === "sent"
    ? "Marked answered. You sent it yourself."
    : query.saved === "draft"
      ? "Draft is ready to edit."
      : undefined;

  return (
    <>
      <p><Link className="back" href="/replies">← Replies</Link></p>
      <header className="page-head">
        <p className="kicker">Reply</p>
        <h1>{item.authorName}</h1>
        <a className="handle" href={`https://x.com/${item.authorHandle}`}>@{item.authorHandle}</a>
      </header>
      <Flash error={query.error} ok={ok} />
      <article className="card quote stack">
        <p className="snippet">{item.text}</p>
        <a className="btn" href={item.url} target="_blank" rel="noreferrer">Open on X</a>
      </article>
      {aiConfigured() ? (
        <form action={draftInboxAction}>
          <input type="hidden" name="id" value={item.id} />
          <button className="btn" type="submit">Draft a reply</button>
        </form>
      ) : <p className="banner">Manual mode. Write the reply yourself. ACC does not send it.</p>}
      <form action={answerInboxAction} className="card stack">
        <input type="hidden" name="id" value={item.id} />
        <input type="hidden" name="draft" value={item.replyDraft} />
        <label className="field">
          <span>Your reply</span>
          <textarea id="inbox-reply" name="reply" rows={5} required defaultValue={item.replyFinal || item.replyDraft} />
        </label>
        <div className="actions">
          <CopyButton targetId="inbox-reply" />
          <button className="btn primary" type="submit" name="intent" value="open">Reply on X</button>
          <button className="btn" type="submit" name="intent" value="sent">I sent it</button>
        </div>
        <p className="hint">Reply on X opens a prefilled reply. ACC does not send it.</p>
      </form>
    </>
  );
}
