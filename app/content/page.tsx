import { cardReport } from "@/lib/study-v3-result";
import { parseCardDraft, cardCopy } from "@/lib/text-card";
import { StudyPatternPanel } from "@/components/study-pattern-panel";
import { StudyWriteDetails } from "@/components/study-write-details";
import { formatIds, originalFormat, studyFormats, type StudyFormat } from "@/lib/study-formats";
import { verifiedPost, usableCreatorText } from "@/lib/study-v3";
import { editorialEnabled, readScope } from "@/lib/editorial-scope";
import { StudyWritingControls } from "@/components/study-writing-controls";
import { loadPreferences } from "@/lib/write-controls";
import { generalFeedbackDefault } from "@/lib/writing-feedback";
import { lastSavedRequest, reviewState } from "@/lib/writing-events";
import { knowledgeIndex } from "@/lib/notion-tree";
import { all, get, getSetting, run, str } from "@/lib/sql";
import Link from "next/link";
import { DraftHistory } from "@/components/draft-history";
import {
  compassAction,
  discardDraftAction,
  draftAction,
  ideaAction,
  outlineAction,
  saveStudyAction, newStudyInsightAction, studySampleAction, sendStudyPost, approveEarlierStudyAction,
  patternAction,
  profileAction, cancelWriteRequestAction,
  syncPostsAction, findStudyAction,
  weeklyAction,
} from "@/app/content/actions";
import { WriteForm } from "@/components/write-form";
import { DraftBox } from "@/components/draft-box";
import { PatternDraft, UsePatternButton } from "@/components/pattern-draft";
import { SampleLive } from "@/components/sample-live";
import { WeekChoices } from "@/components/week-choices";
import { JournalPad } from "@/components/journal-pad";
import { DailyDirection } from "@/components/daily-direction";
import { dailyDirections, rememberDirections } from "@/lib/daily-direction";
import { ArticlePrep } from "@/components/article-prep";
import { EducationPanel } from "@/components/education-panel";
import { ArticleWrite } from "@/components/article-write";
import { ArticleHistory } from "@/components/article-history";
import { openArticleAction } from "@/app/content/article-actions";
import { articleView, listEducation, morningArticle, openArticles } from "@/lib/article-store";
import { XStudyCard } from "@/components/x-post-card";
import {
  compassOf,
  draftOf,
  ingestContentFeeds,
  listIdeas,
  listJournal,
  agoLabel,
  listOutliers,
  listSends,
  patternChoices,
  patternHow,
  postDay,
  profileChecks,
  trendingBoard,
  outlineOf,
  placeTheme,
  readWeeklyTheme,
  weeklyFacts,
  savedPosts,
  usualReach,
  weeklyOf,
} from "@/lib/content";
import { getDb } from "@/lib/db";
import { localWriteSample, pullAccFeed } from "@/lib/feed-issues";
import { istDate } from "@/lib/ist";
import { knowledgeSyncStatus, listKnowledge } from "@/lib/knowledge";
import { noteLines, patternSteps } from "@/lib/pattern-flow";
import { acceptWriteSample, cachedSample, builtFrom, failSample, loadPrivateOutline, lookupWriteDelivery, privateDelivery, pendingSample, sampleForDraft, sampleNote } from "@/lib/write-sample";
import { notionToken } from "@/lib/xguard";
import { MyWinners } from "@/components/my-winners";
import { CopyButton } from "@/components/copy-button";
import { winnerNewsletterLink } from "@/lib/winner-visual";
import { personalWinners, reachWindow } from "@/lib/personal-posts";
import { studyExamples, studyDrafts, type StudyExample } from "@/lib/study";
import { MISSING_LEARNING_SCOPE, studyWriteNote } from "@/lib/study-writer";
import { buildStudyOutline } from "@/lib/study-outline";
import { MASTER_STUDY_CONTRACT } from "@/lib/study-master-contract";

export const metadata = { title: "Content" };
export const dynamic = "force-dynamic";

const TABS = [
  ["journal", "Journal"],
  ["study", "Study"],
  ["write", "Write"],
  ["history", "History"],
] as const;

const CHECKS = [
  "Does this say something I actually believe or have experienced?",
  "Would the intended reader understand the problem without knowing me?",
  "Is there at least one specific thought, example, distinction or action?",
  "Is the hook honest, not just an engagement trick?",
  "Does this sound like me, not an AI creator template?",
  "Is the reader invitation relevant, and optional?",
];

const PROFILE_CHECKS = [
  "My X bio tells a relevant stranger what I write about.",
  "My pinned post helps that person decide whether to explore more.",
  "My newsletter signup page gives one reason to join.",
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

export default async function ContentPage({ searchParams }: { searchParams: Promise<{ tab?: string; entry?: string; view?: string; sort?: string; load?: string; outline?: string; conflict?: string; scopeChanged?:string; format?:string; q?:string; page?:string; article?: string; education?: string; lens?: string; window?: string; batch?: string; knowledge?: string; post?:string; direction?:string }> }) {
  const params = await searchParams;
  const requested = params.tab === "share" || params.tab === "measure" ? "history" : params.tab;
  const tab = requested && (TABS.some(([key]) => key === requested) || ["home", "weekly", "repurpose"].includes(requested)) ? requested : "journal";
  const view = params.view === "creators" || params.view === "topics" ? params.view : "posts";
  const lens = params.lens === "mine" ? "mine" : "creators";
  const reachDays = reachWindow(params.window);
  const sort = params.sort === "recent" || params.sort === "liked" || params.sort === "breakouts" ? params.sort : "useful";
  const db = getDb();
  const isWriting = tab === "write" || tab === "study";
  if (isWriting) {
    const local = localWriteSample();
    if (local) acceptWriteSample(db,local);
  }
  const feed = await pullAccFeed({ db, env: process.env, fetchImpl: fetch,
    includeMyPostsPages:tab==="study" && lens==="mine",
    onWriteDelivery: isWriting ? issue => { acceptWriteSample(db,issue); } : undefined,
  });
  const loadSample=tab === "write" && params.load === "1";
  const loadedPrivate=loadSample && Number(params.outline)>0 &&
    await loadPrivateOutline(db,process.env,fetch,Number(params.outline));
  if (loadSample && !loadedPrivate) {
    const expected = pendingSample(db)?.requestId;
    const pulled = await lookupWriteDelivery(db,expected || "",{ env: process.env, fetchImpl: fetch });
    if (pulled.issue) acceptWriteSample(db,pulled.issue,false,Boolean(expected && privateDelivery(db,expected)));
    if (expected && pendingSample(db)?.requestId === expected) {
      const job = get(db,"SELECT draft_id FROM study_writes WHERE request_id=?", [expected]);
      if (pulled.error && job) run(db,"UPDATE study_writes SET note=? WHERE request_id=?", ["Could not read the result. Use Load sample to check again.",expected]);
      else if (pulled.error) failSample(db, pulled.error);
      else {
        if (job) run(db,"UPDATE study_writes SET note='' WHERE request_id=?", [expected]);
        acceptWriteSample(db, null, true);
      }
    }
  }
  ingestContentFeeds(db);
  const today = istDate();
  const theme = tab === "weekly" ? placeTheme(readWeeklyTheme(), today) : null;
  const posts = savedPosts(db);
  const draft = draftOf(db);
  const compass = compassOf(db);
  const journal = listJournal(db);
  const examples = tab === "study" || tab === "write" ? studyExamples(db) : [];
  const entry = journal.find((item) => item.id === Number(params.entry || 0));
  const articleId = Number(params.article || 0);
  const article = articleId > 0 ? articleView(db, articleId) : null;
  return (
    <div className="content-page">
      <header className="page-head">
        <div>
          <h1>{heading(tab)}</h1>
          <p className="lede">{lede(tab)}</p>
        </div>
      </header>
      {params.knowledge==="check" && <p role="status">{knowledgeSyncStatus(db)==="Syncing" ? "ACC is updating your Notion knowledge. Try again shortly." : "Your draft request was held while ACC checked Notion. Try Generate again when ready."}</p>}
      <nav className="tab-row" aria-label="Content">
        {TABS.map(([key, label]) => {
          const href = articleId > 0 && (key === "journal" || key === "write") ? `/content?tab=${key}&article=${articleId}` : `/content?tab=${key}`;
          return <Link key={key} className="tab-pill" href={href} aria-current={key === tab ? "page" : undefined}>{label}</Link>;
        })}
      </nav>
      {(tab === "home" || tab === "journal" || tab === "write") &&
        <EducationPanel editing={Number(params.education) || 0} fresh={params.education === "new"} />}
      {tab === "home" ? <Home posts={posts} draft={draft} compass={compass} journalCount={journal.length} ideas={listIdeas(db).length} sends={listSends(db)} checks={profileChecks(db)} /> : null}
      {tab === "journal" ? <Journal entry={entry} past={journal} ideas={listIdeas(db)} article={article} today={today} direction={params.direction} /> : null}
      {tab === "study" ? <>
        <nav className="tab-row" aria-label="Study source">
          <Link className="tab-pill" href={`/content?tab=study&lens=mine&window=${reachDays}`} aria-current={lens === "mine" ? "page" : undefined}>My winners</Link>
          <Link className="tab-pill" href="/content?tab=study" aria-current={lens === "creators" ? "page" : undefined}>Other creators</Link>
        </nav>
        {lens === "mine" ? <MyWinners board={personalWinners(db, reachDays, new Date(), params.q)} feedError={feed.error} selected={params.post} /> : <Study latestOnly={params.batch === "latest"} format={formatIds.find(f=>f===params.format)} feedError={feed.error} examples={examples} today={today} view={view} sort={sort} due={personalWinners(db, reachDays, new Date(), "", false).due} />}
      </> : null}
      {tab === "write" && params.scopeChanged==="1" && <p role="alert">The example revision or writing mode changed. Reopen the example from Study to generate. Your draft is available below.</p>}
      {tab === "write" ? <Write article={article} outlineId={Number(params.outline || 0)} conflict={params.conflict === "1"} examples={examples} draft={draft} choices={patternChoices(db)} avatar={posts.find((post) => post.avatar.startsWith("https://"))?.avatar || ""} sends={listSends(db)} compass={compass} ideas={listIdeas(db)} journal={journal} /> : null}
      {tab === "history" && <div className="stack">
        <ArticleHistory query={typeof params.q === "string" ? params.q : ""} />
        <DraftHistory query={typeof params.q === "string" ? params.q : ""} page={Number(params.page)} />
        <Sent sends={listSends(db)} />
      </div>}
      {theme ? <Weekly facts={weeklyFacts(db, today, theme.home)} saved={weeklyOf(db, today)} next={theme.next} /> : null}
      {tab === "repurpose" ? <Repurpose post={posts[0]} /> : null}
      <p className="content-foot">ACC never posts, replies, DMs, likes or follows. You edit and post every word yourself. Post as often as you like.</p>
    </div>
  );
}

function heading(tab: string): string {
  if (tab === "journal") return "Journal";
  if (tab === "study") return "Study";
  if (tab === "write") return "Write";
  if (tab === "history") return "History";
  if (tab === "weekly") return "Weekly learning";
  if (tab === "repurpose") return "Repurpose";
  return "Content";
}

function lede(tab: string): string {
  if (tab === "home") return "Your ideas, written by you, shared by hand.";
  if (tab === "journal") return "Dump anything on your mind. No length limit. Pull the ideas out later.";
  if (tab === "study") return "Study other creators, or your own posts that reached people.";
  if (tab === "write") return "The pattern from your best post, your idea, your words.";
  if (tab === "history") return "Reopen a draft or check which posts were confirmed on X.";
  if (tab === "weekly") return "Decide the next test.";
  return "Turn a winning post into something new. Structure only.";
}

function Home({ posts, draft, compass, journalCount, ideas, sends, checks }: { posts: ReturnType<typeof savedPosts>; draft: ReturnType<typeof draftOf>; compass: ReturnType<typeof compassOf>; journalCount: number; ideas: number; sends: ReturnType<typeof listSends>; checks: boolean[] }) {
  const next = draft.draft ? "Finish your draft" : ideas ? "Open an idea" : "Write in your journal";
  const waiting = sends.filter((send) => send.status === "waiting").length;
  const confirmed = sends.filter((send) => send.status === "confirmed").length;
  const posted = waiting ? `${waiting} sent to X, waiting for sync` : confirmed ? `${confirmed} confirmed from sync` : "Post from Write";
  return (
    <>
      <div className="step-grid">
        {[
          ["Step 1", "Journal & ideas", `${journalCount} journal entries · ${ideas} ideas`],
          ["Step 2", "Study patterns", `${posts.length} saved posts`],
          ["Step 3", "Write in your words", draft.draft ? "1 draft open" : "No draft yet"],
          ["Step 4", "Posted from Write", posted],
          ["Step 5", "Weekly learning", "next review when you set one"],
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
      <form action={profileAction} className="card stack">
        <h2>Profile, once</h2>
        <p className="hint">Bio, pinned post, and signup. Not part of each post.</p>
        <div className="check-list">
          {PROFILE_CHECKS.map((label, index) => (
            <label key={label} className="check-row"><input type="checkbox" name={`check${index}`} defaultChecked={checks[index]} /> <span>{label}</span></label>
          ))}
        </div>
        <button className="btn" type="submit">Save profile checks</button>
      </form>
      <section className="card">
        <p className="kicker">Saving your posts</p>
        <p>On: saved automatically on your first ACC open each day, or tap Sync now in Study. No history import. Remove any saved post in Study.</p>
      </section>
    </>
  );
}

function Journal({ entry, past, ideas, article, today, direction }: { entry?: ReturnType<typeof listJournal>[number]; past: ReturnType<typeof listJournal>; ideas: ReturnType<typeof listIdeas>; article: ReturnType<typeof articleView>; today: string; direction?: string }) {
  const db = getDb();
  const morning = morningArticle(db, today);
  const developing = openArticles(db).filter((item) => item.status === "developing");
  const directions = entry || article ? [] : dailyDirections(db);
  const selectedDirection = directions.find(item => item.id === direction);
  if (directions.length) rememberDirections(db, today, directions);
  return (
    <div className="stack">
      {morning && <section className="card stack">
        <p className="kicker">Ready for this morning</p>
        <h2>Your article is ready to develop.</h2>
        <p>Topic: {morning.topic || "Untitled"}. {morning.answered} questions answered.</p>
        <form action={openArticleAction}>
          <input type="hidden" name="projectId" value={morning.id} />
          <button className="btn primary" type="submit">Continue writing</button>
        </form>
      </section>}
      {!entry && !article && <DailyDirection items={directions} selected={direction} />}
      {developing.map((item) => <p key={item.id} className="hint">Still writing · {item.topic || "Untitled"} · <a href={`/content?tab=write&article=${item.id}`}>Continue writing</a></p>)}
      <ArticlePrep view={article} resumes={openArticles(db).filter((item) => item.status === "preparing")} education={listEducation(db).map((item) => ({ id: item.id, title: item.title }))} />
      <div className="split">
      <div id="journal-editor" className="stack">
      {selectedDirection && <p className="hint">{selectedDirection.subject} <a href="#daily-direction">See question and sources</a></p>}
      <JournalPad past={past} requestedId={entry?.id} ideaForm={<form action={ideaAction} className="tool-row">
        <input name="text" aria-label="Add an idea yourself" placeholder="Add an idea yourself" />
        <button className="btn" type="submit">Add · you</button>
      </form>} />
      </div>
      <section className="card wide">
        <h2>Idea Bank</h2>
        <p className="hint">Filled from your journal · you finish each row. Tags are from journal or you.</p>
        <div className="table-scroll" role="region" aria-label="Idea Bank entries" tabIndex={0}><table className="sheet">
          <thead><tr><th>Idea</th><th>Source</th><th>Reader problem</th><th>What I know</th><th>Pattern</th><th>Next</th></tr></thead>
          <tbody>
            {ideas.map((idea) => (
              <tr key={idea.id} id={`idea-${idea.id}`}>
                <td>{idea.text} <span className="tag">{idea.source === "journal" ? "from journal" : "you"}</span></td>
                <td>{idea.sourceNote || "you"}</td>
                <td>{idea.readerProblem || "not filled yet"}</td>
                <td>{idea.know || "not filled yet"}</td>
                <td>{idea.pattern || "not filled yet"}</td>
                <td>{idea.nextAction || "draft"}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>
      </div>
    </div>
  );
}

type StudyCard = {
  key: string;
  format: string;
  pattern: string;
  how: string;
  observation: string;
  limitation: string;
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
  link: string;
  kept: boolean;
};

function Study({ format, feedError, examples, today, view, sort, due, latestOnly }: { format?:StudyFormat; feedError: string; examples: StudyExample[]; today: string; view: string; sort: string; due: { id: string; text: string; revisitOn: string }[]; latestOnly: boolean }) {
  const db = getDb();
  const request = get(db,"SELECT state,note FROM study_requests ORDER BY rowid DESC LIMIT 1");
  const latest = get(db,`SELECT r.stamp FROM study_requests r
    WHERE r.state IN ('imported','partial') AND r.stamp<>''
      AND EXISTS (SELECT 1 FROM study_sources s WHERE s.stamp=r.stamp)
    ORDER BY r.stamp DESC LIMIT 1`);
  const latestIds = new Set(latest ? all(db,"SELECT id FROM study_sources WHERE stamp=?",[String(latest.stamp)]).map(row=>String(row.id)) : []);
  if (latestOnly) examples=examples.filter(row=>latestIds.has(row.link.split("/").at(-1) || ""));
  if (format) examples=examples.filter(e=>originalFormat(e.format)===format);
  const topics = [...new Set(examples.map(row => row.topic).filter(Boolean))];
  const orderedExamples = [...examples].sort((a, b) => {
    if (sort === "recent") return (Date.parse(b.posted) || 0) - (Date.parse(a.posted) || 0);
    if (sort === "liked") return (b.likes ?? -1) - (a.likes ?? -1);
    if (sort === "breakouts") return (b.ratio ?? -1) - (a.ratio ?? -1);
    const usefulness = (row: StudyExample) => Number(!row.limitation) + Number(Boolean(row.observation));
    return usefulness(b) - usefulness(a) || b.day.localeCompare(a.day) || (b.ratio ?? -1) - (a.ratio ?? -1);
  });
  const ordered = orderedExamples.map(row => ({
    key: row.link, name: row.name, handle: row.handle, avatar: row.avatar, text: row.text, media: row.images,
    ago: agoLabel(row.posted, today), day: row.day, likes: row.likes, reposts: row.reposts, ratio: row.ratio,
    badge: row.ratio == null ? "" : `${row.ratio.toFixed(2)}×`, href: row.link, quote: row.quote, measured: row.measured,
    example: false, link: row.link, kept: row.kept, topic: row.topic, format: row.format,
    pattern: row.pattern, how: row.how, observation: row.observation, limitation: row.limitation
  }));
  const creators = new Map<string, StudyCard[]>();
  for (const card of ordered) {
    const key = card.handle.toLowerCase();
    creators.set(key, [...(creators.get(key) || []), card]);
  }
  const query = (nextView: string, nextSort = sort) => `/content?tab=study&view=${nextView}&sort=${nextSort}${latestOnly ? "&batch=latest" : ""}${format ? "&format="+format : ""}`;
  const latestHref = "/content?tab=study&view=posts&sort=recent&batch=latest";
  return (
    <div>
      {due.length > 0 ? <p className="hint">Due to revisit: {due.map((item) => item.text.replace(/\s+/g, " ").trim().slice(0, 80)).join(" · ")}. <Link href="/content?tab=study&lens=mine">Open My winners</Link>. Nothing is generated or posted.</p> : null}
      <div className="study-toolbar">
        <nav className="tab-row" aria-label="Study">
          <Link className="tab-pill" href={query("posts")} aria-current={view === "posts" ? "page" : undefined}>Posts {ordered.length}</Link>
          <Link className="tab-pill" href={query("creators")} aria-current={view === "creators" ? "page" : undefined}>Creators {creators.size}</Link>
          <Link className="tab-pill" href={query("topics")} aria-current={view === "topics" ? "page" : undefined}>Topics {topics.length}</Link>
        </nav>
        <div className="tool-row">
          {view === "posts" ? (
            <>
              <form action={syncPostsAction}><button className="btn" type="submit">Sync now</button></form>
              <form action={findStudyAction}><button className="btn" type="submit">Find outlier posts</button></form>
              <span className="hint">{request ? `Study: ${request.state}. ${request.note}` : "Study search runs only on request."} {feedError} {request?.state === "requested" || feedError ? <a href={query(view)}>Check results</a> : null} {!latestOnly && latestIds.size > 0 && <Link href={latestHref}>View latest Study results ({latestIds.size})</Link>}</span>
            </>
          ) : null}
          <form method="get" action="/content">
            <input type="hidden" name="tab" value="study"/><input type="hidden" name="view" value={view}/><input type="hidden" name="sort" value={sort}/>
            {latestOnly && <input type="hidden" name="batch" value="latest"/>}
            <label>Study format <select name="format" defaultValue={format || ""}><option value="">All formats</option>
              {formatIds.map(f=><option key={f} value={f}>{studyFormats[f].label}</option>)}
            </select></label> <button className="btn">Filter</button>
          </form>
          <span className="hint">Sort</span>
          <Link className="text-link" href={query(view, "useful")} aria-current={sort === "useful" ? "page" : undefined}>Recommended</Link>
          <Link className="text-link" href={query(view, "breakouts")} aria-current={sort === "breakouts" ? "page" : undefined}>Biggest breakouts</Link>
          <Link className="text-link" href={query(view, "recent")} aria-current={sort === "recent" ? "page" : undefined}>Most recent</Link>
          <Link className="text-link" href={query(view, "liked")} aria-current={sort === "liked" ? "page" : undefined}>Most liked</Link>
        </div>
      </div>
      {latestOnly && <p className="hint">Latest Study results · {ordered.length} shown · <Link href="/content?tab=study">All Study posts</Link></p>}
      {!ordered.length && <p>No verified examples from these creators have arrived yet.</p>}
      {view === "topics" && !topics.length && <p>No topics in the stored creator examples.</p>}
      {view === "topics" && topics.map(topic => <section key={topic}><h2 className="study-person">{topic}</h2>
        <div className="study-grid">{ordered.filter(card => card.topic === topic).map(card => <GridCard key={card.key} card={card} />)}</div></section>)}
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
      id={`creator-post-${card.link.split("/").at(-1)}`}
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
      <details className="hint"><summary>{card.format} · {card.pattern}</summary>
        {card.observation && <p>{card.observation}</p>}<p>{get(getDb(),"SELECT 1 FROM study_sources WHERE link=? AND json_array_length(raw,'$.analysis.steps')>0",[card.link]) ? "Observed structure" : "Suggested template"} · {card.how}</p>
        {card.limitation && <p>{card.limitation}</p>}
        {!card.limitation && !verifiedPost(getDb(),card.link) && <p>Full post text is unverified.</p>}
      </details>
      <div className="tool-row">
        <form action={patternAction}>
          <input type="hidden" name="link" value={card.link} />
          <button className="icon-btn" type="submit" name="next" value="stay" aria-label="Save pattern" aria-pressed={card.kept}>{card.kept ? "Saved" : "Save"}</button>
        </form>
        <form action={patternAction}>
          <input type="hidden" name="link" value={card.link} />
          {process.env.STUDY_WRITE_V === "3" && !usableCreatorText(getDb(),card.link) ? <span className="hint">Full Study text required</span> : <UsePatternButton />}
        </form>
      </div>
    </XStudyCard>
  );
}

function Write({ article, outlineId, conflict, examples, draft, choices, avatar, sends, compass, ideas, journal }: { article: ReturnType<typeof articleView>; outlineId: number; conflict: boolean; examples: StudyExample[]; draft: ReturnType<typeof draftOf>; choices: ReturnType<typeof patternChoices>; avatar: string; sends: ReturnType<typeof listSends>; compass: ReturnType<typeof compassOf>; ideas: ReturnType<typeof listIdeas>; journal: ReturnType<typeof listJournal> }) {
  const db = getDb();
  const outlines = studyDrafts(db);
  const outline = outlines.find(item => item.id === outlineId);
  const studyChoices = examples.map(row => ({ key: row.link, link: row.link, postId: "", how: row.how, pattern: row.pattern,
    name: row.name, handle: row.handle, avatar: row.avatar, example: row.text, image: row.images[0]?.preview || "",
    badge: row.ratio == null ? "" : `${row.ratio.toFixed(2)}×` }));
  choices = [...studyChoices, ...choices.filter(choice => !studyChoices.some(item => item.link === choice.link))];
  const picked = choices.find((choice) => (choice.link && choice.link === draft.source) || (choice.postId && draft.source.endsWith(`/${choice.postId}`)));
  const how = patternHow(draft.pattern);
  const steps = patternSteps(how);
  const sent = sends.find((item) => item.text === draft.draft);
  const exampleHref = picked?.link || (picked?.postId ? `https://x.com/VaibhavCreates/status/${picked.postId}` : "");
  const textCard=outline?.source.startsWith("settings:controls1:text-card:") ?? false;
  const stored = outline ? cachedSample(db, `study-outline:${outline.id}`) : sampleForDraft(db);
  const explanation=stored?.requestId && get(db,"SELECT response,json_extract(sent,'$.labels') AS sources,json_extract(sent,'$.knowledge_selection') AS selection,json_extract(sent,'$.writer_contract.id') AS contract,json_extract(sent,'$.idea_type') AS idea_type,json_extract(sent,'$.pattern_candidates') AS patterns FROM study_write_v3 WHERE request_id=?",[stored.requestId]);
  const response = explanation ? JSON.parse(String(explanation.response)) : null;
  const details = textCard && response ? cardReport(response) : response;
  const pending = pendingSample(db);
  const waitingSample = pending && (outline ? pending.cacheKey === `study-outline:${outline.id}` : pending.cacheKey.startsWith(draft.pattern + "\n" + draft.source + "\n")) ? pending : null;
  const controls = Boolean(outline?.v3 && process.env.STUDY_WRITE_V==="3");
  const settings = controls && outline ? loadPreferences(db,outline.id) : undefined;
  const job = outline && get(db,`SELECT w.request_id,w.note,json_extract(v.response,'$.status') AS status,
    json_extract(v.response,'$.error.code') AS error_code FROM study_writes w
    LEFT JOIN study_write_v3 v ON v.request_id=w.request_id WHERE w.draft_id=?`,[outline.id]);
  const invalidRequest=job && job.status==="rejected" && job.error_code==="invalid_request";
  const storedContract=str(explanation && explanation.contract);
  const storedVersion=/^acc\.study\.writer\.(v\d+(?:\.\d+)*)$/.exec(storedContract)?.[1]?.toUpperCase();
  const previousSample=Boolean(outline && stored?.requestId && (job?.request_id && job.request_id!==stored.requestId ||
    process.env.STUDY_WRITE_MASTER_CONTENT==="1" && storedContract!==MASTER_STUDY_CONTRACT));
  const previousSampleLabel=previousSample ? `Previous sample${storedVersion ? " · "+storedVersion : ""}` : "";
  const currentSelection=job && job.request_id!==stored?.requestId
    ? get(db,"SELECT json_extract(sent,'$.knowledge_selection') AS selection FROM study_write_v3 WHERE request_id=?",[str(job.request_id)])?.selection
    : null;
  const selection=JSON.parse(str(currentSelection || (explanation && explanation.selection)) || "null");
  const history = outline ? all(db,"SELECT sample,sources,created_at,request_id FROM content_sample_history WHERE cache_key=? ORDER BY id DESC",["study-outline:"+outline.id]) : [];
  const learningProps={sampleId:stored?.requestId,savedOrigin:lastSavedRequest(db,outline ? "study-outline:"+outline.id : "main"),
    decision:stored?.requestId ? reviewState(db,stored.requestId) : "",
    defaultGeneralFeedback:generalFeedbackDefault(settings?.source || ""),
    fullFeedback:Boolean(settings?.editorial && process.env.STUDY_WRITE_NOTION==="1" && process.env.STUDY_WRITE_ACC_CONTRACT==="1")};
  const otherOwner = pending && !waitingSample && outlines.find(item=>pending.cacheKey==="study-outline:"+item.id);
  const knowledge = listKnowledge(db).filter(p=>p.syncedAt && p.body.trim());
  const index=knowledgeIndex(db);
  function sourceLabel(item:typeof outlines[number]) {
    if (!item.source.startsWith("settings:")) return item.source;
    const p=loadPreferences(db,item.id);
    return (p.ideaId ? "Idea Bank #"+p.ideaId : p.subject || "Automatic idea")+" · "+p.source+(p.format ? " · "+studyFormats[p.format].label : "");
  }
  const notes = noteLines(
    journal.map((entry) => entry.body),
    knowledge.map((page) => ({ title: page.title, url: page.url, body: page.body })),
  );
  notes.unshift(...ideas.map(idea=>({source:"idea" as const,title:`Idea Bank #${idea.id}`,url:"",text:idea.text})));
  return (
    <div className="stack">
      {article && <ArticleWrite view={article} />}
      <section className="pattern-picker" aria-label="Patterns">
        <h2>Pick a pattern</h2>
        <p className="hint">Tap a card to open its pattern in Write.</p>
        {notionToken() ? <p className="hint">Notion updates automatically. Last successful sync · {getSetting(db,"notion_last_success") || "Waiting for first sync"}</p> : <p className="hint">Notion notes are not connected.</p>}
        {knowledgeSyncStatus(db)==="failed" ? <p role="status">Notion refresh failed. ACC kept the last complete snapshot and will retry automatically.</p> : null}
        <div className="pattern-grid">
          {choices.map((choice) => {
            const on = outline ? choice.link === outline.example.link : picked?.key === choice.key;
            return (
              <form key={choice.key} action={patternAction}>
                {choice.postId ? <input type="hidden" name="postId" value={choice.postId} /> : <input type="hidden" name="link" value={choice.link} />}
                <button disabled={process.env.STUDY_WRITE_V === "3" && examples.some(e=>e.link===choice.link) && !usableCreatorText(db,choice.link)} className={on ? "pattern-card on" : "pattern-card"} type="submit" aria-pressed={on}>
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
                    {choice.previewOnly && <small className="hint">preview only</small>}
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
    {outlines.length > 0 && <nav className="tool-row" aria-label="Write drafts">
      <Link className="text-link" href="/content?tab=write">Main draft</Link>
      <Link className="text-link" href="/content?tab=history">Draft history</Link>
    </nav>}
    {pending && !waitingSample && <div className="tool-row" role="status">
      <span>{otherOwner ? `Waiting for writer for @${otherOwner.example.handle}, draft #${otherOwner.id} · ${otherOwner.example.format} · ${sourceLabel(otherOwner)}` : "Another Write request is waiting"} · {pending.createdAt}</span>
      <Link href={otherOwner ? `/content?tab=write&outline=${otherOwner.id}#write-editor` : "/content?tab=write&load=1"}>Inspect pending request</Link>
      <form action={cancelWriteRequestAction.bind(null,pending.requestId)}><button className="btn" type="submit">Release pending request</button></form>
    </div>}
    {outlineId && !outline ? <p role="alert">This outline is unavailable. <Link href="/content?tab=history">Find a saved draft</Link>.</p> : outline ? <section key={outline.id} className="split study-write-split">
      <section className="card stack"><h2>{outline.example.pattern}</h2>
        {settings?.winnerPostId ? <>
          <p><Link href="/content?tab=study&lens=mine&window=all">My winners</Link> · <a href={`https://x.com/VaibhavCreates/status/${settings.winnerPostId}`} target="_blank" rel="noopener noreferrer">Your original post</a> · The Study example supplies craft.</p>
          <details><summary>Measure newsletter signups for this variation</summary>
            <p className="hint">Use this unique link in a follow-up reply under the published variation if a newsletter invitation fits. ACC counts matching Beehiiv signups separately from views and bookmarks.</p>
            <CopyButton text={winnerNewsletterLink(outline.id)} label="Copy tagged newsletter link" />
          </details>
        </> : null}
        <p>{outline.example.format} · {sourceLabel(outline)} · <a href={outline.example.link} target="_blank" rel="noopener noreferrer">@{outline.example.handle} on X</a></p>
        {(outline.revision || stored || job || history.length) ? <p className="hint">Existing draft #{outline.id}</p> : null}
        {process.env.STUDY_WRITE_LEARNING!=="1" && settings && editorialEnabled(process.env) && !settings.editorial && <p className="hint">This draft uses the earlier writing contract. Sync the existing Study feed and reopen the example to use editorial review.</p>}
        {process.env.STUDY_WRITE_LEARNING==="1" && job?.note===MISSING_LEARNING_SCOPE && !pending && <div>
          <p role="alert">{MISSING_LEARNING_SCOPE}</p>
          <form action={approveEarlierStudyAction.bind(null,outline.id,stored?.requestId || "")}>
            <button type="submit" className="btn">Generate once without recursive learning</button>
          </form>
        </div>}
        {settings ? <StudyWritingControls evidence={editorialEnabled(process.env) ? readScope(db,outline.example.link) : undefined} original={originalFormat(outline.example.format)} key={outline.id} outline={outline.id} settings={settings} ideas={ideas}
          journals={journal.filter(j=>j.body.trim()).map(j=>({id:j.id,label:j.day+" · "+j.body.slice(0,100)}))}
          pages={knowledge.filter(p=>index.eligible(p.notionId.toLowerCase())).map(p=>({id:p.notionId.toLowerCase(),title:p.title}))}
          previousRequest={stored?.requestId || ""} pending={Boolean(waitingSample)} recovery={Boolean(!invalidRequest && job?.note && job.note!==MISSING_LEARNING_SCOPE && job?.request_id && !String(job.note).startsWith("Another Write request"))}
          supported={process.env.STUDY_WRITE_CONTROLS==="1"} /> : ideas.length > 0 && <form action={patternAction}><input name="link" type="hidden" value={outline.example.link}/>
          <label>Idea for this outline <select name="idea"><option value="">Match my Journal and Idea Bank</option>{ideas.map(item => <option key={item.id} value={item.id}>{item.text}</option>)}</select></label>
          <button className="btn" type="submit">Open outline</button></form>}
        {conflict && <p role="alert">Another tab saved first. Your submitted text is saved here as a separate copy.</p>}
        <form action={saveStudyAction.bind(null, outline.id, outline.revision)}>
          <PatternDraft {...learningProps} revision={outline.revision} textCard={textCard} managedGeneration={controls} key={outline.id + ":" + outline.revision} loadHref={`?tab=write&outline=${outline.id}&load=1`} scope={`study:${outline.id}`} initial={outline.body} prefill={!outline.revision && (!outline.body || outline.body === buildStudyOutline(outline.example,outline.material))} steps={patternSteps(outline.example.how)} lines={notes} avatar={avatar}
            newInsight={outline.v3 && process.env.STUDY_WRITE_V === "3" && stored ? newStudyInsightAction.bind(null,outline.id,stored.requestId) : undefined}
            sample={stored?.sample} previousSampleLabel={previousSampleLabel} finalRejection={Boolean(invalidRequest)} sources={builtFrom(stored?.sources || [])} generate={studySampleAction.bind(null, outline.id)} send={sendStudyPost.bind(null,outline.id)}
            requestId={waitingSample?.requestId || str(job?.request_id)} pendingSample={Boolean(waitingSample)} startedAt={waitingSample?.createdAt} note={job?.note===MISSING_LEARNING_SCOPE ? "" : studyWriteNote(db,outline.id)} />
          {details?.acc_supplementary?.notes?.length ? <p className="hint" role="status">{details.acc_supplementary.notes.join(" ")}</p> : null}
          {(details || selection) && <StudyWriteDetails card={textCard} value={details} selection={selection} ideaType={str(explanation && explanation.idea_type)} patterns={(()=>{try{const parsed=JSON.parse(str(explanation && explanation.patterns)||"null");return Array.isArray(parsed)?parsed:undefined;}catch{return undefined;}})()} labels={{
            ...Object.fromEntries(knowledge.filter(page=>index.eligible(page.notionId.toLowerCase()))
              .map(page=>["notion:"+page.notionId.toLowerCase(),{label:page.title}])),
            ...JSON.parse(str(explanation && explanation.sources) || "{}"),
          }} />}
          <button className="btn" type="submit">Save draft</button>
        </form>
        {history.length>0 && <details><summary>Sample history ({history.length})</summary>{history.map((h,i)=>{const card=textCard && parseCardDraft(str(h.sample)); return <section key={i}>
          <p className="hint">{str(h.created_at)} · {str(h.request_id)}</p><p className="post-copy">{card ? cardCopy(card) : str(h.sample)}</p>
          <p className="hint">{builtFrom(JSON.parse(str(h.sources)))}</p>
        </section>;})}</details>}
      </section>
      <StudyPatternPanel db={db} example={outline.example} moves={details?.moves} collapseMoves={textCard} />
    </section> : <WriteForm action={draftAction}>
      <section className="card stack">
        {draft.pattern ? <p className="field">Pattern I chose <span className="tag">from the card you tapped</span><strong>{draft.pattern}</strong></p> : null}
        <input type="hidden" name="pattern" defaultValue={draft.pattern} />
        {picked && exampleHref ? (
          <p className="source-line">Example: @{picked.handle}{picked.badge ? ` · ${picked.badge}` : ""} · <a href={exampleHref} target="_blank" rel="noopener noreferrer">open on X</a><input type="hidden" name="source" value={exampleHref} /></p>
        ) : <input type="hidden" name="source" value={draft.source} />}
        <div className="field">
          <span>My draft in my words <span className="tag">you</span></span>
          {draft.pattern ? (
            <>
              <PatternDraft {...learningProps} steps={steps} lines={notes} key={"main:" + draft.draft} requestId={waitingSample?.requestId} initial={draft.draft} prefill={!draft.draft} sample={stored?.sample} sources={builtFrom(stored?.sources || [])} example={stored?.example} pendingSample={Boolean(waitingSample)} startedAt={waitingSample?.createdAt || ""} note={sampleNote(getDb())} avatar={avatar} sentText={sent?.text || ""} waiting={sent?.status === "waiting"} confirmedUrl={sent?.status === "confirmed" ? sent.url : ""} />
            </>
          ) : (
            <>
              <SampleLive pending={Boolean(waitingSample)} startedAt={waitingSample?.createdAt || ""} note={sampleNote(getDb())} />
              <DraftBox key={draft.draft} initial={draft.draft} avatar={avatar} sentText={sent?.text || ""} waiting={sent?.status === "waiting"} confirmedUrl={sent?.status === "confirmed" ? sent.url : ""} />
            </>
          )}
        </div>
        <BackedField label="Reader this post is for" name="reader" value={draft.reader || compass.reach} options={[compass.reach, compass.struggle, compass.bring, compass.newsletter, compass.mine, compass.proof]} />
        <BackedField label="My raw thought" name="thought" value={draft.thought} options={notes.map((line) => line.text)} />
        <details className="optional-lines">
          <summary>Optional lines</summary>
          <label className="field">Possible opening<textarea name="opening" rows={2} defaultValue={draft.opening} /></label>
          <label className="field">A stranger reading this will learn or be able to try<input name="learn" defaultValue={draft.learn} /></label>
        </details>
        <fieldset>
          <legend>Newsletter CTA?</legend>
          {[["none", "None"], ["soft", "Soft relevant invitation"], ["link", "Link to a resource that actually exists"]].map(([value, label]) => (
            <label key={value} className="check-row"><input type="radio" name="cta" value={value} defaultChecked={draft.cta === value} /> <span>{label}</span></label>
          ))}
        </fieldset>
        <div className="tool-row">
          <button className="btn" type="submit" name="next" value="write">Save draft</button>
        </div>
      </section>
      <aside className="stack">
        <section className="card">
          <h2>The pattern, from your best post</h2>
          {draft.pattern ? <p><strong>{draft.pattern}</strong></p> : <p>Tap a pattern above.</p>}
          {how ? <p>{how}</p> : null}
          {picked?.example ? <p className="quote brief">{picked.example}</p> : null}
          {draft.patternFrom ? <p className="hint">{draft.patternFrom}</p> : null}
        </section>
        <section className="card">
          <h2>Content quality check</h2>
          <div className="check-list">
            {CHECKS.map((label, index) => (
              <label key={label} className="check-row"><input type="checkbox" name={`check${index}`} defaultChecked={draft.checks[index]} /> <span>{label}</span></label>
            ))}
          </div>
          <p className="hint">You can request a sample and choose whether to use it.</p>
        </section>
        <button className="text-link" formAction={discardDraftAction} value="discard" type="submit">Discard draft</button>
      </aside>
    </WriteForm>}
    </div>
  );
}

function Sent({ sends }: { sends: ReturnType<typeof listSends> }) {
  return (
    <section className="card stack">
      <h2>Publishing history</h2>
      {!sends.length ? <p>Nothing sent yet. Write the post, then tap Post on X.</p> : null}
      {sends.map((send) => (
        <article key={send.id} className="stack">
          <p>{send.text}</p>
          {send.status === "confirmed" && send.url ? <a href={send.url} target="_blank" rel="noopener noreferrer">{send.url}</a> : <p className="hint">sent to X, waiting for sync</p>}
        </article>
      ))}
    </section>
  );
}

function BackedField({ label, name, value, options }: { label: string; name: string; value: string; options: string[] }) {
  const choices = [...new Set(options.map((item) => item.trim()).filter(Boolean))];
  if (value.trim() && !choices.includes(value.trim())) choices.unshift(value.trim());
  if (!choices.length) return <input type="hidden" name={name} value="" />;
  const selected = value.trim() && choices.includes(value.trim()) ? value.trim() : "";
  return (
    <label className="field">{label}
      <select name={name} defaultValue={selected}>
        <option value="">Choose</option>
        {choices.map((item) => <option key={item} value={item}>{item.replace(/\s+/g, " ").slice(0, 80)}</option>)}
      </select>
    </label>
  );
}

function WeekCard({ post, ratio }: { post: ReturnType<typeof savedPosts>[number]; ratio?: number }) {
  const badge = ratio != null ? `${ratio.toFixed(2)}×` : "";
  return (
    <article className="week-card">
      <div className="identity">
        {post.avatar ? <img className="avatar" src={post.avatar} alt="" /> : <span className="avatar">V</span>}
        <div>
          <strong>Vaibhav</strong>
          <p className="hint">@VaibhavCreates</p>
        </div>
      </div>
      {post.textState !== "full" && <small className="hint">preview only</small>}
      <p className="post-copy clamp">{post.text}</p>
      <div className="study-foot">
        {post.likes == null ? null : <span>{post.likes} likes</span>}
        {post.views == null ? null : <span>{post.views.toLocaleString("en-US")} views</span>}
        {post.usual == null ? null : <span>usual {post.usual.toLocaleString("en-US")}</span>}
        {badge ? <span className="x-badge">{badge}</span> : null}
        {post.example ? <span className="tag">Example data</span> : null}
      </div>
    </article>
  );
}

function Weekly({ facts, saved, next }: { facts: ReturnType<typeof weeklyFacts>; saved: ReturnType<typeof weeklyOf>; next: string }) {
  return (
    <div className="split">
      <div className="stack">
        <p className="kicker">Week of {facts.weekStart} to {facts.weekEnd}</p>
        {facts.published.some((post) => post.example) ? <p className="tag">Example data</p> : null}
        {facts.empty ? <section className="card"><p>Nothing synced yet this week</p></section> : (
          <>
            <section className="card stack">
              <h2>What I published</h2>
              <div className="week-list">{facts.published.map((post) => <WeekCard key={post.id} post={post} ratio={post.views != null && post.usual ? post.views / post.usual : undefined} />)}</div>
            </section>
            <section className="card stack">
              <h2>What got attention</h2>
              {facts.attention.length ? <div className="week-list">{facts.attention.map((post) => <WeekCard key={post.id} post={post} ratio={post.views != null && post.usual ? post.views / post.usual : undefined} />)}</div> : <p>No post has views or replies yet.</p>}
            </section>
            <section className="card stack">
              <h2>What brought conversations</h2>
              {facts.conversations.length ? facts.conversations.map((person) => <p key={person.handle}>{person.name} @{person.handle}</p>) : <p>No conversations recorded this week.</p>}
            </section>
            <section className="card stack">
              <h2>What surprised me</h2>
              {facts.positive ? <WeekCard post={facts.positive.post} ratio={facts.positive.ratio} /> : <p>No post above his usual.</p>}
              {facts.negative ? <WeekCard post={facts.negative.post} ratio={facts.negative.ratio} /> : <p>No post under his usual.</p>}
            </section>
            {facts.questions.length ? (
              <form action={weeklyAction} className="card stack">
                <WeekChoices questions={facts.questions} answers={saved.answers} notes={saved.notes} />
                <button className="btn primary" type="submit">Save this week</button>
              </form>
            ) : null}
          </>
        )}
      </div>
      <aside className="card stack">
        <h2>Next week's theme · from Brand Strategist</h2>
        <p>{next || "No theme set this week"}</p>
        <h2>Best this week</h2>
        {facts.best ? <WeekCard post={facts.best} ratio={facts.best.views != null && facts.best.usual ? facts.best.views / facts.best.usual : undefined} /> : <p>No best yet.</p>}
        {facts.best ? <Link className="btn" href="/content?tab=repurpose">Repurpose</Link> : null}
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
        {slots.some(Boolean) ? labels.map((label, index) => (
          slots[index] ? <p key={label}>{index + 1} / {label}<br />{slots[index]}<input type="hidden" name={`slot${index}`} value={slots[index]} /></p> : <input key={label} type="hidden" name={`slot${index}`} value="" />
        )) : <p>No outline saved yet.</p>}
        <button className="btn primary" type="submit" name="intent" value="write">Send outline to Write</button>
      </form>
    </div>
  );
}
