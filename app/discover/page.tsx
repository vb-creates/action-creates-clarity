import Link from "next/link";
import { discoverAction } from "@/app/feed-actions";
import { EngageKeys } from "@/components/engage-keys";
import { Flash } from "@/components/flash";
import { getDb } from "@/lib/db";
import { discoverProgress, hasXAccess, nextDiscover, readsToday, sampleBanner } from "@/lib/feed";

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

  return (
    <>
      <EngageKeys />
      <header className="engage-head">
        <div>
          <h1>Discover</h1>
          <p className="hint">{progress.replied} replies · {progress.looked} looked at</p>
        </div>
        <p className="hint">{readsToday(db)} reads today</p>
      </header>
      <Flash error={params.error} ok={params.saved === "saved" ? "Saved to People." : undefined} />
      {sampleBanner(db) ? <p className="sample-banner">Sample. Not from your X account.</p> : null}
      {!card && !connected ? (
        <section className="empty-connect">
          <p>Connect X to fill this automatically.</p>
          <Link className="btn primary" href="/settings">Connect X</Link>
        </section>
      ) : null}
      {!card && connected ? <p className="empty">Nothing new in front of you.</p> : null}
      {card ? <DiscoverCard card={card} /> : null}
      <p className="import-link"><Link href="/discover/import">Import a post</Link></p>
      <p className="hint keys">R reply · F follow · S save · N skip · X not my kind</p>
    </>
  );
}

function DiscoverCard({ card }: { card: NonNullable<ReturnType<typeof nextDiscover>> }) {
  return (
    <div className="engage">
      <article className="x-post">
        <div className="post-author">
          <span className="avatar">{card.name.slice(0, 1)}</span>
          <div>
            <strong>{card.name}</strong>
            <div className="handle">@{card.handle} {card.postedAt ? `· ${card.postedAt}` : ""}</div>
          </div>
        </div>
        <p className="post-body">{card.text}</p>
        <div className="x-counts">
          <Count n={card.replyCount} label="replies" />
          <Count n={card.repostCount} label="reposts" />
          <Count n={card.likeCount} label="likes" />
          <Count n={card.viewCount} label="views" />
        </div>
        <a href={card.url} target="_blank" rel="noreferrer">Open on X</a>
      </article>
      <aside className="about-col">
        <h2>About them</h2>
        <p>{card.about}</p>
        <h2>Why connect</h2>
        <p>{card.why}</p>
        {card.awaiting ? (
          <form action={discoverAction} className="confirm">
            <input type="hidden" name="id" value={card.id} />
            <span>Did you post it?</span>
            <button className="btn primary" type="submit" name="intent" value="sent">Yes</button>
            <button className="btn" type="submit" name="intent" value="notyet">Not yet</button>
          </form>
        ) : (
          <form action={discoverAction} className="stack">
            <input type="hidden" name="id" value={card.id} />
            <label className="field">
              <span>Reply</span>
              <textarea name="reply" rows={5} defaultValue={card.suggested} />
            </label>
            <div className="actions">
              <button className="btn primary" id="act-reply" type="submit" name="intent" value="reply">Reply on X</button>
              <a className="btn" id="act-follow" href={`https://x.com/${card.handle}`} target="_blank" rel="noreferrer">Follow on X</a>
              <button className="btn" id="act-save" type="submit" name="intent" value="save">Save to People</button>
              <button className="btn quiet" id="act-skip" type="submit" name="intent" value="skip">Skip</button>
              <button className="btn quiet" id="act-reject" type="submit" name="intent" value="reject">Not my kind of person</button>
            </div>
          </form>
        )}
      </aside>
    </div>
  );
}

function Count({ n, label }: { n: number | null; label: string }) {
  if (n == null) return null;
  return <span>{n.toLocaleString("en-US")} {label}</span>;
}
