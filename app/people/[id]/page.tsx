import Link from "next/link";
import { notFound } from "next/navigation";
import { addNoteAction, draftDmAction, logDmAction, updatePersonAction } from "@/app/actions";
import { warmAction } from "@/app/work-actions";
import { CopyButton } from "@/components/copy-button";
import { Flash } from "@/components/flash";
import { CadencePanel } from "@/components/cadence-panel";
import { ensurePersonDrafts } from "@/lib/cadence-store";
import { getDb, getPerson, listInteractions } from "@/lib/db";
import { aiConfigured } from "@/lib/env";
import { formatShortDate, formatWhen, PERSON_STATUSES, statusLabel } from "@/lib/text";

export const metadata = { title: "Person" };

const savedCopy: Record<string, string> = {
  reply: "Reply saved. They are in People, with a follow-up in 3 days. You posted it yourself.",
  person: "Person updated.",
  note: "Note added.",
  dm: "DM logged. Next follow-up moved out a week. ACC did not send it.",
  dmdraft: "DM draft is ready to copy. Send it yourself.",
  warm: "Marked warm. Today's focus will nudge a follow-up.",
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
  ensurePersonDrafts(db, id);
  const interactions = listInteractions(db, id);
  const ai = aiConfigured();
  const dmId = `dm-${person.id}`;
  const ok = query.notice === "manual"
    ? "Manual mode is on. Write the DM yourself."
    : query.saved ? savedCopy[query.saved] : undefined;

  return (
    <>
      <p><Link className="back" href="/people">← People</Link></p>
      <header className="page-head person-top">
        <div>
          <p className="kicker">People</p>
          <h1>{person.name}</h1>
          <a className="handle" href={person.profileUrl} target="_blank" rel="noreferrer">@{person.handle}</a>
        </div>
        <div className="stack">
          <span className={`pill ${person.status}`}>{statusLabel(person.status)}</span>
          {person.warm ? <span className="pill warm">Warm · {person.warmReason || "more than one reply"}</span> : (
            <form action={warmAction}>
              <input type="hidden" name="id" value={person.id} />
              <input type="hidden" name="handle" value={person.handle} />
              <button className="btn quiet" type="submit">They DM'd me</button>
            </form>
          )}
          <span className="meta">
            {person.nextFollowUp ? `Follow up ${formatShortDate(person.nextFollowUp)}` : "No follow-up date"}
          </span>
        </div>
      </header>
      <Flash error={query.error} ok={query.saved === "cadence" ? "Cadence saved. You still send every message yourself." : ok} />
      <CadencePanel db={db} personId={person.id} handle={person.handle} />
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
            <label className="field">
              <span>Status</span>
              <select name="status" defaultValue={person.status}>
                {PERSON_STATUSES.map((status) => (
                  <option key={status.value} value={status.value}>{status.label}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Next follow-up</span>
              <input name="nextFollowUp" type="date" defaultValue={person.nextFollowUp || ""} />
            </label>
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
          <section className="card stack" id="dm">
            <h2>Follow-up DM</h2>
            <p className="hint">Copy it into X. ACC never sends DMs.</p>
            {ai ? (
              <form action={draftDmAction}>
                <input type="hidden" name="id" value={person.id} />
                <button className="btn" type="submit">Draft from history</button>
              </form>
            ) : (
              <p className="hint">Manual mode. Write the DM from the timeline.</p>
            )}
            <form action={logDmAction} className="stack">
              <input type="hidden" name="id" value={person.id} />
              <textarea id={dmId} name="body" rows={5} defaultValue={person.dmDraft || ""} aria-label="Follow-up DM" placeholder="A short, specific note. No pitch." />
              <div className="actions">
                <CopyButton targetId={dmId} label="Copy DM" />
                <button className="btn" type="submit">Log sent DM</button>
              </div>
            </form>
          </section>
        </div>
      </div>
    </>
  );
}
