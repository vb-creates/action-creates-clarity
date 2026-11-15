import { shiftDay } from "./ist";

export const CADENCE_STATUSES = ["active", "in_conversation", "invited", "subscribed", "dormant", "opt_out"] as const;
export type CadenceStatus = (typeof CADENCE_STATUSES)[number];
export type CadenceStage = "public" | "dm" | "conversation";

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
  const id = xUserId.trim();
  if (id) return `https://x.com/messages/compose?recipient_id=${encodeURIComponent(id)}`;
  return `https://x.com/${handle}`;
}

export function statusLabel(status: CadenceStatus): string {
  if (status === "in_conversation") return "In Conversation";
  if (status === "opt_out") return "Opt-Out";
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export function blankCadence(): CadenceState {
  return {
    status: "active",
    stage: "public",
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

export function logPublicTouch(state: CadenceState, today: string): CadenceState {
  if (stopped(state) || state.stage !== "public" || state.status !== "active") return state;
  const publicTouches = state.publicTouches + 1;
  if (publicTouches >= 3) {
    return { ...state, publicTouches, nextPublicOn: "", status: "dormant" };
  }
  return { ...state, publicTouches, nextPublicOn: shiftDay(today, 3) };
}

export function saveEngagement(state: CadenceState, today: string): CadenceState {
  if (stopped(state) || state.stage !== "public" || state.status !== "active") return state;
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
  if (state.stage === "public" && state.status === "active") {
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

function stopped(state: CadenceState): boolean {
  return state.status === "opt_out" || state.status === "dormant" || state.status === "subscribed";
}
