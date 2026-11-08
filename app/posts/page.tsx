import { draftSlotsAction, pullCalendarAction } from "@/app/work-actions";
import { PostCard } from "@/components/post-card";
import { Flash } from "@/components/flash";
import { getDb } from "@/lib/db";
import { getDirection } from "@/lib/onboarding";
import { readySlots } from "@/lib/posts";
import { getSetting } from "@/lib/sql";
import { notionToken } from "@/lib/xguard";

export const metadata = { title: "Ready posts" };

export default async function PostsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  const slots = readySlots(db);
  const direction = getDirection(db);
  const handle = getSetting(db, "x_username");
  const avatarUrl = getSetting(db, "x_avatar_url");
  const name = direction.name || "VB";
  const saved = params.saved === "edit" ? "Edit saved." : params.saved === "drafts" ? "Five new drafts." : undefined;

  return (
    <>
      <header className="posts-head">
        <h1>Ready posts</h1>
        <form action={draftSlotsAction}>
          <button className="btn primary" type="submit">Get 5 new posts</button>
        </form>
      </header>
      <Flash error={params.error} ok={saved} />
      {notionToken() ? (
        <form action={pullCalendarAction}>
          <button className="text-btn" type="submit">Sync today's calendar</button>
        </form>
      ) : null}
      {slots.length === 0 ? <p className="empty">Nothing ready.</p> : null}
      <div className="post-list">
        {slots.map((slot) => (
          <PostCard
            key={slot.id}
            id={slot.id}
            name={name}
            handle={handle}
            avatarUrl={avatarUrl}
            text={slot.finalText || slot.draft}
            purpose={slot.purpose}
            slotLabel={slot.slot}
            awaiting={slot.status === "opened"}
          />
        ))}
      </div>
    </>
  );
}
