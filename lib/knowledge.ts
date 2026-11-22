import type { DB } from "./db";
import { getLog, listLogs } from "./checkin";
import { istDate } from "./ist";
import { SEED_PAGES } from "./seed";
import { all, get, getSetting, run, setSetting, str } from "./sql";
import { notionToken } from "./xguard";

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

export function listKnowledge(db: DB): KnowledgePage[] {
  return all(db, "SELECT * FROM knowledge_pages ORDER BY kind, title").map(pageFrom);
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
    .filter(Boolean)
    .slice(0, 40);
  if (!lines.length) throw new Error("Keep at least one Notion page or database on the list.");
  setSetting(db, "notion_allowlist", lines.join("\n"));
}

export async function refreshNotionNotes(
  db: DB,
  env: { ACC_NOTION_TOKEN?: string } | NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
  today = istDate(),
  force = false,
): Promise<{ ran: boolean; reason: "missing" | "cached" | "ok" | "failed" }> {
  if (!notionToken(env)) return { ran: false, reason: "missing" };
  if (!force && getSetting(db, "notion_notes_day") === today) return { ran: false, reason: "cached" };
  try {
    await syncAllowlist(db, env, fetchImpl);
    setSetting(db, "notion_notes_day", today);
    setSetting(db, "notion_notes_status", "ok");
    return { ran: true, reason: "ok" };
  } catch {
    setSetting(db, "notion_notes_status", "failed");
    return { ran: false, reason: "failed" };
  }
}

export async function syncAllowlist(
  db: DB,
  env: { ACC_NOTION_TOKEN?: string } | NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
  now = new Date(),
): Promise<number> {
  const token = notionToken(env);
  if (!token) throw new Error("Add ACC_NOTION_TOKEN to sync. You can still paste a page.");
  const ids = allowlist(db).split("\n").map((line) => line.trim()).filter(Boolean);
  let count = 0;
  for (const raw of ids) {
    if (raw.replace(/-/g, "") === "e79feee055c848f88d1d368e079bda9b") continue;
    const notionId = normalizeNotionId(raw);
    const page = await notion(token, fetchImpl, `/pages/${notionId}`);
    const title = pageTitle(page) || "Untitled";
    const blocks = await notion(token, fetchImpl, `/blocks/${notionId}/children?page_size=100`);
    const body = blocksToText(blocks).slice(0, 100000);
    const url = String((page as { url?: string }).url || "");
    const existing = get(db, "SELECT id FROM knowledge_pages WHERE notion_id = ?", [notionId]);
    if (existing) {
      run(db, "UPDATE knowledge_pages SET title = ?, url = ?, body = ?, synced_at = ? WHERE notion_id = ?", [
        title,
        url,
        body || str(get(db, "SELECT body FROM knowledge_pages WHERE notion_id = ?", [notionId])?.body),
        now.toISOString(),
        notionId,
      ]);
    } else {
      const seed = SEED_PAGES.find((item) => item.notionId === notionId);
      run(
        db,
        "INSERT INTO knowledge_pages (notion_id, title, url, kind, body, synced_at) VALUES (?, ?, ?, ?, ?, ?)",
        [notionId, title, url, seed?.kind || "note", body, now.toISOString()],
      );
    }
    count += 1;
  }
  return count;
}

export function retrieve(db: DB, question: string, limit = 4): SourceHit[] {
  const terms = question.toLowerCase().split(/[^a-z0-9]+/).filter((term) => term.length > 3);
  const hits: SourceHit[] = [];
  for (const page of listKnowledge(db)) {
    if (page.kind === "writing") continue;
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

async function notion(token: string, fetchImpl: typeof fetch, path: string): Promise<unknown> {
  const response = await fetchImpl(`https://api.notion.com/v1${path}`, {
    headers: { Authorization: `Bearer ${token}`, "Notion-Version": "2022-06-28" },
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload && typeof payload === "object" && "message" in payload ? String(payload.message) : `Notion ${response.status}`;
    throw new Error(message);
  }
  return payload;
}

function pageTitle(page: unknown): string {
  const properties = (page as { properties?: Record<string, { title?: Array<{ plain_text?: string }> }> }).properties || {};
  for (const value of Object.values(properties)) {
    if (Array.isArray(value?.title)) return value.title.map((part) => part.plain_text || "").join("").trim();
  }
  return "";
}

function blocksToText(payload: unknown): string {
  const results = (payload as { results?: Array<Record<string, unknown>> }).results || [];
  return results
    .map((block) => {
      const type = String(block.type || "");
      const data = block[type] as { rich_text?: Array<{ plain_text?: string }> } | undefined;
      return (data?.rich_text || []).map((part) => part.plain_text || "").join("");
    })
    .filter(Boolean)
    .join("\n");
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
