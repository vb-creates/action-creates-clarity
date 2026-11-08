export type ChatMessage = {
  role: "system" | "user";
  content: string;
};

export type Ai = {
  configured: boolean;
  model: string;
  complete: (messages: ChatMessage[]) => Promise<string>;
};

export type Profile = {
  whoHelp: string;
  problem: string;
  keywords: string[];
  voice: string;
  examples: string;
  updatedAt: string | null;
};

export type Conversation = {
  id: number;
  source: "x" | "manual";
  externalId: string;
  authorName: string;
  authorHandle: string;
  text: string;
  url: string;
  why: string;
  score: number;
  status: "new" | "replied" | "dismissed";
  replyText: string | null;
  replyOptions: string[];
  discoveredAt: string;
  repliedAt: string | null;
};

export type PersonStatus =
  | "new"
  | "talking"
  | "warm"
  | "customer_conversation"
  | "customer";

export type Person = {
  id: number;
  name: string;
  handle: string;
  profileUrl: string;
  notes: string;
  tags: string[];
  status: PersonStatus;
  nextFollowUp: string | null;
  dmDraft: string | null;
  warm: boolean;
  warmReason: string;
  about: string;
  latestPostId: string;
  lastInteractionAt: string | null;
  createdAt: string;
  updatedAt: string;
  lastInteraction: string | null;
};

export type Interaction = {
  id: number;
  personId: number;
  conversationId: number | null;
  kind: "reply" | "dm" | "note" | "inbound";
  body: string;
  createdAt: string;
};

export type PostIdea = {
  id: number;
  conversationId: number | null;
  title: string;
  draft: string | null;
  status: "idea" | "drafted" | "published";
  publishedUrl: string | null;
  createdAt: string;
  authorHandle: string | null;
  conversationUrl: string | null;
};

export type XPost = {
  externalId: string;
  authorName: string;
  authorHandle: string;
  text: string;
  url: string;
};

export type RankedPost = XPost & {
  score: number;
  why: string;
};
