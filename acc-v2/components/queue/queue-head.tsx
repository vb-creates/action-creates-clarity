import type { TodayPlan } from "@/lib/types";

function longDay(day: string): string {
  // Noon keeps the date the same whatever the server's time zone offset.
  return new Date(`${day}T12:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short" });
}

function progress(plan: TodayPlan): { done: number; total: number; percent: number } {
  const { budget, done } = plan;
  const total = budget.replies + budget.dms + budget.posts;
  const count =
    Math.min(done.replies, budget.replies) + Math.min(done.dms, budget.dms) + Math.min(done.posts, budget.posts);
  return { done: count, total, percent: total === 0 ? 0 : Math.round((count / total) * 100) };
}

export function QueueHead({ plan }: { plan: TodayPlan }) {
  const { done, total, percent } = progress(plan);
  return (
    <header className="page-head">
      <div>
        <h1 className="page-title">Queue</h1>
        <p className="page-sub">{longDay(plan.day)}</p>
      </div>
      <div className="qu-progress">
        <div className="row-between">
          <span className="strong small num">
            {done} of {total} done
          </span>
          {plan.streak > 1 && <span className="pill pill-good">{plan.streak} days in a row</span>}
        </div>
        <div className="progress" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
          <span style={{ width: `${percent}%` }} />
        </div>
        <p className="tiny muted num">
          Replies {plan.done.replies}/{plan.budget.replies} · DMs {plan.done.dms}/{plan.budget.dms} · Post{" "}
          {plan.done.posts}/{plan.budget.posts}
        </p>
      </div>
    </header>
  );
}
