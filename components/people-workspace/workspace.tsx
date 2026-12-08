import { listChats } from "@/lib/x-chat";
import { listReplyLogs } from "@/lib/reply-log";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { DB } from "@/lib/db";
import { peopleSnapshot, queuedPeople, discoverSnapshot } from "@/lib/people-workspace/store";
import { localDay } from "@/lib/people-workspace/dates";
import { get, getSetting, str } from "@/lib/sql";
import { flowRevision, replyRevision } from "@/lib/people-workspace/actions";
import type { PersonView } from "@/lib/people-workspace/types";
import { readSuggestions, optionsFor } from "@/lib/suggested-replies";
import { PeopleActionForm } from "./action-form";
import { PersonCard } from "./person-card";
import { QueueList } from "./queue-list";
import { flattenQueue, pickSelected } from "./queue-items";
import { RelationshipViews } from "./relationships";
import { Insights } from "./insights";
import { Triage } from "./triage";
import { PeopleResultRefresh } from "./result-refresh";
import { XPost } from "./x-post";
export type ViewQuery = Record<string, string | string[] | undefined>;
const sections = [["queue", "Daily Queue"], ["discover", "Discover"], ["relationships", "Relationships"], ["insights", "Insights"]] as const;
export function Workspace({ db, query }: {
    db: DB;
    query: ViewQuery;
}) {
    const section = sections.find(([s]) => s === query.section)?.[0] || "queue";
    const people = peopleSnapshot(db), queue = queuedPeople(people);
    const suggestions = section === "discover" ? readSuggestions() : {};
    const candidates = section === "discover" ? discoverSnapshot(db, undefined, new Date(), people, suggestions) : [];
    return <div className="page">
 <PeopleResultRefresh />
 <nav className="tabs" aria-label="People views">{sections.map(([s, label]) => <Link key={s} className="tab" href={"/people?section=" + s} aria-current={section === s ? "page" : undefined}>{label}{s === "queue" && <span className="count">{queue.length}</span>}</Link>)}</nav>
 {section === "relationships" ? <>{RelationshipViews({ db, query })}{UnmatchedConversations({db, people})}</> : section === "insights" ? Insights({ db }) : section === "discover" ? <>
   <header className="page-head"><div><h1 className="page-title">Discover</h1><p className="page-sub">Cached examples across Build Yourself, Build Your Audience and Build Your Business</p></div></header>
   <div className="row">
     <PeopleActionForm fields={{action: "request_discovery"}} label="Request today’s discovery" disabled={getSetting(db, "discovery_hold") === "1"} primary />
     <PeopleActionForm fields={{action: "check_results"}} label="Check for results" />
   </div>
   <p className="hint">Look for a post that gives you a real question, insight, or difference of opinion to discuss.</p>
   <p className="hint">{getSetting(db, "discovery_hold") === "1" ? "Discovery is paused. " : ""}{candidates.length} eligible cached examples · 72-hour window · Up to 10 per pillar and 30 overall</p>
   {candidates.length ? <Triage candidates={candidates} selectedId={Number(query.c)} now={new Date()} suggestions={suggestions} paused={getSetting(db, "discovery_hold") === "1"}/> : <p className="empty">No eligible cached examples. Browsing this view starts no searches.</p>}
 </> : Queue({ db, query, queued: queue })}
 </div>;
}
function Queue({ db, query, queued }: {
    db: DB;
    query: ViewQuery;
    queued: PersonView[];
}) {
    const items = flattenQueue({ day: localDay(), hot: queued.filter(p => p.queueKind === "incoming"),
        replyItems: queued.filter(p => p.queueKind === "staged" || p.queueKind === "fresh"),
        dmItems: queued.filter(p => p.queueKind === "dm"), budget: { replies: 0, dms: 0, posts: 0 },
        done: { replies: 0, dms: 0, posts: 0 }, postDraft: null, streak: 0, empty: !queued.length });
    const index = Number(query.i);
    const selected = pickSelected(items, Number(query.p) || null, Number.isSafeInteger(index) && index >= 0 ? index : null);
    return <><header className="page-head"><div><h1 className="page-title">Daily Queue</h1><p className="page-sub">Fresh replies, posts and DMs worth following up</p></div><div className="row">
   <PeopleActionForm fields={{action: "check_results"}} label="Check for results" />
   <Link className="btn" href="/people?section=relationships">All relationships</Link>
 </div></header>
 {selected ? <div className="split qu-split"><div className="qu-main"><QueueList items={items} selectedId={selected.person.id} today={localDay()}/></div><aside className="split-pane stack-sm" data-hotkey-scope="active"><nav className="row-between">
 {items[selected.index - 1] ? <Link className="btn btn-sm" href={"/people?section=queue&p=" + items[selected.index - 1].person.id} data-hotkey="k">Previous <span className="kbd">K</span></Link> : <span />}
 {items[selected.index + 1] ? <Link className="btn btn-sm" href={"/people?section=queue&p=" + items[selected.index + 1].person.id} data-hotkey="j">Next <span className="kbd">J</span></Link> : null}
 </nav><PersonCard person={selected.person} flow={actionsFor(db, selected.person)}/></aside></div> : <p className="empty">No fresh, unanswered conversations or posts in your synced data. Earlier exchanges are in Relationships.</p>}</>;
}
function actionsFor(db: DB, person: PersonView) {
    const row = get(db, "SELECT * FROM people_flow WHERE person_id=?", [person.id]);
    const target = person.openTarget;
    if (target) return { postId: target.tweetId, queue: str(row?.queue), revision: replyRevision(person, row),
        suggestions: optionsFor(target.tweetId, readSuggestions(), []) };
    if (!row || (row.queue !== "waiting" && row.queue !== "dm_review")) return undefined;
    const postId = str(row.post_id);
    return { postId, queue: str(row.queue), revision: flowRevision(row), suggestions: [] };
}
export function PersonDetails({ db, id }: {
    db: DB;
    id: number;
}) {
    const person = peopleSnapshot(db).find(p => p.id === id);
    if (!person)
        notFound();
    return <div className="page"><Link href="/people?section=relationships">← Relationships</Link><h1 className="page-title">{person.name || "@" + person.handle}</h1><div className="pp-detail">
 <div className="stack"><PersonCard person={person} flow={actionsFor(db, person)}/><section className="card"><h2 className="card-title">Notes</h2><p className="pp-event-text">{person.note || "No notes recorded."}</p></section></div>
 <section className="card"><h2 className="card-title">Interaction history</h2>
 <p className="hint">Explicit confirmations, imported exchanges and saved chat messages. Source labels are retained.</p>
 <ol className="pp-timeline">{person.events.map((event, i) => <li className="pp-event" key={i}>
   {!event.url && <span className="pp-event-date">{event.at || "Date unknown"}</span>}
   <div className="grow"><strong className="small">{event.kind === "note" ? "Source record" : event.kind.replaceAll("_", " ")}</strong>
     {event.url ? <XPost url={event.url} text={event.text} at={event.at} /> : <p className="pp-event-text small">{event.text}</p>}
   </div>
 </li>)}</ol>
 {!person.events.length && <p className="muted">No interactions recorded.</p>}</section></div></div>;
}
function UnmatchedConversations({db, people}: {db: DB; people: ReturnType<typeof peopleSnapshot>}) {
    const handles = new Set(people.map(person => person.handle.toLowerCase()));
    const ids = new Set(people.map(person => person.xUserId).filter(Boolean));
    const conversations = [...listChats(db, "in_conversation"), ...listChats(db, "dormant")].filter(chat =>
        !ids.has(chat.participant.id) && !handles.has(chat.participant.username.replace(/^@/, "").toLowerCase())
    );
    if (!conversations.length) return null;
    return <section className="card">
      <h2 className="card-title">DM conversations without a contact record</h2>
      {conversations.map(chat => <details key={chat.conversation_id}>
        <summary>{chat.participant.name || chat.participant.username} · @{chat.participant.username} · {chat.queue === "dormant" ? "Dormant" : "In conversation"}</summary>
        {chat.messages.map(message => <p className="pp-event-text small" key={message.id}>{message.sender === "vb" ? "You" : "They"} · {message.text}</p>)}
      </details>)}
    </section>;
}
export function ReadOnlyReplyLog({ db }: {
    db: DB;
}) {
    const logs = listReplyLogs(db);
    return <div className="page"><Link href="/people">← People</Link><h1 className="page-title">Saved reply log</h1>
 {logs.map(log => <section className="card" key={log.id}><h2 className="card-title">@{log.authorHandle} · {log.status}</h2>
 <XPost url={log.postUrl} text={log.postText} /><p className="pp-event-text">{log.replyText}</p>
 <p className="hint">{log.entryDate} · Follow-up {log.followUpDate || "not recorded"}</p></section>)}</div>;
}
