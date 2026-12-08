import { redirect } from "next/navigation";
import { onboardingAction } from "@/app/onboarding/actions";
import { Flash } from "@/components/flash";
import { InterestPicker } from "@/components/interest-picker";
import { ensureSeed } from "@/lib/checkin";
import { getDb } from "@/lib/db";
import { notionToken, xConnected } from "@/lib/xguard";
import {
  GOAL_OPTIONS,
  PACE_OPTIONS,
  getDirection,
  goalLabel,
  needsOnboarding,
  xReady,
} from "@/lib/onboarding";

export const metadata = { title: "Getting to know you" };

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  ensureSeed(db);
  if (!needsOnboarding(db)) redirect("/");
  const direction = getDirection(db);
  const step = Math.min(7, Math.max(0, direction.step));

  return (
    <section className="onboard">
      <div className="onboard-top">
        <p className="kicker">Getting to know you</p>
        <span className="chip">{step + 1} / 8</span>
      </div>
      <div className="progress" aria-hidden="true"><span style={{ width: `${((step + 1) / 8) * 100}%` }} /></div>
      <Flash error={params.error} ok={params.saved === "sync" ? "Notion pages synced." : params.saved === "x" ? "X connected, read only." : undefined} />
      {step === 0 ? <ConnectStep connected={xConnected(db)} configured={xReady()} /> : null}
      {step === 1 ? <NameStep name={direction.name} /> : null}
      {step === 2 ? <GoalsStep goals={direction.goals} customGoal={direction.customGoal} /> : null}
      {step === 3 ? <InterestPicker selected={direction.interests} /> : null}
      {step === 4 ? <InfluencesStep influences={direction.influences} /> : null}
      {step === 5 ? <ContextStep pastPosts={direction.pastPosts} notion={Boolean(notionToken())} /> : null}
      {step === 6 ? <PaceStep duration={direction.duration} pace={direction.pace} /> : null}
      {step === 7 ? <SummaryStep direction={direction} connected={xConnected(db)} /> : null}
      <div className="onboard-nav">
        <form action={onboardingAction}>
          <input type="hidden" name="step" value={step} />
          <button className="btn" type="submit" name="intent" value="back" disabled={step === 0}>Back</button>
        </form>
        <form action={onboardingAction}>
          <input type="hidden" name="step" value={step} />
          <button className="text-btn" type="submit" name="intent" value="skip">Skip to Content</button>
        </form>
      </div>
    </section>
  );
}

function ConnectStep({ connected, configured }: { connected: boolean; configured: boolean }) {
  return (
    <form action={onboardingAction} className="stack">
      <input type="hidden" name="step" value={0} />
      <p className="kicker">Let's begin</p>
      <h1>A meaningful audience around what matters to you.</h1>
      <p className="lede">ACC starts from your direction. It does not assign a niche or a program.</p>
      <div className="card quiet-card">
        <strong>Connect X</strong>
        <p className="hint">Read-only. ACC can then see permitted posts, mentions, and stats. It still cannot post.</p>
        {connected ? <p>Connected.</p> : null}
        {!connected && configured ? (
          <>
            <input type="hidden" name="from" value="onboarding" />
            <button className="btn primary" type="submit" name="intent" value="x">Sign in to X</button>
          </>
        ) : null}
        {!configured ? <p>X isn't configured. Add ACC_X_CLIENT_ID when you want this. You can skip it.</p> : null}
      </div>
      <button className="btn primary" type="submit" name="intent" value="next">Continue</button>
    </form>
  );
}

function NameStep({ name }: { name: string }) {
  return (
    <form action={onboardingAction} className="stack">
      <input type="hidden" name="step" value={1} />
      <p className="kicker">First, you</p>
      <h1>What should we call you?</h1>
      <input name="name" defaultValue={name} placeholder="Name" aria-label="Preferred name" />
      <button className="btn primary" type="submit" name="intent" value="next">Continue</button>
    </form>
  );
}

function GoalsStep({ goals, customGoal }: { goals: string[]; customGoal: string }) {
  return (
    <form action={onboardingAction} className="stack">
      <input type="hidden" name="step" value={2} />
      <p className="kicker">Your intent</p>
      <h1>What brings you to ACC?</h1>
      <p className="lede">Choose everything that fits.</p>
      <div className="pick-grid">
        {GOAL_OPTIONS.map(([id, label]) => (
          <label key={id} className="pick">
            <input type="checkbox" name="goals" value={id} defaultChecked={goals.includes(id)} />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <label className="field">
        <span>Something else</span>
        <input name="customGoal" defaultValue={customGoal} />
      </label>
      <button className="btn primary" type="submit" name="intent" value="next">Continue</button>
    </form>
  );
}

function InfluencesStep({ influences }: { influences: string[] }) {
  const pickedDan = influences.some((name) => /dan koe/i.test(name));
  const extra = influences.filter((name) => !/dan koe/i.test(name));
  return (
    <form action={onboardingAction} className="stack">
      <input type="hidden" name="step" value={4} />
      <p className="kicker">Your influences</p>
      <h1>Whose work do you respect?</h1>
      <p className="lede">ACC uses public posts only: formats, topics, and principles. It does not copy their voice, and it does not use paid or private material.</p>
      <label className="pick">
        <input type="checkbox" name="influence" value="Dan Koe" defaultChecked={pickedDan} />
        <span>Dan Koe</span>
      </label>
      <label className="field">
        <span>Anyone else</span>
        <textarea name="influences" rows={4} defaultValue={extra.join("\n")} placeholder="One name per line" aria-label="Other influences" />
      </label>
      <button className="btn primary" type="submit" name="intent" value="next">Continue</button>
    </form>
  );
}

function ContextStep({ pastPosts, notion }: { pastPosts: string; notion: boolean }) {
  return (
    <div className="stack">
      <p className="kicker">Your context</p>
      <h1>You shouldn't have to begin again.</h1>
      <p className="lede">Connect the Notion pages you want ACC to read, or paste posts you have already published.</p>
      <form action={onboardingAction}>
        <input type="hidden" name="step" value={5} />
        <button className="btn" type="submit" name="intent" value="notion">Connect Notion</button>
      </form>
      {notion ? (
        <form action={onboardingAction} className="stack">
          <input type="hidden" name="step" value={5} />
          <label className="field">
            <span>Add a Notion page or database</span>
            <input name="notion" placeholder="URL or id" />
          </label>
          <button className="btn" type="submit" name="intent" value="sync">Sync Notion</button>
        </form>
      ) : <p className="hint">No Notion token. Paste the pages in Settings later, or paste posts below.</p>}
      <form action={onboardingAction} className="stack">
        <input type="hidden" name="step" value={5} />
        <label className="field">
          <span>Past posts</span>
          <textarea name="pastPosts" rows={6} defaultValue={pastPosts} placeholder="Paste a few posts that sound like you." />
        </label>
        <button className="btn primary" type="submit" name="intent" value="next">Continue</button>
      </form>
    </div>
  );
}

function PaceStep({ duration, pace }: { duration: number | null; pace: string }) {
  return (
    <form action={onboardingAction} className="stack">
      <input type="hidden" name="step" value={6} />
      <p className="kicker">Starting capacity</p>
      <h1>Choose a pace that fits your life.</h1>
      <p className="lede">A preference, not a quota.</p>
      <div className="actions">
        <label className="pick"><input type="radio" name="duration" value="60" defaultChecked={duration === 60} /> 60 days</label>
        <label className="pick"><input type="radio" name="duration" value="90" defaultChecked={duration !== 60} /> 90 days</label>
      </div>
      <div className="pick-grid">
        {PACE_OPTIONS.map(([id, detail]) => (
          <label key={id} className="pick">
            <input type="radio" name="pace" value={id} defaultChecked={pace ? pace === id : id === "Modest"} />
            <span><strong>{id}</strong><br />{detail}</span>
          </label>
        ))}
      </div>
      <button className="btn primary" type="submit" name="intent" value="next">Continue</button>
    </form>
  );
}

function SummaryStep({
  direction,
  connected,
}: {
  direction: ReturnType<typeof getDirection>;
  connected: boolean;
}) {
  return (
    <form action={onboardingAction} className="stack">
      <input type="hidden" name="step" value={7} />
      <p className="kicker">Your starting profile</p>
      <h1>A direction, not a diagnosis.</h1>
      <p className="lede">Only what you entered. No invented stats.</p>
      <div className="card quiet-card stack">
        <p><span className="meta">Name</span> {direction.name || "Not provided"}</p>
        <p><span className="meta">Goals</span> {direction.goals.map(goalLabel).concat(direction.customGoal ? [direction.customGoal] : []).join(" · ") || "Still exploring"}</p>
        <p><span className="meta">Interests</span> {direction.interests.join(" · ") || "None yet"}</p>
        <p><span className="meta">Influences</span> {direction.influences.length ? direction.influences.join(", ") : "None yet"}</p>
        <p><span className="meta">Plan</span> {direction.duration || 90} days · {direction.pace || "Modest"}</p>
        <p><span className="meta">X</span> {connected ? "Connected, read only" : "Not connected"}</p>
      </div>
      <button className="btn primary" type="submit" name="intent" value="next">Enter Content</button>
    </form>
  );
}
