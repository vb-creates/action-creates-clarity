import Link from "next/link";
import { redirect } from "next/navigation";
import { chatAction } from "@/app/work-actions";
import { CheckIn } from "@/components/check-in";
import { Flash } from "@/components/flash";
import { listChat } from "@/lib/brain";
import { attention, buildGreeting, getLog, journeyLines, rebuildFocus, recordVisit, yesterdayReport } from "@/lib/checkin";
import { listPending } from "@/lib/handoff";
import { getDb } from "@/lib/db";
import { needsOnboarding } from "@/lib/onboarding";

export const metadata = { title: "Today" };

export default async function TodayPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  if (needsOnboarding(db)) redirect("/onboarding");
  const visit = recordVisit(db);
  const log = getLog(db, visit.day);
  const greeting = log?.greeting || buildGreeting(db);
  const waiting = listPending(db).map((item) => ({
    id: `h-${item.id}`,
    label: item.instruction,
    href: `/handoff/${item.id}`,
  }));
  const focus = [
    ...waiting,
    ...rebuildFocus(db).filter((item) => !item.done).map((item) => ({ id: String(item.id), label: item.label, href: item.href })),
  ];
  const lines = journeyLines(db);
  const yesterday = yesterdayReport(db);
  const needs = attention(db);
  const chat = listChat(db);
  const showYesterday = yesterday.planned.length > 0 || yesterday.done.length > 0;

  return (
    <>
      <Flash error={params.error} ok={params.saved === "checkin" ? "Saved." : undefined} />
      <CheckIn greeting={greeting} acknowledgement={log?.acknowledgement || ""} />
      <p className="usage-days">Opened {visit.daysOpened} day{visit.daysOpened === 1 ? "" : "s"}</p>
      {!log && focus.length === 0 && lines.length === 0 && !showYesterday && needs.length === 0 ? (
        <p className="empty center">Check in, and the day shows up here.</p>
      ) : null}
      <div className="cards">
        {lines.length ? (
          <details className="card" open>
            <summary>Your journey</summary>
            <ul className="plain">{lines.map((line) => <li key={line}>{line}</li>)}</ul>
          </details>
        ) : null}
        {showYesterday ? (
          <details className="card">
            <summary>Yesterday</summary>
            {yesterday.planned.map((item) => <p key={item}>{item}</p>)}
            {yesterday.done.map((item) => <p key={item}>{item}</p>)}
          </details>
        ) : null}
        {needs.length ? (
          <details className="card" open>
            <summary>What needs attention</summary>
            <ul className="plain">{needs.map((item) => <li key={item.label}><Link href={item.href}>{item.label}</Link></li>)}</ul>
          </details>
        ) : null}
        {focus.length ? (
          <details className="card" open>
            <summary>Today's focus</summary>
            <ul className="plain">
              {focus.map((item) => <li key={item.id}><Link href={item.href}>{item.label}</Link></li>)}
            </ul>
          </details>
        ) : null}
      </div>
      <section className="chat" id="chat">
        {chat.length ? (
          <div className="stack">
            {chat.map((turn) => (
              <article key={turn.id} className={turn.role === "user" ? "bubble mine" : "bubble"}>
                <p className="snippet">{turn.body}</p>
                {turn.sources.length ? <p className="why">{turn.sources.map((source) => source.title).join(" · ")}</p> : null}
              </article>
            ))}
          </div>
        ) : null}
        <form action={chatAction} className="composer">
          <textarea name="question" rows={2} required placeholder="Ask from what ACC already knows" aria-label="Ask ACC" />
          <button className="btn" type="submit">Ask</button>
        </form>
      </section>
    </>
  );
}
