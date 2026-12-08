import { PersonDetails } from "@/components/people-workspace/workspace";
import { readWorkspace } from "@/lib/people-workspace/store";
import Link from "next/link";
import { notFound } from "next/navigation";
import { addNoteAction, updatePersonAction } from "@/app/actions";
import { uploadScreenshotAction } from "@/app/cadence/actions";
import { saveMemoryAction } from "@/app/people/memory-action";
import { Flash } from "@/components/flash";
import { NetworkingCard } from "@/components/networking-card";
import { forDay1, readDmBrain } from "@/lib/dm-brain";
import { ratingTally, readMemory } from "@/lib/dm-memory";
import { getDb, getPerson, listInteractions } from "@/lib/db";
import { cadenceArchived } from "@/lib/discovery";
import { listExchanges } from "@/lib/import-people";
import { networkingPerson } from "@/lib/networking";
import { goHref } from "@/lib/queues";
import { get, str } from "@/lib/sql";
import { formatWhen } from "@/lib/text";

export const metadata = { title: "Person" };

const savedCopy: Record<string, string> = {
  reply: "Reply saved. You posted it yourself.",
  person: "Person updated.",
  note: "Note added.",
  cadence: "Reply logged. You sent it yourself.",
  memory: "Conversation memory saved.",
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
  if(process.env.ACC_UNIFIED_SHELL==="1") return readWorkspace(db=>PersonDetails({db,id}));
  const db = getDb();
  if (cadenceArchived(db)) {
    return (
      <>
        <p><Link className="back" href="/people">← People</Link></p>
        <p className="empty">Cadence records were archived with the people reset. Daily People is the working view.</p>
      </>
    );
  }
  const person = getPerson(db, id);
  if (!person) notFound();
  const card = networkingPerson(db, id);
  const interactions = listInteractions(db, id);
  const exchanges = listExchanges(db, id);
  const memory = readMemory(db, id);
  const tally = ratingTally(db);
  const parsedBrain = readDmBrain(parseBrain(str(get(db, "SELECT feed_dm FROM cadence WHERE person_id = ?", [id])?.feed_dm)));
  const brain = parsedBrain ? forDay1(parsedBrain) : null;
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
      <article className="card stack">
        <h2>Conversation memory</h2>
        <p className="hint">Tally: yes {tally.yes} · yes after edit {tally.yes_after_edit} · no {tally.no}</p>
        {brain?.identity ? (
          <>
            <p>{brain.identity.name || "Name unknown"}{brain.identity.handle ? ` · ${brain.identity.handle}` : ""}{brain.identity.location ? ` · ${brain.identity.location}` : ""}</p>
            <p>{brain.identity.followers == null ? "Followers unknown" : `${brain.identity.followers} followers`}</p>
            {brain.identity.bio ? <p>{brain.identity.bio}</p> : <p className="hint">Bio not in the feed.</p>}
            {brain.identity.profileUrl ? <p><a href={exactLink(brain.identity.profileUrl)} target="_blank" rel="noopener noreferrer">{brain.identity.profileUrl}</a></p> : null}
            {brain.identity.pinned ? <p>Pinned: <a href={exactLink(brain.identity.pinned)} target="_blank" rel="noopener noreferrer">{brain.identity.pinned}</a></p> : null}
            {brain.identity.links.map((url) => <p key={url}><a href={exactLink(url)} target="_blank" rel="noopener noreferrer">{url}</a></p>)}
          </>
        ) : null}
        {brain?.recentPosts.length ? (
          <>
            <p className="kicker">Recent posts</p>
            <ol>
              {brain.recentPosts.map((post, index) => (
                <li key={`${post.url}-${index}`}>
                  {[post.date, post.type].filter(Boolean).join(" · ")}
                  {post.url ? <> · <a href={exactLink(post.url)} target="_blank" rel="noopener noreferrer">{post.url}</a></> : null}
                  {post.text ? <p>{post.text}</p> : null}
                </li>
              ))}
            </ol>
          </>
        ) : null}
        {brain ? (
          <>
            <p>State: {brain.state || "unknown"} · relationship: {brain.relationshipLabel || "unknown"}</p>
            <p>Feed goals and problems: {textList(brain.record.goals_problems) || "not in the feed"}</p>
            <p>Feed promises: {textList(brain.record.promises) || "not in the feed"}</p>
            <p>Feed value: {textList(brain.record.value_history) || "not in the feed"}</p>
            <p>Feed asks: {textList(brain.record.ask_history) || "not in the feed"}</p>
            <p>Feed responses: {textList(brain.record.response_history) || "not in the feed"}</p>
            <p>Feed newsletter attribution: {textList(brain.record.newsletter_attribution) || "not in the feed"}</p>
          </>
        ) : <p className="hint">No dm_brain on this person yet.</p>}
        <form action={saveMemoryAction} className="stack">
          <input type="hidden" name="personId" value={person.id} />
          <label>What they said <textarea name="said" rows={2} defaultValue={memory.said} /></label>
          <label>Goals <textarea name="goals" rows={2} defaultValue={memory.goals} /></label>
          <label>Problems <textarea name="problems" rows={2} defaultValue={memory.problems} /></label>
          <label>Promises <textarea name="promises" rows={2} defaultValue={memory.promises} /></label>
          <label>Excitement <textarea name="excitement" rows={2} defaultValue={memory.excitement} /></label>
          <label>Value given <textarea name="valueGiven" rows={2} defaultValue={memory.valueGiven} /></label>
          <label>Asks <textarea name="asks" rows={2} defaultValue={memory.asks} /></label>
          <label>Responses <textarea name="responses" rows={2} defaultValue={memory.responses} /></label>
          <label>Newsletter attribution <textarea name="newsletterAttribution" rows={2} defaultValue={memory.newsletterAttribution} /></label>
          <button className="btn" type="submit">Save memory</button>
        </form>
      </article>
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

function exactLink(url: string): string {
  return goHref(url) || (url.startsWith("https://") ? url : "");
}

function parseBrain(raw: string): unknown {
  if (!raw) return null;
  try {
    return (JSON.parse(raw) as { dm_brain?: unknown }).dm_brain ?? null;
  } catch {
    return null;
  }
}

function textList(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((item) => typeof item === "string" ? item : JSON.stringify(item)).join("; ");
  if (value && typeof value === "object") return JSON.stringify(value);
  return "";
}
