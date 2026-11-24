import { checkV3 } from "./study-v3-result";
import { packV3, type V3Input } from "./study-v3";
import { packStudyWrite } from "./study-write-transport";
import { randomUUID } from "node:crypto";
import { compassOf, draftOf, listJournal, patternHow } from "./content";
import type { DB } from "./db";
import { localWriteSample, pullWriteSample, type WriteSampleBody } from "./feed-issues";
import { istDate, istStamp } from "./ist";
import { elapsedSeconds, SAMPLE_NOT_READY, SAMPLE_POST_FAILED, SAMPLE_SETUP, SAMPLE_SLOW_SECONDS, statusText } from "./sample-clock";
import { get, getSetting, run, setSetting, str } from "./sql";

export { SAMPLE_NOT_READY, SAMPLE_POST_FAILED, SAMPLE_SETUP } from "./sample-clock";

export type SampleRequest = {
  pattern: string;
  example: string;
  journal_today: boolean;
  journal_id: number;
  contextKey?: string;
  flow?: string;
  idea?: string;
  newInsight?: boolean;
  v3?: V3Input;
  study?: {id: number; brief: {
    format: string; creator: string; structure: string; observations: string; example_evidence: string; missing_evidence: string;
    founder_sources: {id: string; label: string; text: string}[]; notion_sources: {id: string; label: string; text: string; url: string; role: string}[];
    instructions: string;
  }};
};

export function sampleKey(input: SampleRequest): string {
  if (input.contextKey) return input.contextKey;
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
  const study = get(db, "SELECT json_extract(example, '$.text') AS text FROM study_examples WHERE link=?", [link]);
  if (study) return str(study.text);
  const outlier = get(db, "SELECT excerpt FROM content_outliers WHERE link = ?", [link]);
  if (outlier) return str(outlier.excerpt);
  const id = link.match(/\/status\/(\d+)/)?.[1] || "";
  if (!id) return "";
  const post = get(db,"SELECT text,text_state FROM content_posts WHERE id=?", [id]);
  return post ? (post.text_state === "full" ? "" : "[Preview only] ") + str(post.text) : "";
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

export function pendingSample(db: DB): { requestId: string; cacheKey: string; pattern: string; createdAt: string } | null {
  const row = get(db, "SELECT request_id, cache_key, pattern, created_at FROM content_sample_requests WHERE id = 1");
  const requestId = str(row?.request_id).trim();
  if (!requestId) return null;
  return { requestId, cacheKey: str(row?.cache_key), pattern: str(row?.pattern), createdAt: str(row?.created_at) };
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

function dropPending(db: DB): void {
  run(db, "DELETE FROM content_sample_requests WHERE id = 1");
}

export function failSample(db: DB, message: string): void {
  const note = message.startsWith("Failed:") ? message : `Failed: ${message}`;
  const pending = pendingSample(db);
  const study = pending && db.prepare("UPDATE study_writes SET note=? WHERE request_id=?").run(note,pending.requestId).changes;
  dropPending(db);
  if (!study) setSetting(db, "write_sample_note", note);
}

export async function requestWriteSample(
  db: DB,
  env: Partial<NodeJS.ProcessEnv>,
  fetchImpl: typeof fetch,
  input: SampleRequest,
  again = false,
): Promise<{ sample: string; sent: boolean; cached: boolean; pending: boolean; requestId: string }> {
  const key = sampleKey(input);
  const empty = { sample: "", sent: false, cached: false, pending: false, requestId: "" };
  const requestId = randomUUID();
  const study = input.study;
  db.exec("BEGIN IMMEDIATE");
  try {
    const waiting = pendingSample(db);
    const hit = cachedSample(db,key);
    if (hit && (!again || study) && !input.newInsight) {
      db.exec("COMMIT");
      return {...empty, cached:true, sample:hit.sample, requestId:hit.requestId};
    }
    if (waiting && waiting.cacheKey === key && (!again || (study && elapsedSeconds(waiting.createdAt) < SAMPLE_SLOW_SECONDS))) {
      db.exec("COMMIT");
      return {...empty, pending:true, requestId:waiting.requestId};
    }
    if (study) {
      run(db,`INSERT INTO study_writes(draft_id,request_id,format,sources,note) VALUES(?,?,?,?,?)
        ON CONFLICT(draft_id) DO UPDATE SET request_id=excluded.request_id,format=excluded.format,sources=excluded.sources,note=excluded.note`,
        [study.id,requestId,study.brief.format,"{}",""]);
    }
    if (waiting && waiting.cacheKey !== key && (study || waiting.cacheKey.startsWith("study-outline:"))) {
      const note = "Another Write request is pending. Load its result before retrying this draft.";
      if (study) run(db,"UPDATE study_writes SET note=? WHERE draft_id=?",[note,study.id]);
      else setSetting(db,"write_sample_note",note);
      db.exec("COMMIT");
      return empty;
    }
    if (!input.pattern.trim()) { db.exec("COMMIT"); return empty; }
    storePending(db,requestId,key,input.pattern);
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  const url = env.ACC_ROUTINE_WEBHOOK_URL?.trim() || "";
  const secret = env.ACC_ROUTINE_WEBHOOK_KEY?.trim() || "";
  if (!url || !secret) {
    failSample(db, SAMPLE_SETUP);
    return { sample: "", sent: false, cached: false, pending: false, requestId: "" };
  }
  const journal = input.journal_today ? todayJournal(db) : null;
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
    idea_text?: string;
  } = {
    kind: "write_sample",
    request_id: requestId,
    pattern: input.pattern,
    example: input.example,
    journal_today: input.journal_today,
    journal_id: input.journal_id,
    journal_text: clip(input.journal_today && journal?.id === input.journal_id ? journal.body : "", 2000),
    compass: compassPayload(db),
    flow: input.flow || patternHow(input.pattern),
    ...(input.idea ? { idea_text: clip(input.idea, 2000) } : {}),
    example_text: clip(exampleText(db, input.example), 1500),
  };
  if (again) body.again = true;
  let serialized = JSON.stringify(body);
  if (study) {
    const v3 = input.v3 && packV3(input.v3,requestId,input.newInsight === true);
    const ids = new Set(v3 ? [...v3.body.founder,...v3.body.notion].map(s=>s.id) : []);
    const packed = input.v3 ? v3 && {serialized:v3.serialized,
      sources:[...study.brief.founder_sources,...study.brief.notion_sources].filter(s=>ids.has(s.id))} : packStudyWrite(body, study.brief);
    if (!packed) {
      failSample(db, "This Study brief exceeds the safe request size. Choose a shorter example or source. Nothing was sent.");
      return empty;
    }
    serialized = packed.serialized;
    const labels = Object.fromEntries(packed.sources.map(s => [s.id, {
      label: s.label, role: "role" in s ? s.role : s.id.startsWith("journal:") ? "journal" : "idea",
    }]));
    if (v3) run(db,"INSERT INTO study_write_v3(request_id,sent) VALUES(?,?)",[requestId,JSON.stringify({
      again:v3.body.again, creator:v3.body.creator,post_id:v3.body.post_id,format:v3.body.format,labels,notion:v3.body.notion,founder:v3.body.founder.map(s=>s.id)
    })]);
    run(db, "UPDATE study_writes SET sources=? WHERE request_id=?", [JSON.stringify(labels), requestId]);
  }
  const header = env.ACC_ROUTINE_WEBHOOK_HEADER?.trim() || "Authorization";
  try {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", [header]: `Bearer ${secret}` },
      signal: AbortSignal.timeout(15000),
      body: serialized,
    });
    if (!response.ok) {
      if (pendingSample(db)?.requestId === requestId) failSample(db, study ? `Writer webhook returned HTTP ${response.status}. Check the routine before retrying.` : SAMPLE_POST_FAILED);
      return { sample: "", sent: false, cached: false, pending: false, requestId: "" };
    }
  } catch (error) {
    if (error instanceof Error && error.name === "TimeoutError" && pendingSample(db)?.requestId === requestId) {
      const note = "Webhook acknowledgement timed out. Use Load sample to check for a result before retrying.";
      if (study) run(db, "UPDATE study_writes SET note=? WHERE request_id=?", [note,requestId]);
      else setSetting(db,"write_sample_note",note);
      return {...empty, pending:true, requestId};
    }
    if (pendingSample(db)?.requestId === requestId) failSample(db, SAMPLE_POST_FAILED);
    return { sample: "", sent: false, cached: false, pending: false, requestId: "" };
  }
  return { sample: "", sent: true, cached: false, pending: true, requestId };
}

function hasDraftStructure(format: string, sample: string) {
  if (!sample.trim() || /\[(?:introduce|insert|give an example|draw a lesson|write this section)\b/i.test(sample)) return false;
  if (format === "thread") return /^1[.)]\s+\S/m.test(sample) && /\n\s*\n2[.)]\s+\S/.test(sample);
  if (format === "article") return /^##\s+\S/m.test(sample) && sample.trim().split(/\n\s*\n/).length >= 3;
  if (format === "video_script") return ["Scene","Dialogue","Visual"].every(label=>new RegExp("^"+label+":\\s*\\S","im").test(sample));
  return true;
}

export function acceptWriteSample(db: DB, issue: WriteSampleBody | null, reportMiss = false): { matched: boolean; pending: boolean } {
  const pending = pendingSample(db);
  if (!pending) return { matched: false, pending: false };
  if (!issue || issue.request_id !== pending.requestId) {
    if (reportMiss && !pending.cacheKey.startsWith("study-outline:")) setSetting(db, "write_sample_note", SAMPLE_NOT_READY);
    return { matched: false, pending: true };
  }
  db.exec("BEGIN IMMEDIATE");
  try {
    if (pendingSample(db)?.requestId !== issue.request_id) { db.exec("COMMIT"); return {matched:false, pending:Boolean(pendingSample(db))}; }
    const job = get(db,"SELECT format,sources FROM study_writes WHERE request_id=?", [issue.request_id]);
    let sources = issue.sources;
    const v3=get(db,"SELECT sent FROM study_write_v3 WHERE request_id=?",[issue.request_id]);
    if (v3 || issue.rawV3) {
      const sent=v3 && JSON.parse(str(v3.sent));
      let reason=sent && issue.rawV3 ? checkV3(issue.rawV3,sent) : "incompatible writer response";
      if (!reason && sent.again) {
        const previous=cachedSample(db,pending.cacheKey);
        const prior=previous && get(db,"SELECT response FROM study_write_v3 WHERE request_id=?",[previous.requestId]);
        const priorInsight=prior && JSON.parse(str(prior.response))?.insight?.insight;
        const nextInsight=issue.rawV3?.insight as {insight?:string} | undefined;
        const normalize=(value:string)=>value.trim().replace(/\s+/g," ").toLowerCase();
        if (previous && (normalize(issue.sample)===normalize(previous.sample) ||
            priorInsight && nextInsight?.insight && normalize(priorInsight)===normalize(nextInsight.insight))) {
          reason="The writer repeated the previous insight. Choose New sample to try another angle.";
        }
      }
      if (v3 && issue.rawV3) run(db,"UPDATE study_write_v3 SET response=? WHERE request_id=?",[JSON.stringify(issue.rawV3),issue.request_id]);
      if (reason) {
        failSample(db,reason);
        db.exec("COMMIT");
        return {matched:false,pending:false};
      }
    }
    if (job) {
      const labels: Record<string,string | {label:string; role:string}> = JSON.parse(str(job.sources));
      if (issue.draft_format !== job.format || !sources.length || !sources.every(id=>Object.hasOwn(labels,id)) || !v3 && !hasDraftStructure(str(job.format),issue.sample)) {
        failSample(db,"The writer returned an incompatible Study draft or source list. Check the Write handler before retrying.");
        db.exec("COMMIT");
        return {matched:false,pending:false};
      }
      const referencesOnly = sources.every(id => {
        const source = labels[id];
        return typeof source !== "string" && ["external knowledge","writing guidance"].includes(source.role);
      });
      if (referencesOnly && /\b(?:i|me|my|mine|myself|we|our|ours|ourselves)\b/i.test(issue.sample)) {
        failSample(db,"The draft uses a personal voice but cites only reference material. Select supporting founder evidence.");
        db.exec("COMMIT");
        return {matched:false,pending:false};
      }
      run(db,"UPDATE study_writes SET note='' WHERE request_id=?", [issue.request_id]);
      sources = [...new Set(sources)].map(id=>{
        const source = labels[id];
        return typeof source === "string" ? source : source.label;
      });
    }
    saveSample(db, pending.cacheKey, pending.pattern || issue.pattern, issue.sample, sources, false, issue.request_id);
    clearPending(db);
    db.exec("COMMIT");
  } catch (error) { db.exec("ROLLBACK"); throw error; }
  return { matched: true, pending: false };
}

export type SampleLive = {
  v3?: boolean;
  phase: "idle" | "sent" | "writing" | "ready" | "failed" | "slow";
  elapsed: number;
  startedAt: string;
  note: string;
  sample: string;
  sources: string;
};

export async function readSampleLive(
  db: DB,
  env: Partial<NodeJS.ProcessEnv>,
  fetchImpl: typeof fetch,
  now = new Date(),
  root = process.cwd(),
  credential?: (input: string) => string,
): Promise<SampleLive> {
  const pending = pendingSample(db);
  const note = sampleNote(db);
  if (!pending) {
    if (note) return { phase: "failed", elapsed: 0, startedAt: "", note, sample: "", sources: "" };
    return { phase: "idle", elapsed: 0, startedAt: "", note: "", sample: "", sources: "" };
  }
  const elapsed = elapsedSeconds(pending.createdAt, now);
  if (elapsed >= SAMPLE_SLOW_SECONDS) {
    return { phase: "slow", elapsed, startedAt: pending.createdAt, note: "", sample: "", sources: "" };
  }
  const local = localWriteSample(root);
  if (local && local.request_id === pending.requestId) {
    return finishSample(db, pending.createdAt, elapsed, local);
  }
  const pulled = await pullWriteSample({
    env,
    fetchImpl,
    root,
    ...(credential ? { credential } : {}),
  });
  if (pendingSample(db)?.requestId !== pending.requestId) return { phase: "idle", elapsed, startedAt: pending.createdAt, note: "", sample: "", sources: "" };
  if (pulled.error) {
    if (get(db,"SELECT 1 FROM study_writes WHERE request_id=?", [pending.requestId])) {
      return {phase:"failed", elapsed, startedAt:pending.createdAt, note:`Couldn't read the result. Use Load sample to check again. ${pulled.error}`, sample:"",sources:""};
    }
    failSample(db, pulled.error);
    return { phase: "failed", elapsed, startedAt: pending.createdAt, note: sampleNote(db), sample: "", sources: "" };
  }
  if (pulled.issue && pulled.issue.request_id === pending.requestId) {
    return finishSample(db, pending.createdAt, elapsed, pulled.issue);
  }
  const phase = elapsed < 20 ? "sent" : "writing";
  return { phase, elapsed, startedAt: pending.createdAt, note: "", sample: "", sources: "" };
}

function finishSample(db: DB, startedAt: string, elapsed: number, issue: WriteSampleBody): SampleLive {
  if (!acceptWriteSample(db, issue).matched) {
    const note = str(get(db,"SELECT note FROM study_writes WHERE request_id=?", [issue.request_id])?.note) || sampleNote(db);
    return {phase:note ? "failed" : "idle", elapsed, startedAt, note, sample:"", sources:""};
  }
  return {
    v3:!!issue.rawV3, phase: "ready",
    elapsed,
    startedAt,
    note: "",
    sample: issue.sample,
    sources: builtFrom(parseSources(str(get(db,"SELECT sources FROM content_samples WHERE request_id=?",[issue.request_id])?.sources))),
  };
}

export function liveLine(live: Pick<SampleLive, "phase" | "elapsed" | "note">): string {
  return statusText({
    pending: live.phase === "sent" || live.phase === "writing" || live.phase === "slow",
    elapsed: live.elapsed,
    note: live.phase === "failed" ? live.note : "",
    ready: live.phase === "ready",
  });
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
