import { validDesign } from "./card-design";
import type { WriterControls } from "./write-controls";
type RecordValue=Record<string,unknown>;
const record=(v:unknown):v is RecordValue=>!!v && typeof v==="object" && !Array.isArray(v);
const description=(v:unknown):v is string=>typeof v==="string" && !!v.trim();
const list=(v:unknown):v is string[]=>Array.isArray(v) && v.every(description);
const only=(r:RecordValue,keys:string[])=>Object.keys(r).every(k=>keys.includes(k));
const dimensions=["intent","pattern","intellectual_value","synthesis","originality","voice","evidence","presentation","instructions"];

// Supplementary: the writer's description of the creator's pattern.
export function patternIssue(p:unknown):string {
  const bad="pattern analysis is incomplete or malformed";
  if (!record(p) || !only(p,["opening","sentence_form","closing","sequence","essential","flexible","repetition","paragraphs","visual_basis","override","length_range"]) ||
      ![p.opening,p.sentence_form,p.closing].every(description) ||
      ![p.sequence,p.essential].every(v=>list(v) && v.length>0) || !list(p.flexible) ||
      [p.repetition,p.paragraphs,p.visual_basis,p.override].some(v=>v!==undefined && !description(v))) return bad;
  if (p.length_range!==undefined) {
    const r=p.length_range;
    if (!record(r) || !only(r,["unit","min","max"]) || !["chars","words","lines"].includes(String(r.unit)) ||
        !Number.isSafeInteger(r.min) || !Number.isSafeInteger(r.max) || Number(r.min)<0 || Number(r.max)<Number(r.min)) return bad;
  }
  return "";
}

export function editorialError(raw:RecordValue,controls?:WriterControls,mediaBasis?:string[]) {
  const expected=controls?.editorial;
  const bad="incompatible writer response";
  if (!expected) return raw.design!==undefined || raw.editorial!==undefined ? bad : "";
  const e=raw.editorial;
  if (!record(e) || !only(e,["v","scope","evidence_rev","members","pattern","review"]) ||
      e.v!==1 || e.scope!==expected.scope || e.evidence_rev!==expected.evidence_rev ||
      JSON.stringify(e.members)!==JSON.stringify(expected.members)) return bad;
  // pattern is supplementary: dropSupplementary removes an invalid one before this runs.
  const p:RecordValue=record(e.pattern) ? e.pattern : {};
  if (e.pattern!==undefined && patternIssue(e.pattern)) return bad;
  const review=e.review;
  if (!record(review) || !only(review,dimensions)) return bad;
  for (const key of dimensions) {
    const item=review[key];
    if (item==="pass") continue;
    if (!record(item) || !only(item,["outcome","reason"]) || !description(item.reason) || !["revised","limited"].includes(String(item.outcome))) return bad;
    // A text-only selection explicitly excludes unseen visual presentation.
    // Other limitations have no machine-readable assurance of non-materiality.
    const excludedVisuals=key==="presentation" && expected.scope==="accompanying_text" &&
      controls.basis==="written_only" && ["n/a","unobserved"].includes(String(p.visual_basis));
    if (item.outcome==="limited" && !excludedVisuals) return "Editorial review is incomplete ("+key+"). "+item.reason;
  }
  const insight=raw.insight;
  if (!record(insight) || !list(insight.steps) || insight.steps.length<2 || insight.steps.length>6 || !description(insight.payoff)) return bad;
  if (raw.design!==undefined && (controls.output!=="text_card" || raw.style!==undefined || !validDesign(raw.design) ||
      raw.design.basis==="image" && (expected.scope!=="inspected_media" || !mediaBasis?.includes("image")) ||
      raw.design.layout==="inline_editorial" && String(raw.card_body).trim().toLowerCase().startsWith(String(raw.card_headline).trim().toLowerCase()))) return bad;
  return "";
}
