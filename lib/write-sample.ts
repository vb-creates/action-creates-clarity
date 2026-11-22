import { randomUUID } from "node:crypto";
import { compassOf, draftOf, listJournal, patternHow } from "./content";
import type { DB } from "./db";
import type { WriteSampleBody } from "./feed-issues";
import { istDate, istStamp } from "./ist";
import { get, getSetting, run, setSetting, str } from "./sql";

export const SAMPLE_NOT_READY = "Not ready yet. Tap Load sample again in a minute.";

export type SampleRequest = {
  pattern: string;
  example: string;
  journal_today: boolean;
  journal_id: number;
};

export function sampleKey(input: SampleRequest): string {
  return `${input.pattern}\n${input.example}\n${input.journal_id}`;
}

export function todayJournal(db: DB, today = istDate()): { id: number; body: string } | null {
  const entry = listJournal(db).find((item) => item.day === today && item.body.trim());
  return entry ? { id: entry.id, body: entry.body.trim() } : null;
}

function clip(value: string, max: number): string {
  const text = value.trim();
  return text.length <= max ? text : text.slice(0, max);
}

function exampleText(db: DB, example: string): string {
  const link = example.trim();
  if (!link) return "";
  const outlier = get(db, "SELECT excerpt FROM content_outliers WHERE link = ?", [link]);
  if (outlier) return str(outlier.excerpt);
  const id = link.match(/\/status\/(\d+)/)?.[1] || "";
  if (!id) return "";
  return str(get(db, "SELECT text FROM content_posts WHERE id = ?", [id])?.text);
}

function compassPayload(db: DB): { reader: string; struggle: string; proof: string; voice: string } {
  const compass = compassOf(db);
  return {
    reader: compass.reach.trim(),
    struggle: compass.struggle.trim(),
    proof: compass.proof.trim(),
    voice: compass.mine.trim(),
  };
}

export function cachedSample(db: DB, key: string): { sample: string; example: boolean; sources: string[]; requestId: string } | null {
  const row = get(db, "SELECT sample, example, sources, request_id FROM content_samples WHERE cache_key = ?", [key]);
  const sample = str(row?.sample).trim();
  if (!sample) return null;
  return { sample, example: Number(row?.example || 0) === 1, sources: parseSources(str(row?.sources)), requestId: str(row?.request_id) };
}

export function saveSample(
  db: DB,
  key: string,
  pattern: string,
  sample: string,
  sources: string[] = [],
  example = false,
  requestId = "",
  now = new Date(),
): void {
  const text = sample.trim();
  if (!text) return;
  run(db, `INSERT INTO content_samples (cache_key, pattern, sample, sources, request_id, example, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET sample = excluded.sample, sources = excluded.sources, request_id = excluded.request_id, example = excluded.example, created_at = excluded.created_at`, [
    key, pattern, text, JSON.stringify(sources), requestId, example ? 1 : 0, istStamp(now),
  ]);
}

export function pendingSample(db: DB): { requestId: string; cacheKey: string; pattern: string } | null {
  const row = get(db, "SELECT request_id, cache_key, pattern FROM content_sample_requests WHERE id = 1");
  const requestId = str(row?.request_id).trim();
  if (!requestId) return null;
  return { requestId, cacheKey: str(row?.cache_key), pattern: str(row?.pattern) };
}

export function sampleNote(db: DB): string {
  return getSetting(db, "write_sample_note");
}

export function builtFrom(sources: string[]): string {
  const parts = sources.map(sourceLabel).filter(Boolean);
  return parts.length ? `Built from: ${parts.join(", ")}` : "";
}

function sourceLabel(source: string): string {
  if (source.startsWith("journal:")) return `Journal ${source.slice("journal:".length)}`;
  if (source.startsWith("notion:")) return `Notion: ${source.slice("notion:".length)}`;
  if (source === "compass") return "Compass";
  if (source.startsWith("post:")) return source.slice("post:".length);
  return source;
}

function parseSources(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.map((item) => String(item || "").trim()).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function storePending(db: DB, requestId: string, key: string, pattern: string, now = new Date()): void {
  run(db, `INSERT INTO content_sample_requests (id, request_id, cache_key, pattern, created_at) VALUES (1, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET request_id = excluded.request_id, cache_key = excluded.cache_key, pattern = excluded.pattern, created_at = excluded.created_at`, [
    requestId, key, pattern, istStamp(now),
  ]);
  setSetting(db, "write_sample_note", "");
}

function clearPending(db: DB): void {
  run(db, "DELETE FROM content_sample_requests WHERE id = 1");
  setSetting(db, "write_sample_note", "");
}

export function applySampleToDraft(db: DB, sample: string): void {
  const text = sample.trim();
  if (!text) return;
  run(db, "UPDATE content_draft SET draft = ? WHERE id = 1", [text]);
}

export async function requestWriteSample(
  db: DB,
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
  input: SampleRequest,
  again = false,
): Promise<{ sample: string; sent: boolean; cached: boolean; pending: boolean; requestId: string }> {
  const key = sampleKey(input);
  if (!again) {
    const hit = cachedSample(db, key);
    if (hit) {
      applySampleToDraft(db, hit.sample);
      clearPending(db);
      return { sample: hit.sample, sent: false, cached: true, pending: false, requestId: hit.requestId };
    }
    const waiting = pendingSample(db);
    if (waiting && waiting.cacheKey === key) return { sample: "", sent: false, cached: false, pending: true, requestId: waiting.requestId };
  }
  const url = env.ACC_ROUTINE_WEBHOOK_URL?.trim() || "";
  const secret = env.ACC_ROUTINE_WEBHOOK_KEY?.trim() || "";
  if (!url || !secret || !input.pattern.trim()) return { sample: "", sent: false, cached: false, pending: false, requestId: "" };
  const requestId = randomUUID();
  const journal = todayJournal(db);
  const body: {
    kind: "write_sample";
    request_id: string;
    pattern: string;
    example: string;
    journal_today: boolean;
    journal_id: number;
    journal_text: string;
    compass: { reader: string; struggle: string; proof: string; voice: string };
    flow: string;
    example_text: string;
    again?: boolean;
  } = {
    kind: "write_sample",
    request_id: requestId,
    pattern: input.pattern,
    example: input.example,
    journal_today: input.journal_today,
    journal_id: input.journal_id,
    journal_text: clip(journal?.body || "", 2000),
    compass: compassPayload(db),
    flow: patternHow(input.pattern),
    example_text: clip(exampleText(db, input.example), 1500),
  };
  if (again) body.again = true;
  const header = env.ACC_ROUTINE_WEBHOOK_HEADER?.trim() || "Authorization";
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", [header]: `Bearer ${secret}` },
      body: JSON.stringify(body),
    });
    if (!response.ok) return { sample: "", sent: false, cached: false, pending: false, requestId: "" };
  } catch {
    return { sample: "", sent: false, cached: false, pending: false, requestId: "" };
  }
  storePending(db, requestId, key, input.pattern);
  run(db, "UPDATE content_draft SET draft = '' WHERE id = 1");
  return { sample: "", sent: true, cached: false, pending: true, requestId };
}

export function acceptWriteSample(db: DB, issue: WriteSampleBody | null, reportMiss = false): { matched: boolean; pending: boolean } {
  const pending = pendingSample(db);
  if (!pending) return { matched: false, pending: false };
  if (!issue || issue.request_id !== pending.requestId) {
    if (reportMiss) setSetting(db, "write_sample_note", SAMPLE_NOT_READY);
    return { matched: false, pending: true };
  }
  saveSample(db, pending.cacheKey, pending.pattern || issue.pattern, issue.sample, issue.sources, false, issue.request_id);
  applySampleToDraft(db, issue.sample);
  clearPending(db);
  return { matched: true, pending: false };
}

export function sampleForDraft(db: DB, today = istDate()): { sample: string; example: boolean; sources: string[]; requestId: string } | null {
  const draft = draftOf(db);
  if (!draft.pattern) return null;
  const journal = todayJournal(db, today);
  return cachedSample(db, sampleKey({
    pattern: draft.pattern,
    example: draft.source,
    journal_today: Boolean(journal),
    journal_id: journal?.id || 0,
  }));
}
