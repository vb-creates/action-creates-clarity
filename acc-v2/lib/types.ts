// Shared types and constants. No Node imports here: client components use this file too.

export type GoalKind = "newsletter" | "clients" | "product" | "opportunities" | "audience";

export interface GoalInfo {
  /** Shown in the goal picker. */
  label: string;
  /** One line under the label in the picker. */
  hint: string;
  /** Button for the final ask, e.g. "Invite to newsletter". */
  askLabel: string;
  /** Button and stage name once it worked, e.g. "Subscribed". */
  wonLabel: string;
  /** Label for the link field, e.g. "Newsletter link". */
  linkLabel: string;
}

export const GOALS: Record<GoalKind, GoalInfo> = {
  newsletter: {
    label: "Newsletter subscribers",
    hint: "People who read what you write every week.",
    askLabel: "Invite to newsletter",
    wonLabel: "Subscribed",
    linkLabel: "Newsletter link",
  },
  clients: {
    label: "Clients",
    hint: "People who hire you or book a call.",
    askLabel: "Offer a call",
    wonLabel: "Booked a call",
    linkLabel: "Booking link",
  },
  product: {
    label: "Product users",
    hint: "People who try what you built.",
    askLabel: "Share the product",
    wonLabel: "Signed up",
    linkLabel: "Product link",
  },
  opportunities: {
    label: "Jobs and collaborations",
    hint: "People who open a door for you.",
    askLabel: "Make the ask",
    wonLabel: "Said yes",
    linkLabel: "Portfolio or profile link",
  },
  audience: {
    label: "An audience",
    hint: "People who follow along and talk back.",
    askLabel: "Invite to follow along",
    wonLabel: "Became a regular",
    linkLabel: "Link to share (optional)",
  },
};

export type Minutes = 10 | 20 | 30;

/** How much one day asks for, by time budget. */
export const BUDGETS: Record<Minutes, { replies: number; dms: number; posts: number }> = {
  10: { replies: 3, dms: 1, posts: 1 },
  20: { replies: 6, dms: 2, posts: 1 },
  30: { replies: 10, dms: 3, posts: 1 },
};

export interface Profile {
  name: string;
  /** X handle, no "@". */
  handle: string;
  goalKind: GoalKind;
  goalLink: string;
  /** One line: what you do and who it is for. */
  offer: string;
  /** Up to five topics you post and reply about. */
  topics: string[];
  minutes: Minutes;
  /** Optional rules for drafts, in the user's own words. */
  voiceNotes: string;
  onboarded: boolean;
}

export const DEFAULT_PROFILE: Profile = {
  name: "",
  handle: "",
  goalKind: "audience",
  goalLink: "",
  offer: "",
  topics: [],
  minutes: 10,
  voiceNotes: "",
  onboarded: false,
};

export type VoiceSource = "onboarding" | "sent_reply" | "sent_post" | "sent_dm";

export interface VoiceSample {
  id: number;
  text: string;
  source: VoiceSource;
  createdAt: string;
}

export type Stage =
  | "new"
  | "engaging"
  | "talking"
  | "dm_sent"
  | "in_dms"
  | "asked"
  | "won"
  | "dormant"
  | "opted_out";

/** "won" is shown with the goal's own wonLabel instead. */
export const STAGE_LABELS: Record<Stage, string> = {
  new: "New",
  engaging: "Replied, waiting",
  talking: "Replied back",
  dm_sent: "DM sent",
  in_dms: "In conversation",
  asked: "Asked",
  won: "Won",
  dormant: "Dormant",
  opted_out: "Opted out",
};

export type EventKind =
  | "added"
  | "i_replied"
  | "they_replied"
  | "dm_sent"
  | "they_dmed"
  | "topic_touched"
  | "ask_sent"
  | "won"
  | "opted_out"
  | "revived"
  | "note";

export interface PersonEvent {
  id: number;
  personId: number;
  kind: EventKind;
  /** What was actually sent, or the note text. */
  text: string;
  /** The draft ACC offered before the user edited it. Empty when none. */
  draftText: string;
  url: string;
  /** ISO timestamp. */
  at: string;
}

/** What the user should do next for one person. */
export type NextKind =
  | "reply" // a post of theirs is saved and waiting for a reply
  | "find_post" // time for a public reply, but no post is saved yet
  | "dm1" // first DM
  | "dm2" // follow-up DM
  | "chat" // in DMs, keep talking; no date
  | "ask" // make the goal ask
  | "wait" // nothing to do until `due`
  | "none";

export interface PersonState {
  stage: Stage;
  next: NextKind;
  /** Local day (YYYY-MM-DD) the next step is due. Null when it has no date. */
  due: string | null;
  publicTouches: number;
  dmsSent: number;
  theyRepliedPublic: boolean;
  theyDmed: boolean;
  topicTouched: boolean;
  /** ISO timestamp of the last thing either side did, or null. */
  lastActivityAt: string | null;
  /** One plain sentence for the card, e.g. "Send the first DM tomorrow." */
  reason: string;
}

export type TargetStatus = "open" | "replied" | "skipped";

/** One of their posts, saved so the user can reply to it. */
export interface Target {
  id: number;
  personId: number;
  url: string;
  tweetId: string;
  text: string;
  status: TargetStatus;
  /** The user's working reply text. */
  draft: string;
  /** Drafts written by AI. Empty when AI is off or has not run. */
  aiDrafts: string[];
  createdAt: string;
}

export interface Person {
  id: number;
  /** No "@", stored as typed; matched case-insensitively. */
  handle: string;
  name: string;
  /** Numeric X user id when known, else "". Needed for a direct DM link. */
  xUserId: string;
  avatarUrl: string;
  /** Why this person, or anything worth remembering. */
  note: string;
  createdAt: string;
}

export interface PersonView extends Person {
  state: PersonState;
  /** The newest open target, or null. */
  openTarget: Target | null;
  /** Oldest first. */
  events: PersonEvent[];
}

export interface JournalEntry {
  id: number;
  text: string;
  createdAt: string;
}

export type MyPostStatus = "draft" | "posted" | "dismissed";

export interface MyPost {
  id: number;
  journalId: number | null;
  /** The draft as first created (by AI or from the journal). */
  draftText: string;
  /** The current text; what was posted once status is "posted". */
  text: string;
  status: MyPostStatus;
  postedUrl: string;
  createdAt: string;
  postedAt: string | null;
}

export interface FetchedPost {
  tweetId: string;
  /** Canonical https://x.com/<handle>/status/<id>. */
  url: string;
  text: string;
  handle: string;
  name: string;
  xUserId: string;
  avatarUrl: string;
}

export interface TodayPlan {
  day: string;
  budget: { replies: number; dms: number; posts: number };
  done: { replies: number; dms: number; posts: number };
  /** People who replied publicly and have not been answered or DMed yet. Hottest first. */
  hot: PersonView[];
  /** Due public replies (next = reply or find_post), capped to what is left of the budget. */
  replyItems: PersonView[];
  /** Due DMs and asks (next = dm1, dm2 or ask), capped to what is left of the budget. */
  dmItems: PersonView[];
  /** Newest post draft, or null. */
  postDraft: MyPost | null;
  /** Days in a row, ending today or yesterday, with at least one action. */
  streak: number;
  /** True when nothing is due and there are no people yet. */
  empty: boolean;
}

export interface WeekRow {
  /** Local day (YYYY-MM-DD) of the Monday. */
  weekStart: string;
  replies: number;
  repliesBack: number;
  dms: number;
  dmReplies: number;
  asks: number;
  wins: number;
  posts: number;
}

/** Counts of people who ever reached each step. */
export interface Funnel {
  added: number;
  replied: number;
  repliedBack: number;
  dmed: number;
  dmReplied: number;
  asked: number;
  won: number;
}

// ---- Discovery ----

export type CandidateStatus = "new" | "accepted" | "dismissed";

/** A post found by a scan or pasted in bulk, waiting for the user to accept or dismiss it. */
export interface Candidate {
  id: number;
  tweetId: string;
  url: string;
  text: string;
  handle: string;
  name: string;
  xUserId: string;
  avatarUrl: string;
  /** Author's follower count; 0 when unknown. */
  followers: number;
  likes: number;
  replies: number;
  reposts: number;
  /** ISO timestamp of the post, or "" when unknown. */
  postedAt: string;
  /** The profile topic that found it, or "" for pasted links. */
  topic: string;
  /** 0 to 100. Higher is a better post to reply to. */
  score: number;
  /** Short plain reasons behind the score, e.g. "Posted 2 hours ago". */
  reasons: string[];
  status: CandidateStatus;
  foundAt: string;
}

export interface DiscoverySettings {
  /** Skip authors bigger than this; replies get lost under huge accounts. */
  maxFollowers: number;
  minFollowers: number;
  minLikes: number;
  /** Words that drop a post when found in it. */
  exclude: string[];
  /** ISO language code, e.g. "en". */
  lang: string;
}

export const DEFAULT_DISCOVERY: DiscoverySettings = {
  maxFollowers: 50000,
  minFollowers: 200,
  minLikes: 3,
  exclude: ["giveaway", "airdrop", "follow back"],
  lang: "en",
};

// ---- Insights ----

export interface Kpis {
  /** Share of people you replied to who replied back, 0..1, or null with no data. */
  replyBackRate: number | null;
  /** Share of people you DMed who answered in DMs. */
  dmReplyRate: number | null;
  /** Share of people you asked who became a win. */
  winRate: number | null;
  /** Median days from first reply to win, or null. */
  daysToWin: number | null;
  activeConversations: number;
  wins: number;
}

/** One row of a "what works" breakdown. */
export interface Breakdown {
  label: string;
  /** How many people or replies fall in this row. */
  total: number;
  /** How many of those got the good outcome. */
  hits: number;
  rate: number | null;
}

// ---- Blocks ----

/** An account ACC must never suggest contacting. Permanent: there is no unblock in the app. */
export interface BlockedAccount {
  /** No "@", lowercase. May be "" when only the id is known. */
  handle: string;
  /** Numeric X user id, or "". */
  xUserId: string;
  /** Plain words, e.g. "Opted out" or "Never show this person". */
  reason: string;
  /** Where the block came from, e.g. "original ACC". */
  source: string;
  at: string;
}
