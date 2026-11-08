import { draftSlotsAction } from "@/app/work-actions";
import { PostCard } from "@/components/post-card";
import { TrendCard } from "@/components/trend-card";
import { Flash } from "@/components/flash";
import { getDb } from "@/lib/db";
import { sampleBanner } from "@/lib/feed";
import { getDirection } from "@/lib/onboarding";
import { readySlots } from "@/lib/posts";
import { getSetting } from "@/lib/sql";
import { ensureTrends, trendsRefreshDue } from "@/lib/trends";

export const metadata = { title: "Ready posts" };

export default async function PostsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  const slots = readySlots(db);
  const trends = ensureTrends(db);
  const direction = getDirection(db);
  const you = youLabel(direction.name);
  const handle = getSetting(db, "x_username") || you.handle;
  const saved = params.saved === "edit" ? "Edit saved." : params.saved === "drafts" ? "Five new drafts." : undefined;

  return (
    <>
      {sampleBanner(db) ? <p className="sample-flag">Sample content</p> : null}
      <header className="posts-head">
        <div>
          <h1>Ready posts</h1>
          <p className="lede">5 for today, written from your check-in. Edit anything, then post it yourself on X.</p>
        </div>
        <form action={draftSlotsAction}>
          <button className="btn" type="submit">Get 5 new posts</button>
        </form>
      </header>
      <Flash error={params.error} ok={saved} />
      {slots.length === 0 ? <p className="empty">Nothing ready. Check in, or get 5 new posts.</p> : null}
      <div className="post-grid">
        {slots.map((slot) => (
          <PostCard
            key={slot.id}
            id={slot.id}
            name={you.name}
            handle={handle}
            text={slot.finalText || slot.draft}
            purpose={slot.purpose}
            slotLabel={clock(slot.slot)}
          />
        ))}
      </div>
      <section className="trends">
        <header className="posts-head">
          <div>
            <h2>Trending in your niche</h2>
            <p className="lede">Seeded from a static set. A refresh can run about three times a week later. It does not block today.</p>
          </div>
          {trendsRefreshDue(db) ? <p className="hint">A refresh is due. V1 keeps this set.</p> : null}
        </header>
        <div className="post-grid">
          {trends.map((trend) => (
            <TrendCard
              key={trend.id}
              id={trend.id}
              stage={trend.stage}
              title={trend.title}
              summary={trend.summary}
              sources={trend.sources}
              draft={trend.draft}
              slotLabel={clock(trend.slot)}
            />
          ))}
        </div>
      </section>
    </>
  );
}

function youLabel(name: string): { name: string; handle: string } {
  if (!name.trim() || /^vb$/i.test(name.trim())) return { name: "VB (Vaibhav)", handle: "VaibhavCreates" };
  return { name: name.trim(), handle: "" };
}

function clock(slot: string): string {
  const [hour, minute] = slot.split(":");
  if (!minute) return slot;
  return `${Number(hour)}:${minute} IST`;
}
