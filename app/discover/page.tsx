import Link from "next/link";
import { discoverAction } from "@/app/feed-actions";
import { ReplyBox } from "@/components/reply-box";
import { Flash } from "@/components/flash";
import { getDb } from "@/lib/db";
import { discoverProgress, hasXAccess, nextDiscover, sampleBanner } from "@/lib/feed";
import { talkingPoints } from "@/lib/prompts";
import { get } from "@/lib/sql";

export const metadata = { title: "Discover" };

export default async function DiscoverPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  const card = nextDiscover(db);
  const progress = discoverProgress(db);
  const connected = hasXAccess(process.env, db);
  const queue = Number(get(db, "SELECT COUNT(*) AS n FROM conversations WHERE status = 'new' AND verdict = ''")?.n || 0);
  const seen = progress.looked;
  const total = Math.max(seen + queue, card ? seen + 1 : seen, 1);

  return (
    <>
      {sampleBanner(db) ? <p className="sample-flag">Sample content</p> : null}
      <header className="today-top">
        <div>
          <h1>Discover</h1>
          <p className="lede">One person at a time. ACC read their profile, posts and bio links. You decide.</p>
        </div>
        <p className="day-mark">
          Today {Math.min(seen + (card ? 1 : 0), total)} of {total}
          <span className="bar" aria-hidden="true"><span style={{ width: `${Math.round(((seen + (card ? 1 : 0)) / total) * 100)}%` }} /></span>
        </p>
      </header>
      <Flash error={params.error} ok={params.saved === "saved" ? "Saved to People." : undefined} />
      {!card && !connected ? (
        <section className="empty-connect">
          <p>Connect X to fill this automatically.</p>
          <Link className="btn primary" href="/settings">Connect X</Link>
        </section>
      ) : null}
      {!card && connected ? <p className="empty">Nothing new in front of you.</p> : null}
      {card ? (
        <div className="feed">
          <div>
            <article className="x-post">
              <div className="post-top">
                <div className="post-author">
                  <span className="avatar">{initials(card.name)}</span>
                  <div>
                    <strong>{card.name}</strong>
                    <span className="handle">@{card.handle}{card.postedAt ? ` · ${card.postedAt}` : ""}</span>
                  </div>
                </div>
                <a className="dismiss" href={card.url} target="_blank" rel="noreferrer" aria-label="Open on X">↗</a>
              </div>
              <p className="post-body">{card.text}</p>
              <div className="x-counts">
                <Count n={card.replyCount} label="replies" />
                <Count n={card.repostCount} label="reposts" />
                <Count n={card.likeCount} label="likes" />
                <Count n={card.viewCount} label="views" />
              </div>
            </article>
            <ReplyBox action={discoverAction} id={card.id} suggested={card.suggested} />
          </div>
          <aside className="about-col">
            <h2>About them</h2>
            <p>{card.about || "No bio stored yet."}</p>
            <h2>Why connect</h2>
            <ul>{splitPoints(card.why).map((point) => <li key={point}>{point}</li>)}</ul>
            <h2>Talking points from their post</h2>
            <ul>{(talkingPoints(card.text).length ? talkingPoints(card.text) : [card.text.slice(0, 120)]).map((point) => <li key={point}>{point}</li>)}</ul>
            <div className="side-actions">
              <form action={discoverAction}><input type="hidden" name="id" value={card.id} /><button className="btn" type="submit" name="intent" value="follow">Follow on X</button></form>
              <form action={discoverAction}><input type="hidden" name="id" value={card.id} /><button className="btn" type="submit" name="intent" value="save">Save to People</button></form>
              <form action={discoverAction}><input type="hidden" name="id" value={card.id} /><button className="text-btn" type="submit" name="intent" value="reject">Not my kind of person</button></form>
            </div>
          </aside>
        </div>
      ) : null}
      <p className="import-link"><Link href="/discover/import">Import a post</Link></p>
    </>
  );
}

function Count({ n, label }: { n: number | null; label: string }) {
  if (n == null) return null;
  return <span>{n.toLocaleString("en-US")} {label}</span>;
}

function initials(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || "?";
}

function splitPoints(why: string): string[] {
  const parts = why.split(/\n+|·|(?<=\.)\s+/).map((part) => part.trim()).filter((part) => part.length > 8);
  return parts.length ? parts.slice(0, 3) : why ? [why] : ["No reason stored yet."];
}
