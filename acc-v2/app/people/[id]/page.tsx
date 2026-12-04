import "../people.css";

import Link from "next/link";
import { notFound } from "next/navigation";
import { recordEvent, removePerson, saveNote } from "@/app/people/actions";
import { ConfirmButton } from "@/components/people/confirm-button";
import { daysAgo } from "@/components/people/format";
import { SubmitButton } from "@/components/people/submit-button";
import { PersonCard } from "@/components/person-card";
import { daysBetween, localDay, shortDay } from "@/lib/dates";
import { getPerson, getProfile } from "@/lib/store";
import { GOALS, type EventKind, type PersonEvent, type PersonView } from "@/lib/types";

export const dynamic = "force-dynamic";

/** "won" is shown with the goal's own wonLabel instead. */
const EVENT_LABELS: Record<EventKind, string> = {
  added: "Added",
  i_replied: "You replied",
  they_replied: "They replied",
  dm_sent: "You sent a DM",
  they_dmed: "They replied in DMs",
  topic_touched: "You talked about your topic",
  ask_sent: "You made the ask",
  won: "Won",
  opted_out: "Opted out",
  revived: "Revived",
  note: "Note",
};

const NEW_TAB = { target: "_blank", rel: "noopener noreferrer" } as const;

export default async function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const person = getPerson(Number(id));
  if (!person) notFound();
  const profile = getProfile();
  const wonLabel = GOALS[profile.goalKind].wonLabel;

  return (
    <div className="page">
      <Link className="small" href="/people">
        Back to people
      </Link>
      <div className="pp-detail">
        <div className="stack-lg">
          <PersonCard person={person} profile={profile} />
          <Timeline events={person.events} wonLabel={wonLabel} />
        </div>
        <aside className="stack-lg">
          <FactsCard person={person} />
          <NoteCard person={person} />
          <OpenPostCard person={person} />
          <ManageCard person={person} />
        </aside>
      </div>
    </div>
  );
}

function firstOf(events: PersonEvent[], kinds: EventKind[], after = ""): PersonEvent | undefined {
  return events.find((event) => kinds.includes(event.kind) && event.at > after);
}

function FactsCard({ person }: { person: PersonView }) {
  const today = localDay();
  const firstReply = firstOf(person.events, ["i_replied"]);
  const firstBack = firstReply ? firstOf(person.events, ["they_replied", "they_dmed"], firstReply.at) : undefined;
  const repliedAfter = firstReply && firstBack ? daysBetween(localDay(firstReply.at), localDay(firstBack.at)) : null;
  const lastActivity = person.state.lastActivityAt;

  const facts: [string, string][] = [
    ["Added", shortDay(localDay(person.createdAt))],
    ["First reply", firstReply ? shortDay(localDay(firstReply.at)) : "Not yet"],
    [
      "They replied",
      repliedAfter === null ? "Not yet" : repliedAfter === 0 ? "Same day" : `After ${repliedAfter} d`,
    ],
    ["Public replies", String(person.state.publicTouches)],
    ["DMs sent", String(person.state.dmsSent)],
    ["Last activity", lastActivity ? daysAgo(lastActivity, today) : "None yet"],
  ];

  return (
    <section className="card">
      <h2 className="card-title">Facts</h2>
      <dl className="pp-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="tiny muted">{label}</dt>
            <dd className="small strong num">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function NoteCard({ person }: { person: PersonView }) {
  const fieldId = `note-${person.id}`;
  return (
    <section className="card">
      <form action={saveNote.bind(null, person.id)} className="stack-sm">
        <label className="card-title" htmlFor={fieldId}>
          Note
        </label>
        <textarea
          id={fieldId}
          className="textarea"
          name="note"
          defaultValue={person.note}
          placeholder="Why this person, or anything worth remembering."
        />
        <div className="row">
          <SubmitButton label="Save note" pendingLabel="Saving" className="btn btn-sm" />
        </div>
      </form>
    </section>
  );
}

function OpenPostCard({ person }: { person: PersonView }) {
  const target = person.openTarget;
  return (
    <section className="card">
      <h2 className="card-title">Open post</h2>
      {target ? (
        <div className="stack-sm">
          {target.text ? <p className="quote small clamp-3">{target.text}</p> : null}
          <div className="row-between">
            <span className="tiny muted">Saved {daysAgo(target.createdAt, localDay())}</span>
            <a className="tiny" href={target.url} {...NEW_TAB}>
              Open on X
            </a>
          </div>
        </div>
      ) : (
        <p className="small muted">No post waiting for a reply.</p>
      )}
    </section>
  );
}

function Timeline({ events, wonLabel }: { events: PersonEvent[]; wonLabel: string }) {
  const newestFirst = [...events].reverse();
  return (
    <section className="card">
      <h2 className="card-title">Timeline</h2>
      <ol className="pp-timeline">
        {newestFirst.map((event) => (
          <li key={event.id} className="pp-event">
            <time className="pp-event-date" dateTime={event.at}>
              {shortDay(localDay(event.at))}
            </time>
            <div className="grow">
              <p className="strong small">{event.kind === "won" ? wonLabel : EVENT_LABELS[event.kind]}</p>
              {event.text ? <p className="pp-event-text small">{event.text}</p> : null}
              {event.url ? (
                <a className="tiny" href={event.url} {...NEW_TAB}>
                  Open the post on X
                </a>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

function ManageCard({ person }: { person: PersonView }) {
  return (
    <section className="card pp-danger">
      {person.state.stage === "dormant" ? (
        <div className="row-between">
          <p className="small muted grow">Start again with a fresh reply to one of their posts.</p>
          <form action={recordEvent.bind(null, person.id, "revived")}>
            <button type="submit" className="btn btn-sm">
              Revive
            </button>
          </form>
        </div>
      ) : null}
      <div className="row-between">
        <p className="small muted grow">Deleting removes this person and their whole timeline.</p>
        <form action={removePerson.bind(null, person.id)}>
          <ConfirmButton
            label="Delete"
            message={`Delete @${person.handle} and everything saved about them? This cannot be undone.`}
            className="btn btn-sm btn-danger"
          />
        </form>
      </div>
    </section>
  );
}
