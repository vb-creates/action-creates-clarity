import Link from "next/link";
import { JournalBox } from "@/components/journal-box";
import { PostCard } from "@/components/post-card";
import { aiStatus } from "@/lib/ai";
import { localDay, shortDay } from "@/lib/dates";
import { profileUrl } from "@/lib/links";
import { getProfile, listJournal, listMyPosts } from "@/lib/store";
import type { JournalEntry, MyPost } from "@/lib/types";
import { newBlankDraft } from "./actions";
import "./write.css";

export const dynamic = "force-dynamic";

const RECENT = 5;

function DraftSource({ aiOn }: { aiOn: boolean }) {
  if (aiOn) {
    return <p className="hint">Drafts are written by AI in your voice. Edit them until they sound like you.</p>;
  }
  return (
    <p className="hint">
      AI is off, so each draft starts as your own words. You can turn it on in <Link href="/settings">Settings</Link>.
    </p>
  );
}

/** The post itself when its link was saved, else the user's profile, where it will be near the top. */
function PostLink({ post, handle }: { post: MyPost; handle: string }) {
  if (post.postedUrl) {
    return (
      <a href={post.postedUrl} target="_blank" rel="noopener noreferrer">
        View on X
      </a>
    );
  }
  if (!handle) return null;
  return (
    <a href={profileUrl(handle)} target="_blank" rel="noopener noreferrer">
      Your profile on X
    </a>
  );
}

function PostedCard({ posts, handle }: { posts: MyPost[]; handle: string }) {
  return (
    <section className="card card-flush">
      <div className="card-head">
        <h2 className="card-title">Recently posted</h2>
      </div>
      {posts.length === 0 ? (
        <p className="muted small wr-list-empty">Nothing posted yet. Posts you mark as posted show up here.</p>
      ) : (
        <ul className="wr-list">
          {posts.map((post) => (
            <li key={post.id}>
              <p className="wr-text clamp-3">{post.text}</p>
              <p className="tiny muted row">
                <span>{post.postedAt ? `Posted ${shortDay(localDay(post.postedAt))}` : "Posted"}</span>
                <PostLink post={post} handle={handle} />
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function NotesCard({ entries }: { entries: JournalEntry[] }) {
  return (
    <section className="card card-flush">
      <div className="card-head">
        <h2 className="card-title">Recent notes</h2>
      </div>
      {entries.length === 0 ? (
        <p className="muted small wr-list-empty">No notes yet. What you save on the left shows up here.</p>
      ) : (
        <ul className="wr-list">
          {entries.map((entry) => (
            <li key={entry.id}>
              <p className="wr-text clamp-3">{entry.text}</p>
              <p className="tiny muted">{shortDay(localDay(entry.createdAt))}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function WritePage() {
  const drafts = listMyPosts("draft");
  const posted = listMyPosts("posted").slice(0, RECENT);
  const journal = listJournal(RECENT);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1 className="page-title">Write</h1>
          <p className="page-sub">Note what happened today and turn it into a post. ACC never posts. You press Post.</p>
        </div>
      </header>

      <div className="grid-2">
        <div className="stack-lg">
          <section className="stack-sm">
            <JournalBox />
            <DraftSource aiOn={aiStatus().on} />
          </section>

          <section className="stack-sm">
            <div className="row-between">
              <h2 className="section-title">
                Drafts <span className="count">{drafts.length}</span>
              </h2>
              <form action={newBlankDraft}>
                <button type="submit" className="btn btn-sm">
                  New blank draft
                </button>
              </form>
            </div>
            {drafts.length === 0 ? (
              <p className="empty">No drafts yet. Save a note above, or start a blank draft.</p>
            ) : (
              drafts.map((post) => <PostCard key={post.id} post={post} />)
            )}
          </section>
        </div>

        <div className="stack-lg">
          <PostedCard posts={posted} handle={getProfile().handle} />
          <NotesCard entries={journal} />
        </div>
      </div>
    </div>
  );
}
