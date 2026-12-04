import { Workspace } from "@/components/people-workspace/workspace";
import { readWorkspace } from "@/lib/people-workspace/store";
import Link from "next/link";
import { Flash } from "@/components/flash";
import { NetworkingCard } from "@/components/networking-card";
import { getDb } from "@/lib/db";
import { cadenceArchived } from "@/lib/discovery";
import { listNetworking } from "@/lib/networking";

export const metadata = { title: "All people" };

const tabs = [
  { href: "/people/all", label: "All", key: "" },
  { href: "/people/all?stage=engaging", label: "Engaging", key: "engaging" },
  { href: "/people/all?stage=day1", label: "Day 1", key: "day1" },
  { href: "/people/all?status=in_conversation", label: "In Conversation", key: "in_conversation" },
  { href: "/people/all?status=dormant", label: "Dormant", key: "dormant" },
  { href: "/people/all?status=opt_out", label: "Opt-Out", key: "opt_out" },
];

export default async function AllPeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; status?: string; stage?: string; saved?: string }>;
}) {
  const params = await searchParams;
  if(process.env.ACC_UNIFIED_SHELL==="1") return readWorkspace(db=>Workspace({db,query:{section:"relationships"}}));
  const db = getDb();
  if (cadenceArchived(db)) {
    return (
      <>
        <header className="engage-head">
          <div>
            <h1>All people</h1>
            <p className="lede">This cadence list was archived with the people reset. Daily People is the working view.</p>
          </div>
          <Link className="btn" href="/people">Back to People</Link>
        </header>
      </>
    );
  }
  const filter = params.stage || params.status || "";
  const people = listNetworking(db, filter);
  const returnTo = filter ? `/people/all?${params.stage ? `stage=${params.stage}` : `status=${params.status}`}` : "/people/all";
  return (
    <>
      <header className="engage-head">
        <div>
          <h1>All people</h1>
          <p className="lede">The full cadence list. The working view is one person at a time.</p>
        </div>
        <Link className="btn" href="/people">Back to the queue</Link>
      </header>
      <Flash error={params.error} ok={params.saved === "cadence" ? "Reply logged. You sent it yourself." : undefined} />
      <nav className="filters" aria-label="Cadence">
        {tabs.map((tab) => (
          <Link key={tab.href} href={tab.href} aria-current={filter === tab.key ? "page" : undefined}>{tab.label}</Link>
        ))}
      </nav>
      {people.length === 0 ? <p className="empty">No one in this list yet.</p> : null}
      <div className="people-list">
        {people.map((person) => <NetworkingCard key={person.id} person={person} returnTo={returnTo} />)}
      </div>
    </>
  );
}
