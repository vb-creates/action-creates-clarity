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
};

export function collectIncomingDrafts(raw: unknown, themLink = ""): IncomingDraft[] {
  if (!raw || typeof raw !== "object") return [];
  const person = raw as Record<string, unknown>;
  const seen = new Set<string>();
  const drafts: IncomingDraft[] = [];
  const add = (draft: IncomingDraft | null) => {
    if (!draft) return;
    const key = draft.text.trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    drafts.push({ ...draft, text: key });
  };
  add(incomingNextDraft(person.next_draft, themLink));
  const suggestions = Array.isArray(person.suggestions) ? person.suggestions : [];
  for (const suggestion of suggestions) {
    if (!suggestion || typeof suggestion !== "object") continue;
    const postUrl = str((suggestion as Record<string, unknown>).post_url);
    const items = (suggestion as Record<string, unknown>).drafts;
    if (!Array.isArray(items)) continue;
    for (const item of items) add(incomingSuggestion(item, postUrl));
  }
  return drafts;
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

export function listOpenDrafts(db: DB, personId: number): Array<FeedDraft & { intentUrl: string; style: string; situation: string; slot: number; origin: string; postUrl: string }> {
  const rows = all(
    db,
    `SELECT * FROM cadence_drafts
     WHERE person_id = ? AND used_on = '' AND active = 1
     ORDER BY CASE origin WHEN 'next_draft' THEN 0 WHEN '' THEN 0 ELSE 1 END, slot, id`,
    [personId],
  );
  const seen = new Set<string>();
  const drafts = [];
  for (const row of rows) {
    const draft = openFrom(row);
    const key = draft.text.trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    drafts.push(draft);
  }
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
    run(db, "UPDATE cadence_drafts SET intent_url = ?, post_url = ?, active = 1 WHERE id = ?", [draft.intentUrl, draft.postUrl, latest.id]);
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
     SET intent_url = ?, post_url = ?, reply_to_url = ?, reply_to_tweet_id = ?, situation = ?, style = ?, slot = ?, origin = 'suggestion', active = 1
     WHERE id = ?`,
    [draft.intentUrl, draft.postUrl, draft.postUrl, draft.tweetId, draft.situation, draft.style, draft.slot, Number(existing.id)],
  );
  return false;
}

function insertDraft(db: DB, personId: number, draft: IncomingDraft): void {
  run(
    db,
    `INSERT INTO cadence_drafts (
      person_id, kind, body, reply_to_url, reply_to_tweet_id, drafted_at, drafted_by, used_on,
      intent_url, situation, style, slot, origin, post_url, active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, 1)`,
    [
      personId, draft.kind, draft.text, draft.postUrl, draft.tweetId, draft.draftedAt, draft.draftedBy,
      draft.intentUrl, draft.situation, draft.style, draft.slot, draft.origin, draft.postUrl,
    ],
  );
}

function incomingNextDraft(raw: unknown, themLink: string): IncomingDraft | null {
  const parsed = parseNextDraft(raw, themLink);
  if (!parsed) return null;
  const given = raw && typeof raw === "object" ? str((raw as Record<string, unknown>).intent_url) : "";
  return {
    origin: "next_draft",
    kind: parsed.kind,
    text: parsed.text,
    intentUrl: given || intentFor(parsed.kind, parsed.text, parsed.replyToTweetId, ""),
    postUrl: parsed.replyToUrl,
    tweetId: parsed.replyToTweetId,
    draftedAt: parsed.draftedAt,
    draftedBy: parsed.draftedBy,
    situation: "",
    style: "",
    slot: 0,
  };
}

function incomingSuggestion(raw: unknown, postUrl: string): IncomingDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const text = str(row.text);
  const intentUrl = str(row.intent_url);
  if (!text || !intentUrl) return null;
  const located = locatePost(postUrl, "");
  return {
    origin: "suggestion",
    kind: "public_reply",
    text,
    intentUrl,
    postUrl: located?.url || postUrl,
    tweetId: located?.id || "",
    draftedAt: "",
    draftedBy: "",
    situation: str(row.situation),
    style: str(row.style),
    slot: Number(row.n || 0) || 0,
  };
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

function openFrom(row: Record<string, unknown>): FeedDraft & { intentUrl: string; style: string; situation: string; slot: number; origin: string; postUrl: string } {
  const base = draftFrom(row);
  return {
    ...base,
    intentUrl: str(row.intent_url),
    style: str(row.style),
    situation: str(row.situation),
    slot: Number(row.slot || 0),
    origin: str(row.origin),
    postUrl: str(row.post_url) || base.replyToUrl,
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
