import Link from "next/link";
import { addPersonAction } from "@/app/actions";
import { Flash } from "@/components/flash";
import { getDb, listPeople } from "@/lib/db";
import { clip, formatShortDate, isPersonStatus, localISODate, PERSON_STATUSES, statusLabel } from "@/lib/text";

export const metadata = { title: "People" };

export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; status?: string; due?: string }>;
}) {
  const params = await searchParams;
  const due = params.due === "1";
  const status = !due && params.status && isPersonStatus(params.status) ? params.status : undefined;
  const people = listPeople(getDb(), due ? { dueBy: localISODate() } : status ? { status } : undefined);
  const filters = [
    { href: "/people", label: "All", current: !due && !status },
    { href: "/people?due=1", label: "Due", current: due },
    ...PERSON_STATUSES.map((item) => ({
      href: `/people?status=${item.value}`,
      label: item.label,
      current: status === item.value,
    })),
  ];

  return (
    <>
      <header className="page-head">
        <h1>People</h1>
        <p className="lede">Everyone you have talked with, and when to show up again.</p>
      </header>
      <Flash error={params.error} />
      <nav className="filters" aria-label="People filters">
        {filters.map((filter) => (
          <Link key={filter.href} href={filter.href} aria-current={filter.current ? "page" : undefined}>
            {filter.label}
          </Link>
        ))}
      </nav>
      <div className="split">
        <div className="feed">
          {people.length === 0 ? (
            <p className="empty">When you mark a reply as sent, the person shows up here with a follow-up date.</p>
          ) : null}
          {people.map((person) => (
            <article key={person.id} className="card">
              <div className="who">
                <strong>{person.name}</strong>
                <span className={`pill ${person.status}`}>{statusLabel(person.status)}</span>
                {person.warm ? <span className="pill warm">Warm</span> : null}
              </div>
              <a className="handle" href={person.profileUrl} target="_blank" rel="noreferrer">@{person.handle}</a>
              <p className="meta">
                {person.nextFollowUp ? `Follow up ${formatShortDate(person.nextFollowUp)}` : "No follow-up date"}
              </p>
              {person.lastInteraction ? <p className="snippet">{clip(person.lastInteraction, 180)}</p> : null}
              {person.tags.length ? (
                <div className="tags">
                  {person.tags.map((tag) => <span key={tag} className="badge">{tag}</span>)}
                </div>
              ) : null}
              <div className="actions">
                <Link className="btn primary" href={`/people/${person.id}`}>Open</Link>
              </div>
            </article>
          ))}
        </div>
        <form action={addPersonAction} className="card stack">
          <h2>Add someone</h2>
          <p className="hint">For a person you met outside a tracked reply.</p>
          <label className="field">
            <span>Name</span>
            <input name="name" placeholder="Ada Founder" />
          </label>
          <label className="field">
            <span>Handle</span>
            <input name="handle" required placeholder="adafounder" />
          </label>
          <button className="btn" type="submit">Add to People</button>
        </form>
      </div>
    </>
  );
}
