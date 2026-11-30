import { SAMPLE_POLL_MS } from "./sample-clock";

// Same cadence as the Study writer poll. Article jobs wait longer because a
// Business Buddy run is minutes, not the three-minute Study warning.
export const ARTICLE_POLL_MS = SAMPLE_POLL_MS;
export const ARTICLE_ACK_TIMEOUT_MS = 15000;
export const ARTICLE_RESPONSE_TIMEOUT_MS = 8 * 60 * 1000;

export const ARTICLE_PURPOSES = [
  "topic_suggestions",
  "interview_questions",
  "article_synthesis",
  "article_draft",
  "article_revision",
  "supporting_content",
  "project_synthesis",
  "post_rewrite",
] as const;
export type ArticlePurpose = (typeof ARTICLE_PURPOSES)[number];

export const ARTICLE_REQUEST_STATUSES = [
  "prepared",
  "sent",
  "awaiting_acknowledgement",
  "awaiting_response",
  "response_received",
  "validated",
  "completed",
  "rejected",
  "timed_out",
  "provider_unavailable",
  "usage_limit",
] as const;
export type ArticleRequestStatus = (typeof ARTICLE_REQUEST_STATUSES)[number];

export const OPEN_ARTICLE_STATUSES: ArticleRequestStatus[] = [
  "prepared",
  "sent",
  "awaiting_acknowledgement",
  "awaiting_response",
  "response_received",
  "validated",
];

export const USAGE_LIMIT_CODE = "usage_limit";

export const BRAND_PILLARS = ["building yourself", "building your audience", "building your business"] as const;

export const PIECE_KEYS = ["central_argument", "title", "reader_problem", "outline", "supports", "gaps"] as const;
export type PieceKey = (typeof PIECE_KEYS)[number];

export function isPurpose(value: string): value is ArticlePurpose {
  return (ARTICLE_PURPOSES as readonly string[]).includes(value);
}

export function articleStatusLabel(status: string, errorDetail = ""): string {
  const detail = errorDetail.trim();
  switch (status) {
    case "prepared":
      return "Prepared. Not sent yet.";
    case "sent":
      return "Sent. Waiting for the writer to acknowledge.";
    case "awaiting_acknowledgement":
      return "No acknowledgement came back. The run may still start. Nothing new will be sent until you ask.";
    case "awaiting_response":
      return "Awaiting response. A writer run usually takes a few minutes.";
    case "response_received":
      return "Response received. Checking it.";
    case "validated":
      return "Response checked.";
    case "completed":
      return "Completed.";
    case "rejected":
      return detail ? `Rejected: ${detail} Your answers are still saved.` : "Rejected. Your answers are still saved.";
    case "timed_out":
      return "Timed out. No response arrived. Your answers are still saved.";
    case "provider_unavailable":
      return detail ? `Writer unavailable: ${detail}` : "Writer unavailable. Nothing was generated. Your answers are still saved.";
    case "usage_limit":
      return "Usage limit reached. The writer confirmed no usage is available. Your latest answer is saved.";
    default:
      return "Waiting.";
  }
}

export type ArticleTurnView = {
  id: number;
  sourceType: "ai_question" | "founder_answer" | "custom_instruction";
  text: string;
  skipped: boolean;
};

export type ArticlePieceView = {
  key: PieceKey;
  label: string;
  proposed: string;
  state: "proposed" | "accepted" | "edited" | "challenged";
  founder: string;
  challenge: string;
};

export type ArticleVersionView = {
  id: number;
  sourceType: string;
  title: string;
  body: string;
  createdAt: string;
};

export type ArticleSupportView = {
  versionId: number;
  script: string;
  cues: string;
  caption: string;
  posts: { angle: string; text: string }[];
};

export type ArticlePendingView = {
  requestId: string;
  purpose: ArticlePurpose;
  status: ArticleRequestStatus;
  label: string;
  error: string;
};

export type ArticleView = {
  id: number;
  topic: string;
  topicWhy: string;
  status: string;
  preparationDate: string;
  intendedDate: string;
  instructions: string;
  notes: string;
  answered: number;
  checkpoint: number;
  showBatch: boolean;
  writerNote: string;
  turns: ArticleTurnView[];
  suggestions: { title: string; why: string }[];
  pending: ArticlePendingView | null;
  pieces: ArticlePieceView[];
  versions: ArticleVersionView[];
  currentVersionId: number;
  approvedVersionId: number;
  support: ArticleSupportView | null;
  sendStatus: "" | "waiting" | "confirmed";
  sendUrl: string;
  educationId: number;
  feedback: string;
  proposedInsights: string[];
  sourcePost: { id: string; text: string; url: string } | null;
  synthesisReady: boolean;
  method: { name: string; because: string } | null;
  outlineMoves: { text: string; tag: string }[];
  resources: string[];
  gapWarnings: string[];
  jobProgress: ArticlePendingView | null;
};

export type ArticleResume = {
  id: number;
  topic: string;
  status: string;
  answered: number;
  intendedDate: string;
  synthesisReady: boolean;
};
