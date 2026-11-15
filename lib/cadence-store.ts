import fs from "node:fs";
import path from "node:path";
import type { DB } from "./db";
import { createPerson, getPersonByHandle } from "./db";
import {
  applyExchange,
  assetCopy,
  assetTemplate,
  DAY1_TYPES,
  DAY4_TYPES,
  DM_WRAPPER,
  inviteDraft,
  markDay1Sent,
  markDay4Sent,
  markInvited,
  markSubscribed,
  nextAction,
  optOut,
  parseExchangeDay,
  pick,
  setNewsletterTopic,
  theyReplied,
  type CadenceState,
  type CadenceStatus,
  type ExchangeSide,
  type NextKind,
  type PersonContext,
} from "./cadence";
import { markDraftUsed } from "./feed-draft";
import { istDate, shiftDay } from "./ist";
import { all, get, getSetting, run, setSetting, str } from "./sql";
import { normalizeHandle, parseXPostUrl } from "./text";

export type Candidate = {
  id: number;
  handle: string;
  name: string;
  postUrl: string;
  postText: string;
  why: string;
  postedAt: string;
  status: string;
  agree: string;
  nuance: string;
  perspective: string;
  resource: string;
};

export type StoredCadence = CadenceState & {
  personId: number;
  what: string;
  interests: string;
  goals: string;
  notes: string;
  screenshotPath: string;
  sourceUrl: string;
  agree: string;
  nuance: string;
  perspective: string;
  resource: string;
};

export type AssetRow = {
  id: number;
  personId: number;
  day: "day1" | "day4";
  assetType: string;
  body: string;
  dmText: string;
  writerDraft: string;
  sentOn: string;
};

export type DueItem = {
  personId: number;
  name: string;
  handle: string;
  status: CadenceStatus;
  kind: NextKind;
  due: string;
  lastReplyAt: string;
};

export function importCandidates(db: DB, raw: string, now = new Date()): number {
  const parsed = JSON.parse(raw) as unknown;
  const rows = Array.isArray(parsed) ? parsed : (parsed as { candidates?: unknown }).candidates;
  if (!Array.isArray(rows)) throw new Error("JSON needs a candidates array.");
  let count = 0;
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    insertCandidate(db, {
      handle: str(item.handle),
      name: str(item.name),
      postUrl: str(item.post_url || item.postUrl),
      postText: str(item.post_text || item.postText),
      why: str(item.why),
      postedAt: str(item.posted_at || item.postedAt),
    }, now);
    count += 1;
  }
  return count;
}

export function listCandidates(db: DB): Candidate[] {
  return all(db, "SELECT * FROM candidates WHERE status = 'inbox' ORDER BY id DESC").map(candidateFrom);
}

export function getCandidate(db: DB, id: number): Candidate | null {
  const row = get(db, "SELECT * FROM candidates WHERE id = ?", [id]);
  return row ? candidateFrom(row) : null;
}

export async function pastePost(
  db: DB,
  postUrl: string,
  fetchImpl: typeof fetch = fetch,
  now = new Date(),
): Promise<Candidate> {
  const parsed = parseXPostUrl(postUrl);
  const filled = await fetchPublicPost(parsed.url, parsed.statusId, fetchImpl);
  const id = insertCandidate(db, {
    handle: filled.handle,
    name: filled.name,
    postUrl: parsed.url,
    postText: filled.text,
    why: "",
    postedAt: filled.postedAt,
  }, now);
  return getCandidate(db, id)!;
}

export async function fetchPublicPost(
  url: string,
  statusId: string,
  fetchImpl: typeof fetch,
): Promise<{ handle: string; name: string; text: string; postedAt: string }> {
  const oembed = await readOembed(url, fetchImpl);
  if (oembed.text || oembed.handle) return oembed;
  return readSyndication(statusId, fetchImpl);
}

export function skipCandidate(db: DB, id: number): void {
  run(db, "UPDATE candidates SET status = 'skipped' WHERE id = ?", [id]);
}

export function pickCandidate(db: DB, id: number, now = new Date()): number {
  const candidate = getCandidate(db, id);
  if (!candidate) throw new Error("That candidate is gone.");
  if (!candidate.handle) throw new Error("A handle is required before Pick.");
  const personId = ensurePerson(db, candidate.handle, candidate.name, now);
  const existing = loadCadence(db, personId);
  if (existing?.status === "opt_out") throw new Error("They opted out. The cadence stays stopped.");
  saveState(db, personId, pick(), {
    what: "",
    interests: "",
    goals: "",
    notes: "",
    screenshotPath: "",
    sourceUrl: candidate.postUrl,
    agree: candidate.agree,
    nuance: candidate.nuance,
    perspective: candidate.perspective,
    resource: candidate.resource,
  });
  run(db, "UPDATE candidates SET status = 'picked' WHERE id = ?", [id]);
  return personId;
}

export function saveCandidateAngles(db: DB, id: number, angles: Record<string, string>): void {
  run(
    db,
    `UPDATE candidates SET agree_reply = ?, nuance_reply = ?, perspective_reply = ?, resource_reply = ? WHERE id = ?`,
    [angles.agree || "", angles.nuance || "", angles.perspective || "", angles.resource || "", id],
  );
}

export function savePersonAngles(db: DB, personId: number, angles: Record<string, string>): void {
  run(
    db,
    `UPDATE cadence SET agree_reply = ?, nuance_reply = ?, perspective_reply = ?, resource_reply = ? WHERE person_id = ?`,
    [angles.agree || "", angles.nuance || "", angles.perspective || "", angles.resource || "", personId],
  );
}

export function logPersonReply(db: DB, personId: number, replyUrl: string, now = new Date()): CadenceState {
  return confirmReplied(db, personId, replyUrl, now);
}

export function confirmReplied(db: DB, personId: number, link: string, now = new Date(), note = "", draftId = 0): CadenceState {
  const before = mustState(db, personId);
  if (before.status === "opt_out" || before.status === "dormant") return before;
  const today = istDate(now);
  const draft = draftId ? get(db, "SELECT kind FROM cadence_drafts WHERE id = ? AND person_id = ?", [draftId, personId]) : undefined;
  recordExchange(db, personId, { side: "vb", date: today, link: link.trim(), note: note.trim() }, now);
  markDraftUsed(db, personId, draftId, today);
  let state = mustState(db, personId);
  const publicDraft = str(draft?.kind) === "public_reply";
  if (!publicDraft && before.status === "active" && before.stage === "dm" && before.day1Due) {
    if (!before.day1SentOn) state = markDay1Sent(state, today);
    else if (!before.day4SentOn) state = markDay4Sent(state, today);
    saveState(db, personId, state);
  } else if (before.status === "in_conversation") {
    state = { ...state, followUpOn: shiftDay(today, 3) };
    saveState(db, personId, state);
  }
  return mustState(db, personId);
}

export function recordExchange(
  db: DB,
  personId: number,
  input: { side: ExchangeSide; date: string; link: string; note?: string },
  now = new Date(),
): CadenceState {
  const state = mustState(db, personId);
  if (state.status === "opt_out" || state.status === "dormant") return state;
  const date = input.date.trim();
  const link = input.link.trim();
  const existing = get(
    db,
    "SELECT id FROM cadence_exchanges WHERE person_id = ? AND link = ? AND exchange_date = ? AND side = ?",
    [personId, link, date, input.side],
  );
  if (!existing) {
    run(
      db,
      `INSERT INTO cadence_exchanges (person_id, exchange_date, side, kind, link, note) VALUES (?, ?, ?, '', ?, ?)`,
      [personId, date, input.side, link, input.note || ""],
    );
  }
  if (state.status !== "active" || state.stage === "dm" || state.stage === "conversation" || state.day1Due) return state;
  const rows = all(db, "SELECT side FROM cadence_exchanges WHERE person_id = ?", [personId]);
  const hasVb = rows.some((row) => str(row.side) === "vb");
  const hasThem = rows.some((row) => str(row.side) === "them");
  const basis = parseExchangeDay(date) || istDate(now);
  const next = applyExchange(state, input.side, hasVb, hasThem, basis);
  saveState(db, personId, next);
  return next;
}

export function loadCadence(db: DB, personId: number): StoredCadence | null {
  const row = get(db, "SELECT * FROM cadence WHERE person_id = ?", [personId]);
  return row ? storedFrom(row) : null;
}

export function listDue(db: DB, today: string, status = ""): DueItem[] {
  const rows = all(
    db,
    `SELECT cadence.*, people.name, people.handle FROM cadence
     JOIN people ON people.id = cadence.person_id
     ORDER BY people.name`,
  );
  const items: DueItem[] = [];
  for (const row of rows) {
    const stored = storedFrom(row);
    if (status && stored.status !== status) continue;
    const action = nextAction(stored, today);
    if (!action) continue;
    items.push({
      personId: stored.personId,
      name: str(row.name),
      handle: str(row.handle),
      status: stored.status,
      kind: action.kind,
      due: action.due,
      lastReplyAt: str(row.last_reply_at),
    });
  }
  items.sort(byLastReply);
  return items;
}

function byLastReply(a: { lastReplyAt: string }, b: { lastReplyAt: string }): number {
  if (!a.lastReplyAt && !b.lastReplyAt) return 0;
  if (!a.lastReplyAt) return 1;
  if (!b.lastReplyAt) return -1;
  return b.lastReplyAt.localeCompare(a.lastReplyAt);
}

export function engagePerson(
  db: DB,
  personId: number,
  input: PersonContext & { sourceUrl: string; screenshotPath: string },
): void {
  const state = mustState(db, personId);
  if (state.status === "opt_out") throw new Error("They opted out. The cadence stays stopped.");
  saveState(db, personId, state, {
    what: input.what,
    interests: input.interests,
    goals: input.goals,
    notes: input.notes,
    screenshotPath: input.screenshotPath,
    sourceUrl: input.sourceUrl,
  });
}

export function listAssets(db: DB, personId: number): AssetRow[] {
  return all(db, "SELECT * FROM cadence_assets WHERE person_id = ? ORDER BY day, id", [personId]).map((row) => ({
    id: Number(row.id),
    personId,
    day: str(row.day) === "day4" ? "day4" : "day1",
    assetType: str(row.asset_type),
    body: str(row.body),
    dmText: str(row.dm_text),
    writerDraft: str(row.writer_draft),
    sentOn: str(row.sent_on),
  }));
}

export function saveAssetDraft(db: DB, id: number, body: string, dmText: string, writerDraft: string): void {
  run(db, "UPDATE cadence_assets SET body = ?, dm_text = ?, writer_draft = ? WHERE id = ?", [
    body,
    dmText,
    writerDraft,
    id,
  ]);
}

export function markAssetSent(db: DB, assetId: number, sentOn: string, now = new Date()): void {
  const row = get(db, "SELECT * FROM cadence_assets WHERE id = ?", [assetId]);
  if (!row) throw new Error("That draft is gone.");
  const personId = Number(row.person_id);
  const state = mustState(db, personId);
  if (state.status === "opt_out") throw new Error("They opted out. Nothing else is sent.");
  run(db, "UPDATE cadence_assets SET sent_on = ? WHERE id = ?", [sentOn, assetId]);
  const day = str(row.day);
  const today = sentOn || istDate(now);
  const next = day === "day4" ? markDay4Sent(state, today) : markDay1Sent(state, today);
  saveState(db, personId, next);
}

export function replyInCadence(db: DB, personId: number, now = new Date()): void {
  const next = theyReplied(mustState(db, personId), istDate(now));
  saveState(db, personId, next);
}

export function optOutPerson(db: DB, personId: number): void {
  saveState(db, personId, optOut(mustState(db, personId)));
}

export function toggleNewsletter(db: DB, personId: number, on: boolean): void {
  saveState(db, personId, setNewsletterTopic(mustState(db, personId), on));
}

export function invitePerson(db: DB, personId: number): void {
  const next = markInvited(mustState(db, personId));
  if (next.status !== "invited") throw new Error("The invite stays hidden until the conversation has touched a newsletter topic.");
  saveState(db, personId, next);
}

export function subscribePerson(db: DB, personId: number): void {
  const next = markSubscribed(mustState(db, personId));
  if (next.status !== "subscribed") throw new Error("Subscribed follows Invited.");
  saveState(db, personId, next);
}

export function addCadenceNote(db: DB, personId: number, body: string, now = new Date()): void {
  const text = body.trim();
  if (!text) return;
  run(db, "INSERT INTO cadence_notes (person_id, body, created_at) VALUES (?, ?, ?)", [
    personId,
    text,
    now.toISOString(),
  ]);
}

export function listCadenceNotes(db: DB, personId: number): Array<{ id: number; body: string; createdAt: string }> {
  return all(db, "SELECT * FROM cadence_notes WHERE person_id = ? ORDER BY id", [personId]).map((row) => ({
    id: Number(row.id),
    body: str(row.body),
    createdAt: str(row.created_at),
  }));
}

export function newsletterSettings(db: DB): { themes: string; link: string } {
  return { themes: getSetting(db, "newsletter_themes"), link: getSetting(db, "newsletter_link") };
}

export function saveNewsletterSettings(db: DB, themes: string, link: string): void {
  setSetting(db, "newsletter_themes", themes.trim());
  setSetting(db, "newsletter_link", link.trim());
}

export function shownAsset(asset: AssetRow): string {
  return assetCopy(asset.body, asset.writerDraft);
}

export function inviteFor(db: DB): { text: string; link: string } {
  const settings = newsletterSettings(db);
  return inviteDraft(settings.themes, settings.link);
}

export function saveScreenshotDraft(
  db: DB,
  input: { filePath: string; handle: string; name: string; postText: string; postUrl: string; ocrText: string },
  now = new Date(),
): number {
  return run(
    db,
    `INSERT INTO screenshot_drafts (file_path, handle, name, post_text, post_url, ocr_text, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [input.filePath, input.handle, input.name, input.postText, input.postUrl, input.ocrText, now.toISOString()],
  );
}

export function getScreenshotDraft(db: DB, id: number) {
  const row = get(db, "SELECT * FROM screenshot_drafts WHERE id = ?", [id]);
  if (!row) return null;
  return {
    id: Number(row.id),
    filePath: str(row.file_path),
    handle: str(row.handle),
    name: str(row.name),
    postText: str(row.post_text),
    postUrl: str(row.post_url),
    ocrText: str(row.ocr_text),
  };
}

export function confirmScreenshot(
  db: DB,
  input: PersonContext & { handle: string; name: string; postText: string; postUrl: string; screenshotPath: string; direction: "vb" | "them" },
  now = new Date(),
): number {
  const personId = ensurePerson(db, input.handle, input.name, now);
  const existing = loadCadence(db, personId);
  if (existing?.status === "opt_out") throw new Error("They opted out. The cadence stays stopped.");
  if (!existing) saveState(db, personId, pick());
  saveState(db, personId, mustState(db, personId), {
    what: input.what,
    interests: input.interests,
    goals: input.goals,
    notes: input.notes,
    screenshotPath: input.screenshotPath,
    sourceUrl: input.postUrl,
  });
  recordExchange(db, personId, {
    side: input.direction,
    date: istDate(now),
    link: input.postUrl,
    note: input.postText,
  }, now);
  return personId;
}

export function ensurePersonDrafts(db: DB, personId: number): void {
  const state = loadCadence(db, personId);
  if (!state || state.status !== "active" || state.stage !== "dm") return;
  seedAssets(db, personId, { what: state.what, interests: state.interests, goals: state.goals, notes: state.notes });
}

export function personXUserId(db: DB, personId: number): string {
  return str(get(db, "SELECT x_user_id FROM people WHERE id = ?", [personId])?.x_user_id);
}

function seedAssets(db: DB, personId: number, context: PersonContext): void {
  const existing = get(db, "SELECT id FROM cadence_assets WHERE person_id = ? LIMIT 1", [personId]);
  if (existing) return;
  for (const [type, label] of DAY1_TYPES) insertAsset(db, personId, "day1", type, label, context);
  for (const [type, label] of DAY4_TYPES) insertAsset(db, personId, "day4", type, label, context);
}

function insertAsset(db: DB, personId: number, day: string, type: string, label: string, context: PersonContext): void {
  run(
    db,
    `INSERT INTO cadence_assets (person_id, day, asset_type, body, dm_text, writer_draft, sent_on)
     VALUES (?, ?, ?, ?, ?, '', '')`,
    [personId, day, type, assetTemplate(label, context), DM_WRAPPER],
  );
}

function ensurePerson(db: DB, handle: string, name: string, now: Date): number {
  const clean = normalizeHandle(handle);
  const found = getPersonByHandle(db, clean);
  if (found) {
    if (name.trim() && found.name === found.handle) {
      run(db, "UPDATE people SET name = ? WHERE id = ?", [name.trim().slice(0, 80), found.id]);
    }
    return found.id;
  }
  return createPerson(db, { handle: clean, name: name.trim() || clean }, now).id;
}

function mustState(db: DB, personId: number): CadenceState {
  const row = loadCadence(db, personId);
  if (!row) throw new Error("This person is not in the cadence.");
  return row;
}

function saveState(
  db: DB,
  personId: number,
  state: CadenceState,
  extra: Partial<{
    what: string;
    interests: string;
    goals: string;
    notes: string;
    screenshotPath: string;
    sourceUrl: string;
    agree: string;
    nuance: string;
    perspective: string;
    resource: string;
  }> = {},
): void {
  const current = loadCadence(db, personId);
  const what = extra.what ?? current?.what ?? "";
  const interests = extra.interests ?? current?.interests ?? "";
  const goals = extra.goals ?? current?.goals ?? "";
  const notes = extra.notes ?? current?.notes ?? "";
  const screenshotPath = extra.screenshotPath ?? current?.screenshotPath ?? "";
  const sourceUrl = extra.sourceUrl ?? current?.sourceUrl ?? "";
  const agree = extra.agree ?? current?.agree ?? "";
  const nuance = extra.nuance ?? current?.nuance ?? "";
  const perspective = extra.perspective ?? current?.perspective ?? "";
  const resource = extra.resource ?? current?.resource ?? "";
  run(
    db,
    `INSERT INTO cadence (
      person_id, status, stage, public_touches, next_public_on, engaged, day1_due, day1_sent_on,
      day4_due, day4_sent_on, replied, newsletter_topic, context_what, context_interests, context_goals,
      context_notes, screenshot_path, source_url, follow_up_on, agree_reply, nuance_reply, perspective_reply, resource_reply
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(person_id) DO UPDATE SET
      status = excluded.status, stage = excluded.stage, public_touches = excluded.public_touches,
      next_public_on = excluded.next_public_on, engaged = excluded.engaged, day1_due = excluded.day1_due,
      day1_sent_on = excluded.day1_sent_on, day4_due = excluded.day4_due, day4_sent_on = excluded.day4_sent_on,
      replied = excluded.replied, newsletter_topic = excluded.newsletter_topic, context_what = excluded.context_what,
      context_interests = excluded.context_interests, context_goals = excluded.context_goals,
      context_notes = excluded.context_notes, screenshot_path = excluded.screenshot_path,
      source_url = excluded.source_url, follow_up_on = excluded.follow_up_on,
      agree_reply = excluded.agree_reply, nuance_reply = excluded.nuance_reply,
      perspective_reply = excluded.perspective_reply, resource_reply = excluded.resource_reply`,
    [
      personId, state.status, state.stage, state.publicTouches, state.nextPublicOn, state.engaged ? 1 : 0,
      state.day1Due, state.day1SentOn, state.day4Due, state.day4SentOn, state.replied ? 1 : 0,
      state.newsletterTopic ? 1 : 0, what, interests, goals, notes, screenshotPath, sourceUrl, state.followUpOn,
      agree, nuance, perspective, resource,
    ],
  );
}

function insertCandidate(
  db: DB,
  input: { handle: string; name: string; postUrl: string; postText: string; why: string; postedAt: string },
  now: Date,
): number {
  return run(
    db,
    `INSERT INTO candidates (handle, name, post_url, post_text, why, posted_at, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'inbox', ?)`,
    [
      input.handle.replace(/^@/, ""),
      input.name,
      input.postUrl,
      input.postText,
      input.why,
      input.postedAt,
      now.toISOString(),
    ],
  );
}

async function readOembed(url: string, fetchImpl: typeof fetch) {
  const empty = { handle: "", name: "", text: "", postedAt: "" };
  try {
    const endpoint = new URL("https://publish.twitter.com/oembed");
    endpoint.searchParams.set("url", url);
    const response = await fetchImpl(endpoint, { redirect: "follow" });
    if (!response.ok) return empty;
    const payload = (await response.json()) as { author_name?: string; author_url?: string; html?: string };
    const handle = String(payload.author_url || "").split("/").filter(Boolean).pop() || "";
    return {
      handle,
      name: String(payload.author_name || ""),
      text: stripHtml(String(payload.html || "")),
      postedAt: "",
    };
  } catch {
    return empty;
  }
}

async function readSyndication(statusId: string, fetchImpl: typeof fetch) {
  const empty = { handle: "", name: "", text: "", postedAt: "" };
  try {
    const endpoint = new URL("https://cdn.syndication.twimg.com/tweet-result");
    endpoint.searchParams.set("id", statusId);
    endpoint.searchParams.set("token", "a");
    const response = await fetchImpl(endpoint, { redirect: "follow" });
    if (!response.ok) return empty;
    const payload = (await response.json()) as {
      text?: string;
      created_at?: string;
      user?: { name?: string; screen_name?: string };
    };
    return {
      handle: String(payload.user?.screen_name || ""),
      name: String(payload.user?.name || ""),
      text: String(payload.text || ""),
      postedAt: String(payload.created_at || ""),
    };
  } catch {
    return empty;
  }
}

function stripHtml(html: string): string {
  const paragraph = html.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
  const source = paragraph ? paragraph[1] : html;
  return source
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
}

function candidateFrom(row: Record<string, unknown>): Candidate {
  return {
    id: Number(row.id),
    handle: str(row.handle),
    name: str(row.name),
    postUrl: str(row.post_url),
    postText: str(row.post_text),
    why: str(row.why),
    postedAt: str(row.posted_at),
    status: str(row.status),
    agree: str(row.agree_reply),
    nuance: str(row.nuance_reply),
    perspective: str(row.perspective_reply),
    resource: str(row.resource_reply),
  };
}

function storedFrom(row: Record<string, unknown>): StoredCadence {
  return {
    personId: Number(row.person_id),
    status: str(row.status) as CadenceStatus,
    stage: str(row.stage) === "dm" || str(row.stage) === "conversation" || str(row.stage) === "engaging"
      ? (str(row.stage) as "dm" | "conversation" | "engaging")
      : "public",
    publicTouches: Number(row.public_touches || 0),
    nextPublicOn: str(row.next_public_on),
    engaged: Number(row.engaged || 0) === 1,
    day1Due: str(row.day1_due),
    day1SentOn: str(row.day1_sent_on),
    day4Due: str(row.day4_due),
    day4SentOn: str(row.day4_sent_on),
    replied: Number(row.replied || 0) === 1,
    newsletterTopic: Number(row.newsletter_topic || 0) === 1,
    followUpOn: str(row.follow_up_on),
    what: str(row.context_what),
    interests: str(row.context_interests),
    goals: str(row.context_goals),
    notes: str(row.context_notes),
    screenshotPath: str(row.screenshot_path),
    sourceUrl: str(row.source_url),
    agree: str(row.agree_reply),
    nuance: str(row.nuance_reply),
    perspective: str(row.perspective_reply),
    resource: str(row.resource_reply),
  };
}

export function logCandidateReply(db: DB, id: number, replyUrl: string, replyText: string): void {
  run(db, "UPDATE candidates SET reply_url = ?, logged_reply = ? WHERE id = ?", [
    replyUrl.trim(),
    replyText.trim(),
    id,
  ]);
}

export function writeScreenshot(bytes: Buffer, now = new Date()): string {
  const dir = path.join(process.cwd(), "data", "screenshots");
  fs.mkdirSync(dir, { recursive: true });
  const name = `${now.getTime()}-${Math.random().toString(16).slice(2)}.png`;
  const file = path.join(dir, name);
  fs.writeFileSync(file, bytes);
  return file;
}
