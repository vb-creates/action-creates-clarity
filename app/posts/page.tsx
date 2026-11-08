import { draftSlotsAction, postSlotAction, publishSlotAction, pullCalendarAction } from "@/app/work-actions";
import { CopyButton } from "@/components/copy-button";
import { Flash } from "@/components/flash";
import { getDb } from "@/lib/db";
import { aiConfigured } from "@/lib/env";
import { ensureSlots, performanceHints } from "@/lib/posts";
import { notionToken } from "@/lib/xguard";

export const metadata = { title: "Posts" };

const savedCopy: Record<string, string> = {
  drafts: "Drafts are ready. Post opens X with the text filled in. You click Post there.",
  edit: "Edit saved on this computer.",
  published: "Marked published, with the results you entered. ACC did not post it.",
  calendar: "Calendar rows for today are linked. Drafts stay local until you sync.",
};

export default async function PostsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  const db = getDb();
  const slots = ensureSlots(db);
  const ai = aiConfigured();
  const notion = Boolean(notionToken());

  return (
    <>
      <header className="page-head">
        <h1>Posts</h1>
        <p className="lede">Five slots, in IST. Shaped by today's check-in. You publish each one yourself.</p>
      </header>
      <Flash error={params.error} ok={params.saved ? savedCopy[params.saved] : undefined} />
      <p className="hint">{performanceHints(db)}</p>
      <div className="actions">
        <form action={draftSlotsAction}>
          <button className="btn primary" type="submit">{ai ? "Draft the five" : "Fill from today's check-in"}</button>
        </form>
        {notion ? (
          <form action={pullCalendarAction}>
            <button className="btn" type="submit">Read today's calendar</button>
          </form>
        ) : <p className="hint">No Notion token. These slots stay on this computer.</p>}
      </div>
      <div className="feed">
        {slots.map((slot) => {
          const fieldId = `slot-${slot.id}`;
          return (
            <article key={slot.id} id={`slot-${slot.slot.replace(":", "")}`} className="card stack">
              <div className="who">
                <strong>{slot.label}</strong>
                <span className="badge">{slot.status}</span>
              </div>
              {slot.idea ? <p className="why">{slot.idea}</p> : null}
              <form action={postSlotAction} className="stack">
                <input type="hidden" name="id" value={slot.id} />
                <input type="hidden" name="draft" value={slot.draft} />
                <label className="field">
                  <span>Post</span>
                  <textarea id={fieldId} name="final" rows={7} defaultValue={slot.finalText || slot.draft} required />
                </label>
                <div className="actions">
                  <CopyButton targetId={fieldId} />
                  <button className="btn" type="submit" name="intent" value="save">Save edit</button>
                  <button className="btn primary" type="submit" name="intent" value="open">Post</button>
                </div>
              </form>
              <form action={publishSlotAction} className="stack">
                <input type="hidden" name="id" value={slot.id} />
                <div className="actions">
                  <input className="grow" name="url" type="url" placeholder="https://x.com/you/status/…" aria-label="Published URL" defaultValue={slot.publishedUrl} />
                  <button className="btn" type="submit">Mark published</button>
                </div>
                <div className="pair">
                  <input name="impressions" inputMode="numeric" placeholder="Impressions" defaultValue={slot.impressions ?? ""} aria-label="Impressions" />
                  <input name="likes" inputMode="numeric" placeholder="Likes" defaultValue={slot.likes ?? ""} aria-label="Likes" />
                  <input name="replies" inputMode="numeric" placeholder="Replies" defaultValue={slot.replies ?? ""} aria-label="Replies" />
                  <input name="reposts" inputMode="numeric" placeholder="Reposts" defaultValue={slot.reposts ?? ""} aria-label="Reposts" />
                </div>
              </form>
            </article>
          );
        })}
      </div>
    </>
  );
}
