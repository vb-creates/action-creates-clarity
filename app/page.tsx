import Link from "next/link";
import { chatAction } from "@/app/work-actions";
import { CheckIn } from "@/components/check-in";
import { Flash } from "@/components/flash";
import { listChat } from "@/lib/brain";
import { attention, buildGreeting, getLog, journey, rebuildFocus, recordVisit, yesterdayReport } from "@/lib/checkin";
import { getDb } from "@/lib/db";

export const metadata = { title: "Today" };

export default async function TodayPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; speak?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  const visit = recordVisit(db);
  const log = getLog(db, visit.day);
  const greeting = log?.greeting || buildGreeting(db);
  const focus = rebuildFocus(db);
  const change = journey(db);
  const yesterday = yesterdayReport(db);
  const needs = attention(db);
  const chat = listChat(db);

  return (
    <>
      <header className="page-head checkin-head">
        <p className="kicker">Day {visit.journeyDay}</p>
        <h1>Today</h1>
        <p className="usage-days">Opened {visit.daysOpened} day{visit.daysOpened === 1 ? "" : "s"}</p>
      </header>
      <Flash
        error={params.error}
        ok={params.saved === "checkin" ? "Check-in saved. The five posts and today's focus use it." : undefined}
      />
      <CheckIn greeting={greeting} acknowledgement={log?.acknowledgement || ""} speakNow={params.speak === "1"} />
      <div className="cards">
        <details className="card" open>
          <summary>Your journey</summary>
          <ul className="plain">
            <li>{change.followers}</li>
            <li>{change.impressions}</li>
            <li>{change.repliesReceived}</li>
            <li>{change.relationships}</li>
          </ul>
        </details>
        <details className="card" open>
          <summary>Yesterday</summary>
          <p className="meta">Planned</p>
          {yesterday.planned.length ? <ul className="plain">{yesterday.planned.map((item) => <li key={item}>{item}</li>)}</ul> : <p className="empty">No plan written down.</p>}
          <p className="meta">Done</p>
          {yesterday.done.length ? <ul className="plain">{yesterday.done.map((item) => <li key={item}>{item}</li>)}</ul> : <p className="empty">Nothing marked done.</p>}
        </details>
        <details className="card" open>
          <summary>What needs attention</summary>
          {needs.length ? (
            <ul className="plain">{needs.map((item) => <li key={item.label}><Link href={item.href}>{item.label}</Link></li>)}</ul>
          ) : <p className="empty">Nothing overdue.</p>}
        </details>
        <details className="card" open>
          <summary>Today's focus</summary>
          {focus.length ? (
            <ul className="plain">
              {focus.map((item) => (
                <li key={item.id} className={item.done ? "done" : undefined}>
                  <Link href={item.href}>{item.done ? "Done · " : ""}{item.label}</Link>
                </li>
              ))}
            </ul>
          ) : <p className="empty">Save a check-in and the posts, replies, and follow-ups land here.</p>}
        </details>
      </div>
      <section className="chat" id="chat">
        <h2>Talk to ACC</h2>
        <p className="hint">Answers use your check-ins, saved pages, and X activity in this app. Nothing from the open web.</p>
        <div className="stack">
          {chat.map((turn) => (
            <article key={turn.id} className={turn.role === "user" ? "bubble mine" : "bubble"}>
              <p className="snippet">{turn.body}</p>
              {turn.sources.length ? (
                <p className="why">From {turn.sources.map((source) => source.title).join(", ")}</p>
              ) : null}
            </article>
          ))}
        </div>
        <form action={chatAction} className="stack">
          <label className="field">
            <span>Ask from memory</span>
            <textarea name="question" rows={3} required placeholder="What did we decide about funnels?" />
          </label>
          <button className="btn" type="submit">Ask</button>
        </form>
      </section>
    </>
  );
}
