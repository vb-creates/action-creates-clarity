import { ReadOnlyReplyLog } from "@/components/people-workspace/workspace";
import { readWorkspace } from "@/lib/people-workspace/store";
import Link from "next/link";
import { addReplyLogAction, updateReplyLogAction } from "@/app/people/log/actions";
import { Flash } from "@/components/flash";
import { getDb } from "@/lib/db";
import { listReplyLogs, REPLY_LOG_STATUSES, replyLogStatusLabel, type ReplyLogEntry } from "@/lib/reply-log";
import { localISODate } from "@/lib/text";

export const metadata = { title: "Reply log" };

export default async function ReplyLogPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; saved?: string }>;
}) {
  const params = await searchParams;
  if(process.env.ACC_UNIFIED_SHELL==="1")return readWorkspace(db=>ReadOnlyReplyLog({db}));
  const entries = listReplyLogs(getDb());
  const saved = params.saved === "added" ? "Saved in the reply log." : params.saved === "edited" ? "Entry updated." : undefined;

  return (
    <>
      <header className="posts-head">
        <div>
          <p className="kicker">People</p>
          <h1>Reply log</h1>
          <p className="lede">Posts you chose to reply to. You write the reply here, then post it on X yourself.</p>
        </div>
        <Link className="btn" href="/people">People</Link>
      </header>
      <Flash error={params.error} ok={saved} />
      <form action={addReplyLogAction} className="card stack log-form">
        <h2>Add an entry</h2>
        <label className="field">
          <span>Post URL</span>
          <input name="postUrl" type="url" required placeholder="https://x.com/name/status/123" aria-label="Post URL" />
        </label>
        <label className="field">
          <span>Author handle</span>
          <input name="authorHandle" required placeholder="@name" aria-label="Author handle" />
        </label>
        <label className="field">
          <span>Post text</span>
          <textarea name="postText" rows={5} required placeholder="Paste the post." aria-label="Post text" />
        </label>
        <label className="field">
          <span>Why it fits</span>
          <textarea name="whyItFits" rows={2} placeholder="Optional" aria-label="Why it fits" />
        </label>
        <label className="field">
          <span>Your reply</span>
          <textarea name="replyText" rows={4} placeholder="Optional. ACC does not send this." aria-label="Your reply" />
        </label>
        <div className="log-dates">
          <label className="field">
            <span>Status</span>
            <select name="status" defaultValue="drafted" aria-label="Status">
              {REPLY_LOG_STATUSES.map((status) => (
                <option key={status} value={status}>{replyLogStatusLabel(status)}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Date</span>
            <input name="entryDate" type="date" required defaultValue={localISODate()} aria-label="Date" />
          </label>
          <label className="field">
            <span>Follow-up date</span>
            <input name="followUpDate" type="date" aria-label="Follow-up date" />
          </label>
        </div>
        <button className="btn primary" type="submit">Save entry</button>
      </form>
      {entries.length === 0 ? <p className="empty">Nothing in the log yet.</p> : null}
      <div className="log-list">
        {entries.map((entry) => <LogCard key={entry.id} entry={entry} />)}
      </div>
    </>
  );
}

function LogCard({ entry }: { entry: ReplyLogEntry }) {
  return (
    <article className="log-card">
      <div className="post-top">
        <strong className="handle">@{entry.authorHandle}</strong>
        <span className={`chip status-${entry.status}`}>{replyLogStatusLabel(entry.status)}</span>
      </div>
      <p className="post-body">{entry.postText}</p>
      <p className="log-note"><span>Why it fits.</span> {entry.whyItFits || "—"}</p>
      <p className="log-note"><span>Reply.</span> {entry.replyText || "—"}</p>
      <p className="log-dates-line">
        <span>Date {entry.entryDate}</span>
        <span>Follow-up {entry.followUpDate || "—"}</span>
      </p>
      <a className="btn" href={entry.postUrl} target="_blank" rel="noreferrer">Open on X</a>
      <form action={updateReplyLogAction} className="log-edit">
        <input type="hidden" name="id" value={entry.id} />
        <label className="field">
          <span>Reply</span>
          <textarea name="replyText" rows={3} defaultValue={entry.replyText} aria-label={`Reply for @${entry.authorHandle}`} />
        </label>
        <label className="field">
          <span>Status</span>
          <select name="status" defaultValue={entry.status} aria-label={`Status for @${entry.authorHandle}`}>
            {REPLY_LOG_STATUSES.map((status) => (
              <option key={status} value={status}>{replyLogStatusLabel(status)}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Follow-up date</span>
          <input name="followUpDate" type="date" defaultValue={entry.followUpDate} aria-label={`Follow-up for @${entry.authorHandle}`} />
        </label>
        <button className="btn" type="submit">Save changes</button>
      </form>
    </article>
  );
}
