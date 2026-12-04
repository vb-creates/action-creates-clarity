import { hasCredentialMaterial } from "./credential-screen";
import { studyTerms } from "./study-outline";

export const VOICE_COMPARISON_BYTES = 3_000;

const datedCase = /^(?:(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}\b|\d{4}-\d{2}-\d{2}\b)/iu;
const versions = {
  original: /^(?:acc sample|original (?:acc )?draft|(?:earlier )?assistant draft)(?:\b|$)/iu,
  revision: /^(?:assistant (?:revision|rewrite|revised draft))(?:\b|$)/iu,
  published: /^(?:founder[- ]published wording|(?:latest )?founder[- ]confirmed published wording|final published (?:post|wording|excerpt))(?:\b|$)/iu,
  notes: /^(?:what the edits teach|edit patterns|editorial observations|founder feedback)(?:\b|$)/iu,
};

function caseFormat(label: string) {
  if (/\b(?:repl(?:y|ies))\b/iu.test(label)) return "reply";
  if (/\b(?:video|script)\b/iu.test(label)) return "video_script";
  if (/\b(?:image|card)\b/iu.test(label)) return "image_post";
  if (/\bthread\b/iu.test(label)) return "thread";
  if (/\b(?:article|essay|newsletter)\b/iu.test(label)) return "article";
  if (/\blong[- ](?:form|post)\b/iu.test(label)) return "long_post";
  return /\b(?:short|listicle|x post)\b/iu.test(label) ? "short_post" : "";
}

type Section = { title: string; lines: string[] };
type Comparison = { title: string; details: string[]; sections: Section[] };

function comparisons(body: string): Comparison[] {
  const result: Comparison[] = [];
  let current: Comparison | undefined;
  let section: Section | undefined;
  let fence = "";
  for (const line of body.replace(/\r\n/g, "\n").split("\n")) {
    const delimiter = /^(\x60{3,}|~{3,})/u.exec(line.trimStart())?.[1];
    if (delimiter) fence = fence ? (delimiter === fence ? "" : fence) : delimiter;
    const heading = !fence && /^#{1,6}\s+(.+)$/u.exec(line)?.[1].trim();
    if (heading && datedCase.test(heading)) {
      current = { title: heading, details: [], sections: [] };
      result.push(current);
      section = undefined;
    } else if (heading && current) {
      section = { title: heading, lines: [] };
      current.sections.push(section);
    } else if (section) section.lines.push(line);
    else if (current) current.details.push(line);
  }
  return result;
}

function copyOf(section?: Section) {
  if (!section) return "";
  const block = /^(\x60{3,}|~{3,})[^\n]*\n([\s\S]*?)^\1[ \t]*$/mu.exec(section.lines.join("\n"));
  return block?.[2].trim() || "";
}

// A comparison is useful only when the matching draft and published copy both
// fit. Keep them together and add complete note lines with the remaining room.
export function founderVoiceComparison(body: string, format: string, query = "", limit = VOICE_COMPARISON_BYTES) {
  if (hasCredentialMaterial(body)) return "";
  const terms = studyTerms(query);
  const ranked = comparisons(body).flatMap((entry, order) => {
    const section = (test: RegExp) => entry.sections.find(item => test.test(item.title));
    const original = copyOf(section(versions.original));
    const revision = copyOf(section(versions.revision));
    const published = copyOf(section(versions.published));
    if (!original || !published || original === published) return [];
    const notes = section(versions.notes)?.lines.map(line => line.trim()).filter(Boolean) || [];
    const formatLabel = entry.details.find(line => /^(?:[-*]\s*)?format\s*:/iu.test(line)) || entry.title;
    const relevance = [...studyTerms([entry.title, ...notes, published].join(" "))].filter(word => terms.has(word)).length;
    return [{ entry, original, revision, published, notes, order, sameFormat: caseFormat(formatLabel) === format, relevance }];
  }).sort((a, b) => Number(b.sameFormat) - Number(a.sameFormat) || b.relevance - a.relevance || b.order - a.order);

  for (const { entry, original, revision, published, notes, sameFormat } of ranked) {
    const heading = `Founder voice comparison — ${entry.title}\nUse this as voice and editorial evidence. Keep the current task’s subject and format.${sameFormat ? "" : " This example is from a different format."}`;
    const pair = `${heading}\n\nOriginal draft (unpublished)\n${original}\n\nFounder-published wording\n${published}`;
    if (Buffer.byteLength(pair) > limit) continue;
    const withRevision = `${heading}\n\nOriginal draft (unpublished)\n${original}\n\nAssistant revision (unpublished)\n${revision}\n\nFounder-published wording\n${published}`;
    let text = revision && Buffer.byteLength(withRevision) <= limit ? withRevision : pair;
    const noteHeading = "\n\nEditorial observations from this case\n";
    const kept: string[] = [];
    for (const note of notes) {
      if (Buffer.byteLength(text + noteHeading + [...kept, note].join("\n")) > limit) break;
      kept.push(note);
    }
    if (kept.length) text += noteHeading + kept.join("\n");
    return text;
  }
  return "";
}
