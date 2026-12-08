import { writerSample } from "./text-card";
import { spawnSync } from "node:child_process";
import type { DB } from "./db";
import { acceptsDiscoveryDelivery, archivedDiscoveryPosts, discoveryRefreshAt, discoveryWindowKind, emptySkipCounts, freshDiscoveryBatch, generatedBeforeReset, noteResetSkips, peopleResetAt, tallyResetStamp, type ResetSkipCounts } from "./discovery";
import { acceptStudyFeed } from "./study-feed";
import { importMyPostsDelivery } from "./content";
import { MY_POST_FEED } from "./my-post-sync";
import fs from "node:fs";
import path from "node:path";

export const FEED_LABEL = "acc-feed";
export const REPLY_SYNC_ISSUE = "acc-feed/vb_replies_sync.json";
const REPLY_SYNC_ISSUE_NUMBER = 24; // Issue #7 is a legacy copy with the same title.
export const FEED_ISSUE_TITLES = [
  "acc-feed/network5_pool.json",
  REPLY_SYNC_ISSUE,
  "acc-feed/suggested_replies.json",
  "acc-feed/my_post_comments.json",
  "acc-feed/my_posts.json",
  "acc-feed/outliers.json",
  "acc-feed/trending.json",
  "acc-feed/weekly_theme.json",
  "acc-feed/write_sample.json",
] as const;

export const WRITE_SAMPLE_ISSUE = "acc-feed/write_sample.json";

export type WriteSampleBody = {
  rawV3?: Record<string,unknown>;
  draft_format?: string;
  generated_at: string;
  request_id: string;
  pattern: string;
  sample: string;
  sources: string[];
};

const PEOPLE_FEED_ISSUES = new Set([
  "acc-feed/network5_pool.json",
  REPLY_SYNC_ISSUE,
  "acc-feed/suggested_replies.json",
]);

const ISSUE_URL = "https://api.github.com/repos/vb-creates/action-creates-clarity/issues?labels=acc-feed&state=open&per_page=20";
const MAX_BODY = 60000;

export type FeedIssue = { number?: number; title?: string; body?: string };

function isCurrentFeedIssue(issue: FeedIssue) {
  return issue.title !== REPLY_SYNC_ISSUE || issue.number === REPLY_SYNC_ISSUE_NUMBER;
}

export function githubToken(env: Partial<NodeJS.ProcessEnv>, credential: (input: string) => string = gitCredential): string {
  const configured = env.GITHUB_TOKEN?.trim() || "";
  if (configured) return configured;
  return credential("protocol=https\nhost=github.com\n\n");
}

export function gitCredential(input: string): string {
  try {
    const result = spawnSync("git", ["credential", "fill"], {
      input,
      encoding: "utf8",
      timeout: 5000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    const match = /^password=(.*)$/m.exec(result.stdout || "");
    return match?.[1]?.trim() || "";
  } catch {
    return "";
  }
}

export function compactFeedBody(title: string, value: { generated_at?: string; vb_replies?: Array<{ reply_created_at?: string }> }): string {
  const copy = JSON.parse(JSON.stringify(value)) as { vb_replies?: Array<{ reply_created_at?: string }> };
  let text = JSON.stringify(copy);
  if (text.length <= MAX_BODY || !title.endsWith("vb_replies_sync.json") || !Array.isArray(copy.vb_replies)) return text;
  copy.vb_replies.sort((a, b) => String(a.reply_created_at || "").localeCompare(String(b.reply_created_at || "")));
  while (copy.vb_replies.length && JSON.stringify(copy).length > MAX_BODY) copy.vb_replies.shift();
  return JSON.stringify(copy);
}

function newer(next: string, previous: string): boolean {
  const left = Date.parse(next);
  const right = Date.parse(previous);
  if (!Number.isFinite(left)) return false;
  if (!Number.isFinite(right)) return true;
  return left > right;
}

function readJson(file: string): Record<string, unknown> | null {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function destination(root: string, title: string): string {
  if (title.endsWith("suggested_replies.json")) return path.join(root, "data", "suggested_replies.json");
  return path.join(root, "data", "import", "feed", path.basename(title));
}

function mergeSuggestions(previous: Record<string, unknown> | null, incoming: Record<string, unknown>): Record<string, unknown> {
  const prevDay = String(previous?.date || previous?.generated_at || "").slice(0, 10);
  const nextDay = String(incoming.date || incoming.generated_at || "").slice(0, 10);
  if (!previous || (prevDay && nextDay && prevDay !== nextDay)) return incoming;
  const before = (previous.by_post_id || {}) as Record<string, unknown>;
  const after = (incoming.by_post_id || {}) as Record<string, unknown>;
  return { ...incoming, by_post_id: { ...before, ...after } };
}

function filterPeoplePayload(db: DB, title: string, parsed: Record<string, unknown>): { body: Record<string, unknown>; counts: ResetSkipCounts } {
  const counts = emptySkipCounts();
  if (!peopleResetAt(db)) return { body: parsed, counts };
  if (title.endsWith("network5_pool.json") && Array.isArray(parsed.pool)) {
    const batch = String(parsed.generated_at || "");
    const tagged = parsed.pool.some((person) => person && typeof person === "object" && String((person as { pillar?: unknown }).pillar || "").trim());
    const pool = freshDiscoveryBatch(db, batch, tagged)
      ? parsed.pool.filter((person) => {
        if (!person || typeof person !== "object" || !String((person as { pillar?: unknown }).pillar || "").trim()) return false;
        const post = (person as { recent_post?: { created_at?: unknown } }).recent_post;
        const window = discoveryWindowKind(post?.created_at, batch);
        if (window === "missing") { counts.missing += 1; return false; }
        if (window === "old") { counts.window += 1; return false; }
        return true;
      })
      : [];
    return { body: { ...parsed, pool, reset_excluded: counts }, counts };
  }
  if (title.endsWith("vb_replies_sync.json")) {
    const vb = Array.isArray(parsed.vb_replies) ? parsed.vb_replies.filter((reply) => tallyResetStamp(db, (reply as { reply_created_at?: unknown })?.reply_created_at, counts)) : parsed.vb_replies;
    const back = Array.isArray(parsed.replies_to_vb) ? parsed.replies_to_vb.filter((reply) => tallyResetStamp(db, (reply as { created_at?: unknown })?.created_at, counts)) : parsed.replies_to_vb;
    return { body: { ...parsed, vb_replies: vb, replies_to_vb: back, reset_excluded: counts }, counts };
  }
  if (title.endsWith("suggested_replies.json") && parsed.by_post_id && typeof parsed.by_post_id === "object" && !Array.isArray(parsed.by_post_id)) {
    const kept: Record<string, unknown> = {};
    for (const [id, value] of Object.entries(parsed.by_post_id as Record<string, unknown>)) {
      const stamp = value && typeof value === "object"
        ? (value as { created_at?: unknown; post_created_at?: unknown }).created_at || (value as { post_created_at?: unknown }).post_created_at
        : "";
      if (tallyResetStamp(db, stamp, counts)) kept[id] = value;
    }
    return { body: { ...parsed, by_post_id: kept, reset_excluded: counts }, counts };
  }
  return { body: parsed, counts };
}

export function applyFeedIssues(issues: FeedIssue[], root: string, db?: DB): { applied: string[]; error: string; resetExcluded: ResetSkipCounts } {
  const applied: string[] = [];
  const resetExcluded = emptySkipCounts();
  let error = "";
  for (const issue of issues) {
    const title = String(issue.title || "");
    if (!isCurrentFeedIssue(issue) || !FEED_ISSUE_TITLES.includes(title as (typeof FEED_ISSUE_TITLES)[number])) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(String(issue.body || "").trim()) as Record<string, unknown>;
    } catch {
      error = "Couldn't read one result. Previous data was kept.";
      continue;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    if (title===MY_POST_FEED && db && !importMyPostsDelivery(db,parsed)) {
      error="Published-post delivery was invalid. Your existing posts were kept.";
      continue;
    }
    if (title === "acc-feed/outliers.json") {
      if ("schema_version" in parsed || "request_id" in parsed || "creator_results" in parsed || parsed.fixture) {
        if (db && acceptStudyFeed(db,parsed,String(issue.body).length)) applied.push(title);
        continue; // SQLite is the authoritative v2 cache. Never replace the legacy feed file.
      }
      if (!Array.isArray(parsed.rows) || parsed.rows.some(r=>!r || typeof r !== "object" || r.example)) continue;
    }
    const stamp = String(parsed.generated_at || "");
    if (db && PEOPLE_FEED_ISSUES.has(title) && generatedBeforeReset(db, stamp)) continue;
    const discoveryRefresh = db ? discoveryRefreshAt(db) : "";
    if (db && discoveryRefresh) {
      if (title === "acc-feed/network5_pool.json") {
        if (!acceptsDiscoveryDelivery(db, stamp, String(parsed.discovery_mode || ""))) continue;
        const archived = archivedDiscoveryPosts(db);
        if (Array.isArray(parsed.pool)) parsed.pool = parsed.pool.filter(row => !archived.has(row?.recent_post?.id));
      }
      if (title === "acc-feed/suggested_replies.json") {
        if (!(Date.parse(stamp) > Date.parse(discoveryRefresh))) continue;
        const archived = archivedDiscoveryPosts(db);
        if (parsed.by_post_id && typeof parsed.by_post_id === "object" && !Array.isArray(parsed.by_post_id)) {
          parsed.by_post_id = Object.fromEntries(Object.entries(parsed.by_post_id).filter(([id]) => !archived.has(id)));
        }
      }
    }
    const filtered = db && PEOPLE_FEED_ISSUES.has(title) ? filterPeoplePayload(db, title, parsed) : { body: parsed, counts: emptySkipCounts() };
    resetExcluded.before += filtered.counts.before;
    resetExcluded.missing += filtered.counts.missing;
    if (db) noteResetSkips(db, title || "acc-feed", filtered.counts);
    const file = destination(root, title);
    const previous = readJson(file);
    if (previous && !newer(stamp, String(previous.generated_at || ""))) continue;
    const resetOn = Boolean(db && peopleResetAt(db) && PEOPLE_FEED_ISSUES.has(title));
    const next = title.endsWith("suggested_replies.json") && !resetOn ? mergeSuggestions(previous, filtered.body) : filtered.body;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
    applied.push(title);
  }
  return { applied, error, resetExcluded };
}

// Replay only a previously accepted delivery for this exact example. Do not run
// a general feed sync, import newer examples, or reconstruct JSON from fragments.
export async function recoverStudyScope(db:DB,link:string,env:Partial<NodeJS.ProcessEnv>,send:typeof fetch,root=process.cwd()) {
  const matching=db.prepare(`SELECT r.id,r.stamp FROM study_sources s JOIN study_requests r ON r.stamp=s.stamp
    WHERE s.link=? AND s.stamp<>''`).all(link);
  if (matching.length!==1) return;
  const {id,stamp}=matching[0];
  function replay(text:string) {
    if (!text || text.length>=MAX_BODY) return false;
    let body;
    try {body=JSON.parse(text);} catch {return false;}
    if (body?.request_id!==id || body.generated_at!==stamp || !Array.isArray(body.rows) ||
        !body.rows.some((r:{link?:string}|null)=>r?.link===link)) return false;
    acceptStudyFeed(db,body,text.length);
    return Boolean(db.prepare("SELECT 1 FROM study_sources WHERE link=? AND stamp=? AND json_extract(raw,'$.acc_scope.revision')=?").get(link,stamp,id));
  }
  const title="acc-feed/outliers.json";
  const local=readJson(destination(root,title));
  if (local && replay(JSON.stringify(local))) return;
  const token=githubToken(env);
  if (!token) return;
  const headers={Accept:"application/vnd.github+json",Authorization:"Bearer "+token,"User-Agent":"acc"};
  try {
    for (let page=1; ;page++) {
      const response=await send(ISSUE_URL+(page===1 ? "" : "&page="+page),{headers,signal:AbortSignal.timeout(10000)});
      if (!response.ok) return;
      const issues: (FeedIssue & {number:number})[]=await response.json();
      const issue=issues.find(i=>i.title===title);
      if (issue) {
        if (replay(issue.body || "") || !Number.isSafeInteger(issue.number)) return;
        // Older bodies can survive as complete JSON lines in GitHub's edit history.
        const query=`query($number:Int!,$after:String){repository(owner:"vb-creates",name:"action-creates-clarity"){
          issue(number:$number){userContentEdits(first:10,after:$after){nodes{deletedAt diff} pageInfo{hasNextPage endCursor}}}}}`;
        let after:string|null=null;
        do {
          const history:Response=await send("https://api.github.com/graphql",{method:"POST",headers:{...headers,"Content-Type":"application/json"},
            signal:AbortSignal.timeout(10000),body:JSON.stringify({query,variables:{number:issue.number,after}})});
          if (!history.ok) return;
          const edits:{nodes:{deletedAt:string|null;diff:string|null}[];pageInfo:{hasNextPage:boolean;endCursor:string|null}}|undefined=(await history.json()).data?.repository?.issue?.userContentEdits;
          if (!edits) return;
          for (const edit of edits.nodes) {
            if (edit?.deletedAt || typeof edit?.diff!=="string") continue;
            if (replay(edit.diff) || edit.diff.split(/\r?\n/).some((line:string)=>replay(line.replace(/^[+-] ?/,"")))) return;
          }
          const next=edits.pageInfo.hasNextPage && edits.pageInfo.endCursor;
          if (!next || next===after) return;
          after=next;
        } while (after);
        return;
      }
      if (!response.headers.get("link")?.includes('rel="next"')) return;
    }
  } catch { /* Unavailable evidence is handled by the generation guard. */ }
}

export async function pullAccFeed(options: {
  db?: DB;
  onlyIssues?: readonly string[];
  onWriteDelivery?: (issue: WriteSampleBody) => void;
  includeMyPostsPages?: boolean;
  env: Partial<NodeJS.ProcessEnv>;
  root?: string;
  fetchImpl?: typeof fetch;
  credential?: (input: string) => string;
}): Promise<{ applied: string[]; error: string }> {
  const token = githubToken(options.env, options.credential);
  if (!token) return { applied: [], error: "GitHub token is not set. Nothing was fetched." };
  try {
    const response = await (options.fetchImpl || fetch)(ISSUE_URL, {
      cache:"no-store",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": "acc",
      },
    });
    if (!response.ok) return { applied: [], error: "Couldn't check GitHub for results." };
    const rows = await response.json() as FeedIssue[];
    if (!Array.isArray(rows)) return { applied: [], error: "Couldn't check GitHub for results." };
    if (options.onlyIssues) {
      const remaining = new Set(options.onlyIssues);
      const allMyPosts=remaining.has(MY_POST_FEED) && options.includeMyPostsPages;
      const selected: FeedIssue[] = [];
      function collect(items: FeedIssue[]) {
        for (const issue of items) {
          if (!issue.title || !isCurrentFeedIssue(issue)) continue;
          const expected=remaining.delete(issue.title);
          if (expected || allMyPosts && issue.title===MY_POST_FEED) selected.push(issue);
        }
      }
      collect(rows);
      let more = response.headers.get("link")?.includes('rel="next"');
      let pageError = "";
      for (let page = 2; (remaining.size || allMyPosts) && more; page++) {
        try {
          const next = await (options.fetchImpl || fetch)(ISSUE_URL + "&page=" + page, {
            headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + token, "User-Agent": "acc" },
          });
          if (!next.ok) throw new Error();
          const items: FeedIssue[] = await next.json();
          if (!Array.isArray(items)) throw new Error();
          collect(items);
          more = next.headers.get("link")?.includes('rel="next"');
        } catch {
          pageError = allMyPosts ? "Could not read every page of published-post results." : "Could not read every page of People results.";
          break;
        }
      }
      const result = applyFeedIssues(selected, options.root || process.cwd(), options.db);
      return { ...result, error: result.error || pageError };
    }
    function reconcileWrite(page: FeedIssue[]) {
      if (!options.onWriteDelivery) return;
      const issue = page.find(item=>item.title===WRITE_SAMPLE_ISSUE);
      const body = issue && parseWriteSample(String(issue.body || ""));
      if (body) options.onWriteDelivery(body);
    }
    reconcileWrite(rows);
    // Both legacy and current personal-post issues can contain unique posts.
    const scanMyPosts=Boolean(options.db && options.includeMyPostsPages);
    let needStudy=!!options.db && !rows.some(issue=>issue.title==="acc-feed/outliers.json") &&
      !!options.db.prepare("SELECT 1 FROM study_requests LIMIT 1").get();
    let needWrite=!!(options.db && options.onWriteDelivery && !rows.some(issue=>issue.title===WRITE_SAMPLE_ISSUE) &&
      options.db.prepare("SELECT 1 FROM content_sample_requests UNION ALL SELECT 1 FROM released_write_requests WHERE resolved=0 LIMIT 1").get());
    if (needStudy || needWrite || scanMyPosts) {
      let page = 1;
      let more = response.headers.get("link")?.includes('rel="next"');
      while (more) {
        const next = await (options.fetchImpl || fetch)(ISSUE_URL + "&page=" + ++page, {
          cache:"no-store",
          headers: {Accept:"application/vnd.github+json",Authorization:"Bearer "+token,"User-Agent":"acc"}
        });
        if (!next.ok) {
          const result = applyFeedIssues(rows.filter(issue=>issue.title!==WRITE_SAMPLE_ISSUE),options.root || process.cwd(),options.db);
          return {...result,error:"Couldn't check every GitHub page for new results."};
        }
        const items: FeedIssue[] = await next.json();
        reconcileWrite(items);
        const study = items.find(issue=>issue.title==="acc-feed/outliers.json");
        if (study && needStudy) { rows.push(study); needStudy=false; }
        if (scanMyPosts) rows.push(...items.filter(issue=>issue.title===MY_POST_FEED));
        if (items.some(i=>i.title===WRITE_SAMPLE_ISSUE)) needWrite=false;
        if (!needWrite && !needStudy && !scanMyPosts) break;
        more = next.headers.get("link")?.includes('rel="next"');
      }
    }
    return applyFeedIssues(rows.filter((row) => row.title !== WRITE_SAMPLE_ISSUE), options.root || process.cwd(), options.db);
  } catch {
    return { applied: [], error: "Couldn't check GitHub for results." };
  }
}

export function localWriteSample(root = process.cwd()): WriteSampleBody | null {
  const file = path.join(root, "data", "import", "feed", "write_sample.json");
  if (!fs.existsSync(file)) return null;
  try {
    return parseWriteSample(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function parseWriteSample(body: string): WriteSampleBody | null {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const sources = Array.isArray(parsed.sources) ? parsed.sources.map((item) => String(item || "").trim()).filter(Boolean) : [];
    const sample = typeof parsed.sample === "string" ? parsed.sample.trim() : "";
    const requestId = String(parsed.request_id || "").trim();
    if (requestId && parsed.v === 3) return {rawV3:parsed,request_id:requestId,generated_at:String(parsed.generated_at||""),pattern:String(parsed.pattern||""),sample:writerSample(parsed),sources,draft_format:String(parsed.draft_format||"")};
    if (!sample || !requestId) return null;
    return {
      generated_at: String(parsed.generated_at || ""),
      request_id: requestId,
      pattern: String(parsed.pattern || ""),
      ...(typeof parsed.draft_format === "string" ? {draft_format: parsed.draft_format} : {}),
      sample,
      sources,
    };
  } catch {
    return null;
  }
}

export async function pullWriteSample(options: {
  env: Partial<NodeJS.ProcessEnv>;
  root?: string;
  fetchImpl?: typeof fetch;
  credential?: (input: string) => string;
}): Promise<{ issue: WriteSampleBody | null; error: string }> {
  const token = githubToken(options.env, options.credential);
  if (!token) return { issue: null, error: "GitHub token is not set. Nothing was fetched." };
  try {
    for (let page = 1; ; page++) {
      const url = page === 1 ? ISSUE_URL : ISSUE_URL + "&page=" + page;
      const response = await (options.fetchImpl || fetch)(url, {
        headers: {Accept:"application/vnd.github+json",Authorization:`Bearer ${token}`,"User-Agent":"acc"}
      });
      if (!response.ok) return {issue:null,error:"Couldn't check GitHub for results."};
      const rows: FeedIssue[] = await response.json();
      if (!Array.isArray(rows)) return {issue:null,error:"Couldn't check GitHub for results."};
      const found = rows.find(row => row.title === WRITE_SAMPLE_ISSUE);
      if (found) {
        applyFeedIssues([found], options.root || process.cwd());
        return {issue:parseWriteSample(String(found.body || "")),error:""};
      }
      if (!response.headers.get("link")?.includes('rel="next"')) return {issue:null,error:""};
    }
  } catch {
    return { issue: null, error: "Couldn't check GitHub for results." };
  }
}
