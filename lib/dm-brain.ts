import { shiftDay } from "./ist";

export const NO_DM_LINE = "No DM recommended. Keep engaging naturally in public.";

export const QUALITY_CHECKS = [
  "facts_supported",
  "no_invented_problem",
  "not_advising_more_qualified",
  "tied_to_real_exchange",
  "makes_sense_without_newsletter",
  "no_fake_artifact",
  "no_unneeded_link",
  "small_ask",
  "not_ai_audit_tone",
] as const;

export const MOVES = ["no_dm", "appreciation", "peer_question", "resource_share", "done_for_you", "collab_or_later_invite"] as const;
export type DmMove = (typeof MOVES)[number];

const LEVELS = ["Stranger", "VB replied publicly", "They replied publicly", "Repeated public contact", "DM conversation", "Ongoing"];

export type BrainFact = { text: string; sourceUrl: string };
export type BrainInference = { text: string; confidence: number | null };
export type BrainArtifact = { title: string; url: string; madeFrom: string[] } | null;
export type BrainCheck = { id: string; result: "pass" | "fail" | "unknown" };

export type DmBrain = {
  relationshipLevel: number | null;
  relationshipLabel: string;
  state: string;
  facts: BrainFact[];
  inferences: BrainInference[];
  unknowns: string[];
  expertiseLevel: string;
  expertiseEvidence: string;
  expertiseConfidence: number | null;
  posture: string;
  postureNote: string;
  needQuote: string;
  needUrl: string;
  bestMove: string;
  confidence: number | null;
  why: string;
  evidenceUrls: string[];
  recommendedDm: string | null;
  alternatives: string[];
  artifact: BrainArtifact;
  quality: BrainCheck[];
  nextReviewDate: string;
  nextReviewReason: string;
  record: Record<string, unknown>;
  declined: boolean;
};

export type DmDecision = {
  showDm: boolean;
  line: string;
  reasons: string[];
  text: string;
  alternatives: string[];
  artifact: BrainArtifact;
};

export function readDmBrain(value: unknown): DmBrain | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const level = typeof row.relationship_level === "number" ? row.relationship_level : null;
  const expertise = readExpertise(row.expertise_relative);
  const need = row.need_evidence && typeof row.need_evidence === "object" && !Array.isArray(row.need_evidence) ? row.need_evidence as Record<string, unknown> : null;
  const review = row.next_review && typeof row.next_review === "object" && !Array.isArray(row.next_review) ? row.next_review as Record<string, unknown> : null;
  const record = row.record && typeof row.record === "object" && !Array.isArray(row.record) ? row.record as Record<string, unknown> : {};
  const artifact = readArtifact(row.artifact);
  const posture = text(row.posture);
  const postureNote = expertise.confidence != null && expertise.confidence < 50 ? "Expertise confidence is under 50, so this is treated as peer." : "";
  return {
    relationshipLevel: level,
    relationshipLabel: level != null && LEVELS[level] ? LEVELS[level] : "",
    state: text(row.state),
    facts: readFacts(row.facts),
    inferences: readInferences(row.inferences),
    unknowns: readStrings(row.unknowns),
    expertiseLevel: expertise.level,
    expertiseEvidence: expertise.evidence,
    expertiseConfidence: expertise.confidence,
    posture: postureNote && posture !== "learner" && posture !== "peer" ? "peer" : posture,
    postureNote,
    needQuote: need ? text(need.quote) : "",
    needUrl: need ? text(need.source_url) : "",
    bestMove: text(row.best_move),
    confidence: typeof row.confidence === "number" ? row.confidence : null,
    why: text(row.why),
    evidenceUrls: readStrings(row.evidence_urls),
    recommendedDm: row.recommended_dm == null ? null : text(row.recommended_dm) || null,
    alternatives: readStrings(row.alternatives).slice(0, 2),
    artifact,
    quality: readQuality(row.quality_check),
    nextReviewDate: review ? text(review.date).slice(0, 10) : "",
    nextReviewReason: review ? text(review.reason) : "",
    record,
    declined: declined(row.state, record),
  };
}

export function decideDm(brain: DmBrain | null): DmDecision {
  const empty: DmDecision = { showDm: false, line: NO_DM_LINE, reasons: ["No dm_brain from Reply guy yet."], text: "", alternatives: [], artifact: null };
  if (!brain) return empty;
  const reasons: string[] = [];
  const move = brain.bestMove;
  if (brain.declined) reasons.push("They declined. Stop.");
  if (move === "no_dm") reasons.push("best_move is no_dm.");
  if (brain.confidence == null) reasons.push("confidence is missing.");
  else if (brain.confidence < 50) reasons.push("confidence is under 50.");
  if (brain.recommendedDm == null) reasons.push("recommended_dm is empty.");
  const failed = brain.quality.filter((item) => item.result === "fail").map((item) => item.id);
  if (failed.length) reasons.push(`A quality check failed: ${failed.join(", ")}.`);
  const gate = moveGate(move);
  if (gate != null && brain.confidence != null && brain.confidence < gate) reasons.push(`confidence ${brain.confidence} is below the gate for ${move}.`);
  if (move === "done_for_you" && !brain.artifact?.url) reasons.push("done_for_you has no artifact.");
  if (!MOVES.includes(move as DmMove) && move) reasons.push(`best_move ${move} is not one of the six moves.`);
  if (!move) reasons.push("best_move is missing.");
  if (reasons.length) return { showDm: false, line: NO_DM_LINE, reasons, text: "", alternatives: [], artifact: move === "done_for_you" ? brain.artifact : null };
  const text = day1Copy(brain.recommendedDm || "");
  const alternatives = brain.alternatives.map((item) => day1Copy(item).text).filter(Boolean).slice(0, 2);
  if (!text.text) return { showDm: false, line: NO_DM_LINE, reasons: ["The suggested DM had nothing left after the newsletter link was removed."], text: "", alternatives: [], artifact: null };
  return { showDm: true, line: "", reasons: [], text: text.text, alternatives, artifact: brain.artifact };
}

export function day1Copy(value: string): { text: string; stripped: boolean } {
  let stripped = false;
  const text = value.replace(/https?:\/\/[^\s)]+/g, (url) => {
    if (/beehiiv\.com/i.test(url) || /[?&]utm_/i.test(url)) {
      stripped = true;
      return "";
    }
    return url;
  }).replace(/[ \t]{2,}/g, " ").replace(/\s+\n/g, "\n").trim();
  return { text, stripped };
}

export function reviewDates(input: { engageBackAt: string; dmSentAt: string; nextReviewDate: string; nextReviewReason: string }): { day4: string; day7: string; nextDate: string; nextReason: string } {
  const start = input.dmSentAt.slice(0, 10) || input.engageBackAt.slice(0, 10);
  return {
    day4: start ? shiftDay(start, 4) : "",
    day7: start ? shiftDay(start, 7) : "",
    nextDate: input.nextReviewDate,
    nextReason: input.nextReviewReason,
  };
}

export function reviewStop(input: { queue: string; replied: boolean; valueHistory: unknown; declined: boolean }): string {
  if (input.declined) return "They declined. Stop.";
  if (input.queue === "day4_due" && !input.replied && !hasValue(input.valueHistory)) return "No reply and no genuinely new value. Stop.";
  return "";
}

function moveGate(move: string): number | null {
  if (move === "appreciation" || move === "peer_question") return 50;
  if (move === "resource_share") return 70;
  if (move === "done_for_you" || move === "collab_or_later_invite") return 85;
  if (move === "no_dm") return 0;
  return null;
}

function hasValue(value: unknown): boolean {
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return false;
}

function declined(state: unknown, record: Record<string, unknown>): boolean {
  if (text(state) === "opt_out") return true;
  const history = record.response_history;
  const items = Array.isArray(history) ? history : history ? [history] : [];
  return items.some((item) => {
    if (typeof item === "string") return /^(decline|declined|opt_out|negative)$/i.test(item.trim());
    if (!item || typeof item !== "object") return false;
    const row = item as Record<string, unknown>;
    const token = text(row.result || row.type || row.response);
    return /^(decline|declined|opt_out|negative)$/i.test(token);
  });
}

function readExpertise(value: unknown): { level: string; evidence: string; confidence: number | null } {
  if (typeof value === "string") return { level: value, evidence: "", confidence: null };
  if (!value || typeof value !== "object" || Array.isArray(value)) return { level: "", evidence: "", confidence: null };
  const row = value as Record<string, unknown>;
  return {
    level: text(row.level || row.value),
    evidence: text(row.evidence),
    confidence: typeof row.confidence === "number" ? row.confidence : null,
  };
}

function readArtifact(value: unknown): BrainArtifact {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const url = text(row.file_path_or_url || row.url);
  const title = text(row.title);
  if (!url && !title) return null;
  return { title, url, madeFrom: readStrings(row.made_from_urls) };
}

function readFacts(value: unknown): BrainFact[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (!item || typeof item !== "object") return { text: text(item), sourceUrl: "" };
    const row = item as Record<string, unknown>;
    return { text: text(row.text), sourceUrl: text(row.source_url) };
  }).filter((item) => item.text);
}

function readInferences(value: unknown): BrainInference[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (!item || typeof item !== "object") return { text: text(item), confidence: null };
    const row = item as Record<string, unknown>;
    return { text: text(row.text), confidence: typeof row.confidence === "number" ? row.confidence : null };
  }).filter((item) => item.text);
}

function readQuality(value: unknown): BrainCheck[] {
  const row = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  return QUALITY_CHECKS.map((id) => {
    const raw = row[id];
    const result = raw === true || raw === "pass" ? "pass" : raw === false || raw === "fail" || raw === "failed" ? "fail" : "unknown";
    return { id, result };
  });
}

function readStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => text(item)).filter(Boolean);
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}
