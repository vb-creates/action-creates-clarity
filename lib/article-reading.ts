import { CONTENT_MAP_PAGE_ID, STRATEGY_PAGE_ID, VOICE_PAGE_ID, WRITING_PAGE_ID } from "./seed";
import type { ArticleTurnView } from "./article-status";

// method_reference is capped so craft pages cannot crowd the brief.
// A cut is recorded by the caller. This function never shortens text quietly.
export const METHOD_REFERENCE_BYTES = 4_096;
export const VOICE_REFERENCE_BYTES = 1_536;
export const STRATEGY_SLOT_BYTES = 6_000;
export const STRATEGY_CONTEXT_BYTES = 1_500;
export const MASTER_STRATEGY_PATH = "data/strategy/master-content-strategy.md";
export const MASTER_STRATEGY_HOWTO = "Master Content Strategy not loaded. Put the handbook at data/strategy/master-content-strategy.md on this machine (it stays out of git), or set its Notion page id in Settings.";

const METHOD_NAMES = ["APAG", "BPAS", "Pyramid", "essay inquiry", "problem-context-process", "plain"] as const;
const OUTLINE_TAGS = ["established", "personal", "hypothesis"] as const;
const NUMBERED_TITLE = /^(?:#{1,3}\s+)?(\d{1,2})[.)]\s+\S/;
const DATED_TITLE = /^(?:#{1,3}\s+)?(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}\b/;
const TABLE_ROW = /^(?:Pyramid|BPAS|APAG|essay inquiry|problem-context-process|plain)\b/i;

export type MethodLine = { name: string; because: string };
export type OutlineMove = { text: string; tag: string };
export type MethodReference = { writing_methods: string; voice_long_form: string; warnings: string[] };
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

export type NumberedSection = { number: number | null; title: string; text: string };

export function isNumberedTitle(line: string) {
  const text = line.trim();
  return NUMBERED_TITLE.test(text) || DATED_TITLE.test(text);
}

export function numberedSections(body: string): NumberedSection[] {
  const lines = body.split(/\n/);
  const sections: NumberedSection[] = [];
  let current: { number: number | null; title: string; lines: string[] } | null = null;
  const push = () => {
    if (!current) return;
    const text = current.lines.join("\n").trim();
    if (text) sections.push({ number: current.number, title: current.title, text });
  };
  for (const line of lines) {
    if (!isNumberedTitle(line)) {
      if (current) current.lines.push(line);
      continue;
    }
    push();
    const plain = line.trim().replace(/^#{1,3}\s+/, "");
    const found = plain.match(/^(\d{1,2})[.)]/);
    current = { number: found ? Number(found[1]) : null, title: plain, lines: [line] };
  }
  push();
  return sections;
}

function paragraphFrom(lines: string[], start: number) {
  const block = [lines[start]];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (!lines[index].trim() || isNumberedTitle(lines[index])) break;
    block.push(lines[index]);
  }
  return block.join("\n").trim();
}

function frameworkRule(body: string) {
  const lines = body.split(/\n/);
  const start = lines.findIndex((line) => /^Framework selection\s*\[A\]\s*:/i.test(line.trim()));
  return start < 0 ? "" : paragraphFrom(lines, start);
}

function stepThree(body: string) {
  const lines = body.split(/\n/);
  const start = lines.findIndex((line) => /^Step 3\s*[—–-]\s*Select ONE helpful method, or none:/i.test(line.trim()));
  return start < 0 ? "" : paragraphFrom(lines, start);
}

function guardLines(body: string) {
  return body.split(/\n/).map((line) => line.trim()).filter((line) => /^No Dan impersonation\.?$/i.test(line) || /^Do not manufacture a story\b/i.test(line)).join("\n");
}

function frameworkTable(body: string) {
  const section = numberedSections(body).find((item) => item.number === 4);
  const source = section?.text || body;
  return source.split(/\n/).map((line) => line.trim()).filter((line) => TABLE_ROW.test(line)).join("\n");
}

function remainingMethods(body: string, used: string[]) {
  const taken = new Set(used.filter(Boolean));
  return numberedSections(body).map((section) => section.text).filter((text) => !taken.has(text.trim()) && !used.some((piece) => piece && text.includes(piece))).join("\n\n");
}

export function packPriority(parts: string[], maxBytes: number) {
  let text = "";
  let dropped = 0;
  for (let index = 0; index < parts.length; index += 1) {
    const piece = parts[index].trim();
    if (!piece) continue;
    const sep = text ? "\n\n" : "";
    if (Buffer.byteLength(text + sep + piece) <= maxBytes) {
      text += sep + piece;
      continue;
    }
    const room = maxBytes - Buffer.byteLength(text + sep);
    const clipped = clipRecorded(piece, Math.max(0, room));
    if (clipped.text) text += sep + clipped.text;
    dropped += piece.length - clipped.text.length;
    for (let rest = index + 1; rest < parts.length; rest += 1) dropped += parts[rest].trim().length;
    break;
  }
  return { text, dropped };
}

export type CraftAllowlist = {
  methods: string[];
  voice: string[];
  strategyBrain: string[];
  contentMap: string[];
  contentStrategy: string[];
};

function cleanId(value: string) {
  return value.trim().toLowerCase();
}

export function craftAllowlist(settings: { article_methods_page_id?: string; article_voice_page_id?: string; content_strategy_page_id?: string } = {}): CraftAllowlist {
  const add = (fallback: string[], extra = "") => extra.trim() ? [...fallback, cleanId(extra)] : fallback;
  return {
    methods: add([WRITING_PAGE_ID], settings.article_methods_page_id),
    voice: add([VOICE_PAGE_ID], settings.article_voice_page_id),
    strategyBrain: [STRATEGY_PAGE_ID],
    contentMap: [CONTENT_MAP_PAGE_ID],
    contentStrategy: settings.content_strategy_page_id?.trim() ? [cleanId(settings.content_strategy_page_id)] : [],
  };
}

function idMatch(page: MethodPage, ids: string[]) {
  const notion = cleanId(page.notionId);
  return ids.some((id) => cleanId(id) === notion);
}

export function writingMethodsText(body: string) {
  const framework = frameworkRule(body);
  const step = stepThree(body);
  const guards = guardLines(body);
  const table = frameworkTable(body);
  const rest = remainingMethods(body, [framework, step, guards, table]);
  return packPriority([framework, step, guards, table, rest], METHOD_REFERENCE_BYTES - 1);
}

export function voiceLongFormText(body: string) {
  const lines = body.split(/\n/);
  const chunks: string[] = [];
  const bullet = lines.findIndex((line) => /spoken-raw long form\s*:/i.test(line));
  if (bullet >= 0) {
    const paragraph = paragraphFrom(lines, bullet);
    const section = numberedSections(body).find((item) => item.text.includes(lines[bullet].trim()));
    const patterns = (section?.text || body).split(/\n/).map((line) => line.trim()).filter((line) => /long[- ]?post|spoken-raw long form/i.test(line) && !paragraph.includes(line));
    chunks.push([paragraph, ...patterns].filter(Boolean).join("\n"));
  }
  const boundaries = numberedSections(body).find((section) => /voice-learning evidence and boundaries/i.test(section.title));
  if (boundaries) chunks.push(boundaries.text);
  return packPriority(chunks, VOICE_REFERENCE_BYTES);
}

export function buildMethodReference(pages: MethodPage[], allow: CraftAllowlist = craftAllowlist()): { reference: MethodReference; dropped: number } {
  const methods = pages.find((page) => idMatch(page, allow.methods) || isWritingMethodsPage(page.title, page.notionId));
  const voice = pages.find((page) => idMatch(page, allow.voice) || isFounderVoicePage(page.title, page.notionId, page.kind));
  const warnings: string[] = [];
  const writing = methods ? writingMethodsText(methods.body) : { text: "", dropped: 0 };
  const longForm = voice ? voiceLongFormText(voice.body) : { text: "", dropped: 0 };
  if (!methods) warnings.push("Writing methods page was not in the synced pages. writing_methods is empty.");
  else if (!writing.text) warnings.push("Writing methods page was found, but its decision rules were not in the stored text. writing_methods is empty.");
  if (!voice) warnings.push("Founder voice page was not in the synced pages. voice_long_form is empty.");
  else if (!longForm.text) warnings.push("Founder voice page was found, but the spoken-raw long form lines were not in the stored text. voice_long_form is empty.");
  return {
    reference: { writing_methods: writing.text, voice_long_form: longForm.text, warnings },
    dropped: writing.dropped + longForm.dropped,
  };
}

export type StrategyPack = { text: string | null; source: "file" | "notion" | null; warning: string | null; dropped: number };

export function packMasterStrategy(body: string) {
  const sections = numberedSections(body);
  const preferred = sections.filter((section) => /strategy|reader|voice|method|article|position|handbook/i.test(section.title)).map((section) => section.text);
  const rest = sections.filter((section) => !preferred.includes(section.text)).map((section) => section.text);
  const packed = packPriority(preferred.length || rest.length ? [...preferred, ...rest] : [body], STRATEGY_SLOT_BYTES);
  return packed;
}

export function masterStrategyFrom(fileBody: string | null, notionBody: string | null): StrategyPack {
  if (fileBody?.trim()) {
    const packed = packMasterStrategy(fileBody);
    return { text: packed.text, source: "file", warning: null, dropped: packed.dropped };
  }
  if (notionBody?.trim()) {
    const packed = packMasterStrategy(notionBody);
    return { text: packed.text, source: "notion", warning: null, dropped: packed.dropped };
  }
  return { text: null, source: null, warning: MASTER_STRATEGY_HOWTO, dropped: 0 };
}

export function strategyContextText(body: string) {
  const packed = packPriority([body.trim()], STRATEGY_CONTEXT_BYTES);
  return packed;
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
