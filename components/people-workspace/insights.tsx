import React from "react";
import type { DB } from "@/lib/db";
import { all } from "@/lib/sql";
import { peopleSnapshot } from "@/lib/people-workspace/store";
import { localDay, shortDay, addDays, daysBetween, weekStart } from "@/lib/people-workspace/dates";
import { STAGE_LABELS } from "@/lib/people-workspace/types";
const WEEKS_SHOWN = 8;
const LEVELS = [0, 1, 2, 3, 4];
const NOT_ENOUGH = "Not recorded";
interface Step {
    label: string;
    count: number;
}
function plural(n: number, one: string, many: string) { return n + " " + (n === 1 ? one : many); }
function percent(a: number, b: number) { return b ? Math.round(a / b * 100) : 0; }
export function Insights({ db }: {
    db: DB;
}) {
    const people = peopleSnapshot(db), events = people.flatMap(p => p.events);
    const explicit = events.filter(e => e.id > 0);
    const replies = explicit.filter(e => e.kind === "i_replied"), dms = explicit.filter(e => e.kind === "dm_sent" || e.kind === "vb_dm");
    const received = explicit.filter(e => e.kind === "they_replied" || e.kind === "they_dmed");
    const confirmed = Number(all(db, "SELECT count(*) n FROM growth_subscribers WHERE status='active'")[0]?.n || 0);
    const fetched = all(db, "SELECT max(fetched_at) stamp FROM growth_subscribers")[0]?.stamp;
    const counts = new Map<string, number>();
    for (const e of [...replies, ...dms]) {
        const day = localDay(e.at);
        if (day)
            counts.set(day, (counts.get(day) || 0) + 1);
    }
    const today = localDay();
    const firstDay = addDays(weekStart(today), -49);
    const days = Array.from({ length: daysBetween(firstDay, today) + 1 }, (_, i) => {
        const day = addDays(firstDay, i);
        return { day, actions: counts.get(day) || 0 };
    });
    const stages = [...new Set(people.map(p => p.state.stage))].map(stage => ({ label: STAGE_LABELS[stage], count: people.filter(p => p.state.stage === stage).length }));
    return <div className="page"><header className="page-head"><div><h1 className="page-title">Insights</h1><p className="page-sub">Activity and recorded outcomes, shown separately</p></div></header>
 <h2 className="section-title">Confirmed local activity</h2><section className="kpi-grid">
 <Kpi label="Replies sent" value={String(replies.length)} sub="Explicit confirmations in ACC"/>
 <Kpi label="DMs sent" value={String(dms.length)} sub="Explicit confirmations in ACC"/>
 <Kpi label="Replies received" value={String(received.length)} sub="Recorded public and DM replies"/>
 </section><h2 className="section-title">Recorded outcomes</h2><section className="kpi-grid">
 <Kpi label="In conversation" value={String(people.filter(p => p.state.stage === "in_dms").length)} sub="Current recorded relationship state"/>
 <Kpi label="Marked subscribed" value={String(people.filter(p => p.state.stage === "won").length)} sub="Relationship label, separate from provider records"/>
 <Kpi label="Active subscriber records" value={fetched ? String(confirmed) : null} sub="Stored provider records; attribution unavailable"/>
 </section><div className="grid-2"><FunnelCard steps={stages}/><ActivityCard activityDays={days}/></div>
 <p className="hint">Activity counts use explicit people_history confirmations. Imported exchanges and chat transcripts remain in person history and are excluded from these counters to avoid counting the same exchange twice. No subscription is attributed to a reply or article. Reply and conversion rates require linked, comparable evidence.</p>
 </div>;
}
function Kpi({ label, value, sub, empty = NOT_ENOUGH }: {
    label: string;
    value: string | null;
    sub: string;
    empty?: string;
}) {
    return (<div className="kpi">
      <span className="kpi-label">{label}</span>
      {value === null ? <span className="in-kpi-none">{empty}</span> : <span className="kpi-value">{value}</span>}
      <span className="kpi-sub">{sub}</span>
    </div>);
}
function FunnelCard({ steps }: {
    steps: Step[];
}) {
    const first = steps.reduce((sum, step) => sum + step.count, 0);
    return (<section className="card">
      <div>
        <h2 className="card-title">Recorded relationship states</h2>
        <p className="hint">Current states are recorded outcomes, not a conversion funnel.</p>
      </div>
      <ol className="in-steps">
        {steps.map((step, index) => (<li key={step.label} className="in-step">
            <div className="row-between">
              <span>{step.label}</span>
              <span className="in-step-numbers">
                <span className="strong">{step.count}</span>
                <span className="muted tiny in-step-rate"></span>
              </span>
            </div>
            <div className="in-bar" aria-hidden="true">
              <span style={{ width: first === 0 ? "0%" : `${Math.min(100, percent(step.count, first))}%` }}/>
            </div>
          </li>))}
      </ol>
    </section>);
}
function level(actions: number, max: number): number {
    return actions === 0 ? 0 : Math.ceil((actions / max) * 4);
}
/** Eight week columns, Monday at the top. Days after today are blank. */
function ActivityCard({ activityDays }: {
    activityDays: {
        day: string;
        actions: number;
    }[];
}) {
    const days = activityDays;
    const blanks = WEEKS_SHOWN * 7 - days.length;
    const max = Math.max(0, ...days.map((entry) => entry.actions));
    const total = days.reduce((sum, entry) => sum + entry.actions, 0);
    const activeDays = days.filter((entry) => entry.actions > 0).length;
    return (<section className="card">
      <div>
        <h2 className="card-title">Activity</h2>
        <p className="hint">
          {total === 0
            ? `No replies, DMs, asks or posts in the last ${WEEKS_SHOWN} weeks.`
            : `${plural(total, "action", "actions")} on ${plural(activeDays, "day", "days")} in the last ${WEEKS_SHOWN} weeks. Explicit reply and DM confirmations count.`}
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
          {days.map((entry) => (<span key={entry.day} className="in-cell" data-level={level(entry.actions, max)} title={`${shortDay(entry.day)}: ${plural(entry.actions, "action", "actions")}`}/>))}
          {Array.from({ length: blanks }, (_, index) => (<span key={`blank-${index}`} className="in-cell in-cell-blank"/>))}
        </div>
      </div>
      <div className="row-tight tiny muted" aria-hidden="true">
        <span>Less</span>
        {LEVELS.map((value) => (<span key={value} className="in-cell" data-level={value}/>))}
        <span>More</span>
      </div>
    </section>);
}
