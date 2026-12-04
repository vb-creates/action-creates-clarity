import { Workspace } from "@/components/people-workspace/workspace";
import { readWorkspace } from "@/lib/people-workspace/store";
import Link from "next/link";
import { addPersonAction } from "@/app/actions";
import { personAction } from "@/app/feed-actions";
import { Flash } from "@/components/flash";
import { getDb, listInteractions, listPeople } from "@/lib/db";
import { cadenceArchived } from "@/lib/discovery";
import { absorbPeople, sortDue } from "@/lib/feed";
import { formatShortDate, formatWhen, isPersonStatus, localISODate, PERSON_STATUSES, statusLabel } from "@/lib/text";
import type { Person } from "@/lib/types";

export const metadata = { title: "Discovered" };

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; status?: string; due?: string; add?: string; saved?: string }>;
}) {
  const params = await searchParams;
  if(process.env.ACC_UNIFIED_SHELL==="1") return readWorkspace(db=>Workspace({db,query:{section:"discover"}}));
  const db = getDb();
  if (cadenceArchived(db)) {
    return (
      <>
        <header className="page-head">
          <h1>Discovered</h1>
          <p className="lede">This list was archived with the people reset. Daily People is the working view.</p>
          <Link className="btn" href="/people">Back to People</Link>
        </header>
      </>
    );
  }
  absorbPeople(db);
  const today = localISODate();
  const due = params.due === "1";
  const status = !due && params.status && isPersonStatus(params.status) ? params.status : undefined;
  const everyone = listPeople(db);
  const counts = countPeople(everyone, today);
  let people = everyone;
  if (due) people = sortDue(everyone.filter((person) => person.nextFollowUp && person.nextFollowUp <= today), today);
  else if (status) people = everyone.filter((person) => person.status === status);

  const tabs = [
    { href: "/people/discovered", label: "All", count: counts.all, current: !due && !status },
    { href: "/people/discovered?due=1", label: "Due", count: counts.due, current: due },
    ...PERSON_STATUSES.map((item) => ({
      href: `/people/discovered?status=${item.value}`,
      label: item.label,
      count: counts[item.value],
      current: status === item.value,
    })),
  ].filter((tab) => tab.label === "All" || tab.count > 0);

  return (
    <>
      <header className="engage-head">
        <div>
          <h1>Discovered</h1>
          <p className="lede">People filled from replies, follows, and saves. The cadence list is People.</p>
        </div>
        <div className="actions">
          <Link className="btn primary" href="/people">People</Link>
          <Link className="btn" href={params.add === "1" ? "/people/discovered" : "/people/discovered?add=1"}>+ Add</Link>
        </div>
      </header>
      <Flash error={params.error} ok={params.saved === "added" ? "Added." : undefined} />
      <nav className="filters" aria-label="People">
        {tabs.map((tab) => (
          <Link key={tab.href} href={tab.href} aria-current={tab.current ? "page" : undefined}>
            {tab.label} {tab.count}
          </Link>
        ))}
      </nav>
      {params.add === "1" ? (
        <form action={addPersonAction} className="card stack add-person">
          <label className="field"><span>Name</span><input name="name" /></label>
          <label className="field"><span>Handle</span><input name="handle" required /></label>
          <button className="btn primary" type="submit">Add</button>
        </form>
      ) : null}
      {people.length === 0 ? <p className="empty">People show up when you reply, follow, or save someone.</p> : null}
      <div className="people-list">
        {people.map((person) => (
          <PersonCard key={person.id} person={person} history={listInteractions(db, person.id).slice(0, 3)} today={today} />
        ))}
      </div>
    </>
  );
}

function PersonCard({ person, history, today }: { person: Person; history: ReturnType<typeof listInteractions>; today: string }) {
  const due = person.nextFollowUp ? `Due ${formatShortDate(person.nextFollowUp)}` : "";
  const next = person.latestPostId ? "Reply to their latest post" : "Open their profile";
  return (
    <article className="person-card" id={`p-${person.id}`}>
      <div className="post-author">
        <span className="avatar">{person.name.slice(0, 1)}</span>
        <div>
          <strong>{person.name}</strong>
          <a className="handle" href={person.profileUrl} target="_blank" rel="noreferrer">@{person.handle}</a>
        </div>
        <span className={`pill ${person.status}`}>{statusLabel(person.status)}</span>
      </div>
      {person.about ? <p>{person.about}</p> : null}
      {person.lastInteraction ? (
        <p className="hint">Last exchange{person.lastInteractionAt ? ` · ${formatWhen(person.lastInteractionAt)}` : ""}: {person.lastInteraction}</p>
      ) : null}
      {history.length ? (
        <ol className="timeline">
          {history.map((item) => (
            <li key={item.id}>
              <span className="when">{formatWhen(item.createdAt)}</span>
              <p>{item.body}</p>
            </li>
          ))}
        </ol>
      ) : null}
      <p className="next-step"><strong>Next step.</strong> {next}{due ? ` · ${due}` : ""}{person.nextFollowUp === today ? " · today" : ""}</p>
      <div className="actions">
        {person.latestPostId ? (
          <form action={personAction}>
            <input type="hidden" name="id" value={person.id} />
            <input type="hidden" name="reply" value={person.lastInteraction || ""} />
            <button className="btn primary" type="submit" name="intent" value="reply">Reply on X</button>
          </form>
        ) : null}
        <form action={personAction}>
          <input type="hidden" name="id" value={person.id} />
          <button className="btn" type="submit" name="intent" value="follow">Follow on X</button>
        </form>
        <form action={personAction}>
          <input type="hidden" name="id" value={person.id} />
          <button className="btn" type="submit" name="intent" value="snooze">Snooze</button>
        </form>
        <form action={personAction} className="stage-form">
          <input type="hidden" name="id" value={person.id} />
          <select name="status" defaultValue={person.status} aria-label="Stage">
            {PERSON_STATUSES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
          <button className="btn" type="submit" name="intent" value="stage">Mark stage</button>
        </form>
      </div>
    </article>
  );
}

function countPeople(people: Person[], today: string): Record<string, number> {
  const counts: Record<string, number> = { all: people.length, due: 0 };
  for (const status of PERSON_STATUSES) counts[status.value] = 0;
  for (const person of people) {
    counts[person.status] = (counts[person.status] || 0) + 1;
    if (person.nextFollowUp && person.nextFollowUp <= today) counts.due += 1;
  }
  return counts;
}
