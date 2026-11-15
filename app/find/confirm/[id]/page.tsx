import { notFound } from "next/navigation";
import { confirmScreenshotAction } from "@/app/cadence/actions";
import { Flash } from "@/components/flash";
import { getScreenshotDraft } from "@/lib/cadence-store";
import { getDb } from "@/lib/db";

export const metadata = { title: "Confirm screenshot" };

export default async function ConfirmScreenshotPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { id: raw } = await params;
  const query = await searchParams;
  const id = Number(raw);
  if (!Number.isInteger(id)) notFound();
  const draft = getScreenshotDraft(getDb(), id);
  if (!draft) notFound();

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Confirm the screenshot</h1>
          <p className="lede">Fields came from the local read. Change anything that is wrong. Empty stays empty.</p>
        </div>
      </header>
      <Flash error={query.error} />
      {draft.ocrText ? <pre className="card post-body">{draft.ocrText}</pre> : <p className="empty">The read came back empty.</p>}
      <form action={confirmScreenshotAction} className="card stack">
        <input type="hidden" name="draftId" value={draft.id} />
        <input type="hidden" name="screenshotPath" value={draft.filePath} />
        <label className="field"><span>Handle</span><input name="handle" defaultValue={draft.handle} required aria-label="Handle" /></label>
        <label className="field"><span>Name</span><input name="name" defaultValue={draft.name} aria-label="Name" /></label>
        <label className="field"><span>Text</span><textarea name="postText" rows={5} defaultValue={draft.postText} aria-label="Text" /></label>
        <label className="field"><span>x.com link</span><input name="postUrl" defaultValue={draft.postUrl} aria-label="Link" /></label>
        <label className="field"><span>What they do</span><textarea name="what" rows={2} aria-label="What they do" /></label>
        <label className="field"><span>Interests</span><textarea name="interests" rows={2} aria-label="Interests" /></label>
        <label className="field"><span>Current goals</span><textarea name="goals" rows={2} aria-label="Current goals" /></label>
        <label className="field"><span>Notes</span><textarea name="notes" rows={2} aria-label="Notes" /></label>
        <fieldset className="stack">
          <legend>Which way was this?</legend>
          <label className="pick"><input type="radio" name="direction" value="them" defaultChecked /> <span>They engaged with my reply</span></label>
          <label className="pick"><input type="radio" name="direction" value="vb" /> <span>I engaged with their reply/comment</span></label>
        </fieldset>
        <button className="btn primary" type="submit">Save exchange</button>
      </form>
    </>
  );
}
