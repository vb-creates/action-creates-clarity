import type { ReactNode } from "react";
import { GoalFields } from "@/components/setup/goal-fields";
import { IdentityFields, MinutesChoices, OfferField, TopicsField } from "@/components/setup/profile-fields";
import { getProfile } from "@/lib/store";
import { completeOnboarding } from "./actions";
import "./setup.css";

export const dynamic = "force-dynamic";

const STEP_COUNT = 5;

function Step({ number, title, help, children }: { number: number; title: string; help: string; children: ReactNode }) {
  return (
    <section className="card">
      <div>
        <p className="ob-step">
          {number} of {STEP_COUNT}
        </p>
        <h2 className="card-title">{title}</h2>
        <p className="hint">{help}</p>
      </div>
      {children}
    </section>
  );
}

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ missing?: string }>;
}) {
  const { missing } = await searchParams;
  const profile = getProfile();

  return (
    <div className="narrow">
      <header>
        <h1 className="page-title">Welcome to ACC</h1>
        <p className="page-sub">Five short questions. About three minutes. You can change every answer later.</p>
      </header>

      {missing ? <p className="banner banner-warn">Please add your name and your X handle.</p> : null}

      <form action={completeOnboarding} className="stack-lg">
        <Step number={1} title="Who are you?" help="Your name and your handle on X.">
          <IdentityFields name={profile.name} handle={profile.handle} />
        </Step>

        <Step number={2} title="What do you want from X?" help="Pick the one that matters most right now.">
          <GoalFields goalKind={profile.goalKind} goalLink={profile.goalLink} />
          <OfferField offer={profile.offer} />
        </Step>

        <Step number={3} title="What do you talk about?" help="ACC keeps your replies and posts on these topics.">
          <TopicsField topics={profile.topics} />
        </Step>

        <Step
          number={4}
          title="How do you write?"
          help="Optional. Drafts sound like you only once ACC has some of your own posts."
        >
          <div className="field">
            <label htmlFor="posts">Your posts</label>
            <textarea id="posts" name="posts" className="textarea ob-posts" />
            <p className="hint">Paste 3 to 10 of your own posts. Leave a blank line between them.</p>
          </div>
        </Step>

        <Step number={5} title="How much time per day?" help="This sets how much ACC asks of you each day.">
          <MinutesChoices minutes={profile.minutes} />
        </Step>

        <div>
          <button type="submit" className="btn btn-primary">
            Start
          </button>
        </div>
      </form>
    </div>
  );
}
