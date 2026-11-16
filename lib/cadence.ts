import { dayOffset, istDate, shiftDay } from "./ist";

export const CADENCE_STATUSES = ["active", "in_conversation", "invited", "subscribed", "dormant", "opt_out"] as const;
export type CadenceStatus = (typeof CADENCE_STATUSES)[number];
export type CadenceStage = "public" | "engaging" | "dm" | "conversation";
export type ExchangeSide = "vb" | "them";

export type CadenceState = {
  status: CadenceStatus;
  stage: CadenceStage;
  publicTouches: number;
  nextPublicOn: string;
  engaged: boolean;
  day1Due: string;
  day1SentOn: string;
  day4Due: string;
  day4SentOn: string;
  replied: boolean;
  newsletterTopic: boolean;
  followUpOn: string;
};

export type NextKind = "public_touch" | "day1" | "day4" | "conversation" | "invite";

export const ANGLES = [
  ["agree", "Agree + Insight", "Add one thing you have actually seen that agrees with their point."],
  ["nuance", "Nuance", "Name the part that is only true in some cases."],
  ["perspective", "Perspective", "Say where you were standing when you saw the same thing."],
  ["resource", "Resource", "Point at one specific thing they can use."],
] as const;

export const DAY1_TYPES = [
  ["positioning_fix", "Positioning fix"],
  ["bio_rewrite", "Bio rewrite"],
  ["content_ideas", "Content ideas"],
  ["hook_rewrite", "Hook rewrite"],
] as const;

export const DAY4_TYPES = [
  ["content_plan", "Content plan"],
  ["distribution_idea", "Distribution idea"],
  ["post_rewrite", "Post rewrite"],
  ["media_strategy", "Media strategy"],
] as const;

export const DM_WRAPPER = "This is what needs to be done, so I did it for you. Thought it would help.";

export function dmUrl(handle: string, xUserId: string): string {
  return dmComposeUrl(handle, xUserId, "");
}

export function dmComposeUrl(handle: string, xUserId: string, text: string): string {
  const id = xUserId.trim();
  const clean = handle.replace(/^@/, "");
  if (!id) return `https://x.com/${clean}`;
  const url = new URL("https://x.com/messages/compose");
  url.searchParams.set("recipient_id", id);
  const message = text.trim().slice(0, 1500);
  if (message) url.searchParams.set("text", message);
  return url.toString();
}

export function statusLabel(status: CadenceStatus): string {
  if (status === "in_conversation") return "In Conversation";
  if (status === "opt_out") return "Opt-Out";
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export function blankCadence(): CadenceState {
  return {
    status: "active",
    stage: "engaging",
    publicTouches: 0,
    nextPublicOn: "",
    engaged: false,
    day1Due: "",
    day1SentOn: "",
    day4Due: "",
    day4SentOn: "",
    replied: false,
    newsletterTopic: false,
    followUpOn: "",
  };
}

export function pick(): CadenceState {
  return blankCadence();
}

export function parseExchangeDay(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})(?:T.*)?$/.exec(value.trim());
  return match ? match[1] : "";
}

export function stageFromExchanges(exchanges: Array<{ side: string; date: string }>): {
  qualified: boolean;
  dormant: boolean;
  qualificationDay: string;
  publicTouches: number;
} {
  const ordered = exchanges
    .filter((item) => item.side === "vb" || item.side === "them")
    .sort((a, b) => a.date.localeCompare(b.date) || a.side.localeCompare(b.side));
  let vb = false;
  let them = false;
  let touches = 0;
  let dormant = false;
  let qualificationDay = "";
  for (const item of ordered) {
    if (dormant) break;
    if (item.side === "vb") {
      vb = true;
      if (!them) {
        touches += 1;
        if (touches >= 3) dormant = true;
      }
    } else {
      them = true;
    }
    if (vb && them && !qualificationDay && !dormant) qualificationDay = parseExchangeDay(item.date);
  }
  if (vb && them && !dormant && !qualificationDay) {
    const days = ordered.map((item) => parseExchangeDay(item.date)).filter(Boolean).sort();
    qualificationDay = days[days.length - 1] || "";
  }
  return { qualified: vb && them && !dormant, dormant: dormant && !(vb && them), qualificationDay, publicTouches: touches };
}

export function applyExchange(state: CadenceState, side: ExchangeSide, hasVb: boolean, hasThem: boolean, today: string): CadenceState {
  if (state.status === "opt_out" || state.status === "in_conversation" || state.status === "invited" || state.status === "subscribed" || state.status === "dormant") {
    return state;
  }
  if (state.stage === "dm" || state.stage === "conversation" || state.day1Due) return state;
  if (hasVb && hasThem) {
    return {
      ...state,
      status: "active",
      stage: "dm",
      engaged: true,
      nextPublicOn: "",
      day1Due: shiftDay(today, 1),
      day4Due: shiftDay(today, 4),
    };
  }
  if (side === "vb") return logPublicTouch({ ...state, status: "active", stage: "engaging" }, today);
  return { ...state, status: "active", stage: "engaging", engaged: false, day1Due: "", day4Due: "" };
}

export function logPublicTouch(state: CadenceState, today: string): CadenceState {
  if (stopped(state) || !inEngaging(state) || state.status !== "active") return state;
  const publicTouches = state.publicTouches + 1;
  if (publicTouches >= 3) {
    return { ...state, publicTouches, nextPublicOn: "", status: "dormant" };
  }
  return { ...state, publicTouches, nextPublicOn: shiftDay(today, 3) };
}

export function saveEngagement(state: CadenceState, today: string): CadenceState {
  if (stopped(state) || !inEngaging(state) || state.status !== "active") return state;
  return {
    ...state,
    engaged: true,
    stage: "dm",
    nextPublicOn: "",
    day1Due: shiftDay(today, 1),
    day4Due: shiftDay(today, 4),
  };
}

export function markDay1Sent(state: CadenceState, today: string): CadenceState {
  if (stopped(state) || state.stage !== "dm" || state.day1SentOn) return state;
  return { ...state, day1SentOn: today };
}

export function markDay4Sent(state: CadenceState, today: string): CadenceState {
  if (stopped(state) || state.stage !== "dm" || !state.day1SentOn || state.day4SentOn) return state;
  const next = { ...state, day4SentOn: today };
  if (!state.replied) return { ...next, status: "dormant" };
  return next;
}

export function theyReplied(state: CadenceState, today: string): CadenceState {
  if (state.status === "opt_out") return state;
  if (state.status === "dormant" && !state.engaged) return state;
  return {
    ...state,
    status: "in_conversation",
    stage: "conversation",
    replied: true,
    followUpOn: today,
  };
}

export function optOut(state: CadenceState): CadenceState {
  return { ...state, status: "opt_out", nextPublicOn: "", followUpOn: "" };
}

export function setNewsletterTopic(state: CadenceState, on: boolean): CadenceState {
  if (state.status === "opt_out") return state;
  return { ...state, newsletterTopic: on };
}

export function markInvited(state: CadenceState): CadenceState {
  if (state.status === "opt_out" || !state.newsletterTopic) return state;
  if (state.status !== "in_conversation" && state.status !== "invited") return state;
  return { ...state, status: "invited", followUpOn: "" };
}

export function markSubscribed(state: CadenceState): CadenceState {
  if (state.status !== "invited") return state;
  return { ...state, status: "subscribed" };
}

export function limitDay1<T extends { kind: string }>(items: T[], showAll = false, limit = 5): { visible: T[]; hiddenDay1: number } {
  let shown = 0;
  const visible = items.filter((item) => {
    if (item.kind !== "day1") return true;
    if (showAll || shown < limit) {
      shown += 1;
      return true;
    }
    return false;
  });
  const total = items.filter((item) => item.kind === "day1").length;
  return { visible, hiddenDay1: showAll ? 0 : Math.max(0, total - shown) };
}

export function nextAction(state: CadenceState, today: string): { kind: NextKind; due: string } | null {
  if (state.status === "opt_out" || state.status === "dormant" || state.status === "subscribed" || state.status === "invited") {
    return null;
  }
  if (state.status === "in_conversation") {
    if (state.newsletterTopic) return { kind: "invite", due: today };
    if (state.followUpOn && state.followUpOn <= today) return { kind: "conversation", due: state.followUpOn };
    return null;
  }
  if (inEngaging(state) && state.status === "active") {
    if (state.publicTouches === 0) return { kind: "public_touch", due: today };
    if (state.nextPublicOn && state.nextPublicOn <= today) return { kind: "public_touch", due: state.nextPublicOn };
    return null;
  }
  if (state.stage === "dm" && state.status === "active" && !state.replied) {
    if (!state.day1SentOn && state.day1Due && state.day1Due <= today) return { kind: "day1", due: state.day1Due };
    if (state.day1SentOn && !state.day4SentOn && state.day4Due && state.day4Due <= today) return { kind: "day4", due: state.day4Due };
    return null;
  }
  return null;
}

export function inviteDraft(themes: string, link: string): { text: string; link: string } {
  return {
    text: `I write about ${themes.trim()} — would you like the link?`,
    link: link.trim(),
  };
}

export type PersonContext = {
  what: string;
  interests: string;
  goals: string;
  notes: string;
};

export function assetTemplate(label: string, context: PersonContext): string {
  const lines: string[] = [];
  if (context.what.trim()) lines.push(`What they do: ${context.what.trim()}`);
  if (context.interests.trim()) lines.push(`Interests: ${context.interests.trim()}`);
  if (context.goals.trim()) lines.push(`Current goals: ${context.goals.trim()}`);
  if (context.notes.trim()) lines.push(`Notes: ${context.notes.trim()}`);
  lines.push("", label, "- ");
  return lines.join("\n").trim();
}

export function assetCopy(body: string, writerDraft: string): string {
  return writerDraft.trim() || body;
}

export const DM_QUEUES = ["dm_day1_due", "day4_due", "sell_due", "in_conversation", "dormant", "invited"] as const;
export type DmQueue = (typeof DM_QUEUES)[number];

const PUBLIC_THEM = new Set(["they_replied", "they_commented_on_vb", "they_replied_to_vb"]);

export type DmExchange = { date: string; side: string; type: string; link: string; note: string };
export type DmTap = { action: string; at: string; stageBefore?: string; link?: string };
export type FeedCadenceFields = {
  stage?: string | null;
  engaged_back_at?: string | null;
  dm_sent_at?: string | null;
  followup_sent_at?: string | null;
  next_due?: string | null;
  second_value_at?: string | null;
  sell_sent_at?: string | null;
};
export type NamedDmDrafts = {
  day1?: { text?: string | null; label?: string | null } | null;
  day4?: { text?: string | null; label?: string | null } | null;
  sell?: unknown;
} | null;

export type DmPersonInput = {
  doNotEngage?: boolean;
  cadenceStatus?: string | null;
  feedStage?: string | null;
  dmHappened?: boolean;
  exchanges?: DmExchange[];
  cadence?: FeedCadenceFields | null;
  taps?: DmTap[];
};

export type DmPlacement = {
  queue: DmQueue | null;
  due: string;
  dueLabel: string;
  reason: string;
  reasonUrl: string;
  engageBackAt: string;
  dmSentAt: string;
  followupSentAt: string;
};

export type ShownDmDraft = { text: string; label: string; href: "" };
export type DmHistoryItem = { date: string; who: string; text: string; link: string; when: string };
export type DmCardContext = {
  why: string;
  whatToSend: string;
  history: DmHistoryItem[];
  variations: ShownDmDraft[];
  draftNote: string;
};

export function exchangeDay(value: string): string {
  const raw = value.trim();
  if (!raw) return "";
  if (/[zZ]$|[+-]\d{2}:\d{2}$/.test(raw)) {
    const date = new Date(raw);
    if (!Number.isNaN(date.getTime())) return istDate(date);
  }
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(raw);
  return match ? match[1] : "";
}

export function placeDmCadence(person: DmPersonInput, today: string): DmPlacement {
  const exchanges = (person.exchanges || [])
    .map((item) => ({ ...item, day: exchangeDay(item.date) }))
    .filter((item) => item.day)
    .sort((a, b) => a.date.localeCompare(b.date) || a.type.localeCompare(b.type));
  const firstVb = exchanges.find((item) => item.type === "reply_by_vb");
  const engage = firstVb ? exchanges.find((item) => PUBLIC_THEM.has(item.type) && item.date >= firstVb.date) : undefined;
  let engageBackAt = engage?.day || "";
  let dmSentAt = exchanges.find((item) => item.type === "dm_by_vb")?.day || "";
  let followupSentAt = "";
  let dmReplied = false;
  let optedOut = false;
  let inviteSent = false;
  const cadence = person.cadence || null;
  if (cadence) {
    const back = exchangeDay(cadence.engaged_back_at || "");
    const sent = exchangeDay(cadence.dm_sent_at || "");
    const follow = exchangeDay(cadence.followup_sent_at || "");
    if (cadence.engaged_back_at) engageBackAt = back;
    if (cadence.dm_sent_at) dmSentAt = sent;
    if (cadence.followup_sent_at) followupSentAt = follow;
    if (cadence.sell_sent_at) inviteSent = true;
  }
  const taps = [...(person.taps || [])].sort((a, b) => a.at.localeCompare(b.at));
  const localTap = taps.some((tap) => tap.action === "vb_dm" || tap.action === "they_replied_dm" || tap.action === "opt_out" || tap.action === "vb_sent_invite");
  for (const tap of taps) {
    const day = exchangeDay(tap.at);
    if (tap.action === "opt_out") optedOut = true;
    if (tap.action === "they_replied_dm") dmReplied = true;
    if (tap.action === "vb_sent_invite") inviteSent = true;
    if (tap.action === "vb_dm" && day) {
      if (tap.stageBefore === "day4_due") followupSentAt = day;
      else dmSentAt = day;
    }
  }
  const explicit = cadence?.stage && (DM_QUEUES as readonly string[]).includes(cadence.stage) ? cadence.stage as DmQueue : null;
  const nextDue = cadence?.next_due ? exchangeDay(cadence.next_due) : "";
  const reasonExchange = [...exchanges].reverse().find((item) => item.side === "them" || item.type === "dm_by_vb" || item.type === "they_replied_dm");
  let queue: DmQueue | null = null;
  let due = "";
  if (person.doNotEngage || optedOut) queue = "dormant";
  else if (inviteSent) queue = "invited";
  else if (dmReplied) queue = "in_conversation";
  else if (!localTap && explicit) queue = explicit;
  else if (person.feedStage === "conversation") queue = "in_conversation";
  else if (person.cadenceStatus === "dormant" || person.cadenceStatus === "opt_out") queue = "dormant";
  else if (followupSentAt) {
    due = nextDue || shiftDay(followupSentAt, 3);
    if (today >= due) queue = "dormant";
  } else if (dmSentAt || person.dmHappened) {
    if (dmSentAt) {
      due = nextDue || shiftDay(dmSentAt, 3);
      if (today >= due) queue = "day4_due";
    }
  } else if (engageBackAt) {
    due = nextDue || shiftDay(engageBackAt, 1);
    if (explicit || today >= due) queue = "dm_day1_due";
  }
  if (queue === "dm_day1_due") due = nextDue || (engageBackAt ? shiftDay(engageBackAt, 1) : due);
  if (queue === "day4_due") due = nextDue || (dmSentAt ? shiftDay(dmSentAt, 3) : due);
  if (queue === "dormant" && followupSentAt) due = nextDue || shiftDay(followupSentAt, 3);
  if (queue === "sell_due") due = nextDue || due;
  if (queue === "invited") due = "";
  if (queue === "in_conversation") due = "";
  const reason = reasonExchange ? engagementLine(reasonExchange.type, reasonExchange.note) : stoppedLine(person, optedOut);
  return {
    queue,
    due: queue ? due : "",
    dueLabel: queue && due ? dueLabel(due, today) : "",
    reason,
    reasonUrl: reasonExchange?.link || "",
    engageBackAt,
    dmSentAt,
    followupSentAt,
  };
}

export function readDmVariations(value: unknown): Array<{ text: string; label: string }> {
  const rows: Array<{ text: string; label: string }> = [];
  const push = (text: string, label: string) => {
    const body = text.trim();
    if (!body || rows.length >= 5) return;
    rows.push({ text: body, label: label || `V${rows.length + 1}` });
  };
  if (typeof value === "string") {
    push(value, "V1");
    return rows;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => {
      if (typeof item === "string") push(item, `V${index + 1}`);
      else if (item && typeof item === "object") {
        const row = item as Record<string, unknown>;
        push(String(row.text || ""), String(row.label || `V${index + 1}`));
      }
    });
    return rows;
  }
  if (value && typeof value === "object") {
    const row = value as Record<string, unknown>;
    const keys = Object.keys(row).filter((key) => /^v[1-5]$/i.test(key)).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    if (keys.length) {
      for (const key of keys) {
        const item = row[key];
        const label = key.toUpperCase();
        if (typeof item === "string") push(item, label);
        else if (item && typeof item === "object") push(String((item as Record<string, unknown>).text || ""), String((item as Record<string, unknown>).label || label));
      }
      return rows;
    }
    if (typeof row.text === "string") push(String(row.text), String(row.label || "V1"));
  }
  return rows;
}

export function dmDraftNote(count: number): string {
  if (count < 1 || count >= 5) return "";
  return `Only ${count} DM drafts from Reply guy`;
}

export function dmWhyFallback(queue: DmQueue, engageBackAt: string, dmSentAt: string): string {
  if (queue === "sell_due") return "Newsletter invite due";
  if (queue === "day4_due") return dmSentAt ? `You sent the Day 1 DM on ${dmSentAt}, Day 4 follow-up due` : "Day 4 follow-up due";
  return engageBackAt ? `They replied to you on ${engageBackAt}, Day 1 DM due` : "Day 1 DM due";
}

export function historyFromRecord(exchanges: DmExchange[], taps: DmTap[] = []): DmHistoryItem[] {
  const items: DmHistoryItem[] = exchanges.map((item) => ({
    date: item.date,
    who: item.side === "vb" || item.type === "reply_by_vb" || item.type === "dm_by_vb" ? "You" : "They",
    text: item.note.trim() || historyPhrase(item.type),
    link: item.link,
    when: item.date,
  }));
  const covered = new Set(exchanges.map((item) => `${item.type}|${exchangeDay(item.date)}`));
  for (const tap of taps) {
    const type = tap.action === "vb_sent_invite" ? "vb_sent_invite" : tap.action === "vb_dm" ? "dm_by_vb" : tap.action === "they_replied_dm" ? "they_replied_dm" : tap.action === "vb_replied" ? "reply_by_vb" : tap.action === "they_replied" ? "they_replied" : "";
    if (!type) continue;
    const key = `${type}|${exchangeDay(tap.at)}`;
    if (covered.has(key)) continue;
    covered.add(key);
    items.push({
      date: tap.at,
      who: tap.action === "vb_dm" || tap.action === "vb_replied" || tap.action === "vb_sent_invite" ? "You" : "They",
      text: historyPhrase(type),
      link: tap.link || "",
      when: tap.at,
    });
  }
  return items.sort((a, b) => a.date.localeCompare(b.date));
}

export function dmCardContext(input: {
  queue: DmQueue | null;
  context?: { why_dm?: string | null; what_to_send?: string | null; history?: unknown } | null;
  drafts?: unknown;
  found?: Array<{ text: string; label: string }>;
  whyFallback?: string;
  exchanges?: DmExchange[];
  taps?: DmTap[];
}): DmCardContext {
  const why = textOf(input.context?.why_dm) || input.whyFallback || "";
  const whatToSend = textOf(input.context?.what_to_send);
  const supplied = readHistory(input.context?.history);
  const history = supplied.length ? appendTapHistory(supplied, input.taps || []) : historyFromRecord(input.exchanges || [], input.taps || []);
  const named = readDmVariations(input.drafts);
  const found = (input.found || []).map((item, index) => ({ text: item.text.trim(), label: item.label && item.label !== "DM" ? item.label : `V${index + 1}` })).filter((item) => item.text).slice(0, 5);
  const variations = (named.length ? named : found).map((item) => ({ text: item.text, label: item.label || "V1", href: "" as const }));
  return { why, whatToSend, history, variations, draftNote: dmDraftNote(variations.length) };
}

export function pickDmDraft(input: {
  queue: DmQueue | null;
  named?: NamedDmDrafts;
  found?: Array<{ text: string; label: string }>;
}): ShownDmDraft | null {
  const named = input.named || null;
  const preferred = input.queue === "sell_due" ? named?.sell : input.queue === "day4_due" ? named?.day4 : named?.day1;
  const view = dmCardContext({ queue: input.queue, drafts: preferred, found: input.found });
  return view.variations[0] || null;
}

export function dmTapPlan(queue: DmQueue, today: string, which: "sent" | "replied"): { action: "vb_dm" | "they_replied_dm" | "vb_sent_invite"; stageBefore: string; stageAfter: string; nextDue: string } {
  if (which === "replied") return { action: "they_replied_dm", stageBefore: queue, stageAfter: "in_conversation", nextDue: "" };
  if (queue === "sell_due") return { action: "vb_sent_invite", stageBefore: "sell_due", stageAfter: "invited", nextDue: "" };
  if (queue === "day4_due") return { action: "vb_dm", stageBefore: queue, stageAfter: "dormant", nextDue: shiftDay(today, 3) };
  return { action: "vb_dm", stageBefore: "dm_day1_due", stageAfter: "day4_due", nextDue: shiftDay(today, 3) };
}

export function dmOpenUrl(handle: string, xUserId: string): string {
  const id = xUserId.trim();
  if (/^\d+$/.test(id)) return `https://x.com/messages/compose?recipient_id=${id}`;
  const name = handle.trim().replace(/^@+/, "");
  return name ? `https://x.com/${name}` : "";
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readHistory(value: unknown): DmHistoryItem[] {
  if (!Array.isArray(value)) return [];
  const items: DmHistoryItem[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const date = textOf(row.date) || textOf(row.at);
    const when = textOf(row.date_ist) || date;
    const side = textOf(row.who) || textOf(row.side);
    const who = side === "vb" || side === "You" ? "You" : side === "them" || side === "They" ? "They" : side || "They";
    const text = textOf(row.text) || textOf(row.note);
    const link = textOf(row.post_url) || textOf(row.link) || textOf(row.url);
    if (!date && !text && !link) continue;
    items.push({ date, who, text, link, when });
  }
  return items;
}

function appendTapHistory(feed: DmHistoryItem[], taps: DmTap[]): DmHistoryItem[] {
  const seen = new Set(feed.map((item) => postKey(item.link)).filter(Boolean));
  const extra: DmHistoryItem[] = [];
  for (const tap of taps) {
    const type = tap.action === "vb_sent_invite" ? "vb_sent_invite" : tap.action === "vb_dm" ? "dm_by_vb" : tap.action === "they_replied_dm" ? "they_replied_dm" : tap.action === "vb_replied" ? "reply_by_vb" : tap.action === "they_replied" ? "they_replied" : "";
    if (!type) continue;
    const key = postKey(tap.link || "");
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    extra.push({
      date: tap.at,
      who: tap.action === "vb_dm" || tap.action === "vb_replied" || tap.action === "vb_sent_invite" ? "You" : "They",
      text: historyPhrase(type),
      link: tap.link || "",
      when: tap.at,
    });
  }
  return [...feed, ...extra];
}

function postKey(value: string): string {
  const match = /status\/(\d+)/.exec(value);
  return match ? match[1] : value.trim();
}

function historyPhrase(type: string): string {
  if (type === "vb_sent_invite") return "Invite";
  if (type === "dm_by_vb") return "DM";
  if (type === "they_replied_dm") return "DM reply";
  if (type === "reply_by_vb") return "Public reply";
  if (type === "they_commented_on_vb") return "Comment";
  return "Reply";
}

function engagementLine(type: string, note: string): string {
  const phrase = type === "they_commented_on_vb" ? "They commented" : type === "dm_by_vb" ? "You sent a DM" : type === "they_replied_dm" ? "They replied to your DM" : type === "reply_by_vb" ? "You replied" : "They replied";
  return note.trim() ? `${phrase}. ${note.trim()}` : phrase;
}

function stoppedLine(person: DmPersonInput, optedOut: boolean): string {
  if (person.doNotEngage) return "do_not_engage";
  if (optedOut || person.cadenceStatus === "opt_out") return "opt_out";
  if (person.cadenceStatus === "dormant") return "dormant";
  return "";
}

function dueLabel(due: string, today: string): string {
  const diff = dayOffset(due, today);
  if (diff === 0) return "due today";
  if (diff === 1) return "overdue 1 day";
  if (diff > 1) return `overdue ${diff} days`;
  return "";
}

function inEngaging(state: CadenceState): boolean {
  return state.stage === "public" || state.stage === "engaging";
}

export function stageLabel(stage: CadenceStage): string {
  if (stage === "engaging" || stage === "public") return "Engaging (not qualified yet)";
  if (stage === "dm") return "DM";
  return "Conversation";
}

function stopped(state: CadenceState): boolean {
  return state.status === "opt_out" || state.status === "dormant" || state.status === "subscribed";
}
