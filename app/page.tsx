import Link from "next/link";
import { draftPostAction, saveIdeaAction } from "@/app/actions";
import { CopyButton } from "@/components/copy-button";
import { Flash } from "@/components/flash";
import { getDb, getProfile } from "@/lib/db";
import { aiConfigured } from "@/lib/env";
import { getToday } from "@/lib/engage";
import { clip, formatLongDate, formatShortDate, profileReady, statusLabel } from "@/lib/text";

export const metadata = { title: "Today" };

const savedCopy: Record<string, string> = {
  draft: "Draft saved on this computer. Copy it, post it yourself, then mark it published.",
  published: "Marked published. ACC did not post it.",
};

export default async function TodayPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  const today = getToday(db);
  const ready = profileReady(getProfile(db));
  const ai = aiConfigured();

  return (
    <>
      <header className="page-head">
        <p className="kicker">{formatLongDate()}</p>
        <h1>Today</h1>
        <p className="lede">Reply, follow up, and turn what you heard into something worth posting.</p>
      </header>
      <Flash error={params.error} ok={params.saved ? savedCopy[params.saved] : undefined} />
      {ready ? null : (
        <section className="card callout">
          <h2>Start with who you help</h2>
          <p>Niche keywords and your voice are what Discover and the drafts use.</p>
          <Link className="btn primary" href="/setup">Open setup</Link>
        </section>
      )}
      <div className="columns">
        <section className="column">
          <h2>Reply · {today.toReply.length}</h2>
          {today.toReply.length === 0 ? <p className="empty">Nothing waiting. Pull or paste a conversation in Discover.</p> : null}
          {today.toReply.map((conversation) => (
            <article key={conversation.id} className="card">
              <div className="who">
                <strong>{conversation.authorName}</strong>
                <a className="handle" href={`https://x.com/${conversation.authorHandle}`} target="_blank" rel="noreferrer">
                  @{conversation.authorHandle}
                </a>
              </div>
              <p className="snippet">{clip(conversation.text, 220)}</p>
              <p className="why"><span>Why it matters.</span> {conversation.why}</p>
              <div className="actions">
                <Link className="btn primary" href={`/discover/${conversation.id}`}>Write a reply</Link>
                <a className="btn quiet" href={conversation.url} target="_blank" rel="noreferrer">Open on X</a>
              </div>
            </article>
          ))}
        </section>
        <section className="column">
          <h2>Follow up · {today.followUps.length}</h2>
          {today.followUps.length === 0 ? <p className="empty">No follow-ups due this week.</p> : null}
          {today.followUps.map((person) => (
            <article key={person.id} className={person.due ? "card due" : "card"}>
              <div className="who">
                <strong>{person.name}</strong>
                <span className={person.due ? "badge due" : "badge"}>{person.label}</span>
              </div>
              <p className="meta">
                @{person.handle} · {statusLabel(person.status)}
                {person.nextFollowUp ? ` · ${formatShortDate(person.nextFollowUp)}` : ""}
              </p>
              {person.lastInteraction ? <p className="snippet">{clip(person.lastInteraction, 160)}</p> : null}
              <Link className="btn" href={`/people/${person.id}#dm`}>Draft a DM</Link>
            </article>
          ))}
        </section>
        <section className="column">
          <h2>Post ideas · {today.ideas.length}</h2>
          {today.ideas.length === 0 ? <p className="empty">Ideas show up from conversations you save.</p> : null}
          {today.ideas.map((idea) => {
            const fieldId = `idea-${idea.id}`;
            return (
              <article key={idea.id} className="card stack">
                <p className="snippet">{idea.title}</p>
                {idea.conversationUrl ? (
                  <a href={idea.conversationUrl} target="_blank" rel="noreferrer">
                    {idea.authorHandle ? `From @${idea.authorHandle}` : "Source post"}
                  </a>
                ) : null}
                {ai ? (
                  <form action={draftPostAction}>
                    <input type="hidden" name="id" value={idea.id} />
                    <button className="btn" type="submit">Draft with AI</button>
                  </form>
                ) : (
                  <p className="hint">Write this one yourself. Manual mode is on.</p>
                )}
                <form action={saveIdeaAction} className="stack">
                  <input type="hidden" name="id" value={idea.id} />
                  <textarea id={fieldId} name="draft" rows={5} defaultValue={idea.draft || ""} aria-label="Post draft" placeholder="Write the post in your voice" />
                  <div className="actions">
                    <CopyButton targetId={fieldId} />
                    <button className="btn" type="submit" name="intent" value="save">Save draft</button>
                  </div>
                  <div className="actions">
                    <input className="grow" name="url" type="url" placeholder="https://x.com/you/status/…" aria-label="Published post URL" />
                    <button className="btn primary" type="submit" name="intent" value="publish">Mark published</button>
                  </div>
                </form>
              </article>
            );
          })}
        </section>
      </div>
    </>
  );
}
