import Link from "next/link";
import {
  compassAction,
  discardDraftAction,
  draftAction,
  ideaAction,
  outlineAction,
  outliersAction,
  trendingAction,
  patternAction,
  removePostAction,
  shareAction,
  syncPostsAction,
  weeklyAction,
} from "@/app/content/actions";
import { JournalPad } from "@/components/journal-pad";
import { XStudyCard } from "@/components/x-post-card";
import {
  compassOf,
  draftOf,
  ingestContentFeeds,
  listIdeas,
  listJournal,
  listOutliers,
  trendingBoard,
  outlineOf,
  placeTheme,
  publishedThisWeek,
  readWeeklyTheme,
  savedPosts,
  shareOf,
  usualReach,
  weeklyOf,
} from "@/lib/content";
import { getDb } from "@/lib/db";
import { pullAccFeed } from "@/lib/feed-issues";
import { istDate } from "@/lib/ist";
import { getSetting } from "@/lib/sql";
import { postIntent } from "@/lib/xguard";

export const metadata = { title: "Content" };
export const dynamic = "force-dynamic";

const TABS = [
  ["home", "Home"],
  ["journal", "1 Journal"],
  ["study", "2 Study"],
  ["write", "3 Write"],
  ["share", "4 Share"],
  ["measure", "5 Measure"],
  ["weekly", "6 Weekly"],
  ["repurpose", "Repurpose"],
] as const;

const CHECKS = [
  "Does this say something I actually believe or have experienced?",
  "Would the intended reader understand the problem without knowing me?",
  "Is there at least one specific thought, example, distinction or action?",
  "Is the hook honest, not just an engagement trick?",
  "Does this sound like me, not an AI creator template?",
  "Is the reader invitation relevant, and optional?",
];

const SHARE_CHECKS = [
  "My X bio tells a relevant stranger what I write about.",
  "My pinned post helps that person decide whether to explore more.",
  "My newsletter signup page gives one reason to join.",
  "I have published the post intentionally and saved its original X URL.",
  "I have identified 1–3 relevant discussions where my contribution is useful.",
  "I have not auto-replied, mass-DMed, or manufactured engagement.",
  "I created a tagged link when attribution is possible.",
];

const OUTLINE_LABELS: Record<string, string[]> = {
  x: ["hook", "what happened", "the lesson", "optional invitation"],
  thread: ["hook", "what happened", "why it mattered", "what changed", "the lesson", "optional invitation"],
  newsletter: ["the section this belongs in", "the one story", "the line for the issue"],
  video: ["open", "the story", "the line to say", "close"],
};

export default async function ContentPage({ searchParams }: { searchParams: Promise<{ tab?: string; entry?: string }> }) {
  const params = await searchParams;
  const tab = TABS.some(([key]) => key === params.tab) ? params.tab || "home" : "home";
  const db = getDb();
  await pullAccFeed({ env: process.env, fetchImpl: fetch });
  ingestContentFeeds(db);
  const today = istDate();
  const theme = placeTheme(readWeeklyTheme(), today);
  const posts = savedPosts(db);
  const draft = draftOf(db);
  const compass = compassOf(db);
  const journal = listJournal(db);
  const entry = journal.find((item) => item.id === Number(params.entry || 0)) || journal[0];
  return (
    <div className="content-page">
      <header className="page-head">
        <div>
          <h1>{heading(tab)}</h1>
          <p className="lede">{lede(tab)}</p>
        </div>
        <p className="hint">{tab === "measure" ? "not built yet" : "Auto-save is on"}</p>
      </header>
      <nav className="tab-row" aria-label="Content">
        {TABS.map(([key, label]) => (
          <Link key={key} className="tab-pill" href={key === "home" ? "/content" : `/content?tab=${key}`} aria-current={key === tab ? "page" : undefined}>{label}</Link>
        ))}
      </nav>
      {tab === "home" || tab === "journal" || tab === "write" ? <ThemeBanner theme={theme.home} missing={theme.missing} /> : null}
      {tab === "home" ? <Home posts={posts} draft={draft} compass={compass} journalCount={journal.length} ideas={listIdeas(db).length} /> : null}
      {tab === "journal" ? <Journal entry={entry} past={journal} ideas={listIdeas(db)} /> : null}
      {tab === "study" ? <Study posts={posts} outliers={listOutliers(db)} trending={trendingBoard(db)} usual={usualReach(db)} last={getSetting(db, "outliers_requested_at")} /> : null}
      {tab === "write" ? <Write draft={draft} /> : null}
      {tab === "share" ? <Share draft={draft} share={shareOf(db)} /> : null}
      {tab === "measure" ? <Measure /> : null}
      {tab === "weekly" ? <Weekly week={weeklyOf(db, today)} published={publishedThisWeek(db, today)} next={theme.next} best={posts[0]} /> : null}
      {tab === "repurpose" ? <Repurpose post={posts[0]} /> : null}
      <p className="content-foot">ACC never posts, replies, DMs, likes or follows. You write every word and share by hand. Post as often as you like.</p>
    </div>
  );
}

function heading(tab: string): string {
  if (tab === "journal") return "Journal";
  if (tab === "study") return "Study";
  if (tab === "write") return "Write";
  if (tab === "share") return "Share";
  if (tab === "measure") return "Measure";
  if (tab === "weekly") return "Weekly learning";
  if (tab === "repurpose") return "Repurpose";
  return "Content";
}

function lede(tab: string): string {
  if (tab === "home") return "Your ideas, written by you, shared by hand.";
  if (tab === "journal") return "Dump anything on your mind. Pull the ideas out later.";
  if (tab === "study") return "Your saved posts, and what made the best ones work.";
  if (tab === "write") return "The pattern from your best post, your idea, your words.";
  if (tab === "share") return "Post it yourself, then join a few real conversations.";
  if (tab === "measure") return "Attention is not conversion.";
  if (tab === "weekly") return "Decide the next test.";
  return "Turn a winning post into something new. Structure only.";
}

function ThemeBanner({ theme, missing }: { theme: string; missing: string }) {
  return (
    <section className="theme-banner">
      <p className="kicker">This week's newsletter theme · from Brand Strategist</p>
      <strong>{theme || missing}</strong>
      <p>set Saturdays by Brand Strategist, after the issue goes out. Theme week Mon to Sun.</p>
    </section>
  );
}

function Home({ posts, draft, compass, journalCount, ideas }: { posts: ReturnType<typeof savedPosts>; draft: ReturnType<typeof draftOf>; compass: ReturnType<typeof compassOf>; journalCount: number; ideas: number }) {
  const next = draft.draft ? "Finish your draft" : ideas ? "Open an idea" : "Write in your journal";
  return (
    <>
      <div className="step-grid">
        {[
          ["Step 1", "Journal & ideas", `${journalCount} journal entries · ${ideas} ideas`],
          ["Step 2", "Study patterns", `${posts.length} saved posts`],
          ["Step 3", "Write in your words", draft.draft ? "1 draft open" : "No draft yet"],
          ["Step 4", "Share by hand", "nothing to share yet"],
          ["Step 5", "Measure", "comes in the measurement step"],
          ["Step 6", "Weekly learning", "next review when you set one"],
        ].map(([step, title, detail]) => (
          <article key={step} className={step === "Step 3" && draft.draft ? "card step on" : "card step"}>
            <p className="kicker">{step}</p>
            <h2>{title}</h2>
            <p className="hint">{detail}</p>
          </article>
        ))}
      </div>
      <div className="split">
        <section className="card stack">
          <p className="kicker">Your next action</p>
          <h2>{next}</h2>
          <p>{draft.thought || "Start from the journal, then write one post in your own words."}</p>
          <div className="tool-row">
            <Link className="btn primary" href="/content?tab=write">Open Write</Link>
            <Link className="btn" href="/content?tab=journal">Open Journal</Link>
          </div>
        </section>
        <form action={compassAction} className="card stack">
          <p className="kicker">Content Compass</p>
          <h2>Set once, edit any time</h2>
          <label className="field">I want to reach<input name="reach" defaultValue={compass.reach} /></label>
          <label className="field">They keep struggling with<input name="struggle" defaultValue={compass.struggle} /></label>
          <label className="field">I can bring<input name="bring" defaultValue={compass.bring} /></label>
          <label className="field">My newsletter helps them<input name="newsletter" defaultValue={compass.newsletter} /></label>
          <label className="field">What makes my writing mine<input name="mine" defaultValue={compass.mine} /></label>
          <label className="field">Proof I'm willing to show<input name="proof" defaultValue={compass.proof} /></label>
          <label className="field">Newsletter page<input name="page" defaultValue={compass.page} /></label>
          <label className="field">X profile<input name="profile" defaultValue={compass.profile} /></label>
          <button className="btn" type="submit">Edit compass</button>
        </form>
      </div>
      <section className="card">
        <p className="kicker">Saving your posts</p>
        <p>On: saved automatically on your first ACC open each day, or tap Sync now in Study. No history import. Remove any saved post in Study.</p>
      </section>
    </>
  );
}

function Journal({ entry, past, ideas }: { entry?: ReturnType<typeof listJournal>[number]; past: ReturnType<typeof listJournal>; ideas: ReturnType<typeof listIdeas> }) {
  return (
    <div className="split">
      <section className="card stack">
        <p className="kicker">Today's entry · no length limit</p>
        <h2>What's on your mind?</h2>
        <JournalPad id={entry?.id || 0} body={entry?.body || ""} />
        <form action={ideaAction} className="tool-row">
          <input name="text" aria-label="Add an idea yourself" placeholder="Add an idea yourself" />
          <button className="btn" type="submit">Add · you</button>
        </form>
      </section>
      <aside className="stack">
        <section className="card">
          <h2>Past entries</h2>
          {past.map((item) => (
            <p key={item.id}><Link href={`/content?tab=journal&entry=${item.id}`}>{item.day}</Link> · {item.body.slice(0, 90)}</p>
          ))}
          {!past.length ? <p className="hint">All entries are kept. Write as much as you want.</p> : null}
        </section>
      </aside>
      <section className="card wide">
        <h2>Idea Bank</h2>
        <p className="hint">Filled from your journal · you finish each row. Tags are from journal or you.</p>
        <table className="sheet">
          <thead><tr><th>Idea</th><th>Source</th><th>Reader problem</th><th>What I know</th><th>Pattern</th><th>Next</th></tr></thead>
          <tbody>
            {ideas.map((idea) => (
              <tr key={idea.id}>
                <td>{idea.text} <span className="tag">{idea.source === "journal" ? "from journal" : "you"}</span></td>
                <td>{idea.sourceNote || "you"}</td>
                <td>{idea.readerProblem || "not filled yet"}</td>
                <td>{idea.know || "not filled yet"}</td>
                <td>{idea.pattern || "not filled yet"}</td>
                <td>{idea.nextAction || "draft"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

function Study({ posts, outliers, trending, usual, last }: { posts: ReturnType<typeof savedPosts>; outliers: ReturnType<typeof listOutliers>; trending: ReturnType<typeof trendingBoard>; usual: number | null; last: string }) {
  return (
    <div className="split">
      <div className="stack">
        <form action={syncPostsAction} className="tool-row">
          <p>Your published posts appear here automatically.</p>
          <button className="btn" type="submit">Sync now</button>
        </form>
        <p className="kicker">Your saved posts ({posts.length}) · sorted by best</p>
        {posts.map((post) => (
          <XStudyCard
            key={post.id}
            name="Vaibhav"
            handle="VaibhavCreates"
            text={post.text}
            media={post.images}
            avatarUrl={post.avatar}
            posted={post.createdAt.slice(0, 10)}
            views={post.views}
            replies={post.replies}
            reposts={post.reposts}
            likes={post.likes}
            bookmarks={post.bookmarks}
            badge={post.views != null && post.usual ? `${(post.views / post.usual).toFixed(1)}× your usual` : ""}
            pattern={post.pattern}
            href={`https://x.com/VaibhavCreates/status/${post.id}`}
            example={post.example}
            measured={usual == null ? "" : `Usual reach is the median of your recent standalone posts: ${usual.toLocaleString("en-US")} views. This post is not part of that baseline.`}
          >
            <div className="tool-row">
              <form action={patternAction}><input type="hidden" name="postId" value={post.id} /><button className="btn" type="submit">Use this pattern</button></form>
              <Link className="btn" href={`/content?tab=repurpose&post=${post.id}`}>Repurpose</Link>
              <form action={removePostAction}><input type="hidden" name="postId" value={post.id} /><button className="text-link" type="submit">Remove</button></form>
            </div>
          </XStudyCard>
        ))}
        <Trending trending={trending} />
        <h2>Outlier library</h2>
        <p className="hint">8 creator posts. The 3 @beehiiv rows are not here.</p>
        {outliers.map((row) => (
          <XStudyCard
            key={row.link}
            name={row.name}
            handle={row.handle}
            text={row.excerpt}
            media={row.images}
            avatarUrl={row.avatar}
            posted={row.posted}
            views={row.views}
            replies={row.replies}
            reposts={row.reposts}
            likes={row.likes}
            bookmarks={row.bookmarks}
            badge={`${row.ratio.toFixed(2)}× their usual`}
            pattern={row.pattern}
            quoteHandle={row.quoteHandle}
            href={row.link}
            measured={`${row.images.filter((item) => item.type === "photo").length > 1 ? "Carousel post. " : ""}${row.usualNote} Measured as of ${row.measuredAsOf}.`}
          />
        ))}
      </div>
      <aside className="stack">
        <form action={outliersAction} className="card stack">
          <p className="kicker">Outlier posts from other creators</p>
          <h2>Find posts that beat their own usual reach</h2>
          <p className="hint">Runs once, only when you tap. Nothing runs in the background.</p>
          <button className="btn primary" type="submit">Find outlier posts</button>
          <p className="hint">Last run: {last || "never"}</p>
        </form>
        <section className="card">
          <h2>How best is picked</h2>
          <p>Half reach versus your usual ({usual == null ? "baseline not read yet" : `${usual} views`}), half replies. Signups join as an equal third once measured. A blank is not a zero.</p>
        </section>
      </aside>
    </div>
  );
}

function Trending({ trending }: { trending: ReturnType<typeof trendingBoard> }) {
  return (
    <section className="stack">
      <h2>Trending topics</h2>
      {trending.example ? <p className="tag">Example data</p> : null}
      {!trending.topics.length && trending.status !== "empty" ? <p>No trending topics yet. Tap to find</p> : null}
      {trending.status === "empty" && !trending.topics.length ? <p>Nothing was found.</p> : null}
      <form action={trendingAction}>
        <button className="btn" type="submit">Find trending</button>
      </form>
      <p className="hint">Runs only when you tap. Nothing runs in the background.</p>
      {trending.topics.map((topic) => (
        <div key={topic.label} className="stack">
          <h3>{String(topic.label)}</h3>
          {topic.posts.map((post) => (
            <div key={String(post.id)}>
              <XStudyCard
                name={String(post.name)}
                handle={String(post.handle)}
                avatarUrl={String(post.avatar || "")}
                text={String(post.text)}
                media={(post.images as ReturnType<typeof listOutliers>[number]["images"]) || []}
                posted={String(post.posted)}
                views={post.views as number | null}
                replies={post.replies as number | null}
                reposts={post.reposts as number | null}
                likes={post.likes as number | null}
                bookmarks={post.bookmarks as number | null}
                badge=""
                pattern=""
                href={String(post.link)}
                example={Boolean(post.example)}
              />
              <p className="hint">{String(post.why)}</p>
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}

function Write({ draft }: { draft: ReturnType<typeof draftOf> }) {
  return (
    <form action={draftAction} className="split">
      <section className="card stack">
        <label className="field">Reader this post is for <span className="tag">you</span><textarea name="reader" defaultValue={draft.reader} rows={2} /></label>
        <label className="field">Pattern I chose <span className="tag">filled from saved post</span><input name="pattern" defaultValue={draft.pattern} /></label>
        <label className="field">My raw thought <span className="tag">filled from saved post</span><textarea name="thought" defaultValue={draft.thought} rows={3} /></label>
        <label className="field">Source / evidence <span className="tag">filled from saved post</span><input name="source" defaultValue={draft.source} /></label>
        <label className="field">Possible opening <span className="tag">you</span><textarea name="opening" defaultValue={draft.opening} rows={2} /></label>
        <label className="field">My draft in my words <span className="tag">you</span><textarea name="draft" aria-label="My draft in my words" defaultValue={draft.draft} rows={8} /></label>
        <p className="hint">{draft.draft.length} characters · no quota</p>
        <label className="field">A stranger reading this will learn or be able to try <span className="tag">you</span><input name="learn" defaultValue={draft.learn} /></label>
        <fieldset>
          <legend>Newsletter CTA?</legend>
          {[["none", "None"], ["soft", "Soft relevant invitation"], ["link", "Link to a resource that actually exists"]].map(([value, label]) => (
            <label key={value} className="pick"><input type="radio" name="cta" value={value} defaultChecked={draft.cta === value} /> {label}</label>
          ))}
        </fieldset>
        <div className="tool-row">
          <button className="btn primary" type="submit" name="next" value="share">Save and go to Share</button>
          <button className="btn" type="submit" name="next" value="write">Save draft</button>
        </div>
      </section>
      <aside className="stack">
        <section className="card">
          <h2>The pattern, from your best post</h2>
          <p>{draft.pattern || "Use a pattern from Study and this fills in."}</p>
          <p className="hint">{draft.patternFrom}</p>
        </section>
        <section className="card">
          <h2>Content quality check</h2>
          {CHECKS.map((label, index) => (
            <label key={label} className="pick"><input type="checkbox" name={`check${index}`} defaultChecked={draft.checks[index]} /> {label}</label>
          ))}
          <p className="hint">You write every word. ACC shows the structure, not a draft.</p>
        </section>
        <button className="text-link" formAction={discardDraftAction} type="submit">Discard draft</button>
      </aside>
    </form>
  );
}

function Share({ draft, share }: { draft: ReturnType<typeof draftOf>; share: ReturnType<typeof shareOf> }) {
  const href = postIntent(draft.draft || "");
  return (
    <div className="split">
      <section className="card stack">
        <p className="kicker">Your post</p>
        <p>{draft.draft || "Write the post first."}</p>
        <p className="hint">Post it on X, then come back.</p>
        {draft.draft ? <a className="btn primary" href={href} target="_blank" rel="noopener noreferrer">Open on X</a> : <button className="btn" type="button" disabled>Open on X</button>}
        <form action={shareAction} className="stack">
          <label className="field">Original X post URL <span className="tag">you</span><input name="url" defaultValue={share.url} placeholder="https://x.com/…" /></label>
          <fieldset>
            <legend>Where the link appears</legend>
            {["X bio", "Pinned post", "Actual post", "Other"].map((place) => (
              <label key={place} className="pick"><input type="radio" name="where" value={place} defaultChecked={share.whereLink === place} /> {place}</label>
            ))}
          </fieldset>
          <label className="pick"><input type="checkbox" name="posted" defaultChecked={share.posted} /> I posted it</label>
          <p className="hint">ACC saves it with its stats on the next sync from X.</p>
          {SHARE_CHECKS.map((label, index) => (
            <label key={label} className="pick"><input type="checkbox" name={`check${index}`} defaultChecked={share.checks[index]} /> {label}</label>
          ))}
          <button className="btn" type="submit">Save share notes</button>
        </form>
      </section>
      <aside className="card">
        <h2>Distribution checklist</h2>
        <p className="hint">ACC does not post, reply, DM, like or follow. Sharing is always by hand.</p>
      </aside>
    </div>
  );
}

function Measure() {
  return (
    <section className="card measure-hold">
      <p className="kicker">Placeholder</p>
      <h2>Click and subscriber tracking comes in the measurement step.</h2>
      <p>Nothing is measured yet, so nothing is shown. No charts, no signup numbers, no guesses.</p>
      <p className="hint">Do not treat a blank as zero. If Beehiiv attribution is missing, it says unknown.</p>
    </section>
  );
}

function Weekly({ week, published, next, best }: { week: ReturnType<typeof weeklyOf>; published: ReturnType<typeof savedPosts>; next: string; best?: ReturnType<typeof savedPosts>[number] }) {
  return (
    <div className="split">
      <form action={weeklyAction} className="card stack">
        <p className="kicker">Week of {week.weekStart} to {week.weekEnd}</p>
        <label className="field">What did I publish? <span className="tag">filled from saved posts</span>
          <textarea name="published" readOnly defaultValue={published.map((post) => `https://x.com/VaibhavCreates/status/${post.id}`).join("\n")} />
        </label>
        <label className="field">What got meaningful attention? <span className="tag">you</span><textarea name="attention" defaultValue={week.attention} /></label>
        <label className="field">What brought useful conversations or confirmed readers? <span className="tag">you</span><textarea name="conversations" defaultValue={week.conversations} /></label>
        <label className="field">Which assumptions were wrong? <span className="tag">you</span><input name="wrong" defaultValue={week.wrong} /></label>
        <label className="field">Which result surprised me? <span className="tag">you</span><input name="surprised" defaultValue={week.surprised} /></label>
        <label className="field">One thing I'll test next week <span className="tag">you</span><input name="testNext" defaultValue={week.testNext} /></label>
        <label className="field">What will count as evidence? <span className="tag">you</span><input name="evidence" defaultValue={week.evidence} /></label>
        <label className="field">What will I stop doing? <span className="tag">you</span><input name="stop" defaultValue={week.stop} /></label>
        <label className="field">Next review date <span className="tag">you</span><input name="review" defaultValue={week.review} /></label>
        <button className="btn primary" type="submit">Save this week</button>
      </form>
      <aside className="card stack">
        <h2>Next week's theme · from Brand Strategist</h2>
        <p>{next || "not set yet"}</p>
        <h2>Best this week</h2>
        <p>{best ? best.text.slice(0, 180) : "your top saved post shows here"}</p>
        {best ? <Link className="btn" href="/content?tab=repurpose">Repurpose</Link> : null}
      </aside>
    </div>
  );
}

function Repurpose({ post }: { post?: ReturnType<typeof savedPosts>[number] }) {
  const kind = "thread";
  const slots = post ? outlineOf(getDb(), post.id, kind) : [];
  const labels = OUTLINE_LABELS[kind];
  return (
    <div className="split">
      <article className="chat-card">
        <p className="kicker">From your winning post</p>
        <p>{post?.text || "Save a post in Study first."}</p>
        <p className="hint">Repurpose gives you a structure with empty slots. ACC writes no copy.</p>
      </article>
      <form action={outlineAction} className="card stack">
        <input type="hidden" name="postId" value={post?.id || ""} />
        <input type="hidden" name="kind" value={kind} />
        <div className="step-grid">
          {Object.keys(OUTLINE_LABELS).map((name) => <p key={name} className={name === kind ? "card step on" : "card step"}>{name === "x" ? "New X post" : name === "thread" ? "Thread" : name === "newsletter" ? "Saturday newsletter section" : "Video script"}</p>)}
        </div>
        <h2>Thread outline · structure only</h2>
        {labels.map((label, index) => (
          <label key={label} className="field">{index + 1} / {label}<input name={`slot${index}`} defaultValue={slots[index] || ""} /></label>
        ))}
        <button className="btn primary" type="submit" name="intent" value="write">Send outline to Write</button>
      </form>
    </div>
  );
}
