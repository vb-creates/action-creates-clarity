import type { DB } from "./db";
import { getLog, listLogs } from "./checkin";
import { istDate } from "./ist";
import { knowledgeIndex, syncTree } from "./notion-tree";
import { all, get, getSetting, run, setSetting, str } from "./sql";
import { notionToken } from "./xguard";
import { hasCredentialMaterial } from "./credential-screen";

export type KnowledgePage = {
  id: number;
  notionId: string;
  title: string;
  url: string;
  kind: string;
  body: string;
  syncedAt: string;
};

export type SourceHit = { title: string; notionId: string; excerpt: string; kind: string };
type Env = {ACC_NOTION_TOKEN?: string} | NodeJS.ProcessEnv;
const FRESH_MS = 8 * 60_000;
const TASK_FRESH_MS = 10 * 60_000;
const RETRY_MS = 2 * 60_000;
const WAIT_MS = 20_000;
const runtime = globalThis as typeof globalThis & { accKnowledgeSyncs?: WeakMap<DB,Promise<number>>; accKnowledgeTimer?: ReturnType<typeof setInterval> };
const activeSyncs = runtime.accKnowledgeSyncs ??= new WeakMap();

export function hasUnlabelledSpeakers(body: string) {
  return /speakers are not label(?:l)?ed\b/iu.test(body.slice(0,1_500));
}

export function listKnowledge(db: DB): KnowledgePage[] {
  const index = knowledgeIndex(db);
  return all(db, "SELECT * FROM knowledge_pages ORDER BY kind, title").map(pageFrom)
    .filter(page => !page.syncedAt || !/^[0-9a-f-]{36}$/i.test(page.notionId) || index.eligible(page.notionId.toLowerCase()));

}

export function importKnowledge(db: DB, input: { title: string; body: string; url?: string }, now = new Date()): KnowledgePage {
  const title = input.title.trim();
  const body = input.body.trim();
  if (!title || !body) throw new Error("A knowledge page needs a title and some text.");
  if (body.length > 200000) throw new Error("That page is too long to store.");
  const id = run(
    db,
    "INSERT INTO knowledge_pages (notion_id, title, url, kind, body, synced_at) VALUES (?, ?, ?, 'note', ?, ?)",
    [`manual:${now.getTime()}:${title.slice(0, 24)}`, title.slice(0, 160), (input.url || "").trim(), body, now.toISOString()],
  );
  return pageFrom(get(db, "SELECT * FROM knowledge_pages WHERE id = ?", [id])!);
}

export function allowlist(db: DB): string {
  return getSetting(db, "notion_allowlist");
}

export function saveAllowlist(db: DB, value: string): void {
  const lines = value
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length > 40) throw new Error("Use at most 40 Notion allowlist lines, including the optional * line.");
  if (!lines.length) throw new Error("Keep at least one Notion page or database on the list.");
  setSetting(db, "notion_allowlist", lines.join("\n"));
}

export async function refreshNotionNotes(
  db: DB,
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch,
  options: {now?:Date;force?:boolean;maxAge?:number} = {},
): Promise<{ ran: boolean; reason: "missing" | "cached" | "ok" | "failed" }> {
  if (!notionToken(env) || !allowlist(db).trim()) return { ran: false, reason: "missing" };
  const now=options.now ?? new Date();
  if (!options.force && !activeSyncs.has(db)) {
    if (knowledgeIsFresh(db,now,options.maxAge)) return {ran:false,reason:"cached"};
    const lastAttempt=Date.parse(getSetting(db,"notion_last_attempt"));
    if (getSetting(db,"notion_attempt_scope")===allowlist(db) && now.getTime()-lastAttempt<RETRY_MS)
      return {ran:false,reason:"failed"};
  }
  try {
    await syncAllowlist(db, env, fetchImpl,now);
    return { ran: true, reason: "ok" };
  } catch {
    return { ran: false, reason: "failed" };
  }
}

function knowledgeIsFresh(db:DB,now:Date,maxAge=FRESH_MS) {
  const age=now.getTime()-Date.parse(getSetting(db,"notion_last_success"));
  return getSetting(db,"notion_synced_scope")===allowlist(db) && age>=0 && age<maxAge;
}

// Server actions use this before assembling evidence. Navigation and saving use the
// last complete snapshot. No task silently spends a writer request on stale knowledge.
export async function checkKnowledgeForTask(db:DB,env:Env=process.env,fetchImpl:typeof fetch=fetch,waitMs=WAIT_MS):Promise<string> {
  if (!notionToken(env) || !allowlist(db).trim() || knowledgeIsFresh(db,new Date(),TASK_FRESH_MS)) return "";
  let timer:ReturnType<typeof setTimeout> | undefined;
  try {
    const result=await Promise.race([
      refreshNotionNotes(db,env,fetchImpl,{maxAge:TASK_FRESH_MS}),
      new Promise<"waiting">(resolve=>{timer=setTimeout(()=>resolve("waiting"),waitMs);}),
    ]);
    if (result==="waiting") return "ACC is updating your Notion knowledge. Try again shortly. Nothing was sent.";
    if ((result.reason==="ok" || result.reason==="cached") && knowledgeIsFresh(db,new Date(),TASK_FRESH_MS)) return "";
    return "ACC could not confirm fresh Notion knowledge. It will try again automatically. Nothing was sent.";
  } finally {clearTimeout(timer);}
}

export function startKnowledgeSyncWorker(db:DB,env:Env) {
  if (runtime.accKnowledgeTimer || !notionToken(env)) return;
  const tick=()=>{void refreshNotionNotes(db,env);};
  runtime.accKnowledgeTimer=setInterval(tick,RETRY_MS);
  runtime.accKnowledgeTimer.unref();
  tick();
}

export function knowledgeSyncStatus(db: DB) {
  return activeSyncs.has(db) ? "Syncing" : getSetting(db,"notion_notes_status") || "No completed run";
}

export async function syncAllowlist(
  db: DB,
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch,
  now = new Date(),
): Promise<number> {
  const token = notionToken(env);
  if (!token) throw new Error("Add ACC_NOTION_TOKEN to sync. You can still paste a page.");
  const active = activeSyncs.get(db);
  if (active) return active;
  setSetting(db,"notion_last_attempt",now.toISOString());
  setSetting(db,"notion_attempt_scope",allowlist(db));
  const pending = syncTree(db, token, fetchImpl, now);
  activeSyncs.set(db,pending);
  try {
    return await pending;
  } catch (error) {
    setSetting(db, "notion_notes_status", "failed");
    throw error;
  } finally {
    activeSyncs.delete(db);
  }
}

export function retrieve(db: DB, question: string, limit = 4): SourceHit[] {
  const terms = question.toLowerCase().split(/[^a-z0-9]+/).filter((term) => term.length > 3);
  const hits: SourceHit[] = [];
  for (const page of listKnowledge(db)) {
    if (page.kind === "writing" || !page.syncedAt || !page.body.trim() || hasCredentialMaterial(page)) continue;
    const hay = `${page.title}\n${page.body}`.toLowerCase();
    const score = terms.reduce((sum, term) => sum + (hay.includes(term) ? 1 : 0), 0);
    if (!terms.length || score > 0) {
      hits.push({ title: page.title, notionId: page.notionId, kind: page.kind, excerpt: excerpt(page.body, terms), score } as SourceHit & { score: number });
    }
  }
  for (const log of listLogs(db).slice(-14)) {
    const hay = `${log.transcript} ${log.learned} ${log.decisions} ${log.plans}`.toLowerCase();
    const score = terms.reduce((sum, term) => sum + (hay.includes(term) ? 1 : 0), 0);
    if (score > 0) {
      hits.push({
        title: `Check-in ${log.day}`,
        notionId: `log:${log.day}`,
        kind: "log",
        excerpt: clipText(log.learned || log.transcript, 400),
        score,
      } as SourceHit & { score: number });
    }
  }
  try {
    const answers = all(db, "SELECT id, project_id, text FROM article_turns WHERE source_type='founder_answer' AND length(trim(text))>0");
    const argumentsKept = all(db, "SELECT id, project_id, body FROM article_versions WHERE source_type='founder_approved_argument'");
    for (const row of answers) {
      const points = terms.reduce((sum, term) => sum + (str(row.text).toLowerCase().includes(term) ? 1 : 0), 0);
      if (!terms.length || points <= 0) continue;
      hits.push({ title: "Your answer", notionId: `answer:${row.project_id}:${row.id}`, kind: "founder", excerpt: clipText(str(row.text), 400), score: points } as SourceHit & { score: number });
    }
    const stored = all(db, "SELECT id, topic, knowledge_json FROM article_projects WHERE knowledge_json != ''");
    for (const row of stored) {
      let parsed: { full_text?: string; central_argument?: { text?: string; source?: string }; reader_problem?: { text?: string; source?: string }; key_insights?: { text?: string; source?: string }[]; personal_experiences?: { text?: string; source?: string }[] } = {};
      try { parsed = JSON.parse(str(row.knowledge_json)); } catch { continue; }
      const founder = [parsed.full_text, parsed.central_argument?.source === "founder_approved" ? parsed.central_argument.text : "", parsed.reader_problem?.source === "founder_approved" ? parsed.reader_problem.text : "", ...(parsed.key_insights || []).filter((item) => item.source === "founder_approved").map((item) => item.text), ...(parsed.personal_experiences || []).filter((item) => item.source === "founder_approved").map((item) => item.text)].filter(Boolean).join("\n");
      const points = terms.reduce((sum, term) => sum + (founder.toLowerCase().includes(term) ? 1 : 0), 0);
      if (!terms.length || points <= 0) continue;
      hits.push({ title: str(row.topic) || "Article", notionId: `article:${row.id}`, kind: "article", excerpt: clipText(parsed.full_text || founder, 400), score: points } as SourceHit & { score: number });
    }
    for (const row of argumentsKept) {
      const points = terms.reduce((sum, term) => sum + (str(row.body).toLowerCase().includes(term) ? 1 : 0), 0);
      if (!terms.length || points <= 0) continue;
      hits.push({ title: "Approved argument", notionId: `argument:${row.project_id}:${row.id}`, kind: "founder", excerpt: clipText(str(row.body), 400), score: points } as SourceHit & { score: number });
    }
  } catch { /* Article tables are created with the content schema. */ }
  const today = getLog(db, istDate());
  if (today && !hits.some((hit) => hit.notionId === `log:${today.day}`)) {
    hits.push({
      title: `Check-in ${today.day}`,
      notionId: `log:${today.day}`,
      kind: "log",
      excerpt: clipText(today.transcript || today.learned, 400),
    });
  }
  return hits
    .sort((a, b) => Number((b as { score?: number }).score || 0) - Number((a as { score?: number }).score || 0))
    .slice(0, limit)
    .map(({ title, notionId, excerpt: text, kind }) => ({ title, notionId, excerpt: text, kind }));
}

function excerpt(body: string, terms: string[]): string {
  const lower = body.toLowerCase();
  const at = terms.map((term) => lower.indexOf(term)).find((index) => index >= 0) ?? 0;
  const start = Math.max(0, at - 80);
  return clipText(body.slice(start), 420);
}

function clipText(text: string, max: number): string {
  const trimmed = text.replace(/\s+/g, " ").trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max - 1)}…`;
}

export function normalizeNotionId(input: string): string {
  const match = input.match(/[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (!match) throw new Error("That doesn't look like a Notion id or URL.");
  const hex = match[0].replace(/-/g, "");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function pageFrom(row: Record<string, unknown>): KnowledgePage {
  return {
    id: Number(row.id),
    notionId: str(row.notion_id),
    title: str(row.title),
    url: str(row.url),
    kind: str(row.kind),
    body: str(row.body),
    syncedAt: str(row.synced_at),
  };
}
