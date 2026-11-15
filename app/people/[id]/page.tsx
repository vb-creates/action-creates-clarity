import Link from "next/link";
import { notFound } from "next/navigation";
import { addNoteAction, updatePersonAction } from "@/app/actions";
import { uploadScreenshotAction } from "@/app/cadence/actions";
import { Flash } from "@/components/flash";
import { NetworkingCard } from "@/components/networking-card";
import { getDb, getPerson, listInteractions } from "@/lib/db";
import { listExchanges } from "@/lib/import-people";
import { networkingPerson } from "@/lib/networking";
import { formatWhen } from "@/lib/text";

export const metadata = { title: "Person" };

const savedCopy: Record<string, string> = {
  reply: "Reply saved. You posted it yourself.",
  person: "Person updated.",
  note: "Note added.",
  cadence: "Reply logged. You sent it yourself.",
};

const kindLabel: Record<string, string> = { reply: "Reply", dm: "DM", note: "Note" };

export default async function PersonPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string; saved?: string; notice?: string }>;
}) {
  const { id: raw } = await params;
  const query = await searchParams;
  const id = Number(raw);
  if (!Number.isInteger(id)) notFound();
  const db = getDb();
  const person = getPerson(db, id);
  if (!person) notFound();
  const card = networkingPerson(db, id);
  const interactions = listInteractions(db, id);
  const exchanges = listExchanges(db, id);
  const ok = query.saved ? savedCopy[query.saved] : undefined;

  return (
    <>
      <p><Link className="back" href="/people">← People</Link></p>
      <Flash error={query.error} ok={ok} />
      {card ? <NetworkingCard person={card} returnTo={`/people/${person.id}`} /> : (
        <p className="empty">This person is not in the cadence. <Link href="/people/discovered">Discovered</Link></p>
      )}
      <form action={uploadScreenshotAction} className="card stack">
        <h2>They replied</h2>
        <p className="hint">Drop a screenshot of their reply, then confirm the fields.</p>
        <input name="screenshot" type="file" accept="image/png,image/jpeg,image/webp" required aria-label="Screenshot" />
        <button className="btn" type="submit">Read screenshot</button>
      </form>
      {exchanges.length ? (
        <article className="card stack">
          <h2>Exchanges</h2>
          {exchanges.map((item) => (
            <p key={item.id}>
              <span className="hint">{[item.date, item.side].filter(Boolean).join(" · ")}</span><br />
              {item.note || null} {item.link ? <a href={item.link} target="_blank" rel="noreferrer">{item.link}</a> : null}
            </p>
          ))}
        </article>
      ) : null}
      <div className="detail">
        <section className="stack">
          <article className="card stack">
            <h2>Timeline</h2>
            {interactions.length === 0 ? <p className="empty">No interactions yet.</p> : null}
            <ol className="timeline">
              {interactions.map((item) => (
                <li key={item.id}>
                  <div className="when">{kindLabel[item.kind]} · {formatWhen(item.createdAt)}</div>
                  <p className="snippet">{item.body}</p>
                </li>
              ))}
            </ol>
          </article>
          <form action={addNoteAction} className="card stack">
            <input type="hidden" name="id" value={person.id} />
            <label className="field">
              <span>Add a note</span>
              <textarea name="body" rows={3} placeholder="What you want to remember." />
            </label>
            <button className="btn" type="submit">Save note</button>
          </form>
        </section>
        <div className="stack">
          <form action={updatePersonAction} className="card stack">
            <h2>Details</h2>
            <input type="hidden" name="id" value={person.id} />
            <label className="field">
              <span>Name</span>
              <input name="name" defaultValue={person.name} required />
            </label>
            <label className="field">
              <span>Handle</span>
              <input name="handle" defaultValue={person.handle} required />
            </label>
            <input type="hidden" name="status" value={person.status} />
            <input type="hidden" name="nextFollowUp" value={person.nextFollowUp || ""} />
            <label className="field">
              <span>Tags</span>
              <input name="tags" defaultValue={person.tags.join(", ")} placeholder="podcast, warm intro" />
            </label>
            <label className="field">
              <span>Notes</span>
              <textarea name="notes" rows={5} defaultValue={person.notes} />
            </label>
            <button className="btn primary" type="submit">Save</button>
          </form>
        </div>
      </div>
    </>
  );
}
