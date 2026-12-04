import { saveProfileAction } from "@/app/actions";
import { Field } from "@/components/field";
import { Flash } from "@/components/flash";
import { getDb, getProfile } from "@/lib/db";
import { formatWhen } from "@/lib/text";

export const metadata = { title: "Setup" };

export default async function SetupPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const profile = getProfile(getDb());

  return (
    <>
      <header className="page-head">
        <h1>Setup</h1>
        <p className="lede">
          Who you help, the words your buyers use, and how you sound. This stays in the local database.
        </p>
      </header>
      <Flash error={params.error} ok={params.saved ? "Profile saved." : undefined} />
      <form action={saveProfileAction} className="card stack">
        <Field
          label="Who you help"
          name="whoHelp"
          rows={3}
          defaultValue={profile.whoHelp}
          hint="A specific person, not a market category."
        />
        <Field
          label="Problem you solve"
          name="problem"
          rows={3}
          defaultValue={profile.problem}
          hint="The painful thing they already say out loud."
        />
        <Field
          label="Niche keywords"
          name="keywords"
          rows={4}
          defaultValue={profile.keywords.join("\n")}
          hint="One keyword or phrase per line. These build the X search."
        />
        <Field
          label="Voice and writing principles"
          name="voice"
          rows={4}
          defaultValue={profile.voice}
          hint="What you will sound like, and what you refuse to sound like."
        />
        <Field
          label="Example posts"
          name="examples"
          rows={6}
          defaultValue={profile.examples}
          hint="Paste a few posts that already sound like you."
        />
        <div className="actions">
          <button className="btn primary" type="submit">Save profile</button>
          {profile.updatedAt ? <span className="hint">Saved {formatWhen(profile.updatedAt)}</span> : null}
        </div>
      </form>
    </>
  );
}
