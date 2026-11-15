import Link from "next/link";
import { uploadScreenshotAction } from "@/app/cadence/actions";
import { Flash } from "@/components/flash";
import { NetworkingCard } from "@/components/networking-card";
import { getDb } from "@/lib/db";
import { listNetworking } from "@/lib/networking";

export const metadata = { title: "People" };

const tabs = [
  { href: "/people", label: "All", key: "" },
  { href: "/people?stage=engaging", label: "Engaging", key: "engaging" },
  { href: "/people?stage=day1", label: "Day 1", key: "day1" },
  { href: "/people?stage=day4", label: "Day 4", key: "day4" },
  { href: "/people?status=in_conversation", label: "In Conversation", key: "in_conversation" },
  { href: "/people?status=dormant", label: "Dormant", key: "dormant" },
  { href: "/people?status=opt_out", label: "Opt-Out", key: "opt_out" },
];

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; status?: string; stage?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const filter = params.stage || params.status || "";
  const people = listNetworking(getDb(), filter);
  const returnTo = filter ? `/people?${params.stage ? `stage=${params.stage}` : `status=${params.status}`}` : "/people";

  return (
    <>
      <header className="engage-head">
        <div>
          <h1>People</h1>
          <p className="lede">Reply from the draft, then confirm. The stage updates from that.</p>
        </div>
        <div className="actions">
          <Link className="btn" href="/find">Find</Link>
          <Link className="btn" href="/people/log">Reply log</Link>
        </div>
      </header>
      <Flash error={params.error} ok={params.saved === "cadence" ? "Reply logged. You sent it yourself." : undefined} />
      <form action={uploadScreenshotAction} className="card stack">
        <h2>They replied</h2>
        <p className="hint">Drop a screenshot of their reply. ACC reads it on this machine, then you confirm the fields.</p>
        <input name="screenshot" type="file" accept="image/png,image/jpeg,image/webp" required aria-label="Screenshot" />
        <button className="btn" type="submit">Read screenshot</button>
      </form>
      <nav className="filters" aria-label="Cadence">
        {tabs.map((tab) => (
          <Link key={tab.href} href={tab.href} aria-current={filter === tab.key ? "page" : undefined}>
            {tab.label}
          </Link>
        ))}
      </nav>
      {people.length === 0 ? <p className="empty">No one in this list yet. Sync the Reply guy feed from Settings.</p> : null}
      <div className="people-list">
        {people.map((person) => (
          <NetworkingCard key={person.id} person={person} returnTo={returnTo} />
        ))}
      </div>
    </>
  );
}
