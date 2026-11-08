import Link from "next/link";
import { redirect } from "next/navigation";
import { chatAction } from "@/app/work-actions";
import { CheckIn } from "@/components/check-in";
import { Flash } from "@/components/flash";
import { listChat } from "@/lib/brain";
import { getDb } from "@/lib/db";
import { sampleBanner } from "@/lib/feed";
import { getDirection, needsOnboarding } from "@/lib/onboarding";
import { dayMark, focusRows, hareKrishna, istLongDate, journeyChips, oneLineRecap } from "@/lib/today";

export const metadata = { title: "Today" };

export default async function TodayPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  if (needsOnboarding(db)) redirect("/onboarding");
  const name = getDirection(db).name;
  const mark = dayMark(db);
  const rows = focusRows(db);
  const chips = journeyChips(db);
  const chat = listChat(db);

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
      <details className="ask">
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
