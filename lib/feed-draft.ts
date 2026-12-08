import type { DB } from "./db";
import { ANGLES, type PersonContext } from "./cadence";
import { all, get, run, str } from "./sql";
import { parseXPostUrl } from "./text";
import { replyIntent } from "./xguard";

export type DraftKind = "public_reply" | "dm";

export type FeedDraft = {
  id: number;
  personId: number;
  kind: DraftKind;
  text: string;
  replyToUrl: string;
  replyToTweetId: string;
  draftedAt: string;
  draftedBy: string;
  usedOn: string;
};

export function parseNextDraft(raw: unknown, themLink = ""): Omit<FeedDraft, "id" | "personId" | "usedOn"> | null {
  if (typeof raw === "string") {
    const text = raw.trim();
    const link = statusLink(themLink);
    if (!text || !link) return null;
    return {
      kind: "public_reply",
      text,
      replyToUrl: link.url,
      replyToTweetId: link.statusId,
      draftedAt: "",
      draftedBy: "",
    };
  }
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const kind = row.kind === "dm" ? "dm" : row.kind === "public_reply" ? "public_reply" : "";
  const text = str(row.text);
  if (!kind || !text) return null;
  const draftedBy = row.drafted_by === "reply_guy" || row.drafted_by === "content_writer" ? row.drafted_by : "";
  const draftedAt = str(row.drafted_at);
  const located = locatePost(str(row.reply_to_url), row.reply_to_tweet_id);
  if (kind === "dm") {
    return {
      kind,
      text,
      replyToUrl: located?.url || "",
      replyToTweetId: located?.id || "",
      draftedAt,
      draftedBy,
    };
  }
  if (!located?.id) return null;
  return {
    kind,
    text,
    replyToUrl: located.url,
    replyToTweetId: located.id,
    draftedAt,
    draftedBy,
  };
}

export type IncomingDraft = {
  origin: "next_draft" | "suggestion";
  kind: DraftKind;
  text: string;
  intentUrl: string;
  postUrl: string;
  tweetId: string;
  draftedAt: string;
  draftedBy: string;
  situation: string;
  style: string;
  slot: number;
  meta: string;
};

export function collectIncomingDrafts(raw: unknown, themLink = ""): IncomingDraft[] {
  if (!raw || typeof raw !== "object") return [];
  const person = raw as Record<string, unknown>;
  const drafts: IncomingDraft[] = [];
  const seen = new Set<string>();
  const add = (draft: IncomingDraft | null) => {
    if (!draft) return;
    const key = draft.text.trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    drafts.push({ ...draft, text: key });
  };
  add(incomingNextDraft(person.next_draft, themLink));
  const suggestions = Array.isArray(person.suggestions) ? person.suggestions : [];
  const latest = new Map<string, IncomingDraft[]>();
  const order: string[] = [];
  for (const suggestion of suggestions) {
    if (!suggestion || typeof suggestion !== "object") continue;
    const postUrl = str((suggestion as Record<string, unknown>).post_url);
    const items = (suggestion as Record<string, unknown>).drafts;
    if (!Array.isArray(items)) continue;
    const batch = new Map<string, IncomingDraft[]>();
    for (const item of items) {
      const draft = incomingSuggestion(item, postUrl);
      if (!draft || !draft.text.trim()) continue;
      const key = draft.tweetId || draft.postUrl || draft.text;
      const list = batch.get(key) || [];
      list.push({ ...draft, text: draft.text.trim() });
      batch.set(key, list);
    }
    for (const [key, list] of batch) {
      if (!latest.has(key)) order.push(key);
      latest.set(key, list);
    }
  }
  for (const key of order) {
    for (const draft of latest.get(key) || []) add(draft);
  }
  return drafts;
}

export function keepLatestSuggestionSets<T extends { id: number; origin: string; slot: number; replyToTweetId: string; text: string; kind?: string }>(drafts: T[]): T[] {
  const next = drafts.filter((draft) => draft.origin !== "suggestion");
  const suggestions = drafts.filter((draft) => draft.origin === "suggestion" && draft.kind !== "dm").sort((a, b) => a.id - b.id);
  const kept = new Map<string, T[]>();
  const seen = new Map<string, Set<string>>();
  for (const draft of suggestions) {
    const key = draft.replyToTweetId || draft.text;
    const mark = String(draft.slot || draft.text);
    const marks = seen.get(key) || new Set<string>();
    if (marks.has(mark)) {
      kept.set(key, [draft]);
      seen.set(key, new Set([mark]));
      continue;
    }
    const list = kept.get(key) || [];
    list.push(draft);
    kept.set(key, list);
    marks.add(mark);
    seen.set(key, marks);
  }
  return [...next, ...[...kept.values()].flat()];
}

export function applyPersonDrafts(db: DB, personId: number, raw: unknown, fallbackDraftedAt = ""): number {
  const incoming = collectIncomingDrafts(raw, latestThemLink(db, personId));
  let wrote = 0;
  for (const draft of incoming) {
    if (draft.origin === "next_draft") {
      if (!draft.draftedAt && fallbackDraftedAt) draft.draftedAt = fallbackDraftedAt.trim();
      if (applyNextDraft(db, personId, draft)) wrote += 1;
      continue;
    }
    if (applySuggestion(db, personId, draft)) wrote += 1;
  }
  const keep = new Set(incoming.filter((draft) => draft.origin === "suggestion").map((draft) => draft.text));
  if (Array.isArray((raw as { suggestions?: unknown })?.suggestions)) {
    const stale = all(db, "SELECT id, body FROM cadence_drafts WHERE person_id = ? AND origin = 'suggestion' AND used_on = '' AND active = 1", [personId]);
    for (const row of stale) {
      if (!keep.has(str(row.body))) run(db, "UPDATE cadence_drafts SET active = 0 WHERE id = ?", [Number(row.id)]);
    }
  }
  return wrote;
}

export function applyFeedDraft(db: DB, personId: number, raw: unknown, fallbackDraftedAt = ""): void {
  applyPersonDrafts(db, personId, { next_draft: raw }, fallbackDraftedAt);
}

export function currentDraft(db: DB, personId: number): FeedDraft | null {
  const row = get(
    db,
    `SELECT * FROM cadence_drafts
     WHERE person_id = ? AND origin IN ('next_draft', '')
     ORDER BY id DESC LIMIT 1`,
    [personId],
  );
  return row ? draftFrom(row) : null;
}

export function listOpenDrafts(db: DB, personId: number): Array<FeedDraft & { intentUrl: string; style: string; situation: string; slot: number; origin: string; postUrl: string; meta: string }> {
  const rows = all(
    db,
    `SELECT * FROM cadence_drafts
     WHERE person_id = ? AND used_on = '' AND active = 1
     ORDER BY id`,
    [personId],
  );
  const seen = new Set<string>();
  const drafts = [];
  for (const draft of keepLatestSuggestionSets(rows.map(openFrom))) {
    const key = draft.text.trim() || (draft.origin === "public_return" ? `public_return:${draft.id}` : "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    drafts.push(draft);
  }
  drafts.sort((a, b) => Number(a.origin === "suggestion") - Number(b.origin === "suggestion") || a.slot - b.slot || a.id - b.id);
  return drafts;
}

export function listDraftHistory(db: DB, personId: number): FeedDraft[] {
  return all(db, "SELECT * FROM cadence_drafts WHERE person_id = ? ORDER BY id", [personId]).map(draftFrom);
}

export function markCurrentDraftUsed(db: DB, personId: number, day: string): void {
  markDraftUsed(db, personId, 0, day);
}

export function markDraftUsed(db: DB, personId: number, draftId: number, day: string): void {
  if (draftId) {
    run(db, "UPDATE cadence_drafts SET used_on = ? WHERE id = ? AND person_id = ? AND used_on = ''", [day, draftId, personId]);
    return;
  }
  const latest = currentDraft(db, personId);
  if (!latest || latest.usedOn) return;
  run(db, "UPDATE cadence_drafts SET used_on = ? WHERE id = ?", [day, latest.id]);
}

export function replyStarters(postText: string, context: PersonContext): Array<{ key: string; label: string; starter: string }> {
  const quote = clip(postText);
  const saved = [context.what, context.interests, context.goals, context.notes].map((item) => item.trim()).filter(Boolean);
  const grounded = [quote ? `Their post: "${quote}"` : "", saved.join(" ")].filter(Boolean).join(" ");
  return ANGLES.map(([key, label, prompt]) => ({
    key,
    label,
    starter: grounded ? `${prompt} ${grounded}` : prompt,
  }));
}

function applyNextDraft(db: DB, personId: number, draft: IncomingDraft): boolean {
  const latest = currentDraft(db, personId);
  if (latest?.usedOn) return false;
  if (latest && latest.text === draft.text) {
    run(db, "UPDATE cadence_drafts SET intent_url = ?, post_url = ?, reply_to_tweet_id = ?, situation = ?, style = ?, slot = ?, meta = ?, active = 1 WHERE id = ?", [
      draft.intentUrl, draft.postUrl, draft.tweetId, draft.situation, draft.style, draft.slot, draft.meta, latest.id,
    ]);
    return false;
  }
  if (latest && draft.draftedAt <= latest.draftedAt) return false;
  if (latest) run(db, "UPDATE cadence_drafts SET active = 0 WHERE id = ?", [latest.id]);
  insertDraft(db, personId, draft);
  return true;
}

function applySuggestion(db: DB, personId: number, draft: IncomingDraft): boolean {
  const existing = get(db, "SELECT id, used_on FROM cadence_drafts WHERE person_id = ? AND body = ? ORDER BY id DESC LIMIT 1", [personId, draft.text]);
  if (!existing) {
    insertDraft(db, personId, draft);
    return true;
  }
  if (str(existing.used_on)) return false;
  run(
    db,
    `UPDATE cadence_drafts
     SET intent_url = ?, post_url = ?, reply_to_url = ?, reply_to_tweet_id = ?, situation = ?, style = ?, slot = ?, meta = ?, origin = 'suggestion', active = 1
     WHERE id = ?`,
    [draft.intentUrl, draft.postUrl, draft.postUrl, draft.tweetId, draft.situation, draft.style, draft.slot, draft.meta, Number(existing.id)],
  );
  return false;
}

function insertDraft(db: DB, personId: number, draft: IncomingDraft): void {
  run(
    db,
    `INSERT INTO cadence_drafts (
      person_id, kind, body, reply_to_url, reply_to_tweet_id, drafted_at, drafted_by, used_on,
      intent_url, situation, style, slot, origin, post_url, active, meta
    ) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, 1, ?)`,
    [
      personId, draft.kind, draft.text, draft.postUrl, draft.tweetId, draft.draftedAt, draft.draftedBy,
      draft.intentUrl, draft.situation, draft.style, draft.slot, draft.origin, draft.postUrl, draft.meta,
    ],
  );
}

function incomingNextDraft(raw: unknown, themLink: string): IncomingDraft | null {
  if (typeof raw === "string") {
    const parsed = parseNextDraft(raw, themLink);
    if (!parsed) return null;
    return packDraft("next_draft", parsed.kind, parsed.text, "", parsed.replyToUrl, parsed.replyToTweetId, "", "", "", {}, 0, false);
  }
  const row = objectRow(raw);
  if (!row) return null;
  const body = str(row.text);
  if (!body) return null;
  const target = readTarget(row, "");
  const kind = row.kind === "dm" ? "dm" : "public_reply";
  const given = safeIntent(row);
  return packDraft(kind === "dm" ? "next_draft" : "next_draft", kind, body, given, target.url, target.tweetId, str(row.drafted_at), str(row.drafted_by), str(row.situation), row, num(row.variation) || num(row.n), row.placeholder === true);
}

function incomingSuggestion(raw: unknown, postUrl: string): IncomingDraft | null {
  const row = objectRow(raw);
  if (!row) return null;
  const body = str(row.text);
  if (!body) return null;
  const target = readTarget(row, postUrl);
  return packDraft("suggestion", "public_reply", body, safeIntent(row), target.url || postUrl, target.tweetId, "", "", str(row.situation), row, num(row.variation) || num(row.n), row.placeholder === true);
}

function packDraft(origin: "next_draft" | "suggestion", kind: DraftKind, body: string, given: string, postUrl: string, tweetId: string, draftedAt: string, draftedBy: string, situation: string, row: Record<string, unknown>, slot: number, placeholder: boolean): IncomingDraft {
  const style = str(row.style);
  const intentUrl = given || intentFor(kind, body, tweetId, "");
  return {
    origin,
    kind,
    text: body,
    intentUrl,
    postUrl,
    tweetId,
    draftedAt,
    draftedBy: draftedBy === "reply_guy" || draftedBy === "content_writer" ? draftedBy : "",
    situation,
    style,
    slot,
    meta: JSON.stringify({
      label: str(row.label),
      variation: slot,
      angle: str(row.angle),
      placeholder,
      reply_target: objectRow(row.reply_target),
      post_text: str(row.post_text),
      post_author_handle: str(row.post_author_handle),
      post_author_name: str(row.post_author_name),
      posted_at: str(row.posted_at),
      parent_post: objectRow(row.parent_post),
    }),
  };
}

function suppliedLink(row: Record<string, unknown>): string {
  return str(row.intent_url) || str(row.url);
}

function inReplyId(value: string): string {
  try {
    const id = new URL(value).searchParams.get("in_reply_to") || "";
    return /^\d+$/.test(id) ? id : "";
  } catch {
    return "";
  }
}

function safeIntent(row: Record<string, unknown>): string {
  const link = suppliedLink(row);
  if (!link) return "";
  if (/\/compose\b|\/intent\/(?:post|tweet)\b/.test(link)) return inReplyId(link) ? link : "";
  return link;
}

function readTarget(row: Record<string, unknown>, fallbackUrl: string): { url: string; tweetId: string } {
  const target = objectRow(row.reply_target);
  const fromTarget = locatePost(str(target?.url), target?.tweet_id);
  if (fromTarget?.id) return { url: fromTarget.url, tweetId: fromTarget.id };
  const candidates = [str(row.reply_to_url), str(row.post_url), str(row.url), str(row.intent_url), fallbackUrl];
  for (const candidate of candidates) {
    const located = locatePost(candidate, row.reply_to_tweet_id);
    if (located?.id) return { url: located.url || fallbackUrl, tweetId: located.id };
  }
  const replied = inReplyId(suppliedLink(row));
  return replied ? { url: fallbackUrl, tweetId: replied } : { url: fallbackUrl, tweetId: "" };
}

function objectRow(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function num(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function intentFor(kind: DraftKind, text: string, tweetId: string, handle: string): string {
  if (kind === "dm" || !tweetId) return handle ? `https://x.com/${handle}` : "";
  try {
    return replyIntent(text, tweetId);
  } catch {
    return handle ? `https://x.com/${handle}` : "";
  }
}

function locatePost(url: string, rawId: unknown): { url: string; id: string } | null {
  const link = statusLink(url);
  if (link) return { url: link.url, id: link.statusId };
  const id = digits(typeof rawId === "number" ? String(rawId) : str(rawId));
  return id ? { url: "", id } : null;
}

function openFrom(row: Record<string, unknown>): FeedDraft & { intentUrl: string; style: string; situation: string; slot: number; origin: string; postUrl: string; meta: string } {
  const base = draftFrom(row);
  return {
    ...base,
    intentUrl: str(row.intent_url),
    style: str(row.style),
    situation: str(row.situation),
    slot: Number(row.slot || 0),
    origin: str(row.origin),
    postUrl: str(row.post_url) || base.replyToUrl,
    meta: str(row.meta),
  };
}

function latestThemLink(db: DB, personId: number): string {
  const row = get(
    db,
    `SELECT link FROM cadence_exchanges
     WHERE person_id = ? AND side = 'them' AND link != ''
     ORDER BY exchange_date DESC, id DESC LIMIT 1`,
    [personId],
  );
  return str(row?.link);
}

function statusLink(value: string): { url: string; statusId: string } | null {
  if (!value.trim()) return null;
  try {
    const parsed = parseXPostUrl(value);
    return { url: parsed.url, statusId: parsed.statusId };
  } catch {
    return null;
  }
}

function digits(value: string): string {
  return /^\d+$/.test(value) ? value : "";
}

function clip(value: string): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length <= 140) return clean;
  const cut = clean.slice(0, 140).replace(/\s+\S*$/, "").trim();
  return cut || clean.slice(0, 140);
}

function draftFrom(row: Record<string, unknown>): FeedDraft {
  const kind = str(row.kind) === "dm" ? "dm" : "public_reply";
  return {
    id: Number(row.id),
    personId: Number(row.person_id),
    kind,
    text: str(row.body),
    replyToUrl: str(row.reply_to_url),
    replyToTweetId: str(row.reply_to_tweet_id),
    draftedAt: str(row.drafted_at),
    draftedBy: str(row.drafted_by),
    usedOn: str(row.used_on),
  };
}
