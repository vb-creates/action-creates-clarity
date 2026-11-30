import { VOICE_PAGE_ID, WRITING_PAGE_ID } from "./seed";
import type { ArticleTurnView } from "./article-status";

// method_reference is capped so craft pages cannot crowd the brief.
// A cut is recorded by the caller. This function never shortens text quietly.
export const METHOD_REFERENCE_BYTES = 4_096;

const METHOD_NAMES = ["APAG", "BPAS", "Pyramid", "essay inquiry", "problem-context-process", "plain"] as const;
const OUTLINE_TAGS = ["established", "personal", "hypothesis"] as const;

const METHOD_HEADING = /^(?:#{1,3}\s*)?(?:method selection|choosing a method|choose a method|which method|apag|bpas|pyramid|essay inquiry|problem-context-process|plain)\b/i;
const LONG_FORM_HEADING = /^(?:#{1,3}\s*)?long[-\s]?form\b/i;

export type MethodLine = { name: string; because: string };
export type OutlineMove = { text: string; tag: string };
export type MethodReference = { writing_methods: string; voice_long_form: string };
export type MethodPage = { title: string; notionId: string; kind: string; body: string };

export function isWritingMethodsPage(title: string, notionId: string) {
  return notionId.toLowerCase() === WRITING_PAGE_ID || /dan koe writing intelligence/i.test(title) || /writing intelligence\s*(?:&|and)\s*methods/i.test(title);
}

export function isFounderVoicePage(title: string, notionId: string, kind: string) {
  return kind === "voice" || notionId.toLowerCase() === VOICE_PAGE_ID || /founder\s+.*\bvoice\b/i.test(title);
}

export function isCraftTitle(title: string) {
  return /hook\s*point|\bx[-\s]?algorithm\b|writing intelligence|writing methods/i.test(title);
}

export function excludedFromKnowledge(page: { title: string; notionId: string; kind: string }, role: string) {
  if (role === "writing guidance" || role === "g") return true;
  if (page.kind === "voice" || page.kind === "writing") return true;
  if (isWritingMethodsPage(page.title, page.notionId) || isFounderVoicePage(page.title, page.notionId, page.kind)) return true;
  if (isCraftTitle(page.title)) return true;
  return false;
}

export function weightedScore(text: string, needles: string[]) {
  const hay = text.toLowerCase();
  let total = 0;
  for (const term of needles) {
    if (!term) continue;
    let count = 0;
    let from = 0;
    while (count < 4) {
      const at = hay.indexOf(term, from);
      if (at < 0) break;
      count += 1;
      from = at + term.length;
    }
    if (count) total += 1 + (count - 1) * 0.5;
  }
  return total;
}

export function clipRecorded(value: string, maxBytes: number): { text: string; dropped: number } {
  if (maxBytes <= 0) return { text: "", dropped: value.length };
  if (Buffer.byteLength(value) <= maxBytes) return { text: value, dropped: 0 };
  let low = 0;
  let high = value.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(value.slice(0, mid)) <= maxBytes) low = mid;
    else high = mid - 1;
  }
  let end = low;
  const newline = value.lastIndexOf("\n", end);
  if (newline > end * 0.6) end = newline;
  const text = value.slice(0, end).trimEnd();
  return { text, dropped: value.length - text.length };
}

function isSectionHeading(line: string) {
  const text = line.trim();
  if (!text) return false;
  if (/^#{1,3}\s+\S/.test(text)) return true;
  if (text.length > 80) return false;
  return METHOD_HEADING.test(text) || LONG_FORM_HEADING.test(text);
}

function sectionsMatching(body: string, heading: RegExp) {
  const lines = body.split(/\n/);
  const parts: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!heading.test(lines[index].trim()) || !isSectionHeading(lines[index])) continue;
    const block = [lines[index]];
    let next = index + 1;
    while (next < lines.length && !isSectionHeading(lines[next])) {
      block.push(lines[next]);
      next += 1;
    }
    index = next - 1;
    const text = block.join("\n").trim();
    if (text) parts.push(text);
  }
  return parts.join("\n\n").trim();
}

export function buildMethodReference(pages: MethodPage[]): { reference: MethodReference | null; dropped: number } {
  const methods = pages.find((page) => isWritingMethodsPage(page.title, page.notionId));
  const voice = pages.find((page) => isFounderVoicePage(page.title, page.notionId, page.kind));
  const writing = methods ? sectionsMatching(methods.body, METHOD_HEADING) : "";
  const longForm = voice ? sectionsMatching(voice.body, LONG_FORM_HEADING) : "";
  if (!writing && !longForm) return { reference: null, dropped: 0 };
  const writingClip = clipRecorded(writing, 3_072);
  const room = Math.max(0, METHOD_REFERENCE_BYTES - Buffer.byteLength(writingClip.text));
  const voiceClip = clipRecorded(longForm, room);
  return {
    reference: { writing_methods: writingClip.text, voice_long_form: voiceClip.text },
    dropped: writingClip.dropped + voiceClip.dropped,
  };
}

export function methodLine(central: string): MethodLine | null {
  const names = METHOD_NAMES.join("|");
  const match = central.match(new RegExp(`\\bMethod:\\s*(${names})\\b(?:\\s*,)?\\s*because\\s+([\\s\\S]+?)\\s*$`, "i"));
  if (!match) return null;
  const found = match[1];
  const name = METHOD_NAMES.find((item) => item.toLowerCase() === found.toLowerCase()) || found;
  const because = match[2].trim().replace(/[.。]\s*$/, "");
  if (!because) return null;
  return { name, because };
}

export function outlineMove(line: string): OutlineMove {
  const match = line.match(/\[(established|personal|hypothesis)\]|\((established|personal|hypothesis)\)/i);
  const raw = (match?.[1] || match?.[2] || "").toLowerCase();
  const tag = OUTLINE_TAGS.find((item) => item === raw) || "";
  const text = line.replace(/\[(established|personal|hypothesis)\]|\((established|personal|hypothesis)\)/ig, " ").replace(/\s+/g, " ").trim();
  return { text: text || line.trim(), tag };
}

export function outlineMoves(value: string): OutlineMove[] {
  return value.split(/\n/).map((line) => line.trim()).filter(Boolean).map(outlineMove);
}

export function resourceItems(items: string[]) {
  return items.map((item) => item.trim()).filter((item) => /\[resource\]/i.test(item));
}

export function gapPlaceholders(body: string) {
  const found: string[] = [];
  let from = 0;
  while (from < body.length) {
    const at = body.indexOf("[gap:", from);
    if (at < 0) break;
    const end = body.indexOf("]", at);
    found.push(body.slice(at, end > at ? end + 1 : Math.min(body.length, at + 120)));
    from = at + "[gap:".length;
  }
  return found;
}

export function interviewProgress(turns: Pick<ArticleTurnView, "sourceType" | "text" | "skipped">[], checkpoint: number, status: string, pending: boolean) {
  const pairs: { question: Pick<ArticleTurnView, "sourceType" | "text" | "skipped">; answer?: Pick<ArticleTurnView, "sourceType" | "text" | "skipped"> }[] = [];
  for (let index = 0; index < turns.length; index += 1) {
    const turn = turns[index];
    if (turn.sourceType !== "ai_question") continue;
    const next = turns[index + 1];
    pairs.push({ question: turn, answer: next?.sourceType === "founder_answer" ? next : undefined });
  }
  const answered = pairs.filter(({ question, answer }) => !question.skipped && Boolean(answer?.text.trim())).length;
  const showBatch = !pending && status === "preparing" && answered - checkpoint >= 5;
  const allAddressed = pairs.every(({ question, answer }) => question.skipped || Boolean(answer?.text.trim()));
  const showAsk = pairs.length === 0 || showBatch || allAddressed;
  const askLabel = pairs.length === 0 ? "Ask 5 questions" : "Ask 5 more questions";
  return { answered, showBatch, showAsk, askLabel };
}

export function withAnswer<T extends { id: number; sourceType: string; text: string; skipped: boolean }>(turns: T[], questionId: number, text: string): T[] {
  const index = turns.findIndex((turn) => turn.id === questionId && turn.sourceType === "ai_question");
  if (index < 0) return turns;
  const next = turns.slice();
  next[index] = { ...next[index], skipped: false };
  const answer = next[index + 1];
  if (answer?.sourceType === "founder_answer") next[index + 1] = { ...answer, text };
  return next;
}

export function withSkip<T extends { id: number; sourceType: string; skipped: boolean }>(turns: T[], questionId: number): T[] {
  return turns.map((turn) => turn.id === questionId && turn.sourceType === "ai_question" ? { ...turn, skipped: true } : turn);
}
