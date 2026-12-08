// V4.2 deterministic draft-quality checks (BB-49, 2026-12-08). Pure functions, offline, no network, no DB.
// Every message names a rule and counts only; no message ever quotes brief, source or draft text.
type Obj = Record<string, unknown>;
const obj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");

export const IDEA_TYPES = ["reflective", "emotional", "observational", "contrarian", "story", "practical", "product"] as const;
export type IdeaType = typeof IDEA_TYPES[number];
export const STRUCTURE_TYPES = [
  "question_series", "perspective_shift", "contrast_reframe", "observation_list", "one_liner", "first_person_story",
  "how_to_steps", "verdict_list", "product_listicle", "offer_stack",
] as const;
export type StructureType = typeof STRUCTURE_TYPES[number];
// Idea type -> structures that fit it. Product pitches never carry a reflective, emotional or observational idea.
export const COMPATIBLE: Record<IdeaType, StructureType[]> = {
  reflective: ["question_series", "perspective_shift", "contrast_reframe", "observation_list", "one_liner", "first_person_story"],
  emotional: ["question_series", "perspective_shift", "contrast_reframe", "one_liner", "first_person_story"],
  observational: ["observation_list", "perspective_shift", "contrast_reframe", "question_series", "one_liner"],
  contrarian: ["contrast_reframe", "perspective_shift", "question_series", "one_liner", "observation_list"],
  story: ["first_person_story", "perspective_shift", "contrast_reframe"],
  practical: ["how_to_steps", "observation_list", "contrast_reframe", "verdict_list", "question_series", "one_liner"],
  product: ["verdict_list", "product_listicle", "offer_stack", "how_to_steps", "contrast_reframe"],
};
const LIST_FRIENDLY: StructureType[] = ["observation_list", "how_to_steps", "verdict_list", "product_listicle", "offer_stack"];
export function compatible(idea: string, structure: string) {
  return (IDEA_TYPES as readonly string[]).includes(idea) && (COMPATIBLE[idea as IdeaType] as string[]).includes(structure);
}

const STOP = new Set(("a an the and or but if then so of to in on at by for with from into onto about as is are was were be been being am " +
  "it its it's this that these those there here what which who whom whose when where why how not no nor do does did doing done " +
  "i me my mine myself you your yours yourself we us our ours they them their theirs he him his she her hers one ones single " +
  "can could would should will shall may might must just only also even still very really more most much many some any all each every " +
  "than too out up down over under again once have has had having get gets got getting make makes made like know knowing ").split(/\s+/u).filter(Boolean));
function stem(w: string) {
  let s = w.replace(/[’']s$/u, "").replace(/[’']/gu, "");
  if (s.length > 5 && s.endsWith("ing")) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith("ed")) s = s.slice(0, -2);
  else if (s.length > 4 && s.endsWith("es")) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith("s") && !s.endsWith("ss")) s = s.slice(0, -1);
  return s;
}
export function contentWords(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’]*/gu) || []).filter(w => !STOP.has(w) && w.length > 1).map(stem).filter(w => w.length > 1));
}
function shared(a: Set<string>, b: Set<string>) { return [...a].filter(w => b.has(w)).length; }
export function jaccard(a: Set<string>, b: Set<string>) { const s = shared(a, b); const u = a.size + b.size - s; return u ? s / u : 0; }
function containment(part: Set<string>, whole: Set<string>) { return part.size ? shared(part, whole) / part.size : 0; }

const BULLET = /^\s*(?:[-•*–—▪◦]|\d{1,2}[.)])\s+/u;
export function lines(text: string) { return text.split(/\r?\n/u).map(l => l.trim()).filter(Boolean); }
export function sentences(text: string) {
  return lines(text).flatMap(l => l.split(/(?<=[.!?…])\s+/u)).map(s => s.trim()).filter(s => contentWords(s).size > 0);
}
function opener(text: string) { return sentences(text)[0] || ""; }
function closer(text: string) { const s = sentences(text); return s.length > 1 ? s[s.length - 1] : ""; }
export function enumerated(text: string) { return lines(text).filter(line => BULLET.test(line)).map(line => line.replace(BULLET, "").trim()).filter(Boolean); }
export function anchorListItems(text: string) {
  const listed = enumerated(text);
  return listed.length >= 2 ? listed : lines(text);
}
function tokens(text: string) { return text.toLowerCase().match(/[\p{L}\p{N}'’]+/gu) || []; }
function sharesRun(sentence: string, passage: string, size = 8) {
  const left = tokens(sentence), right = tokens(passage);
  const grams = new Set<string>();
  for (let i = 0; i + size <= right.length; i++) grams.add(right.slice(i, i + size).join(" "));
  for (let i = 0; i + size <= left.length; i++) if (grams.has(left.slice(i, i + size).join(" "))) return true;
  return false;
}
function mapsItem(sentence: Set<string>, marks: Set<string>) {
  if (!marks.size) return false;
  const hit = shared(sentence, marks);
  return hit >= 1 && hit / marks.size >= 0.5;
}
function itemMarks(items: string[]) {
  const sets = items.map(item => contentWords(item));
  const seen = new Map<string, number>();
  for (const set of sets) for (const word of set) seen.set(word, (seen.get(word) || 0) + 1);
  const common = Math.max(2, Math.ceil(sets.length / 2));
  return sets.map(set => new Set([...set].filter(word => (seen.get(word) || 0) < common)));
}
function mapsSource(sentence: Set<string>, passages: {text: string}[]) {
  return passages.some(source => {
    const whole = contentWords(source.text);
    const hit = shared(sentence, whole);
    return sentence.size >= 3 && hit >= 3 && hit / sentence.size >= 0.5;
  });
}
function bestItem(words: Set<string>, marks: Set<string>[]) {
  let best = -1;
  let bestScore = 0;
  let matches = 0;
  marks.forEach((mark, index) => {
    if (!mapsItem(words, mark)) return;
    matches++;
    const score = shared(words, mark) / mark.size;
    if (score > bestScore || (score === bestScore && index < best)) {
      bestScore = score;
      best = index;
    }
  });
  if (best < 0) return;
  return {index: best, ambiguous: matches >= 3};
}
function lisLength(values: number[]) {
  const tails: number[] = [];
  for (const value of values) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid] <= value) lo = mid + 1;
      else hi = mid;
    }
    tails[lo] = value;
  }
  return tails.length;
}

// Fire from the anchor's skeleton and paraphrase density. Coverage is reported and not used.
export const RELIST = {
  minAnchorItems: 4,
  minSkeletonTopics: 4,
  paraphraseContained: 0.65,
  extendNewWords: 3,
  paraphraseDensity: 0.6,
  skeletonOrderShare: 0.75,
} as const;

export type RelistScore = {
  sentences: number;
  anchorMapped: number;
  fresh: number;
  longestRun: number;
  orderedMapped: number;
  paraphraseShare: number;
  extendedShare: number;
  skeletonMirrors: boolean;
};

export function scoreProseRelist(draft: string, anchorItems: string[], sources: {text: string}[] = []): RelistScore {
  const marks = itemMarks(anchorItems);
  const wholes = anchorItems.map(item => contentWords(item));
  const draftSentences = sentences(draft);
  const hits = draftSentences.map(sentence => {
    const words = contentWords(sentence);
    const item = bestItem(words, marks);
    const sourced = mapsSource(words, sources);
    let kind: "paraphrase" | "extension" | "other" = "other";
    if (item) {
      const extra = [...words].filter(word => !wholes[item.index].has(word)).length;
      const contained = containment(words, wholes[item.index]);
      if (contained >= RELIST.paraphraseContained && extra < RELIST.extendNewWords) kind = "paraphrase";
      else if (extra >= RELIST.extendNewWords) kind = "extension";
    }
    return {item, sourced, kind};
  });
  const mapped = hits.filter(hit => hit.item);
  let longestRun = 0;
  for (let start = 0; start < hits.length; start++) {
    const opening = hits[start].item?.index;
    if (opening === undefined) continue;
    let previous = opening;
    let run = 1;
    for (let at = start + 1; at < hits.length; at++) {
      const next = hits[at].item?.index;
      if (next === undefined || next <= previous || next > previous + 2) break;
      previous = next;
      run++;
    }
    if (run > longestRun) longestRun = run;
  }
  const order = mapped.map(hit => hit.item!.index);
  const beats: number[] = [];
  const blocks = draft.split(/\n\s*\n/u).map(block => block.trim()).filter(Boolean);
  if (blocks.length >= 2) {
    for (const block of blocks) {
      const counts = new Map<number, number>();
      for (const sentence of sentences(block)) {
        const item = bestItem(contentWords(sentence), marks);
        if (!item || item.ambiguous) continue;
        counts.set(item.index, (counts.get(item.index) || 0) + 1);
      }
      let topic = -1;
      let count = 0;
      for (const [index, seen] of counts) if (seen > count) { topic = index; count = seen; }
      if (topic >= 0 && beats[beats.length - 1] !== topic) beats.push(topic);
    }
  } else {
    for (const hit of hits) {
      if (!hit.item || hit.item.ambiguous) continue;
      if (beats[beats.length - 1] !== hit.item.index) beats.push(hit.item.index);
    }
  }
  const paraphrases = mapped.filter(hit => hit.kind === "paraphrase").length;
  const extensions = mapped.filter(hit => hit.kind === "extension").length;
  const fresh = hits.filter(hit => !hit.item && !hit.sourced).length;
  return {
    sentences: draftSentences.length,
    anchorMapped: mapped.length,
    fresh,
    longestRun,
    orderedMapped: lisLength(order),
    paraphraseShare: mapped.length ? paraphrases / mapped.length : 0,
    extendedShare: mapped.length ? extensions / mapped.length : 0,
    skeletonMirrors: beats.length >= RELIST.minSkeletonTopics && lisLength(beats) / beats.length >= RELIST.skeletonOrderShare,
  };
}
export function proseRelistFires(score: RelistScore, anchorItems: number) {
  return anchorItems >= RELIST.minAnchorItems && score.skeletonMirrors && score.paraphraseShare >= RELIST.paraphraseDensity;
}
function verbatimSources(sample: string, passages: {id: string; text: string}[]) {
  const found: string[] = [];
  for (const source of passages) {
    if (!source.id || found.includes(source.id) || !/^(?:journal|notion|post):/u.test(source.id)) continue;
    const chunks = sentences(source.text);
    const parts = chunks.length ? chunks : [source.text];
    const hit = sentences(sample).some(sentence => parts.some(part => {
      const words = contentWords(sentence);
      return sharesRun(sentence, part) || (words.size >= 4 && jaccard(words, contentWords(part)) >= 0.8);
    }));
    if (hit) found.push(source.id);
  }
  return found;
}

export type QualityInput = {
  sample: string; idea_type?: string; structure_type?: string; subject?: string; anchor?: string;
  sourceTexts: string[]; sourcePassages?: {id: string; text: string}[]; storySupported: boolean;
  dropped: string[]; deliveredKnowledge: string[]; usedKnowledge: string[];
  usedOwnPosts?: number; // founder's own published posts used as evidence, excluding the anchor post
};
export type QualityIssue = { code: string; detail: string };

export const LIMITS = {
  subject_novelty_min: 0.5,     // share of the draft's content words that are not the subject's words
  opener_subject_contained: 0.5, // share of the first sentence's content words taken from the subject
  opener_subject_shared: 4,
  closer_opener_contained: 0.6,  // share of the last sentence's content words already in the first sentence
  closer_opener_shared: 2,
  closer_subject_jaccard: 0.45,
  generic_bullet_words: 4,
  connected_max: 3,
};

export function qualityIssues(q: QualityInput): QualityIssue[] {
  const out: QualityIssue[] = [];
  const sample = q.sample || "";
  const ls = lines(sample);
  const body = contentWords(sample);
  const subject = contentWords([q.subject, q.anchor].filter(Boolean).join(" "));
  // 1. Paraphrase of the subject or the anchor post.
  if (subject.size >= 4 && body.size) {
    const novelty = 1 - containment(body, subject);
    if (novelty < LIMITS.subject_novelty_min) out.push({ code: "paraphrase_subject", detail: `only ${Math.round(novelty * 100)}% of the draft's content words are new beyond the subject (minimum ${LIMITS.subject_novelty_min * 100}%). Develop a new perspective instead of restating it.` });
    const ow = contentWords(opener(sample)), os = shared(ow, subject), oc = containment(ow, subject);
    if (os >= LIMITS.opener_subject_shared && oc >= LIMITS.opener_subject_contained) out.push({ code: "opener_restates_subject", detail: `the opening sentence takes ${os} of its ${ow.size} content words from the subject. Open with a new hook or question.` });
  }
  // 2. Closing line restating the opening (or the subject).
  const first = contentWords(opener(sample)), last = contentWords(closer(sample));
  if (last.size && first.size) {
    const c = containment(last, first), s = shared(first, last);
    if (c >= LIMITS.closer_opener_contained && s >= LIMITS.closer_opener_shared) out.push({ code: "closer_restates_opener", detail: `the closing sentence reuses ${s} of its ${last.size} content words from the opening. End where the thought lands, not where it started.` });
    if (subject.size >= 4 && jaccard(last, subject) >= LIMITS.closer_subject_jaccard) out.push({ code: "closer_restates_subject", detail: `the closing sentence restates the subject (overlap ${jaccard(last, subject).toFixed(2)}).` });
  }
  const itemLines = ls.filter(l => BULLET.test(l));
  const itemWords = contentWords(itemLines.map(l => l.replace(BULLET, "")).join(" "));
  if (last.size && itemLines.length >= 2 && itemWords.size) {
    const listed = containment(last, itemWords), listedShared = shared(last, itemWords);
    if (listed >= LIMITS.closer_opener_contained && listedShared >= LIMITS.closer_opener_shared && !out.some(issue => issue.code === "closer_restates_opener"))
      out.push({ code: "closer_restates_opener", detail: `the closing sentence reuses ${listedShared} of its ${last.size} content words from the draft's list items. End on the new point, not a recap of the items.` });
  }
  const anchorItems = enumerated(q.anchor || "");
  const draftItems = enumerated(sample);
  if (anchorItems.length >= 2 && draftItems.length >= 2) {
    const ordered = draftItems.filter((item, index) => anchorItems[index] && jaccard(contentWords(item), contentWords(anchorItems[index])) >= 0.5).length;
    const overlap = containment(contentWords(draftItems.join(" ")), contentWords(anchorItems.join(" ")));
    if ((ordered >= 2 && ordered / draftItems.length >= 0.6) || (contentWords(draftItems.join(" ")).size >= 4 && overlap >= 0.7))
      out.push({ code: "relists_anchor_items", detail: `${draftItems.length} draft list items overlap the anchor's ${anchorItems.length} items. Add a new perspective instead of repeating the list.` });
  }
  const copied = verbatimSources(sample, q.sourcePassages || []);
  if (copied.length) out.push({ code: "near_verbatim_source", detail: copied.join(", ") });
  if (!out.some(issue => issue.code === "relists_anchor_items")) {
    const prose = scoreProseRelist(sample, anchorItems, q.sourcePassages || []);
    if (proseRelistFires(prose, anchorItems.length)) out.push({ code: "relists_anchor_items", detail: `${prose.longestRun} successive sentences, ${prose.orderedMapped} mapped in anchor order, ${prose.anchorMapped} anchor-mapped, ${prose.fresh} fresh, ${prose.sentences} sentences, paraphrase ${Math.round(prose.paraphraseShare * 100)}%, extended ${Math.round(prose.extendedShare * 100)}%, skeleton ${prose.skeletonMirrors ? 1 : 0}.` });
  }
  // 3. Bullets: product-pitch lead-ins, bullets on non-list ideas, and generic bullets.
  const bullets = ls.filter(l => BULLET.test(l));
  const leadIn = ls.some(l => /\b(?:you get|here'?s what you get|what you get|you'll get|includes?|inside you'll find|bonus(?:es)?)\s*:\s*$/iu.test(l));
  if (leadIn) out.push({ code: "product_pitch_leadin", detail: "a product-pitch lead-in (\"You get:\" style) introduces a list. Use the founder's pattern for this idea type." });
  const reflectiveLike = ["reflective", "emotional", "observational", "story", "contrarian"].includes(q.idea_type || "");
  const listOk = reflectiveLike ? q.structure_type === "observation_list" : LIST_FRIENDLY.includes((q.structure_type || "") as StructureType);
  const bareLeadIn = ls.some((l, i) => /:\s*$/u.test(l) && contentWords(l).size <= 2 && BULLET.test(ls[i + 1] || ""));
  if (bareLeadIn && reflectiveLike) out.push({ code: "list_leadin", detail: "a bare lead-in line ending in a colon introduces a list in a " + q.idea_type + " draft." });
  if (bullets.length >= 2 && !listOk && (reflectiveLike || q.structure_type))
    out.push({ code: "bullets_on_reflective_idea", detail: `${bullets.length} bullet lines in a ${q.idea_type} draft whose chosen structure is not a list.` });
  if (bullets.length >= 2) {
    const context = new Set([...subject, ...first]);
    const generic = bullets.filter(b => { const w = contentWords(b.replace(BULLET, "")); return w.size <= LIMITS.generic_bullet_words && [...w].every(x => context.has(x)); });
    if (generic.length >= 2) out.push({ code: "generic_bullets", detail: `${generic.length} of ${bullets.length} bullets are short and add no word beyond the subject and opening.` });
  }
  // 4. Invented numbers: every figure in the draft must appear in delivered material.
  const corpus = q.sourceTexts.join("\n").replace(/(\d),(?=\d{3}\b)/gu, "$1").toLowerCase();
  const figures = ls.map(l => l.replace(/^\s*\d{1,2}[.)]\s+/u, "")).join("\n").replace(/(\d),(?=\d{3}\b)/gu, "$1")
    .match(/\d+(?:\.\d+)?/gu) || [];
  const unknown = [...new Set(figures)].filter(n => !new RegExp(`(?<![\\d.])${n.replace(".", "\\.")}(?![\\d])`, "u").test(corpus));
  if (unknown.length) out.push({ code: "unsupported_figure", detail: `${unknown.length} figure(s) in the draft appear in no delivered source. Never invent results or metrics.` });
  // 5. Invented personal stories.
  const story = /\b(?:when i|i used to|years? ago|months? ago|weeks? ago|last (?:week|month|year)|the first time i|i remember|i once|yesterday i|i spent|i launched|i lost|i quit|i grew|i gained|i hit)\b/iu;
  if (story.test(sample) && !q.storySupported) out.push({ code: "unsupported_story", detail: "the draft narrates a personal event but no claim ties it to a journal entry, a documented founder-experience page or the founder's own post. Never invent stories." });
  // 6. Connected sources: do not drop a delivered, connected source for "one point" while fewer than three are used.
  const oneRule = /\b(?:one|single)\s+(?:main\s+)?(?:point|idea)\b|\bwiden|\bbroaden|\bdilute|\boff[- ]scope\b|\btoo broad\b/iu;
  const usedCount = new Set(q.usedKnowledge).size;
  const narrowDrops = q.dropped.filter(d => oneRule.test(d) && q.deliveredKnowledge.some(id => d.includes(id) || d.includes(id.split(":")[1]?.slice(0, 8) || "\u0000")));
  if (narrowDrops.length && usedCount < LIMITS.connected_max) out.push({ code: "one_point_drop", detail: `${narrowDrops.length} delivered source(s) were dropped to keep "one point" while only ${usedCount} knowledge source(s) are used. Connect up to ${LIMITS.connected_max} sources that develop the same idea, or say why the source does not connect.` });
  if (usedCount > LIMITS.connected_max) out.push({ code: "too_many_sources", detail: `${usedCount} knowledge sources used; connect at most ${LIMITS.connected_max}.` });
  if (q.deliveredKnowledge.length && !usedCount && !(q.usedOwnPosts || 0)) out.push({ code: "no_founder_knowledge", detail: "knowledge was delivered but the draft uses none of it and none of the founder's other posts. Connect the founder's own knowledge or reject with no_fitting_source." });
  return out;
}

export function isFounderEvidence(id: string, brief: Obj) {
  if (/^(?:journal|post):/u.test(id)) return true;
  if (!id.startsWith("notion:")) return false;
  const rows = Array.isArray(brief.notion_sources) ? brief.notion_sources.filter(obj) : [];
  return rows.some(r => r.id === id && str(r.role) === "documented founder experience");
}
