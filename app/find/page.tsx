import Link from "next/link";
import { candidateAction, importCandidatesAction, pastePostAction, uploadScreenshotAction } from "@/app/cadence/actions";
import { AngleFields } from "@/components/angle-fields";
import { CopyButton } from "@/components/copy-button";
import { Flash } from "@/components/flash";
import { listCandidates } from "@/lib/cadence-store";
import { getDb } from "@/lib/db";

export const metadata = { title: "Find" };

export default async function FindPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const candidates = listCandidates(getDb());
  const saved = params.saved === "import"
    ? "Candidates imported."
    : params.saved === "paste"
      ? "Post added. Empty fields were left empty."
      : params.saved === "replied"
        ? "Reply logged. ACC did not post it."
        : undefined;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Find</h1>
          <p className="lede">Candidates to reply to in public. Pick moves someone into People as Active, stage Public. Skip leaves them out.</p>
        </div>
      </header>
      <Flash error={params.error} ok={saved} />
      <div className="pair">
        <form action={importCandidatesAction} className="card stack">
          <h2>Import JSON</h2>
          <input name="file" type="file" accept="application/json,.json" aria-label="Candidates JSON file" />
          <textarea name="json" rows={4} placeholder='{"candidates":[{"handle":"","name":"","post_url":"","post_text":"","why":""}]}' aria-label="Candidates JSON" />
          <button className="btn" type="submit">Import</button>
        </form>
        <form action={pastePostAction} className="card stack">
          <h2>Paste a post link</h2>
          <input name="postUrl" type="url" required placeholder="https://x.com/name/status/123" aria-label="Post link" />
          <button className="btn" type="submit">Fetch text</button>
          <p className="hint">Uses the public oEmbed page, then the public syndication JSON if that is empty. No X login.</p>
        </form>
      </div>
      <form action={uploadScreenshotAction} className="card stack">
        <h2>They engaged</h2>
        <p className="hint">Drop a screenshot. ACC reads it on this machine, then you confirm every field.</p>
        <input name="screenshot" type="file" accept="image/png,image/jpeg,image/webp" required aria-label="Screenshot" />
        <button className="btn primary" type="submit">Read screenshot</button>
      </form>
      {candidates.length === 0 ? <p className="empty">No one waiting.</p> : null}
      <div className="log-list">
        {candidates.map((candidate) => {
          const profile = candidate.handle ? `https://x.com/${candidate.handle}` : "";
          const reply = [candidate.agree, candidate.nuance, candidate.perspective, candidate.resource].filter(Boolean).join("\n\n");
          return (
            <article key={candidate.id} className="log-card">
              <div className="post-top">
                <strong>{candidate.name || "Name not set"} {candidate.handle ? <span className="handle">@{candidate.handle}</span> : null}</strong>
              </div>
              {candidate.postedAt ? <p className="hint">{candidate.postedAt}</p> : null}
              <p className="post-body">{candidate.postText || "—"}</p>
              <p className="log-note"><span>Why it fits.</span> {candidate.why || "—"}</p>
              <div className="actions">
                {candidate.postUrl ? <a className="btn" href={candidate.postUrl} target="_blank" rel="noreferrer">Open on X</a> : null}
                {profile ? <a className="btn" href={profile} target="_blank" rel="noreferrer">Open profile</a> : null}
                {reply ? <CopyButton text={reply} /> : null}
              </div>
              <form action={candidateAction} className="stack">
                <input type="hidden" name="id" value={candidate.id} />
                <AngleFields values={{ agree: candidate.agree, nuance: candidate.nuance, perspective: candidate.perspective, resource: candidate.resource }} />
                <label className="field">
                  <span>Reply link, optional</span>
                  <input name="replyUrl" type="url" placeholder="https://x.com/you/status/123" aria-label="Reply link" />
                </label>
                <div className="actions">
                  <button className="btn" type="submit" name="intent" value="angles">Save replies</button>
                  <button className="btn" type="submit" name="intent" value="replied">I replied</button>
                  <button className="btn primary" type="submit" name="intent" value="pick">Pick</button>
                  <button className="btn" type="submit" name="intent" value="skip">Skip</button>
                </div>
              </form>
            </article>
          );
        })}
      </div>
      <p className="hint"><Link href="/people">People</Link></p>
    </>
  );
}
