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
import { DraftBox } from "@/components/draft-box";
import { JournalPad } from "@/components/journal-pad";
import { XStudyCard } from "@/components/x-post-card";
import {
  compassOf,
  draftOf,
  ingestContentFeeds,
  listIdeas,
  listJournal,
  agoLabel,
  listOutliers,
  patternChoices,
  patternHow,
  postDay,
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

export default async function ContentPage({ searchParams }: { searchParams: Promise<{ tab?: string; entry?: string; view?: string; sort?: string }> }) {
  const params = await searchParams;
  const tab = TABS.some(([key]) => key === params.tab) ? params.tab || "home" : "home";
  const view = params.view === "creators" || params.view === "topics" ? params.view : "posts";
  const sort = params.sort === "recent" || params.sort === "liked" ? params.sort : "breakouts";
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
      {tab === "study" ? <Study posts={posts} outliers={listOutliers(db)} trending={trendingBoard(db)} usual={usualReach(db)} last={getSetting(db, "outliers_requested_at")} today={today} view={view} sort={sort} /> : null}
      {tab === "write" ? <Write draft={draft} choices={patternChoices(db)} avatar={posts.find((post) => post.avatar.startsWith("https://"))?.avatar || ""} /> : null}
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

type StudyCard = {
  key: string;
  yours: boolean;
  name: string;
  handle: string;
  avatar: string;
  text: string;
  media: ReturnType<typeof listOutliers>[number]["images"];
  ago: string;
  day: string;
  likes: number | null;
  reposts: number | null;
  ratio: number | null;
  badge: string;
  href: string;
  quote: string;
  measured: string;
  example: boolean;
  postId: string;
  link: string;
  kept: boolean;
};

function Study({ posts, outliers, trending, usual, last, today, view, sort }: { posts: ReturnType<typeof savedPosts>; outliers: ReturnType<typeof listOutliers>; trending: ReturnType<typeof trendingBoard>; usual: number | null; last: string; today: string; view: string; sort: string }) {
  const cards: StudyCard[] = [
    ...posts.map((post) => ({
      key: `you-${post.id}`,
      yours: true,
      name: "Vaibhav",
      handle: "VaibhavCreates",
      avatar: post.avatar,
      text: post.text,
      media: post.images,
      ago: agoLabel(post.createdAt, today),
      day: postDay(post.createdAt),
      likes: post.likes,
      reposts: post.reposts,
      ratio: post.views != null && post.usual ? post.views / post.usual : null,
      badge: post.views != null && post.usual ? `${(post.views / post.usual).toFixed(1)}×` : "",
      href: `https://x.com/VaibhavCreates/status/${post.id}`,
      quote: "",
      measured: usual == null ? "" : `Usual reach is the median of your recent standalone posts: ${usual.toLocaleString("en-US")} views.`,
      example: post.example,
      postId: post.id,
      link: "",
      kept: false,
    })),
    ...outliers.map((row) => ({
      key: row.link,
      yours: false,
      name: row.name,
      handle: row.handle,
      avatar: row.avatar,
      text: row.excerpt,
      media: row.images,
      ago: agoLabel(row.posted, today),
      day: postDay(row.posted),
      likes: row.likes,
      reposts: row.reposts,
      ratio: row.ratio,
      badge: `${row.ratio.toFixed(2)}×`,
      href: row.link,
      quote: row.quoteHandle,
      measured: `${row.images.filter((item) => item.type === "photo").length > 1 ? "Carousel post. " : ""}${row.usualNote} Measured as of ${row.measuredAsOf}.`,
      example: false,
      postId: "",
      link: row.link,
      kept: row.patternKept,
    })),
  ];
  const ordered = [...cards].sort((a, b) => {
    if (sort === "recent") return b.day.localeCompare(a.day);
    if (sort === "liked") return (b.likes ?? -1) - (a.likes ?? -1);
    return (b.ratio ?? -1) - (a.ratio ?? -1);
  });
  const creators = new Map<string, StudyCard[]>();
  for (const card of ordered) {
    const key = card.handle.toLowerCase();
    creators.set(key, [...(creators.get(key) || []), card]);
  }
  const query = (nextView: string, nextSort = sort) => `/content?tab=study&view=${nextView}&sort=${nextSort}`;
  return (
    <div>
      <div className="study-toolbar">
        <nav className="tab-row" aria-label="Study">
          <Link className="tab-pill" href={query("posts")} aria-current={view === "posts" ? "page" : undefined}>Posts {cards.length}</Link>
          <Link className="tab-pill" href={query("creators")} aria-current={view === "creators" ? "page" : undefined}>Creators {creators.size}</Link>
          <Link className="tab-pill" href={query("topics")} aria-current={view === "topics" ? "page" : undefined}>Topics {trending.topics.length}</Link>
        </nav>
        <div className="tool-row">
          {view === "posts" ? (
            <>
              <form action={syncPostsAction}><button className="btn" type="submit">Sync now</button></form>
              <form action={outliersAction}><button className="btn" type="submit">Find outlier posts</button></form>
              <span className="hint">{last ? `Last outlier run ${last}` : "Outlier search runs only when you tap."}</span>
            </>
          ) : null}
          <span className="hint">Sort</span>
          <Link className="text-link" href={query(view, "breakouts")} aria-current={sort === "breakouts" ? "page" : undefined}>Biggest breakouts</Link>
          <Link className="text-link" href={query(view, "recent")} aria-current={sort === "recent" ? "page" : undefined}>Most recent</Link>
          <Link className="text-link" href={query(view, "liked")} aria-current={sort === "liked" ? "page" : undefined}>Most liked</Link>
        </div>
      </div>
      {view === "topics" ? <Trending trending={trending} today={today} /> : null}
      {view === "creators" ? [...creators.entries()].map(([handle, group]) => (
        <section key={handle}>
          <h2 className="study-person">{group[0].name} @{group[0].handle}</h2>
          <div className="study-grid">{group.map((card) => <GridCard key={card.key} card={card} />)}</div>
        </section>
      )) : null}
      {view === "posts" ? <div className="study-grid">{ordered.map((card) => <GridCard key={card.key} card={card} />)}</div> : null}
    </div>
  );
}

function GridCard({ card }: { card: StudyCard }) {
  return (
    <XStudyCard
      name={card.name}
      handle={card.handle}
      avatarUrl={card.avatar}
      text={card.text}
      media={card.media}
      ago={card.ago}
      likes={card.likes}
      reposts={card.reposts}
      badge={card.badge}
      href={card.href}
      measured={card.measured}
      example={card.example}
      quoteHandle={card.quote}
    >
      <p className="hint">{card.yours ? "Your post" : "Library"}</p>
      <div className="tool-row">
        <form action={patternAction}>
          {card.postId ? <input type="hidden" name="postId" value={card.postId} /> : <input type="hidden" name="link" value={card.link} />}
          <button className="icon-btn" type="submit" name="next" value="stay" aria-label="Save pattern" aria-pressed={card.kept}>{card.kept ? "Saved" : "Save"}</button>
        </form>
        <form action={patternAction}>
          {card.postId ? <input type="hidden" name="postId" value={card.postId} /> : <input type="hidden" name="link" value={card.link} />}
          <button className="text-link" type="submit">Use this pattern</button>
        </form>
        {card.yours ? <Link className="text-link" href={`/content?tab=repurpose&post=${card.postId}`}>Repurpose</Link> : null}
        {card.yours ? <form action={removePostAction}><input type="hidden" name="postId" value={card.postId} /><button className="text-link" type="submit">Remove</button></form> : null}
      </div>
    </XStudyCard>
  );
}

function Trending({ trending, today }: { trending: ReturnType<typeof trendingBoard>; today: string }) {
  return (
    <section className="stack">
      {trending.example ? <p className="tag">Example data</p> : null}
      {!trending.topics.length ? <p>{trending.status === "empty" ? "Nothing was found." : "No trending topics yet. Tap to find"}</p> : null}
      <form action={trendingAction}>
        <button className="btn" type="submit">Find trending</button>
      </form>
      <p className="hint">Runs only when you tap. Nothing runs in the background.</p>
      {trending.topics.map((topic) => (
        <div key={topic.label}>
          <h2 className="study-person">{String(topic.label)}</h2>
          <div className="study-grid">
            {topic.posts.map((post) => (
              <div key={String(post.id)}>
                <XStudyCard
                  name={String(post.name)}
                  handle={String(post.handle)}
                  avatarUrl={String(post.avatar || "")}
                  text={String(post.text)}
                  media={(post.images as ReturnType<typeof listOutliers>[number]["images"]) || []}
                  ago={agoLabel(String(post.posted), today)}
                  likes={post.likes as number | null}
                  reposts={post.reposts as number | null}
                  badge=""
                  href={String(post.link)}
                  example={Boolean(post.example)}
                />
                <p className="hint">{String(post.why)}</p>
              </div>
            ))}
          </div>
        </div>
      ))}
    </section>
  );
}

function Write({ draft, choices, avatar }: { draft: ReturnType<typeof draftOf>; choices: ReturnType<typeof patternChoices>; avatar: string }) {
  const picked = choices.find((choice) => (choice.link && choice.link === draft.source) || (choice.postId && draft.source.endsWith(`/${choice.postId}`)));
  const how = patternHow(draft.pattern);
  return (
    <div className="stack">
      <section className="pattern-picker" aria-label="Patterns">
        <h2>Pick a pattern</h2>
        <p className="hint">Tap a card. You still write every word.</p>
        <div className="pattern-grid">
          {choices.map((choice) => {
            const on = picked?.key === choice.key;
            return (
              <form key={choice.key} action={patternAction}>
                {choice.postId ? <input type="hidden" name="postId" value={choice.postId} /> : <input type="hidden" name="link" value={choice.link} />}
                <button className={on ? "pattern-card on" : "pattern-card"} type="submit" aria-pressed={on}>
                  <span className="pattern-name">{choice.pattern}</span>
                  {choice.how ? <span className="hint">{choice.how}</span> : null}
                  <span className="pattern-mini">
                    <span className="identity">
                      {choice.avatar ? <img className="avatar" src={choice.avatar} alt="" /> : <span className="avatar">{choice.name.slice(0, 1)}</span>}
                      <span>
                        <strong>{choice.name}</strong>
                        <span className="hint">@{choice.handle}</span>
                      </span>
                    </span>
                    <span className="post-copy">{choice.example}</span>
                    {choice.image ? <img className="shot" src={choice.image} alt="" /> : null}
                    {choice.badge ? <span className="study-foot"><span className="x-badge">{choice.badge}</span></span> : null}
                  </span>
                </button>
              </form>
            );
          })}
        </div>
      </section>
    <form action={draftAction} className="split">
      <section className="card stack">
        <label className="field">Reader this post is for <span className="tag">you</span><textarea name="reader" defaultValue={draft.reader} rows={2} /></label>
        {draft.pattern ? <p className="field">Pattern I chose <span className="tag">from the card you tapped</span><strong>{draft.pattern}</strong></p> : null}
        <input type="hidden" name="pattern" defaultValue={draft.pattern} />
        <label className="field">My raw thought <span className="tag">you</span><textarea name="thought" defaultValue={draft.thought} rows={3} /></label>
        <label className="field">Source / evidence <span className="tag">filled from the pattern</span><input name="source" defaultValue={draft.source} /></label>
        <label className="field">Possible opening <span className="tag">you</span><textarea name="opening" defaultValue={draft.opening} rows={2} /></label>
        <div className="field">
          <span>My draft in my words <span className="tag">you</span></span>
          <DraftBox initial={draft.draft} avatar={avatar} />
        </div>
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
          {draft.pattern ? <p><strong>{draft.pattern}</strong></p> : <p>Tap a pattern above.</p>}
          {how ? <p>{how}</p> : null}
          {picked?.example ? <p className="quote clamp">{picked.example}</p> : null}
          {draft.patternFrom ? <p className="hint">{draft.patternFrom}</p> : null}
        </section>
        <section className="card">
          <h2>Content quality check</h2>
          <div className="check-list">
            {CHECKS.map((label, index) => (
              <label key={label} className="check-row"><input type="checkbox" name={`check${index}`} defaultChecked={draft.checks[index]} /> <span>{label}</span></label>
            ))}
          </div>
          <p className="hint">You write every word. ACC shows the structure, not a draft.</p>
        </section>
        <button className="text-link" formAction={discardDraftAction} type="submit">Discard draft</button>
      </aside>
    </form>
    </div>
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
