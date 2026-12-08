import { CONTENT_MAP_PAGE_ID, STRATEGY_PAGE_ID, VOICE_PAGE_ID, WRITING_PAGE_ID } from "./seed";
import { studyTerms } from "./study-outline";
import { founderVoiceComparison } from "./founder-voice";

// method_reference is capped so craft pages cannot crowd the brief.
// A cut is recorded by the caller. This function never shortens text quietly.
export const METHOD_REFERENCE_BYTES = 4_096;
export const VOICE_REFERENCE_BYTES = 1_536;
export const STRATEGY_SLOT_BYTES = 6_000;
export const STRATEGY_CONTEXT_BYTES = 1_500;
export const MASTER_STRATEGY_PATH = "data/strategy/master-content-strategy.md";
export const MASTER_STRATEGY_HOWTO = "Master Content Strategy not loaded. Put the handbook at data/strategy/master-content-strategy.md on this machine (it stays out of git).";

const NUMBERED_TITLE = /^(?:#{1,3}\s+)?(\d{1,2})[.)]\s+\S/;
const DATED_TITLE = /^(?:#{1,3}\s+)?(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2},\s+\d{4}\b/;
const TABLE_ROW = /^(?:Pyramid|BPAS|APAG|essay inquiry|problem-context-process|plain)\b/i;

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

// Full briefs rank writing-method sections against the format and query.
// Callers that omit focus keep the Branch A pack (framework, step 3, guards, then the rest).
export function buildMethodReference(pages: MethodPage[], allow: CraftAllowlist = craftAllowlist(), focus?: {query: string; format: string; budget: number; ideaLed?: boolean}, articleVoiceQuery?: string): { reference: MethodReference; dropped: number } {
  const methods = pages.find((page) => idMatch(page, allow.methods)) || pages.find((page) => isWritingMethodsPage(page.title, page.notionId));
  const voice = pages.find((page) => idMatch(page, allow.voice)) || pages.find((page) => isFounderVoicePage(page.title, page.notionId, page.kind));
  const warnings: string[] = [];
  const centralVoice = pages.find(page=>page.notionId.toLowerCase()===VOICE_PAGE_ID);
  const comparison = articleVoiceQuery!==undefined && centralVoice && founderVoiceComparison(centralVoice.body,"article",articleVoiceQuery,VOICE_REFERENCE_BYTES);
  const longForm = comparison ? { text: comparison, dropped: 0 } : voice ? voiceLongFormText(voice.body) : { text: "", dropped: 0 };
  const preface = focus?.ideaLed ? "Optional structures. None requires a personal story; for an idea-led post, Pyramid Principle or BPAS fit best.\n" : "";
  const writing = methods ? (focus ? relevantMethods(methods.body, {...focus,budget:focus.budget-Buffer.byteLength(preface)}, longForm.text) : writingMethodsText(methods.body)) : { text: "", dropped: 0 };
  if (!methods) warnings.push("Writing methods page was not in the synced pages. writing_methods is empty.");
  else if (!writing.text) warnings.push(focus ? "No writing-methods section matched this format and query. writing_methods is empty." : "Writing methods page was found, but its decision rules were not in the stored text. writing_methods is empty.");
  if (!voice) warnings.push("Founder voice page was not in the synced pages. voice_long_form is empty.");
  else if (!longForm.text) warnings.push("Founder voice page was found, but the spoken-raw long form lines were not in the stored text. voice_long_form is empty.");
  return {
    reference: { writing_methods: writing.text ? preface+writing.text : "", voice_long_form: longForm.text, warnings },
    dropped: writing.dropped + longForm.dropped,
  };
}

function relevantMethods(body: string, focus: {query: string; format: string; budget: number}, voiceText: string) {
  const sections = numberedSections(body);
  const pieces = sections.length ? sections.map((section) => section.text) : [body];
  const formatWords = focus.format.replaceAll("_", " ");
  const wanted = studyTerms(`${focus.query} ${formatWords}`);
  const scored = pieces.map((text) => ({text, score: [...studyTerms(text)].filter((word) => wanted.has(word)).length + (text.toLowerCase().includes(formatWords) ? 2 : 0)}));
  const positive = scored.filter((item) => item.score > 0);
  const top = Math.max(0, ...positive.map((item) => item.score));
  const ranked = positive.filter((item) => item.score >= top / 3).sort((a, b) => b.score - a.score);
  const voiceBytes = Buffer.byteLength(voiceText);
  if (!ranked.length) return packPriority([writingMethodsText(body).text || body], Math.max(0, focus.budget - voiceBytes));
  let text = "";
  let dropped = 0;
  for (const part of ranked) {
    const next = text ? `${text}\n\n${part.text}` : part.text;
    if (Buffer.byteLength(next) + voiceBytes > focus.budget) {
      if (!text) {
        const clipped = clipRecorded(part.text, Math.max(0, focus.budget - voiceBytes));
        text = clipped.text;
        dropped += clipped.dropped;
      } else dropped += part.text.length;
      continue;
    }
    text = next;
  }
  for (const part of scored) if (!text.includes(part.text)) dropped += part.text.length;
  return {text, dropped};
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
