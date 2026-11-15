import type { DB } from "./db";
import { ANGLES, type PersonContext } from "./cadence";
import { all, get, run, str } from "./sql";
import { parseXPostUrl } from "./text";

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
  if (kind === "dm") {
    const link = statusLink(str(row.reply_to_url));
    const tweetId = digits(str(row.reply_to_tweet_id));
    return {
      kind,
      text,
      replyToUrl: link?.url || "",
      replyToTweetId: tweetId,
      draftedAt,
      draftedBy,
    };
  }
  const link = statusLink(str(row.reply_to_url));
  const tweetId = digits(str(row.reply_to_tweet_id));
  if (!link || !tweetId || link.statusId !== tweetId) return null;
  return {
    kind,
    text,
    replyToUrl: link.url,
    replyToTweetId: tweetId,
    draftedAt,
    draftedBy,
  };
}

export function applyFeedDraft(db: DB, personId: number, raw: unknown, fallbackDraftedAt = ""): void {
  const parsed = parseNextDraft(raw, latestThemLink(db, personId));
  if (!parsed) return;
  if (!parsed.draftedAt && fallbackDraftedAt) parsed.draftedAt = fallbackDraftedAt.trim();
  const latest = currentDraft(db, personId);
  if (latest?.usedOn) return;
  if (latest && parsed.draftedAt <= latest.draftedAt) return;
  run(
    db,
    `INSERT INTO cadence_drafts (person_id, kind, body, reply_to_url, reply_to_tweet_id, drafted_at, drafted_by, used_on)
     VALUES (?, ?, ?, ?, ?, ?, ?, '')`,
    [personId, parsed.kind, parsed.text, parsed.replyToUrl, parsed.replyToTweetId, parsed.draftedAt, parsed.draftedBy],
  );
}

export function currentDraft(db: DB, personId: number): FeedDraft | null {
  const row = get(db, "SELECT * FROM cadence_drafts WHERE person_id = ? ORDER BY id DESC LIMIT 1", [personId]);
  return row ? draftFrom(row) : null;
}

export function listDraftHistory(db: DB, personId: number): FeedDraft[] {
  return all(db, "SELECT * FROM cadence_drafts WHERE person_id = ? ORDER BY id", [personId]).map(draftFrom);
}

export function markCurrentDraftUsed(db: DB, personId: number, day: string): void {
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
