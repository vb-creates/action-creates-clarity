import Link from "next/link";
import { redirect } from "next/navigation";
import { chatAction } from "@/app/work-actions";
import { CheckIn } from "@/components/check-in";
import { Flash } from "@/components/flash";
import { listChat } from "@/lib/brain";
import { getDb } from "@/lib/db";
import { sampleBanner } from "@/lib/feed";
import { getDirection, needsOnboarding } from "@/lib/onboarding";
import { CADENCE_STATUSES, limitDay1, statusLabel } from "@/lib/cadence";
import { listDue } from "@/lib/cadence-store";
import { istDate } from "@/lib/ist";
import { dayMark, focusRows, hareKrishna, istLongDate, journeyChips, oneLineRecap } from "@/lib/today";

export const metadata = { title: "Today" };

export default async function TodayPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string; cadence?: string; more?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  if (needsOnboarding(db)) redirect("/onboarding");
  const name = getDirection(db).name;
  const mark = dayMark(db);
  const rows = focusRows(db);
  const chips = journeyChips(db);
  const chat = listChat(db);
  const filter = params.cadence || "";
  const due = listDue(db, istDate(), filter);
  const capped = limitDay1(due, params.more === "1");
  const dueLabel: Record<string, string> = {
    public_touch: "Public touch",
    day1: "Day 1",
    day4: "Day 4",
    conversation: "Follow up conversation",
    invite: "Invite",
  };

  return (
    <>
      <Flash error={params.error} ok={params.saved === "checkin" ? "Saved." : undefined} />
      {sampleBanner(db) ? <p className="sample-flag">Sample content</p> : null}
      <header className="today-top">
        <div>
          <p className="date">{istLongDate()}</p>
          <h1>{hareKrishna(name)}</h1>
        </div>
        <p className="day-mark">
          Day {mark.day} of {mark.of}
          <span className="bar" aria-hidden="true"><span style={{ width: `${mark.width}%` }} /></span>
        </p>
      </header>
      <CheckIn recap={oneLineRecap(db)} />
      <section className="journey" aria-label="Your journey">
        <strong>Your journey</strong>
        {chips.length ? chips.map((chip) => <span key={chip}>{chip}</span>) : <span className="muted">No change recorded this week.</span>}
      </section>
      <section className="focus">
        <h2>Next actions</h2>
        <nav className="filters" aria-label="Cadence status">
          <Link href="/today" aria-current={filter ? undefined : "page"}>All</Link>
          {CADENCE_STATUSES.map((status) => (
            <Link key={status} href={`/today?cadence=${status}`} aria-current={filter === status ? "page" : undefined}>{statusLabel(status)}</Link>
          ))}
        </nav>
        {capped.visible.length === 0 ? <p className="empty">Nothing due.</p> : null}
        <ul>
          {capped.visible.map((item) => (
            <li key={`${item.personId}-${item.kind}`}>
              <Link href={`/people/${item.personId}#cadence`}>
                <span className={item.due < istDate() ? "tick" : "tick done"} aria-hidden="true" />
                <span>{dueLabel[item.kind]} · @{item.handle}{item.due < istDate() ? " · overdue" : ""}</span>
                <span className="jump">{statusLabel(item.status)}</span>
              </Link>
            </li>
          ))}
        </ul>
        {capped.hiddenDay1 > 0 ? (
          <p><Link href={filter ? `/today?cadence=${filter}&more=1` : "/today?more=1"}>Show more</Link> · {capped.hiddenDay1} more Day 1</p>
        ) : null}
      </section>
      <section className="focus">
        <h2>Today's focus</h2>
        <ul>
          {rows.map((row) => (
            <li key={row.id}>
              <Link href={row.href}>
                <span className={row.done ? "tick done" : "tick"} aria-hidden="true" />
                <span>{row.label}</span>
                <span className={row.done ? "jump muted" : "jump"}>{row.done ? "Done" : `${row.jump} →`}</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <details className="ask" id="chat">
        <summary>Ask from what ACC already knows</summary>
        {chat.map((turn) => (
          <article key={turn.id} className={turn.role === "user" ? "bubble mine" : "bubble"}>
            <p>{turn.body}</p>
          </article>
        ))}
        <form action={chatAction} className="composer">
          <textarea name="question" rows={2} required placeholder="Ask from what ACC already knows" aria-label="Ask ACC" />
          <button className="btn" type="submit">Ask</button>
        </form>
      </details>
    </>
  );
}
