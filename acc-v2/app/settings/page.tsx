import type { ReactNode } from "react";
import { DeleteConfirm } from "@/components/setup/delete-confirm";
import { GoalFields } from "@/components/setup/goal-fields";
import { IdentityFields, MinutesChoices, OfferField, TopicsField } from "@/components/setup/profile-fields";
import { aiStatus } from "@/lib/ai";
import { getProfile, listBlocked, listVoiceSamples } from "@/lib/store";
import type { BlockedAccount, VoiceSample, VoiceSource } from "@/lib/types";
import {
  addSample,
  deleteEverything,
  deleteSample,
  saveGoal,
  saveIdentity,
  saveMinutes,
  saveTopics,
  saveVoiceNotes,
} from "./actions";
import "@/app/onboarding/setup.css";
import { DiscoverySettingsCard } from "@/components/discover/settings-card";

export const dynamic = "force-dynamic";

const SOURCE_LABELS: Record<VoiceSource, string> = {
  onboarding: "Added by you",
  sent_reply: "Sent reply",
  sent_post: "Sent post",
  sent_dm: "Sent DM",
};

function SaveCard({
  title,
  help,
  action,
  button = "Save",
  children,
}: {
  title: string;
  help?: string;
  action: (formData: FormData) => Promise<void>;
  button?: string;
  children: ReactNode;
}) {
  return (
    <form action={action} className="card">
      <div>
        <h2 className="card-title">{title}</h2>
        {help ? <p className="hint">{help}</p> : null}
      </div>
      {children}
      <div>
        <button type="submit" className="btn btn-primary">
          {button}
        </button>
      </div>
    </form>
  );
}

function SampleList({ samples }: { samples: VoiceSample[] }) {
  if (samples.length === 0) {
    return <p className="empty">No samples yet. Drafts sound like you once there are a few.</p>;
  }
  return (
    <ul className="ob-samples">
      {samples.map((sample) => (
        <li key={sample.id} className="ob-sample">
          <p className="quote small">{sample.text}</p>
          <form action={deleteSample} className="row-between">
            <input type="hidden" name="id" value={sample.id} />
            <span className="pill">{SOURCE_LABELS[sample.source]}</span>
            <button type="submit" className="btn btn-sm btn-ghost">
              Delete
            </button>
          </form>
        </li>
      ))}
    </ul>
  );
}

/** Read-only on purpose: blocks are permanent, so there is nothing to undo here. */
function BlockedCard({ blocks }: { blocks: BlockedAccount[] }) {
  return (
    <section className="card">
      <div>
        <h2 className="card-title">Blocked accounts</h2>
        <p className="hint">ACC never suggests contacting these accounts. Blocks are permanent.</p>
      </div>
      {blocks.length === 0 ? (
        <p className="small muted">No blocked accounts.</p>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Reason</th>
                <th>From</th>
              </tr>
            </thead>
            <tbody>
              {blocks.map((block) => (
                <tr key={`${block.handle}:${block.xUserId}`}>
                  <td>{block.handle ? `@${block.handle}` : `X id ${block.xUserId}`}</td>
                  <td>
                    <span className="pill">{block.reason}</span>
                  </td>
                  <td className="muted">{block.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function AiCard() {
  const ai = aiStatus();
  return (
    <section className="card">
      <h2 className="card-title">AI drafts</h2>
      {ai.on ? (
        <p>Drafts are written by Claude ({ai.model}).</p>
      ) : (
        <p>
          Drafts are off. You write every reply yourself. To turn drafts on, put an Anthropic API key in a file named
          .env as ANTHROPIC_API_KEY and restart.
        </p>
      )}
    </section>
  );
}

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; missing?: string }>;
}) {
  const { saved, missing } = await searchParams;
  const profile = getProfile();
  const samples = listVoiceSamples();

  return (
    <div className="narrow">
      <header>
        <h1 className="page-title">Settings</h1>
        <p className="page-sub">Everything ACC knows about you. Change it any time.</p>
      </header>

      {saved ? (
        <p className="banner" role="status">
          Saved.
        </p>
      ) : null}
      {missing ? <p className="banner banner-warn">Your name and your X handle are both needed.</p> : null}

      <SaveCard title="You" action={saveIdentity}>
        <IdentityFields name={profile.name} handle={profile.handle} />
      </SaveCard>

      <SaveCard title="Your goal" help="What you want from X, and where to send people." action={saveGoal}>
        <GoalFields goalKind={profile.goalKind} goalLink={profile.goalLink} />
        <OfferField offer={profile.offer} />
      </SaveCard>

      <SaveCard title="Topics" help="ACC keeps your replies and posts on these." action={saveTopics}>
        <TopicsField topics={profile.topics} />
      </SaveCard>

      <SaveCard title="Time per day" help="This sets how much ACC asks of you each day." action={saveMinutes}>
        <MinutesChoices minutes={profile.minutes} />
      </SaveCard>

      <SaveCard title="Rules for drafts" help="Every draft follows these. Use your own words." action={saveVoiceNotes}>
        <div className="field">
          <label htmlFor="voiceNotes">Rules</label>
          <textarea
            id="voiceNotes"
            name="voiceNotes"
            className="textarea"
            defaultValue={profile.voiceNotes}
            placeholder="Short sentences. No hashtags."
          />
        </div>
      </SaveCard>

      <section className="card">
        <div>
          <h2 className="card-title">Voice samples</h2>
          <p className="hint">Your own posts and the replies you send. Drafts copy how these sound.</p>
        </div>
        <SampleList samples={samples} />
      </section>

      <SaveCard title="Add a sample" help="Paste one post you wrote." action={addSample} button="Add">
        <div className="field">
          <label htmlFor="sample">Your post</label>
          <textarea id="sample" name="sample" className="textarea" required />
        </div>
      </SaveCard>

      <AiCard />

      <section className="card">
        <div>
          <h2 className="card-title">Export my data</h2>
          <p className="hint">Download everything ACC has saved as one file.</p>
        </div>
        <div>
          <a href="/settings/export" className="btn">
            Export my data
          </a>
        </div>
      </section>

      <DiscoverySettingsCard />

      <BlockedCard blocks={listBlocked()} />

      <form action={deleteEverything} className="card">
        <div>
          <h2 className="card-title">Delete everything</h2>
          <p className="hint">Removes your profile, people, posts and samples. This cannot be undone.</p>
        </div>
        <DeleteConfirm />
      </form>
    </div>
  );
}
