import Link from "next/link";
import { redirect } from "next/navigation";
import { PersonCard } from "@/components/person-card";
import { FoundForYou } from "@/components/queue/found-for-you";
import { PostToday } from "@/components/queue/post-today";
import { QueueHead } from "@/components/queue/queue-head";
import { flattenQueue, pickSelected } from "@/components/queue/queue-items";
import { QueueList } from "@/components/queue/queue-list";
import { QueuePager } from "@/components/queue/queue-pager";
import { countCandidates } from "@/lib/discover";
import { getProfile } from "@/lib/store";
import { buildToday } from "@/lib/today";
import "./queue.css";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function whole(value: string | string[] | undefined): number | null {
  const number = Number(Array.isArray(value) ? value[0] : value);
  return value !== undefined && Number.isInteger(number) && number >= 0 ? number : null;
}

function EmptyQueue({ people }: { people: boolean }) {
  const found = countCandidates("new");
  return (
    <div className="empty">
      <p>{people ? "Nobody is due right now." : "No people yet."} Pick a post to reply to or add someone.</p>
      <div className="row">
        <Link href="/discover" className="btn btn-primary">
          Discover {found > 0 && <span className="count">{found}</span>}
        </Link>
        <Link href="/people?add=1" className="btn">
          Add person
        </Link>
      </div>
    </div>
  );
}

export default async function QueuePage({ searchParams }: { searchParams: SearchParams }) {
  const profile = getProfile();
  if (!profile.onboarded) redirect("/onboarding");

  const params = await searchParams;
  const plan = buildToday();
  const items = flattenQueue(plan);
  const selected = pickSelected(items, whole(params.p), whole(params.i));

  return (
    <div className="page">
      <QueueHead plan={plan} />
      <div className={selected ? "split qu-split" : "split qu-split qu-split-empty"}>
        <div className="qu-main">
          {items.length > 0 ? (
            <QueueList items={items} selectedId={selected?.person.id ?? null} today={plan.day} />
          ) : (
            <EmptyQueue people={!plan.empty} />
          )}
        </div>
        {selected && (
          <aside className="split-pane stack-sm" data-hotkey-scope="active" aria-label="Selected person">
            <QueuePager items={items} selected={selected} />
            <PersonCard key={selected.person.id} person={selected.person} profile={profile} />
          </aside>
        )}
        <div className="qu-side stack-lg">
          <FoundForYou />
          <PostToday plan={plan} />
        </div>
      </div>
    </div>
  );
}
