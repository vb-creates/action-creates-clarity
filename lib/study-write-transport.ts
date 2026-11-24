import type { SampleRequest } from "./write-sample";

// Local trial ceiling. The provider does not publish a retained-body limit.
export const STUDY_WRITE_BYTES = 2048;
type Brief = NonNullable<SampleRequest["study"]>["brief"];
type Envelope = {
  kind: "write_sample"; request_id: string; pattern: string; example: string;
  journal_today: boolean; journal_id: number; journal_text: string;
  compass: Record<string,string>; flow: string; example_text: string; idea_text?: string; again?: boolean;
};

function excerpt(text: string, limit: number) {
  if (Buffer.byteLength(text) <= limit) return text;
  let used = 0;
  let prefix = "";
  for (const c of text) {
    used += Buffer.byteLength(c);
    if (used > limit) break;
    prefix += c;
  }
  const boundary = prefix.search(/\s+\S*$/u);
  return boundary > prefix.length / 2 ? prefix.slice(0,boundary) : prefix;
}

// Keep IDs, roles, links, source limits and writing instructions atomic. Reduce
// optional context first, then the number of secondary passages.
export function packStudyWrite(envelope: Envelope, brief: Brief) {
  const founders = brief.founder_sources;
  const references = brief.notion_sources;
  for (const [count, referenceCount] of [[3,3], [3,2], [2,2], [2,1], [1,1]]) {
    const selected = founders.slice(0,count);
    // Prefer coverage of both founder source types when slots are scarce.
    if (count === 2 && selected.length === 2) {
      const other = founders.find(s => s.id.split(":")[0] !== selected[0].id.split(":")[0]);
      if (other) selected[1] = other;
    }
    for (const allowance of [400, 240, 144, 80, 48]) {
      const founder_sources = selected.map(s => ({...s, text: excerpt(s.text,allowance)}));
      const notion_sources = references.slice(0,referenceCount).map(s => ({...s, label: s.label.split(" / ").at(-1) || s.label, text: excerpt(s.text,allowance)}));
      const study_draft = {
        instructions: brief.instructions, format: brief.format, creator: brief.creator,
        structure: brief.structure, missing_evidence: brief.missing_evidence,
        founder_sources, notion_sources, observations: excerpt(brief.observations, allowance),
        example_evidence: excerpt(brief.example_evidence, allowance),
      };
      const payload = {
        kind: envelope.kind, request_id: envelope.request_id, study_draft,
        pattern: envelope.pattern, example: envelope.example, journal_today: envelope.journal_today,
        journal_id: envelope.journal_id, journal_text: excerpt(envelope.journal_text, allowance),
        compass: Object.fromEntries(Object.entries(envelope.compass).map(([k,v]) => [k,excerpt(v,allowance >= 240 ? 64 : 0)])),
        flow: excerpt(envelope.flow, allowance), example_text: excerpt(envelope.example_text, allowance >= 240 ? 80 : 0),
        ...(envelope.again ? {again:true} : {}),
        ...(envelope.idea_text ? {idea_text:excerpt(envelope.idea_text,allowance)} : {}),
      };
      const serialized = JSON.stringify(payload);
      if (Buffer.byteLength(serialized) <= STUDY_WRITE_BYTES) return {serialized, sources:[...selected,...references.slice(0,referenceCount)]};
    }
  }
  return null;
}
