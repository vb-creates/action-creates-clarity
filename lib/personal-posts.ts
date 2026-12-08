import type { DB } from "./db";
import { mediaList, textSimilarity, type MediaItem } from "./content";
import { createArticleProject, listEducation, openArticleRequest, setArticleEducation } from "./article-store";
import { articleStatusLabel } from "./article-status";
import { istDate, istStamp, shiftDay } from "./ist";
import { all, get, getSetting, str } from "./sql";
import { ensurePublishedPerformance } from "./published-performance";
import { winnerLearning } from "./winner-learning";
import { myPostSyncStatus } from "./my-post-sync";
import { winnerNewsletterEvidence, winnerPresentation } from "./winner-visual";

// Age is capture time minus created_at. A post under this age when its reach
// was measured has not finished collecting reach, so it is shown and not ranked.
// The usual-reach median uses only posts captured at or after this age.
export const MIN_COMPARE_HOURS = 24;
export const MIN_BASELINE_POSTS = 5;
export const PARAPHRASE_OVERLAP = 0.72;
export const REACH_WINDOWS = [7, 14, 30, 90, "all"] as const;
export type ReachWindow = (typeof REACH_WINDOWS)[number];

export type HoldReason = "" | "young" | "unmeasured" | "undated" | "uncaptured" | "no_baseline" | "thin_baseline";

export type WinnerRewrite = { angle: string; text: string; createdAt: string };

export type WinnerCard = {
  id: string;
  text: string;
  avatar: string;
  media: MediaItem[];
  presentation: ReturnType<typeof winnerPresentation>;
  url: string;
  createdAt: string;
  ageHours: number | null;
  reach: number | null;
  replies: number | null;
  reposts: number | null;
  likes: number | null;
  bookmarks: number | null;
  signups: number | null;
  measuredAt: string;
  usualReach: number | null;
  ratio: number | null;
  hold: HoldReason;
  rank: number | null;
  worthwhile: boolean;
  revisitOn: string;
  due: boolean;
  articleId: number;
  educationId: number;
  educationTitle: string;
  educationAsset: string;
  pending: boolean;
  pendingLabel: string;
  note: string;
  rewrites: WinnerRewrite[];
  textState: string;
  variations: {postId:string;draftId:number;comparison:string;presentation:string;newsletter:ReturnType<typeof winnerNewsletterEvidence>;
    reach:number|null;bookmarks:number|null;reposts:number|null; measuredAt:string}[];
};

export type WinnersBoard = {
  window: ReachWindow;
  today: string;
  baselineNote: string;
  canRank: boolean;
  measuredAt: string;
  usualReach: number | null;
  baselineN: number | null;
  pendingRequest: { requestId: string; status: string } | null;
  due: WinnerCard[];
  ranked: WinnerCard[];
  held: WinnerCard[];
  marked: WinnerCard[];
  older: WinnerCard[];
  education: { id: number; title: string; asset: string; active: boolean }[];
  query: string;
  learning: Pick<ReturnType<typeof winnerLearning>, "ideas"|"structures">;
  sync: ReturnType<typeof myPostSyncStatus>;
  automaticCheckedAt: string;
  automaticError: string;
};

type BaselineKind = "ok" | "no_baseline" | "thin_baseline";

// Age at the measurement snapshot. An empty or unparseable capture time, or a
// capture time before the post, is not given a substitute clock.
export function captureAgeHours(createdAt: string, measuredAt: string): number | null {
  if (!createdAt.trim() || !measuredAt.trim()) return null;
  const created = Date.parse(createdAt);
  const measured = Date.parse(measuredAt);
  if (!Number.isFinite(created) || !Number.isFinite(measured) || measured < created) return null;
  return (measured - created) / 36e5;
}

function median(values: number[]): number | null {
  const numbers = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!numbers.length) return null;
  const mid = Math.floor(numbers.length / 2);
  return numbers.length % 2 ? numbers[mid] : (numbers[mid - 1] + numbers[mid]) / 2;
}

export function reachWindow(value: string | undefined): ReachWindow {
  return REACH_WINDOWS.find(window=>String(window)===value) ?? 30;
}

export function ensurePersonalPosts(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS personal_post_work (
      post_id TEXT PRIMARY KEY,
      worthwhile INTEGER NOT NULL DEFAULT 0,
      worthwhile_at TEXT NOT NULL DEFAULT '',
      revisit_on TEXT NOT NULL DEFAULT '',
      article_id INTEGER NOT NULL DEFAULT 0,
      education_id INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS personal_rewrites (
      id INTEGER PRIMARY KEY,
      post_id TEXT NOT NULL,
      request_id TEXT NOT NULL UNIQUE,
      angle TEXT NOT NULL DEFAULT '',
      text TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS personal_rewrites_post ON personal_rewrites(post_id, id);
  `);
}

export function holdCopy(hold: HoldReason): string {
  switch (hold) {
    case "young":
      return "Too new when reach was measured. It was under 24 hours old, so this post is not ranked.";
    case "unmeasured":
      return "Reach has not been measured, so this post is not ranked.";
    case "undated":
      return "The post time is missing, so this post is not ranked.";
    case "uncaptured":
      return "No capture time was stored with this reach, so this post is not ranked.";
    case "no_baseline":
      return "No stored post was captured at 24 hours or older, so this post is not ranked.";
    case "thin_baseline":
      return "Too few posts were captured at 24 hours or older, so this post is not ranked.";
    default:
      return "";
  }
}

export function ratioCopy(ratio: number): string {
  const rounded = Math.round(ratio * 10) / 10;
  const relation = ratio >= 1 ? "Above usual reach" : "Under usual reach";
  return `${relation}, ${rounded}×`;
}

export function rewriteRepeats(original: string, next: string): boolean {
  return textSimilarity(original, next) >= PARAPHRASE_OVERLAP;
}

function num(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function baselineOf(posts: PostRow[]): { rate: number | null; n: number; kind: BaselineKind } {
  const rates = posts.flatMap((post) => {
    const age = captureAgeHours(post.createdAt, post.measuredAt);
    if (age == null || age < MIN_COMPARE_HOURS || post.reach == null) return [];
    return [post.reach / age];
  });
  if (!rates.length) return { rate: null, n: 0, kind: "no_baseline" };
  if (rates.length < MIN_BASELINE_POSTS) return { rate: null, n: rates.length, kind: "thin_baseline" };
  const rate = median(rates);
  if (rate == null || rate <= 0) return { rate: null, n: rates.length, kind: "no_baseline" };
  return { rate, n: rates.length, kind: "ok" };
}

function baselineNote(base: ReturnType<typeof baselineOf>): string {
  const tail = " Comparison uses each post's age when its reach was captured, not its age today. Posts with no capture time are left out. Reach means impressions, not subscribers.";
  if (base.kind === "no_baseline") return `No stored post was captured at ${MIN_COMPARE_HOURS} hours or older, so these posts are not ranked.${tail}`;
  if (base.kind === "thin_baseline") return `Only ${base.n} posts were captured at ${MIN_COMPARE_HOURS} hours or older, which is too few to rank. At least ${MIN_BASELINE_POSTS} are required.${tail}`;
  return `Usual reach is the median impressions per hour from ${base.n} posts captured at ${MIN_COMPARE_HOURS} hours or older.${tail}`;
}

function postDay(createdAt: string): string {
  const ms = Date.parse(createdAt);
  if (!Number.isFinite(ms)) return "";
  return istDate(new Date(ms));
}

type Work = { worthwhile: boolean; revisitOn: string; articleId: number; educationId: number; note: string };
type PostRow = {
  id: string;
  text: string;
  avatar: string;
  media: MediaItem[];
  createdAt: string;
  reach: number | null;
  replies: number | null;
  reposts: number | null;
  likes: number | null;
  bookmarks: number | null;
  signups: number | null;
  measuredAt: string;
  textState: string;
};

function postsOf(db: DB): PostRow[] {
  return all(db, `SELECT id, text, created_at, views, replies, reposts, likes, bookmarks, signups, measured_at, text_state, avatar_url, images
    FROM content_posts WHERE removed=0 AND example=0 AND trim(text)!=''`).map((row) => ({
    id: str(row.id),
    text: str(row.text),
    avatar: str(row.avatar_url),
    media: mediaList(row.images),
    createdAt: str(row.created_at),
    reach: num(row.views),
    replies: num(row.replies),
    reposts: num(row.reposts),
    likes: num(row.likes),
    bookmarks: num(row.bookmarks),
    signups: num(row.signups),
    measuredAt: str(row.measured_at),
    textState: str(row.text_state),
  }));
}

function workMap(db: DB): Map<string, Work> {
  const map = new Map<string, Work>();
  for (const row of all(db, "SELECT * FROM personal_post_work")) {
    map.set(str(row.post_id), {
      worthwhile: Number(row.worthwhile) === 1,
      revisitOn: str(row.revisit_on),
      articleId: Number(row.article_id || 0),
      educationId: Number(row.education_id || 0),
      note: str(row.note),
    });
  }
  return map;
}

function rewritesOf(db: DB): Map<string, WinnerRewrite[]> {
  const map = new Map<string, WinnerRewrite[]>();
  for (const row of all(db, "SELECT post_id, angle, text, created_at FROM personal_rewrites ORDER BY id DESC")) {
    const id = str(row.post_id);
    const list = map.get(id) || [];
    list.push({ angle: str(row.angle), text: str(row.text), createdAt: str(row.created_at) });
    map.set(id, list);
  }
  return map;
}

function postUrl(id: string): string {
  return /^\d+$/.test(id) ? `https://x.com/VaibhavCreates/status/${id}` : "";
}

function touch(db: DB, postId: string, fields: Record<string, string | number>, now: Date): void {
  const current = get(db, "SELECT post_id FROM personal_post_work WHERE post_id=?", [postId]);
  const stamp = istStamp(now);
  if (!current) {
    db.prepare(`INSERT INTO personal_post_work(post_id, worthwhile, worthwhile_at, revisit_on, article_id, education_id, note, updated_at)
      VALUES(?,?,?,?,?,?,?,?)`).run(
      postId,
      Number(fields.worthwhile || 0),
      str(fields.worthwhile_at),
      str(fields.revisit_on),
      Number(fields.article_id || 0),
      Number(fields.education_id || 0),
      str(fields.note),
      stamp,
    );
    return;
  }
  const sets = ["updated_at=?"];
  const params: (string | number)[] = [stamp];
  for (const [key, value] of Object.entries(fields)) {
    sets.push(`${key}=?`);
    params.push(value);
  }
  params.push(postId);
  db.prepare(`UPDATE personal_post_work SET ${sets.join(", ")} WHERE post_id=?`).run(...params);
}

function ownedPost(db: DB, postId: string): boolean {
  return /^\d+$/.test(postId) && Boolean(get(db, "SELECT id FROM content_posts WHERE id=? AND removed=0 AND trim(text)!=''", [postId]));
}

export function setWorthwhile(db: DB, postId: string, on: boolean, now = new Date()): boolean {
  ensurePersonalPosts(db);
  if (!ownedPost(db, postId)) return false;
  touch(db, postId, { worthwhile: on ? 1 : 0, worthwhile_at: on ? istStamp(now) : "" }, now);
  return true;
}

export function setRevisit(db: DB, postId: string, day: string, now = new Date()): boolean {
  ensurePersonalPosts(db);
  if (!ownedPost(db, postId)) return false;
  if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  touch(db, postId, { revisit_on: day }, now);
  return true;
}

export function setPostNote(db: DB, postId: string, note: string, now = new Date()): void {
  ensurePersonalPosts(db);
  if (!ownedPost(db, postId)) return;
  touch(db, postId, { note }, now);
}

export function linkPostEducation(db: DB, postId: string, educationId: number, now = new Date()): boolean {
  ensurePersonalPosts(db);
  if (!ownedPost(db, postId)) return false;
  if (educationId && !get(db, "SELECT id FROM education_projects WHERE id=?", [educationId])) return false;
  touch(db, postId, { education_id: educationId }, now);
  const articleId = Number(get(db, "SELECT article_id FROM personal_post_work WHERE post_id=?", [postId])?.article_id || 0);
  if (articleId && get(db, "SELECT id FROM article_projects WHERE id=?", [articleId])) setArticleEducation(db, articleId, educationId);
  return true;
}

export function developPost(db: DB, postId: string, now = new Date()): number {
  ensurePersonalPosts(db);
  if (!ownedPost(db, postId)) return 0;
  const existing = Number(get(db, "SELECT article_id FROM personal_post_work WHERE post_id=?", [postId])?.article_id || 0);
  if (existing && get(db, "SELECT id FROM article_projects WHERE id=?", [existing])) return existing;
  const educationId = Number(get(db, "SELECT education_id FROM personal_post_work WHERE post_id=?", [postId])?.education_id || 0);
  const id = createArticleProject(db, now);
  db.prepare("UPDATE article_projects SET source_post_id=?, updated_at=? WHERE id=?").run(postId, istStamp(now), id);
  if (educationId) setArticleEducation(db, id, educationId);
  touch(db, postId, { article_id: id }, now);
  return id;
}

export function saveRewrite(db: DB, postId: string, requestId: string, angle: string, text: string, now = new Date()): void {
  ensurePersonalPosts(db);
  const stamp = istStamp(now);
  db.prepare("INSERT INTO personal_rewrites(post_id, request_id, angle, text, created_at) VALUES(?,?,?,?,?) ON CONFLICT(request_id) DO NOTHING")
    .run(postId, requestId, angle, text, stamp);
  setPostNote(db, postId, "", now);
}

export type SourcePostBrief = {
  id: string;
  url: string;
  text: string;
  created_at: string;
  reach: number | null;
  replies: number | null;
  reposts: number | null;
  likes: number | null;
  bookmarks: number | null;
  usual_reach: number | null;
  reach_ratio: number | null;
  measured_at: string;
  comparable: boolean;
};

export function sourcePostBrief(db: DB, postId: string, now = new Date()): SourcePostBrief | null {
  if (!/^\d+$/.test(postId)) return null;
  const posts = postsOf(db);
  const post = posts.find((item) => item.id === postId);
  if (!post) return null;
  const base = baselineOf(posts);
  const age = captureAgeHours(post.createdAt, post.measuredAt);
  const comparable = base.kind === "ok" && age != null && age >= MIN_COMPARE_HOURS && post.reach != null;
  const ratio = comparable && base.rate ? (post.reach! / age!) / base.rate : null;
  return {
    id: `post:${post.id}`,
    url: postUrl(post.id),
    text: post.text,
    created_at: post.createdAt,
    reach: post.reach,
    replies: post.replies,
    reposts: post.reposts,
    likes: post.likes,
    bookmarks: post.bookmarks,
    usual_reach: base.rate,
    reach_ratio: ratio,
    measured_at: post.measuredAt,
    comparable,
  };
}

export type ResonantPost = SourcePostBrief & { marked: boolean; why: "above_usual_reach" | "marked_worthwhile"; excerpt: string };

export function resonantForBrief(db: DB, now = new Date()): ResonantPost[] {
  ensurePersonalPosts(db);
  const board = personalWinners(db, 30, now, "", false);
  const cards = [...board.due, ...board.ranked, ...board.held, ...board.marked, ...board.older];
  const picked = new Map<string, ResonantPost>();
  const add = (card: WinnerCard, why: ResonantPost["why"]) => {
    if (picked.has(card.id) || picked.size >= 8) return;
    const brief = sourcePostBrief(db, card.id, now);
    if (!brief) return;
    const excerpt = brief.text.replace(/\s+/g, " ").trim().slice(0, 280);
    picked.set(card.id, { ...brief, text: excerpt, excerpt, marked: card.worthwhile, why });
  };
  const winners = cards.filter((card) => card.ratio != null && card.ratio >= 1).sort((a, b) => (b.ratio || 0) - (a.ratio || 0));
  for (const card of winners.slice(0, 6)) add(card, "above_usual_reach");
  for (const card of cards) if (card.worthwhile) add(card, "marked_worthwhile");
  return [...picked.values()];
}

export function personalWinners(db: DB, window: ReachWindow, now = new Date(), search="", includeLearning=true): WinnersBoard {
  ensurePersonalPosts(db);
  const today = istDate(now);
  const start = window==="all" ? "" : shiftDay(today, 1 - window);
  const stored = postsOf(db);
  const published = new Map(stored.map(post => [post.id,post]));
  const query=search.trim().slice(0,160);
  const displayed=query ? stored.filter(post=>post.text.toLowerCase().includes(query.toLowerCase())) : stored;
  const learning=includeLearning ? (()=>{
    ensurePublishedPerformance(db);
    return winnerLearning(db,stored,new Set(displayed.filter(post=>{
      const day=postDay(post.createdAt);
      return !!day && day>=start && day<=today;
    }).map(post=>post.id)));
  })() : undefined;
  const base = baselineOf(stored);
  const canRank = base.kind === "ok";
  const work = workMap(db);
  const rewrites = rewritesOf(db);
  const education = listEducation(db);
  const educationById = new Map(education.map((item) => [item.id, item]));
  const open = openArticleRequest(db);
  const rewriteOpen = open?.purpose === "post_rewrite" ? open : null;
  const cards = displayed.map((post) => {
    const day = postDay(post.createdAt);
    const age = captureAgeHours(post.createdAt, post.measuredAt);
    const row = work.get(post.id);
    const project = educationById.get(row?.educationId || 0);
    let hold: HoldReason = "";
    if (!day) hold = "undated";
    else if (age == null) hold = "uncaptured";
    else if (age < MIN_COMPARE_HOURS) hold = "young";
    else if (post.reach == null) hold = "unmeasured";
    else if (!canRank) hold = base.kind === "thin_baseline" ? "thin_baseline" : "no_baseline";
    const ratio = hold === "" && base.rate && age ? (post.reach! / age) / base.rate : null;
    const revisitOn = row?.revisitOn || "";
    return {
      id: post.id,
      text: post.text,
      avatar:post.avatar,
      media:post.media,
      presentation:winnerPresentation(post.media),
      url: postUrl(post.id),
      createdAt: post.createdAt,
      ageHours: age,
      reach: post.reach,
      replies: post.replies,
      reposts: post.reposts,
      likes: post.likes,
      bookmarks: post.bookmarks,
      signups: post.signups,
      measuredAt: post.measuredAt,
      usualReach: base.rate,
      ratio,
      hold,
      rank: null as number | null,
      worthwhile: row?.worthwhile || false,
      revisitOn,
      due: Boolean(revisitOn) && revisitOn <= today,
      articleId: row?.articleId && get(db, "SELECT id FROM article_projects WHERE id=?", [row.articleId]) ? row.articleId : 0,
      educationId: project ? project.id : 0,
      educationTitle: project?.title || "",
      educationAsset: project?.asset || "",
      pending: rewriteOpen?.postId === post.id,
      pendingLabel: rewriteOpen?.postId === post.id ? articleStatusLabel(rewriteOpen.status, rewriteOpen.errorDetail) : "",
      note: row?.note || "",
      rewrites: rewrites.get(post.id) || [],
      textState: post.textState,
      variations: learning?.variations.filter(item=>item.original===post.id).map(item=>{
        const original=learning.observations.get(post.id);
        const matched=learning.observations.get(item.postId)?.filter(variant=>original?.some(source=>source.age===variant.age)).at(-1);
        const change=original?.find(source=>source.age===matched?.age);
        const record=published.get(item.postId);
        return {postId:item.postId,draftId:item.draftId,
          presentation:winnerPresentation(record?.media || []).label,
          reach:record?.reach ?? null, bookmarks:record?.bookmarks ?? null, reposts:record?.reposts ?? null, measuredAt:record?.measuredAt ?? "",
          newsletter:winnerNewsletterEvidence(db,item.draftId),
          comparison:matched && change ?
          `${matched.age} reach · ${change.ratio.toFixed(1)}× original → ${matched.ratio.toFixed(1)}× variation` : "Waiting for comparable reach"};
      }) ?? [],
      inWindow: window==="all" || Boolean(day) && day >= start && day <= today,
    };
  });
  const comparable = cards.filter((card) => card.inWindow && card.hold === "").sort((a, b) => (b.ratio || 0) - (a.ratio || 0) || (b.reach || 0) - (a.reach || 0) || a.id.localeCompare(b.id));
  comparable.forEach((card, index) => { card.rank = index + 1; });
  const due = cards.filter((card) => card.due).sort((a, b) => a.revisitOn.localeCompare(b.revisitOn) || b.createdAt.localeCompare(a.createdAt));
  const dueIds = new Set(due.map((card) => card.id));
  const ranked = comparable.filter((card) => !dueIds.has(card.id));
  const held = cards.filter((card) => card.inWindow && card.hold !== "" && !dueIds.has(card.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const shown = new Set([...due, ...ranked, ...held].map((card) => card.id));
  const marked = cards.filter((card) => card.worthwhile && !shown.has(card.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  for (const card of marked) shown.add(card.id);
  const older = cards.filter((card) => !card.inWindow && !shown.has(card.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return {
    window,
    today,
    baselineNote: baselineNote(base),
    canRank,
    measuredAt: getSetting(db, "content_metrics_at"),
    usualReach: base.rate,
    baselineN: base.n,
    pendingRequest: rewriteOpen ? { requestId: rewriteOpen.requestId, status: rewriteOpen.status } : null,
    due,
    ranked,
    held,
    marked,
    older,
    query,
    sync:myPostSyncStatus(db,now),
    automaticCheckedAt:getSetting(db,"my_posts_background_checked_at"),
    automaticError:getSetting(db,"my_posts_background_error"),
    learning:{ideas:learning?.ideas ?? [],structures:learning?.structures ?? []},
    education: education.map((item) => ({ id: item.id, title: item.title, asset: item.asset, active: item.active })),
  };
}
