import { draftOf, listJournal } from "./content";
import type { DB } from "./db";
import { istDate, istStamp } from "./ist";
import { get, run, str } from "./sql";

export type SampleRequest = {
  pattern: string;
  example: string;
  journal_today: boolean;
  journal_id: number;
};

export function sampleKey(input: SampleRequest): string {
  return `${input.pattern}\n${input.example}\n${input.journal_id}`;
}

export function todayJournal(db: DB, today = istDate()): { id: number } | null {
  const entry = listJournal(db).find((item) => item.day === today && item.body.trim());
  return entry ? { id: entry.id } : null;
}

export function cachedSample(db: DB, key: string): { sample: string; example: boolean } | null {
  const row = get(db, "SELECT sample, example FROM content_samples WHERE cache_key = ?", [key]);
  const sample = str(row?.sample).trim();
  if (!sample) return null;
  return { sample, example: Number(row?.example || 0) === 1 };
}

export function saveSample(db: DB, key: string, pattern: string, sample: string, example = false, now = new Date()): void {
  const text = sample.trim();
  if (!text) return;
  run(db, `INSERT INTO content_samples (cache_key, pattern, sample, example, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET sample = excluded.sample, example = excluded.example, created_at = excluded.created_at`, [
    key, pattern, text, example ? 1 : 0, istStamp(now),
  ]);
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
): Promise<{ sample: string; sent: boolean; cached: boolean }> {
  const key = sampleKey(input);
  if (!again) {
    const hit = cachedSample(db, key);
    if (hit) {
      applySampleToDraft(db, hit.sample);
      return { sample: hit.sample, sent: false, cached: true };
    }
  }
  const url = env.ACC_ROUTINE_WEBHOOK_URL?.trim() || "";
  const secret = env.ACC_ROUTINE_WEBHOOK_KEY?.trim() || "";
  if (!url || !secret || !input.pattern.trim()) return { sample: "", sent: false, cached: false };
  const body: Record<string, string | number | boolean> = {
    kind: "write_sample",
    pattern: input.pattern,
    example: input.example,
    journal_today: input.journal_today,
    journal_id: input.journal_id,
  };
  if (again) body.again = true;
  const header = env.ACC_ROUTINE_WEBHOOK_HEADER?.trim() || "Authorization";
  let payload: unknown = null;
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", [header]: `Bearer ${secret}` },
      body: JSON.stringify(body),
    });
    payload = await response.json().catch(() => null);
  } catch {
    return { sample: "", sent: false, cached: false };
  }
  const sample = payload && typeof payload === "object" && "sample" in payload ? String((payload as { sample?: unknown }).sample || "").trim() : "";
  if (!sample) return { sample: "", sent: true, cached: false };
  saveSample(db, key, input.pattern, sample);
  applySampleToDraft(db, sample);
  return { sample, sent: true, cached: false };
}

export function sampleForDraft(db: DB, today = istDate()): { sample: string; example: boolean } | null {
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
