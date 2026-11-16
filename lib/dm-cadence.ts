import { listLocalEvents, type SyncEvent } from "./acc-sync";
import { istDate } from "./ist";
import {
  dmCardContext,
  dmOpenUrl,
  dmWhyFallback,
  exchangeDay,
  placeDmCadence,
  DM_QUEUES,
  type DmExchange,
  type DmHistoryItem,
  type DmQueue,
  type DmTap,
  type ShownDmDraft,
} from "./cadence";
import { draftsForOption, readFit, readProfile, type FitView, type OptionDraft, type ProfileView } from "./dm-card";
import { forDay1, readDmBrain, reviewDates, type DmBrain } from "./dm-brain";
import { brainHidden, ratingTally, type RatingTally } from "./dm-memory";
import type { DB } from "./db";
import { httpsLink, type LinkHost } from "./queues";
import { all, str } from "./sql";

export type CadenceCard = {
  id: number;
  name: string;
  handle: string;
  queue: DmQueue;
  due: string;
  dueLabel: string;
  reason: string;
  reasonUrl: string;
  draft: ShownDmDraft | null;
  variations: ShownDmDraft[];
  draftNote: string;
  why: string;
  whatToSend: string;
  history: DmHistoryItem[];
  openDm: string;
  profile: ProfileView;
  fit: FitView;
  draftsByOption: Record<string, OptionDraft[]>;
  brain: DmBrain | null;
  tally: RatingTally;
  dmReplied: boolean;
  reviewDay4: string;
  reviewDay7: string;
  reviewNext: string;
  reviewReason: string;
};

type FeedDm = {
  stage?: string;
  cadence_status?: string | null;
  do_not_engage?: boolean;
  dm_happened?: boolean;
  cadence?: {
    stage?: string | null;
    engaged_back_at?: string | null;
    dm_sent_at?: string | null;
    followup_sent_at?: string | null;
    next_due?: string | null;
  } | null;
  dm_drafts?: { day1?: unknown; day4?: unknown; sell?: unknown } | null;
  dm_context?: { why_dm?: string | null; what_to_send?: string | null; history?: unknown } | null;
  dm_drafts_by_option?: unknown;
  profile?: unknown;
  fit?: unknown;
  dm_brain?: unknown;
};

export function cadenceDeck(db: DB, queue: DmQueue, host: LinkHost = "twitter.com", today = "", events?: SyncEvent[]): { cards: CadenceCard[]; counts: Record<DmQueue, number> } {
  const counts: Record<DmQueue, number> = { dm_day1_due: 0, day4_due: 0, sell_due: 0, in_conversation: 0, dormant: 0, invited: 0 };
  const day = today || istDate();
  const taps = (events || listLocalEvents()).map(tapFromEvent);
  const rows = all(
    db,
    `SELECT people.id, people.name, people.handle, people.x_user_id, cadence.feed_dm, cadence.dm_sent_on, cadence.followup_sent_on, cadence.dm_replied_on, cadence.sell_sent_on, cadence.status
     FROM cadence JOIN people ON people.id = cadence.person_id
     ORDER BY people.handle`,
  );
  const tally = ratingTally(db);
  const cards: CadenceCard[] = [];
  for (const row of rows) {
    const id = Number(row.id);
    if (brainHidden(db, id, day)) continue;
    const feed = parseFeed(str(row.feed_dm));
    const local = dedupeTaps([
      ...taps.filter((tap) => tap.handle === bare(str(row.handle))),
      ...sentTaps(str(row.dm_sent_on), str(row.followup_sent_on), str(row.dm_replied_on), str(row.status), str(row.sell_sent_on)),
    ]);
    const placed = placeDmCadence({
      doNotEngage: feed.do_not_engage === true,
      cadenceStatus: feed.cadence_status,
      feedStage: feed.stage,
      dmHappened: feed.dm_happened === true,
      exchanges: loadExchanges(db, id),
      cadence: feed.cadence || null,
      taps: local,
    }, day);
    if (!placed.queue) continue;
    const parsed = readDmBrain(feed.dm_brain);
    const brain = parsed ? forDay1(parsed) : null;
    const reviews = reviewDates({
      engageBackAt: placed.engageBackAt,
      dmSentAt: placed.dmSentAt,
      nextReviewDate: brain?.nextReviewDate || "",
      nextReviewReason: brain?.nextReviewReason || "",
    });
    counts[placed.queue] += 1;
    if (placed.queue !== queue) continue;
    const found = loadDmDrafts(db, id);
    const context = dmCardContext({
      queue: placed.queue,
      context: feed.dm_context || null,
      drafts: placed.queue === "sell_due" ? feed.dm_drafts?.sell : placed.queue === "day4_due" ? feed.dm_drafts?.day4 : feed.dm_drafts?.day1,
      found,
      whyFallback: dmWhyFallback(placed.queue, placed.engageBackAt, placed.dmSentAt),
      exchanges: loadExchanges(db, id),
      taps: local,
    });
    cards.push({
      id,
      name: str(row.name) || bare(str(row.handle)),
      handle: bare(str(row.handle)),
      queue: placed.queue,
      due: placed.due,
      dueLabel: placed.dueLabel,
      reason: placed.reason,
      reasonUrl: placed.reasonUrl ? httpsLink(placed.reasonUrl, host) : "",
      draft: context.variations[0] || null,
      variations: context.variations,
      draftNote: context.draftNote,
      why: context.why,
      whatToSend: context.whatToSend,
      history: context.history,
      openDm: httpsLink(dmOpenUrl(str(row.handle), str(row.x_user_id)), host),
      profile: readProfile(feed.profile),
      fit: readFit(feed.fit),
      draftsByOption: optionDrafts(feed.dm_drafts_by_option),
      brain,
      tally,
      dmReplied: local.some((tap) => tap.action === "they_replied_dm"),
      reviewDay4: reviews.day4,
      reviewDay7: reviews.day7,
      reviewNext: reviews.nextDate,
      reviewReason: reviews.nextReason,
    });
  }
  cards.sort((a, b) => a.due.localeCompare(b.due) || a.handle.localeCompare(b.handle));
  return { cards, counts };
}

function dedupeTaps(taps: DmTap[]): DmTap[] {
  const seen = new Set<string>();
  return taps.filter((tap) => {
    const key = `${tap.action}|${exchangeDay(tap.at)}|${tap.stageBefore || ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function sentTaps(day1: string, day4: string, replied: string, status: string, invite = ""): DmTap[] {
  const taps: DmTap[] = [];
  if (day1) taps.push({ action: "vb_dm", at: day1, stageBefore: "dm_day1_due" });
  if (day4) taps.push({ action: "vb_dm", at: day4, stageBefore: "day4_due" });
  if (replied) taps.push({ action: "they_replied_dm", at: replied });
  if (invite) taps.push({ action: "vb_sent_invite", at: invite, stageBefore: "sell_due" });
  if (status === "opt_out") taps.push({ action: "opt_out", at: day1 || day4 || replied || invite || "1970-01-01" });
  return taps;
}

function tapFromEvent(event: SyncEvent): DmTap & { handle: string } {
  const tweetId = event.draft_used?.reply_to_tweet_id || "";
  return {
    action: event.action,
    at: event.at,
    stageBefore: event.stage_before,
    handle: bare(event.handle),
    link: /^\d+$/.test(tweetId) ? `https://x.com/i/status/${tweetId}` : "",
  };
}

function loadExchanges(db: DB, personId: number): DmExchange[] {
  return all(db, "SELECT exchange_date, side, kind, link, note FROM cadence_exchanges WHERE person_id = ?", [personId]).map((row) => ({
    date: str(row.exchange_date),
    side: str(row.side),
    type: str(row.kind),
    link: str(row.link),
    note: str(row.note),
  }));
}

function loadDmDrafts(db: DB, personId: number): Array<{ text: string; label: string }> {
  const drafts: Array<{ text: string; label: string }> = [];
  for (const row of all(db, "SELECT kind, body, meta FROM cadence_drafts WHERE person_id = ? AND active = 1 AND used_on = ''", [personId])) {
    if (!isDmDraft(str(row.kind), str(row.meta))) continue;
    const text = str(row.body);
    if (!text) continue;
    drafts.push({ text, label: labelFrom(str(row.meta)) });
  }
  return drafts;
}

function isDmDraft(kind: string, meta: string): boolean {
  if (kind === "dm") return true;
  try {
    const parsed = JSON.parse(meta) as Record<string, unknown>;
    return Boolean(parsed) && Object.prototype.hasOwnProperty.call(parsed, "reply_target") && parsed.reply_target == null;
  } catch {
    return false;
  }
}

function labelFrom(meta: string): string {
  try {
    const parsed = JSON.parse(meta) as { label?: unknown };
    const label = text(parsed.label);
    return label || "DM";
  } catch {
    return "DM";
  }
}

function parseFeed(raw: string): FeedDm {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as FeedDm;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function optionDrafts(raw: unknown): Record<string, OptionDraft[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, OptionDraft[]> = {};
  for (const key of Object.keys(raw as Record<string, unknown>)) {
    out[key] = draftsForOption(raw, key);
  }
  return out;
}

function text(value: unknown): string {
  if (value == null) return "";
  return String(value).trim();
}

function bare(value: string): string {
  return value.trim().replace(/^@+/, "").toLowerCase();
}

export { exchangeDay, DM_QUEUES };
