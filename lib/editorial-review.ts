import { validDesign } from "./card-design";
import type { WriterControls } from "./write-controls";
type RecordValue=Record<string,unknown>;
const record=(v:unknown):v is RecordValue=>!!v && typeof v==="object" && !Array.isArray(v);
const description=(v:unknown):v is string=>typeof v==="string" && !!v.trim();
const list=(v:unknown):v is string[]=>Array.isArray(v) && v.every(description);
const only=(r:RecordValue,keys:string[])=>Object.keys(r).every(k=>keys.includes(k));
const dimensions=["intent","pattern","intellectual_value","synthesis","originality","voice","evidence","presentation","instructions"];
const STOP_DIMENSION="stopped";

export type PatternAnalysis = {
  opening:string; sentence_form:string; closing:string; sequence:string[]; essential:string[]; flexible:string[];
  repetition?:string; paragraphs?:string; visual_basis?:string; override?:string;
  length_range?:{unit:"chars"|"words"|"lines";min:number;max:number};
  applications?:{n:number;reason:string}[];
};

export function patternIssue(p:unknown, strict=false):string {
  const path="editorial.pattern";
  if (!record(p)) return path+" must be an object.";
  const fields=["opening","sentence_form","closing","sequence","essential","flexible","repetition","paragraphs","visual_basis","override","length_range"];
  if (strict) fields.push("applications");
  if (!only(p,fields)) return path+" contains an unknown field.";
  for (const key of ["opening","sentence_form","closing","repetition","paragraphs","visual_basis","override"]) {
    const required=["opening","sentence_form","closing"].includes(key);
    if ((required || p[key]!==undefined) && !description(p[key])) return path+"."+key+" must be a nonblank string.";
  }
  for (const key of ["sequence","essential","flexible"]) {
    const value=p[key];
    if (!list(value) || key!=="flexible" && !value.length)
      return path+"."+key+(key==="flexible" ? " must be an array of nonblank strings." : " must be a nonempty array of nonblank strings.");
  }
  if (p.length_range!==undefined) {
    const r=p.length_range;
    if (!record(r) || !only(r,["unit","min","max"])) return path+".length_range must contain unit, min and max.";
    if (typeof r.unit!=="string" || !["chars","words","lines"].includes(r.unit)) return path+".length_range.unit must be chars, words or lines.";
    if (!Number.isSafeInteger(r.min) || Number(r.min)<0) return path+".length_range.min must be a nonnegative safe integer.";
    if (!Number.isSafeInteger(r.max) || Number(r.max)<Number(r.min)) return path+".length_range.max must be a safe integer at least min.";
  }
  if (strict) {
    if (!Array.isArray(p.applications)) return path+".applications must be an array.";
    for (const [i,item] of p.applications.entries()) {
      const field=path+".applications["+i+"]";
      if (!record(item) || !only(item,["n","reason"])) return field+" must contain n and reason.";
      if (!Number.isSafeInteger(item.n) || Number(item.n)<1) return field+".n must be a positive safe integer.";
      if (!description(item.reason)) return field+".reason must explain how the move serves the draft's argument.";
    }
  }
  return "";
}

function stopReasonIssue(reason:unknown) {
  const words=typeof reason==="string" ? reason.trim().split(/\s+/u).filter(Boolean) : [];
  if (words.length<6 || /^(pass|passed|ok|okay|yes|fine)\.?$/i.test(String(reason || "").trim()))
    return "editorial.review.stopped.reason must say where the draft stopped. A bare pass is not a reason.";
  return "";
}

export function editorialError(raw:RecordValue,controls?:WriterControls,mediaBasis?:string[],strict=false,stopCheck=false,ideaCheck=false) {
  const expected=controls?.editorial;
  const bad="incompatible writer response";
  const reviewKeys=[...dimensions,...(stopCheck ? [STOP_DIMENSION] : []),...(ideaCheck ? ["responds"] : [])];
  if (!expected) return raw.design!==undefined || raw.editorial!==undefined ? bad : "";
  const e=raw.editorial;
  if (!record(e)) return strict ? "editorial.pattern is required on every successful response." : bad;
  if (!only(e,["v","scope","evidence_rev","members","pattern","review"]) ||
      e.v!==1 || e.scope!==expected.scope || e.evidence_rev!==expected.evidence_rev ||
      JSON.stringify(e.members)!==JSON.stringify(expected.members)) return bad;
  const p:RecordValue=record(e.pattern) ? e.pattern : {};
  if (strict || e.pattern!==undefined) {
    const issue=patternIssue(e.pattern,strict);
    if (issue) return strict ? issue : bad;
  }
  const review=e.review;
  if (!record(review) || !only(review,reviewKeys)) return strict ? "editorial.review must contain the negotiated review dimensions." : bad;
  for (const key of reviewKeys) {
    const item=review[key];
    if (!strict && item==="pass") continue;
    const field="editorial.review."+key;
    if (!record(item) || !only(item,["outcome","reason"])) return strict ? field+" must contain outcome and reason." : bad;
    if (typeof item.outcome!=="string" || !(strict ? ["pass","revised","limited"] : ["revised","limited"]).includes(item.outcome))
      return strict ? field+".outcome must be pass, revised or limited." : bad;
    if (!description(item.reason)) return strict ? field+".reason must justify the outcome." : bad;
    if (key==="responds") {
      if (item.outcome!=="pass" && item.outcome!=="revised") return field+".outcome must be pass or revised.";
      if (item.reason.trim().split(/\s+/u).length<8) return field+".reason must explain the response and source fit in at least eight words.";
    }
    if (key===STOP_DIMENSION) {
      const stopped=stopReasonIssue(item.reason);
      if (stopped) return stopped;
    }
    // A text-only selection explicitly excludes unseen visual presentation.
    // Other limitations have no machine-readable assurance of non-materiality.
    const excludedVisuals=key==="presentation" && expected.scope==="accompanying_text" &&
      controls.basis==="written_only" && ["n/a","unobserved"].includes(String(p.visual_basis));
    if (item.outcome==="limited" && !excludedVisuals) return "Editorial review is incomplete ("+key+"). "+item.reason;
  }
  const insight=raw.insight;
  const minSteps=stopCheck ? 1 : 2;
  if (!record(insight) || !list(insight.steps) || insight.steps.length<minSteps || insight.steps.length>6 || !description(insight.payoff))
    return stopCheck ? "insight.steps must list 1 to 6 beats of the one argument, and insight.payoff must be nonblank." : bad;
  if (raw.design!==undefined && (controls.output!=="text_card" || raw.style!==undefined || !validDesign(raw.design) ||
      raw.design.basis==="image" && (expected.scope!=="inspected_media" || !mediaBasis?.includes("image")) ||
      raw.design.layout==="inline_editorial" && String(raw.card_body).trim().toLowerCase().startsWith(String(raw.card_headline).trim().toLowerCase()))) return bad;
  return "";
}
