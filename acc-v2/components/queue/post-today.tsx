import { JournalBox } from "@/components/journal-box";
import { PostCard } from "@/components/post-card";
import type { TodayPlan } from "@/lib/types";

export function PostToday({ plan }: { plan: TodayPlan }) {
  const posted = plan.done.posts >= plan.budget.posts;
  return (
    <section className="stack-sm" aria-label="Your post today">
      <h2 className="section-title">Your post today</h2>
      {posted ? (
        <p className="muted small">You posted today.</p>
      ) : plan.postDraft ? (
        <PostCard post={plan.postDraft} />
      ) : (
        <JournalBox />
      )}
    </section>
  );
}
