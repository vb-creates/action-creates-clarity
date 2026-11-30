import Link from "next/link";
import { daysBetween, localDay, shortDay, weekStart } from "@/lib/dates";
import { byDraftUse, byHour, byReplyLength, byWeekday, dailyActivity, kpis, topPeople } from "@/lib/insights";
import { funnel, weeklyStats } from "@/lib/stats";
import { getProfile } from "@/lib/store";
import { GOALS, STAGE_LABELS } from "@/lib/types";
import type { Breakdown, Funnel, Kpis, PersonView, WeekRow } from "@/lib/types";
import "./insights.css";

export const dynamic = "force-dynamic";

const WEEKS_SHOWN = 8;
const LEVELS = [0, 1, 2, 3, 4];
const NOT_ENOUGH = "Not enough data yet";

interface Step {
  label: string;
  count: number;
}

function percent(part: number, whole: number): number {
  return Math.round((part / whole) * 100);
}

function ratePercent(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

// ---- Headline numbers ----

function Kpi({ label, value, sub, empty = NOT_ENOUGH }: { label: string; value: string | null; sub: string; empty?: string }) {
  return (
    <div className="kpi">
      <span className="kpi-label">{label}</span>
      {value === null ? <span className="in-kpi-none">{empty}</span> : <span className="kpi-value">{value}</span>}
      <span className="kpi-sub">{sub}</span>
    </div>
  );
}

function daysText(days: number): string {
  const shown = Number.isInteger(days) ? String(days) : days.toFixed(1);
  return `${shown} ${days === 1 ? "day" : "days"}`;
}

function KpiGrid({ numbers, wonLabel }: { numbers: Kpis; wonLabel: string }) {
  const rate = (value: number | null) => (value === null ? null : ratePercent(value));
  return (
    <section className="kpi-grid" aria-label="Headline numbers">
      <Kpi label="Reply-back rate" value={rate(numbers.replyBackRate)} sub="of people you replied to answered" />
      <Kpi label="DM reply rate" value={rate(numbers.dmReplyRate)} sub="of people you DMed answered in DMs" />
      <Kpi label="Win rate" value={rate(numbers.winRate)} sub={`of people you asked: ${wonLabel}`} />
      <Kpi
        label="Days to a win"
        value={numbers.daysToWin === null ? null : daysText(numbers.daysToWin)}
        sub="median, from your first reply"
        empty="No wins yet"
      />
      <Kpi label="Active conversations" value={String(numbers.activeConversations)} sub="replied back, in DMs or asked" />
      <Kpi label="Wins" value={String(numbers.wins)} sub={`people marked ${wonLabel}`} />
    </section>
  );
}

// ---- Funnel ----

function funnelSteps(counts: Funnel, wonLabel: string): Step[] {
  return [
    { label: "Added", count: counts.added },
    { label: "Replied to", count: counts.replied },
    { label: "Replied back", count: counts.repliedBack },
    { label: "DMed", count: counts.dmed },
    { label: "Replied in DMs", count: counts.dmReplied },
    { label: "Asked", count: counts.asked },
    { label: wonLabel, count: counts.won },
  ];
}

/** Share of the previous step that reached this one. The first step has nothing before it. */
function conversion(steps: Step[], index: number): string {
  if (index === 0) return "";
  const previous = steps[index - 1].count;
  return previous === 0 ? "–" : `${percent(steps[index].count, previous)}%`;
}

function FunnelCard({ steps }: { steps: Step[] }) {
  const first = steps[0].count;
  return (
    <section className="card">
      <div>
        <h2 className="card-title">From first reply to your goal</h2>
        <p className="hint">People who ever reached each step. The percentage is the share of the step before.</p>
      </div>
      <ol className="in-steps">
        {steps.map((step, index) => (
          <li key={step.label} className="in-step">
            <div className="row-between">
              <span>{step.label}</span>
              <span className="in-step-numbers">
                <span className="strong">{step.count}</span>
                <span className="muted tiny in-step-rate">{conversion(steps, index)}</span>
              </span>
            </div>
            <div className="in-bar" aria-hidden="true">
              <span style={{ width: first === 0 ? "0%" : `${Math.min(100, percent(step.count, first))}%` }} />
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ---- Activity grid ----

function level(actions: number, max: number): number {
  return actions === 0 ? 0 : Math.ceil((actions / max) * 4);
}

/** Eight week columns, Monday at the top. Days after today are blank. */
function ActivityCard({ today }: { today: string }) {
  const daysThisWeek = daysBetween(weekStart(today), today) + 1;
  const days = dailyActivity(7 * (WEEKS_SHOWN - 1) + daysThisWeek, today);
  const max = Math.max(0, ...days.map((entry) => entry.actions));
  const total = days.reduce((sum, entry) => sum + entry.actions, 0);
  const activeDays = days.filter((entry) => entry.actions > 0).length;
  const blanks = 7 - daysThisWeek;

  return (
    <section className="card">
      <div>
        <h2 className="card-title">Activity</h2>
        <p className="hint">
          {total === 0
            ? `No replies, DMs, asks or posts in the last ${WEEKS_SHOWN} weeks.`
            : `${plural(total, "action", "actions")} on ${plural(activeDays, "day", "days")} in the last ${WEEKS_SHOWN} weeks. Replies, DMs, asks and posts count.`}
        </p>
      </div>
      <div className="in-activity">
        <div className="in-weekdays" aria-hidden="true">
          <span>Mon</span>
          <span />
          <span>Wed</span>
          <span />
          <span>Fri</span>
          <span />
          <span />
        </div>
        <div className="in-grid" role="img" aria-label={`Daily activity for the last ${WEEKS_SHOWN} weeks`}>
          {days.map((entry) => (
            <span
              key={entry.day}
              className="in-cell"
              data-level={level(entry.actions, max)}
              title={`${shortDay(entry.day)}: ${plural(entry.actions, "action", "actions")}`}
            />
          ))}
          {Array.from({ length: blanks }, (_, index) => (
            <span key={`blank-${index}`} className="in-cell in-cell-blank" />
          ))}
        </div>
      </div>
      <div className="row-tight tiny muted" aria-hidden="true">
        <span>Less</span>
        {LEVELS.map((value) => (
          <span key={value} className="in-cell" data-level={value} />
        ))}
        <span>More</span>
      </div>
    </section>
  );
}

// ---- What works ----

/** The single row with the highest rate, when at least two rows have a rate. */
function bestLabel(rows: Breakdown[]): string | null {
  const rated = rows.filter((row) => row.rate !== null).sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0));
  if (rated.length < 2 || rated[0].rate === 0 || rated[0].rate === rated[1].rate) return null;
  return rated[0].label;
}

function BreakdownCard({ title, rows }: { title: string; rows: Breakdown[] }) {
  const best = bestLabel(rows);
  const hasReplies = rows.some((row) => row.total > 0);
  return (
    <section className="card card-flush">
      <div className="card-head">
        <h3 className="card-title">{title}</h3>
      </div>
      {hasReplies ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col"></th>
                <th scope="col" className="r">
                  Replies
                </th>
                <th scope="col" className="r">
                  Answered
                </th>
                <th scope="col" className="in-rate-col">
                  Rate
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.label}>
                  <td>
                    <span className="row-tight">
                      {row.label}
                      {row.label === best && <span className="pill pill-good">Best</span>}
                    </span>
                  </td>
                  <td className="r">{row.total}</td>
                  <td className="r">{row.hits}</td>
                  <td>
                    {row.rate === null ? (
                      <span className="tiny muted">{NOT_ENOUGH}</span>
                    ) : (
                      <span className="in-rate">
                        <span className="in-bar" aria-hidden="true">
                          <span style={{ width: ratePercent(row.rate) }} />
                        </span>
                        <span className="num">{ratePercent(row.rate)}</span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted small in-pad">No replies yet.</p>
      )}
    </section>
  );
}

function WhatWorks() {
  return (
    <section className="stack">
      <div>
        <h2 className="section-title">What works</h2>
        <p className="hint">
          Your public replies, and how often that person answered before your next reply. A rate shows once a row has 3
          replies.
        </p>
      </div>
      <div className="grid-2">
        <BreakdownCard title="Reply length in characters" rows={byReplyLength()} />
        <BreakdownCard title="Drafts" rows={byDraftUse()} />
        <BreakdownCard title="Day of the week" rows={byWeekday()} />
        <BreakdownCard title="Time of day" rows={byHour()} />
      </div>
    </section>
  );
}

// ---- Weekly table and people ----

function WeeklyCard({ weeks, wonLabel }: { weeks: WeekRow[]; wonLabel: string }) {
  const columns: { key: keyof Omit<WeekRow, "weekStart">; label: string }[] = [
    { key: "replies", label: "Replies" },
    { key: "repliesBack", label: "Replies back" },
    { key: "dms", label: "DMs" },
    { key: "dmReplies", label: "DM replies" },
    { key: "asks", label: "Asks" },
    { key: "wins", label: wonLabel },
    { key: "posts", label: "Posts" },
  ];
  return (
    <section className="card card-flush">
      <div className="card-head">
        <h2 className="card-title">Week by week</h2>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Week of</th>
              {columns.map((column) => (
                <th key={column.key} scope="col" className="r">
                  {column.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week) => (
              <tr key={week.weekStart}>
                <td>{shortDay(week.weekStart)}</td>
                {columns.map((column) => (
                  <td key={column.key} className="r">
                    {week[column.key]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function stageLabel(person: PersonView, wonLabel: string): string {
  return person.state.stage === "won" ? wonLabel : STAGE_LABELS[person.state.stage];
}

function TopPeopleCard({ wonLabel }: { wonLabel: string }) {
  const rows = topPeople();
  return (
    <section className="card card-flush">
      <div className="card-head">
        <h2 className="card-title">Top people</h2>
        <span className="tiny muted">Most answers first</span>
      </div>
      {rows.length === 0 ? (
        <p className="muted small in-pad">Nobody yet. Reply to someone and they show up here.</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Stage</th>
                <th scope="col" className="r">
                  Your touches
                </th>
                <th scope="col" className="r">
                  Their replies
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ person, touches, theirReplies }) => (
                <tr key={person.id}>
                  <td>
                    <Link href={`/people/${person.id}`} className="in-person">
                      <span className="person-name truncate">{person.name || person.handle}</span>
                      <span className="person-handle truncate">@{person.handle}</span>
                    </Link>
                  </td>
                  <td>
                    <span className={person.state.stage === "won" ? "pill pill-good" : "pill"}>
                      {stageLabel(person, wonLabel)}
                    </span>
                  </td>
                  <td className="r">{touches}</td>
                  <td className="r">{theirReplies}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function NothingYet() {
  return (
    <div className="empty">
      <p>
        Nothing to show yet. Once you add people and reply to them, this page shows what reaches your goal and what
        gets answers.
      </p>
      <div className="row">
        <Link href="/discover" className="btn btn-primary">
          Find posts to reply to
        </Link>
        <Link href="/people?add=1" className="btn">
          Add person
        </Link>
      </div>
    </div>
  );
}

export default function InsightsPage() {
  const goal = GOALS[getProfile().goalKind];
  const counts = funnel();
  const today = localDay();

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1 className="page-title">Insights</h1>
          <p className="page-sub">
            Your goal: {goal.label}. A win is a person you marked &ldquo;{goal.wonLabel}&rdquo;.
          </p>
        </div>
      </header>

      {counts.added === 0 ? (
        <NothingYet />
      ) : (
        <>
          <KpiGrid numbers={kpis()} wonLabel={goal.wonLabel} />
          <div className="grid-2">
            <FunnelCard steps={funnelSteps(counts, goal.wonLabel)} />
            <ActivityCard today={today} />
          </div>
          <WhatWorks />
          <div className="grid-2">
            <WeeklyCard weeks={weeklyStats(6, today)} wonLabel={goal.wonLabel} />
            <TopPeopleCard wonLabel={goal.wonLabel} />
          </div>
        </>
      )}
    </div>
  );
}
