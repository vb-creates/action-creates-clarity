import { learningRepeatError, learningReviewIssue, receiptForLearning, type LearningReceipt } from "./writing-learning";
import { quotationIssue } from "./notion-quotation";
import { editorialError, patternIssue, type PatternAnalysis } from "./editorial-review";
import { finishedCard } from "./text-card";
import { completeOutput } from "./study-formats";
import type { WriterControls } from "./write-controls";
import { STUDY_PATTERN_CONTRACT, STUDY_WRITER_V31, STUDY_WRITER_V32, type KnowledgeSelection } from "./study-knowledge-selection";
import { isMasterStudyContract, PATTERN_FIRST_STUDY_CONTRACT } from "./study-master-contract";
type Obj = Record<string,unknown>;
const obj=(v:unknown):v is Obj=>!!v && typeof v==="object" && !Array.isArray(v);
const text=(v:unknown):v is string=>typeof v==="string" && !!v.trim();
const strings=(v:unknown):v is string[]=>Array.isArray(v) && v.every(text);
const rows=(v:unknown):v is Obj[]=>Array.isArray(v) && v.every(obj);
export type SentV3={creatorEvidence?:string[];learning?:LearningReceipt;mediaBasis?:string[];controls?:WriterControls;writer_contract?:{id:string};recent_subject_ids?:string[];knowledge_selection?:Pick<KnowledgeSelection,"topic"|"theme_source">;creator:string;post_id:string;format:string;founder:string[];notion:{id:string;r:string;text?:string}[]};
type Ref={id:string;label:string;url?:string;use:string;origin_url?:string};
const ideaFields=["idea","why_it_works","technique","own_angle"] as const;
export type Details={
  creator_idea?:Record<typeof ideaFields[number],string>;
  source_fit?:{id:string;why:string}[];
  source_summary?:string; evidence_notes?:string; refs:Ref[];insight?:{insight:string;why_it_matters:string;different:string;by:string[];steps?:string[];payoff?:string};
  context:{theme:string;topic:string;theme_source:string;topic_source?:string;notion_failed:string[]};
  moves:{n:number;job:string;device:string;creator_line:string;draft_line:string}[];
  claims:{text:string;type:string;by:string[]}[];dropped:string[];
  editorial?:{pattern?:PatternAnalysis;review?:Record<string,string|{outcome:string;reason:string}>};
  acc_supplementary?:{notes:string[];removed:Record<string,unknown>};
};
const messages:Record<string,string>={
  no_fitting_source:"The writer found no supplied source that fits this post’s idea. Choose related knowledge or a different example.",
  body_truncated:"The request arrived cut off. Retry.",
  creator_post_unavailable:"This example's full text isn't in the writer's Study cache. Run Find outlier posts, then retry.",
  voice_guide_unavailable:"The writer's voice guide is missing. Tell Business Buddy.",
  no_founder_source:"Choose an idea or add a Journal entry, then retry.",
  claims_unsupported:"The writer couldn't make this draft without unsupported claims. Add a Journal entry with the facts, then retry.",
  spec_unavailable:"The writer's Write spec is missing. Tell Business Buddy.",
  insight_repackaged:"Couldn't find a fresh angle that isn't one of your past posts. Try again with a different Journal entry."
};
const REF_USES=["structure","voice","claim","background","context","insight"];
const NOTION_HOSTS=["www.notion.so","notion.so","app.notion.com","www.notion.com","notion.com"];
const TOKEN_EDGE=/[\s<>"'()[\]{},;!?]/;
const ideaContract=(id?:string)=>id===STUDY_PATTERN_CONTRACT || isMasterStudyContract(id);
const stopContract=(id?:string)=>id===STUDY_WRITER_V32 || ideaContract(id);
const patternContract=(id?:string)=>id===STUDY_WRITER_V31 || stopContract(id);
const supportsWriterV3=(id?:string)=>id==="acc.study.writer.v3" || patternContract(id);
const POST_SENTENCE_WORDS=32;
const POST_WORD_CEILING=100;
const POST_WORD_CAP=140;
function wordCount(value:string) {
  const trimmed=value.trim();
  return trimmed ? trimmed.split(/\s+/u).length : 0;
}
// Short and long posts stop with the argument. A short example keeps the draft
// inside the founder's usual 100-word band. A longer example is a ceiling, not
// a quota, and 140 is the hard cap so a long craft reference is not copied.
export function postLengthIssue(sample:string, creator:string[]=[]) {
  const pieces=sample.split(/\n+/u).flatMap(line=>line.trim().split(/(?<=[.!?])\s+/u)).map(part=>part.trim()).filter(Boolean);
  for (const piece of pieces) {
    const count=wordCount(piece);
    if (count>POST_SENTENCE_WORDS) {
      const start=piece.split(/\s+/u).slice(0,6).join(" ");
      return `sample: a sentence is ${count} words, over the ${POST_SENTENCE_WORDS}-word limit. It starts "${start}".`;
    }
  }
  const creatorWords=creator.reduce((sum,text)=>sum+wordCount(text),0);
  const ceiling=creatorWords>POST_WORD_CEILING ? Math.min(POST_WORD_CAP, creatorWords) : POST_WORD_CEILING;
  const draftWords=wordCount(sample);
  if (draftWords>ceiling) return `sample: ${draftWords} words exceeds the ${ceiling}-word ceiling for this post.`;
  return "";
}
function plainHttps(value:unknown):value is string {
  if(typeof value!=="string" || !value || !URL.canParse(value))return false;
  const url=new URL(value);
  return url.protocol==="https:" && !url.username && !url.password && !url.port;
}
// The exact origin_url string must occur in the brief passage. A shorter prefix
// of a longer URL does not count. A following period counts only as sentence
// punctuation, when the character after that period ends the token.
export function quotedUrl(passage:string,url:string) {
  let from=0;
  while(from<=passage.length){
    const at=passage.indexOf(url,from);
    if(at<0)return false;
    const before=at===0?"":passage[at-1];
    if(before && !TOKEN_EDGE.test(before)){from=at+1;continue;}
    const end=at+url.length;
    const after=end>=passage.length?"":passage[end];
    if(!after || TOKEN_EDGE.test(after))return true;
    if(after==="."){
      const next=passage[end+1]??"";
      if(!next || TOKEN_EDGE.test(next))return true;
    }
    from=at+1;
  }
  return false;
}
function roleLetter(value:unknown) {
  return value==="documented founder experience"||value==="f"?"f":value==="writing guidance"||value==="g"?"g":"x";
}
// Rebuild the validator context from a private brief. Notion passage text stays
// here so a quotation URL can be checked against the text the writer received.
export function contextFromBrief(brief:Record<string,unknown>):SentV3 {
  const pages=Array.isArray(brief.notion_sources)?brief.notion_sources.filter(obj):[];
  const founders=Array.isArray(brief.founder_sources)?brief.founder_sources.filter(obj):[];
  const media=Array.isArray(brief.media_basis)&&brief.media_basis.every(item=>typeof item==="string")?brief.media_basis as string[]:undefined;
  const learning=receiptForLearning(brief.writing_learning);
  const controls=brief.controls as SentV3["controls"] | undefined;
  const contract=obj(brief.writer_contract) && text(brief.writer_contract.id) ? {id:brief.writer_contract.id} : undefined;
  const knowledge=brief.knowledge_selection as SentV3["knowledge_selection"];
  const recentSubjectIds=Array.isArray(brief.recent_subjects) ? brief.recent_subjects.filter(obj).map(item=>item.id).filter(text) : [];
  const creatorEvidence=(isMasterStudyContract(contract?.id) || typeof brief.founder_voice==="string") &&
    controls?.editorial?.scope!=="inspected_media" &&
    typeof brief.creator_text==="string" ? (Array.isArray(brief.sequence) ?
      brief.sequence.filter(obj).map(post=>String(post.text||"")) : [brief.creator_text]) : undefined;
  return {...(creatorEvidence ? {creatorEvidence} : {}),...(learning?{learning}:{}),...(media?{mediaBasis:media}:{}),...(obj(brief.controls)?{controls:brief.controls as SentV3["controls"]}:{}),
    ...(contract ? {writer_contract:contract} : {}),...(supportsWriterV3(contract?.id) ? {recent_subject_ids:recentSubjectIds} : {}),
    ...(patternContract(contract?.id) && knowledge ? {knowledge_selection:knowledge} : {}),
    creator:String(brief.creator||""),post_id:String(brief.post_id||""),format:String(brief.format||""),
    founder:founders.map(item=>String(item.id)),
    notion:pages.map(item=>({id:String(item.id),r:roleLetter(item.role??item.r),...(typeof item.text==="string"&&item.text?{text:item.text}:{})}))};
}
function refReason(r:Obj,sent:SentV3):string {
  const id=text(r.id)?r.id:"?";
  if(sent.recent_subject_ids?.includes(id))return `ref ${id}: recent subjects are history only and cannot be cited`;
  if(!text(r.id)||!text(r.label)||!text(r.use)||!REF_USES.includes(r.use))return `ref ${id}: id, label and use must be set and use must be one of ${REF_USES.join(", ")}`;
  const url=typeof r.url==="string"&&URL.canParse(r.url)?new URL(r.url):null;
  if(r.url!==undefined&&(!url||url.protocol!=="https:"||url.username||url.password||url.port))return `ref ${id}: url must be a plain https URL`;
  if("origin_url" in r && !r.id.startsWith("notion:"))return `ref ${id}: origin_url is only allowed on a notion: ref. Attribute the quotation through that page and keep url as its Notion URL.`;
  if(r.id.startsWith("x:")){
    const want="x:"+sent.post_id, wantUrl="https://x.com/"+sent.creator+"/status/"+sent.post_id;
    if(r.id!==want)return `ref ${id}: x: is reserved for the selected creator example (${want}); attribute third-party material through its notion: source ref`;
    if(r.use!=="structure")return `ref ${id}: the creator example ref must have use structure`;
    if(r.url!==wantUrl)return `ref ${id}: the creator example url must be exactly ${wantUrl}`;
    return "";
  }
  if(/^post:\d+$/.test(r.id))return r.url==="https://x.com/VaibhavCreates/status/"+r.id.slice(5)?"":`ref ${id}: url must be https://x.com/VaibhavCreates/status/${r.id.slice(5)}`;
  if(r.id.startsWith("notion:")){
    const page=sent.notion.find(n=>n.id===r.id);
    if(!page)return `ref ${id}: not a notion source in this request`;
    if(r.use==="claim"&&page.r!=="f")return `ref ${id}: use claim needs a documented founder experience page; use background or context for external knowledge`;
    const pid=r.id.slice(7).replaceAll("-","").toLowerCase();
    if(!url||!NOTION_HOSTS.includes(url.hostname)||!url.pathname.replaceAll("-","").replace(/\/$/,"").toLowerCase().endsWith(pid))
      return `ref ${id}: url must be that page's Notion URL (the original external URL cannot go here)`;
    if(!("origin_url" in r))return "";
    if(!plainHttps(r.origin_url))return `ref ${id}: origin_url must be a plain https URL with no username, password, or port`;
    if(typeof page.text!=="string"||!quotedUrl(page.text,r.origin_url))return `ref ${id}: origin_url must occur verbatim in that Notion source's brief text, as its own URL token`;
    return "";
  }
  if(/^learning:\d+$/.test(r.id)&&url){
    return NOTION_HOSTS.includes(url.hostname)&&/(?:^|[/-])(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/i.test(url.pathname)?"":`ref ${id}: url must be a Notion page URL`;
  }
  if(!/^(?:voice-guide:\d{4}-\d\d-\d\d|weekly-theme:\d{4}-\d\d-\d\d|creator-notes:[\w-]+|signature:v1#\d+|learning:\d+)$/.test(r.id))return `ref ${id}: id prefix is not allowed in refs`;
  if(r.use==="claim"&&!/^(signature:|learning:)/.test(r.id))return `ref ${id}: use claim is not allowed for this ref`;
  if(url&&!(url.origin==="https://github.com"&&url.pathname.startsWith("/vb-creates/action-creates-clarity/")))return `ref ${id}: url is not allowed for this ref`;
  return "";
}
function claimSupported(type:string,id:string,sources:Set<string>,refs:Obj[],pages:SentV3["notion"],notionInterpretation:boolean) {
  const known=sources.has(id)||refs.some(r=>r.id===id);
  if(!known)return false;
  if(type==="framing")return true;
  if(notionInterpretation && type==="interpretation" && id.startsWith("notion:"))return sources.has(id) &&
    pages.some(page=>page.id===id && (page.r==="x" || page.r==="f")) && refs.some(ref=>ref.id===id && ref.use==="insight");
  if(["interpretation","belief","story","decision"].includes(type)&&refs.some(r=>r.id===id&&(r.use==="insight"||r.use==="claim")&&(/^(learning:|signature:|post:)/.test(id)||pages.some(p=>p.id===id&&p.r==="f"))))return true;
  if(sources.has(id)&&(id.startsWith("journal:")||(id.startsWith("idea:")||id.startsWith("subject:"))&&["belief","idea","opinion","interpretation"].includes(type)))return true;
  return refs.some(r=>r.id===id&&r.use==="claim"&&(id.startsWith("post:")||pages.some(p=>p.id===id&&p.r==="f")));
}
const craftRef=(id:string)=>id.startsWith("x:") || id.startsWith("creator-notes:");
// Excerpt match for moves[].creator_line. Tolerates only typography: Unicode
// composition, whitespace and line breaks, and curly versus straight quotes.
// Any change of words still fails.
export function excerptKey(value:string) {
  return value.normalize("NFC").replace(/[\u2018\u2019\u201B\u2032]/gu,"'").replace(/[\u201C\u201D\u201F\u2033]/gu,'"').replace(/\s+/gu," ").trim();
}
// Earlier receipts allowed optional moves and pattern metadata. In V3.1 both
// belong to the validated result. Learning metadata keeps its existing path.
export function dropSupplementary(raw:unknown,sent:SentV3):string[] {
  if(!obj(raw) || raw.status!=="ok") return [];
  const notes:string[]=[], removed:Obj={};
  const strict=patternContract(sent.writer_contract?.id);
  const texts=sent.creatorEvidence?.map(excerptKey);
  const movesPresent=Array.isArray(raw.moves);
  const moves:Obj[]=movesPresent ? raw.moves as Obj[] : [];
  const keep=moves.filter(m=>obj(m)&&Number.isSafeInteger(m.n)&&Number(m.n)>0&&[m.job,m.device,m.draft_line,m.creator_line].every(text)&&
    Array.from(String(m.creator_line)).length<=80&&(!texts||texts.some(source=>source.includes(excerptKey(String(m.creator_line))))));
  // Absent, null, or empty move metadata is supplementary. It is recorded and
  // replaced with an empty list so checkV3 can accept the draft.
  if(!strict && (!movesPresent || moves.length===0 || keep.length!==moves.length)) {
    removed.moves=movesPresent ? moves.filter(m=>!keep.includes(m)) : raw.moves ?? null;
    if(!movesPresent || moves.length===0) notes.push("Moves omitted: structural move metadata was missing.");
    else notes.push(`${moves.length-keep.length} move${moves.length-keep.length===1?"":"s"} omitted: the quoted creator line was not an exact excerpt of the example.`);
    raw.moves=keep;
  }
  const e=raw.editorial;
  if(!strict && sent.controls?.editorial && obj(e) && (e.pattern==null || e.pattern==="" || patternIssue(e.pattern))) {
    removed.pattern=e.pattern ?? null; delete e.pattern;
    notes.push("Pattern analysis omitted: it was missing, empty, or malformed.");
  }
  if(!isMasterStudyContract(sent.writer_contract?.id) && raw.learning_review!==undefined && learningReviewIssue(raw,sent.learning)) {
    removed.learning_review=raw.learning_review; delete raw.learning_review;
    notes.push("Writing-learning review omitted: it did not match this draft's learning evidence.");
  }
  if(notes.length) raw.acc_supplementary={notes,removed};
  return notes;
}
// A final card needs the same evidence checks as any other result. Its optional
// editorial commentary can be absent. Keep the original delivery for history.
export function cardReport(row:Obj) {
  return {moves:[],dropped:[],context:{theme:"",topic:"",theme_source:"unspecified",notion_failed:[]},...row};
}
export function checkV3(delivery:unknown,sent:SentV3):string {
  const cardRequest=sent.controls?.output==="text_card";
  const raw=cardRequest && obj(delivery) ? cardReport(delivery) : delivery;
  const bad="incompatible writer response";
  const strict=patternContract(sent.writer_contract?.id);
  const stop=stopContract(sent.writer_contract?.id);
  const master=isMasterStudyContract(sent.writer_contract?.id);
  const ideaCheck=ideaContract(sent.writer_contract?.id);
  if(!obj(raw)||raw.v!==3||!text(raw.generated_at)||!Number.isFinite(Date.parse(raw.generated_at)))return bad;
  if (master && raw.status==="rejected" && (!obj(raw.error) ||
      Object.keys(raw).some(key=>!["v","request_id","generated_at","status","error"].includes(key)) ||
      Object.keys(raw.error).some(key=>!["code","detail"].includes(key)))) return bad;
  if (raw.status==="rejected" && sent.controls?.editorial && ["controls_version","image_kind","caption","card_headline","card_body","card_footer","design","style","editorial"].some(k=>Object.hasOwn(raw,k))) return bad;
  if(raw.status==="rejected")return obj(raw.error)&&text(raw.error.code)&&text(raw.error.detail) && raw.sample===undefined ?
    (cardRequest ? raw.error.code+" · " : "")+(Object.hasOwn(messages,raw.error.code) && !(master && raw.error.code==="no_fitting_source") && (ideaCheck || raw.error.code!=="no_fitting_source") ?
      messages[raw.error.code]:raw.error.detail):bad;
  if (ideaCheck && raw.status==="ok") {
    const idea=raw.creator_idea;
    if (!obj(idea)) return "creator_idea must be an object.";
    for (const key of ideaFields) if (!text(idea[key])) return "creator_idea."+key+" must be a nonblank string.";
    if (Object.keys(idea).length!==ideaFields.length) return "creator_idea must contain only idea, why_it_works, technique and own_angle.";
    if (!master && strings(raw.dropped) && raw.dropped.some(entry=>/\bcreator\b/iu.test(entry) && /\b(?:meaning|idea|point)\b/iu.test(entry) &&
        /\b(?:never reused|discarded|dropped|not used|ignored)\b/iu.test(entry))) return "dropped cannot say the creator’s idea or meaning was discarded.";
  }
  const learningIssue=learningRepeatError(raw,sent.learning);
  if (learningIssue) return learningIssue;
  const editorialIssue=editorialError(raw,sent.controls,sent.mediaBasis,strict,stop,ideaCheck);
  if (editorialIssue) return editorialIssue;
  if (strict && (!obj(delivery) || !Array.isArray(delivery.moves))) return "moves must be present as an array.";
  if (cardRequest && [raw.source_summary,raw.evidence_notes].some(s=>s!==undefined && !text(s))) return bad;
  if (cardRequest && (sent.format!=="image_post" || !finishedCard(raw))) return "The writer must return a finished caption, headline and card body. Check the text-card handler before retrying.";
  if (!cardRequest && raw.image_kind==="text_card") return bad;
  if ((!cardRequest || raw.pattern!==undefined) && !text(raw.pattern)) return bad;
  if(raw.status!=="ok"||raw.draft_format!==sent.format||(!cardRequest && !text(raw.sample))||!strings(raw.sources))return bad;
  const sources=new Set(raw.sources), pages=sent.notion;
  if (ideaCheck) {
    if (!rows(raw.source_fit)) return "source_fit must be an array with one entry for every source.";
    const ids=new Set<string>();
    for (const [index,fit] of raw.source_fit.entries()) {
      const field="source_fit["+index+"]";
      if (!text(fit.id) || !sources.has(fit.id) || ids.has(fit.id)) return field+".id must be a unique ID from sources.";
      if (!text(fit.why)) return field+".why must explain how the source fits the idea.";
      if (Object.keys(fit).length!==2) return field+" must contain only id and why.";
      ids.add(fit.id);
    }
    if (ids.size!==sources.size || raw.sources.length!==sources.size) return "source_fit must cover every source ID exactly once.";
  }
  const controls=sent.controls;
  const allowed=new Set([...sent.founder,...pages.map(p=>p.id),...(controls?.posts || []),...(controls?.subject ? [controls.subject.id] : [])]);
  if (!sources.size || !raw.sources.every(id=>allowed.has(id) && !sent.recent_subject_ids?.includes(id))) return bad;
  if (controls) {
    // V3.2 long posts may be one block. Earlier contracts still require two.
    const finishedPost=stop && sent.format==="long_post" && text(raw.sample);
    if (raw.controls_version!==1 || (!cardRequest && !finishedPost && !completeOutput(sent.format,String(raw.sample)))) return bad;
    if ([controls.idea,controls.journal,controls.notion,controls.subject?.id].some(id=>id && !sources.has(id))) return bad;
    const prefix={idea:"idea:",journal:"journal:",notion:"notion:",posts:"post:",own:"subject:",all:"",auto:""}[controls.source];
    if (prefix && !raw.sources.some(id=>id.startsWith(prefix))) return bad;
  } else if(!sent.founder.some(id=>sources.has(id))) return bad;
  if(!rows(raw.refs))return bad;
  const refs=raw.refs;
  const issues=refs.map(ref=>refReason(ref,sent)).filter(Boolean);
  if(new Set(refs.map(ref=>ref.id)).size!==refs.length)issues.push("refs contain a duplicate id");
  if(controls)for(const id of raw.sources)if((id.startsWith("post:")||id.startsWith("notion:"))&&!refs.some(ref=>ref.id===id))issues.push(`source ${id} has no matching ref`);
  if(controls&&controls.source!=="auto"&&controls.source!=="all"){
    // Structure, voice and theme stay available in every mode. A restricted
    // evidence choice cannot be bypassed by citing other facts as references.
    for(const ref of refs)if(["claim","background","insight"].includes(String(ref.use))&&!allowed.has(String(ref.id)))
      issues.push(`ref ${ref.id}: use ${ref.use} cites evidence outside the selected source`);
  }
  if(!rows(raw.moves)||!raw.moves.every(m=>Number.isSafeInteger(m.n)&&Number(m.n)>0&&[m.job,m.device,m.draft_line,m.creator_line].every(text)&&Array.from(String(m.creator_line)).length<=80))
    return strict ? "moves must be an array of numbered moves with draft_line, job, device and a creator_line of at most 80 characters." : issues.join("; ")||bad;
  if (strict && sent.controls?.editorial) {
    const pattern=(raw.editorial as {pattern:PatternAnalysis}).pattern;
    const apps=pattern.applications!;
    const originalFormat=sent.controls.source_format;
    const formatChanged=text(originalFormat) && originalFormat!==sent.format;
    if (sent.writer_contract?.id===PATTERN_FIRST_STUDY_CONTRACT && !formatChanged) {
      if (!raw.moves.length) return "moves must identify the selected creator’s defining pattern in the draft. The output format was kept.";
      if (pattern.override!==undefined) return "editorial.pattern.override requires a different output format selected by the founder.";
    }
    const moveIds=new Set(raw.moves.map(m=>m.n));
    if (moveIds.size!==raw.moves.length) return "moves[].n must be unique.";
    if (apps.length!==moveIds.size || new Set(apps.map(item=>item.n)).size!==apps.length || apps.some(item=>!moveIds.has(item.n)))
      return "editorial.pattern.applications must explain each move exactly once by its n.";
    if (!apps.length && !pattern.override) return "editorial.pattern.override must explain the choice to borrow no moves.";
    const draftParts=(cardRequest ? [raw.caption,raw.card_headline,raw.card_body,raw.card_footer] : [raw.sample]).filter(text).map(excerptKey);
    if (master && draftParts.some(part=>[...part.matchAll(/https:\/\/(?:www\.)?(?:x|twitter)\.com\/([a-z0-9_]+)\/status\/(\d+)\b/giu)]
      .some(([,handle,id])=>handle.toLowerCase()===sent.creator.toLowerCase() && id===sent.post_id)))
      return "The draft links to the selected creator example. Keep that link in the structure reference.";
    if (raw.moves.some(move=>!draftParts.some(part=>part.includes(excerptKey(String(move.draft_line))))))
      return "moves[].draft_line must quote the actual draft.";
    if (sent.creatorEvidence?.some(source=>source.split(/\n|(?<=[.!?])\s+/u).map(line=>excerptKey(line).toLowerCase())
      .some(line=>line.length>=25 && line.split(" ").length>=5 && draftParts.some(part=>part.toLowerCase().includes(line)))))
      return "The draft copies a line from the creator example. Use that example for structure only.";
  }
  if (sent.creatorEvidence) {
    const texts=sent.creatorEvidence.map(excerptKey);
    if (raw.moves.some(move=>!texts.some(source=>source.includes(excerptKey(String(move.creator_line))))))
      issues.push("A quoted creator line is missing from the selected example. Use an exact excerpt or omit that move.");
  }
  if(!rows(raw.claims))return issues.join("; ")||bad;
  raw.claims.forEach((claim,index)=>{
    if(!text(claim.text)||!text(claim.type)||!strings(claim.by)){issues.push(`claims[${index}] needs text, a type, and a by array of source ids`);return;}
    if(!claim.by.length&&claim.type!=="framing"){issues.push(`claims[${index}] (${claim.type}) needs a supporting id. Use type framing when the sentence is not a founder claim.`);return;}
    if (strict && claim.by.some(craftRef)) {
      issues.push(`claims[${index}].by cannot use the creator's craft references as evidence.`);return;
    }
    const notionInterpretation=supportsWriterV3(sent.writer_contract?.id);
    for(const id of claim.by)if(!claimSupported(String(claim.type),id,sources,refs,pages,notionInterpretation)){
      const external=pages.some(page=>page.id===id&&page.r!=="f");
      issues.push(`claims[${index}] (${claim.type}) by ${id} is not supported${external
        ? ": material from an external-knowledge or guidance Notion page is attributed as framing (a quoted or reference statement, never VB's fact), by that notion: id" +
          (notionInterpretation ? ". For an interpretation, cite a supplied external-knowledge page with use insight" : "") : ""}`);
    }
  });
  if(issues.length)return issues.join("; ");
  const quotation = quotationIssue(raw, refs, raw.claims, pages);
  if (quotation) return quotation;
  const known=(id:string)=>sources.has(id)||refs.some(r=>r.id===id);
  if(!strings(raw.dropped)||!obj(raw.context)||typeof raw.context.theme!=="string"||typeof raw.context.topic!=="string"||
     !text(raw.context.theme_source)||raw.context.topic_source!==undefined && !text(raw.context.topic_source)||!strings(raw.context.notion_failed)||
     !raw.context.notion_failed.every(id=>pages.some(p=>p.id===id)&&!sources.has(id)&&!refs.some(r=>r.id===id)))return bad;
  if (strict && sent.knowledge_selection) {
    if (raw.context.topic!==sent.knowledge_selection.topic) return "context.topic must echo the working idea from the brief.";
    if (raw.context.theme_source!==sent.knowledge_selection.theme_source) return "context.theme_source must echo the brief.";
  }
  const i=raw.insight;
  if(i!==undefined && (!obj(i)||![i.insight,i.why_it_matters,i.different].every(text)||!strings(i.by)||!i.by.every(known)))return bad;
  if (strict && obj(i) && strings(i.by) && i.by.some(craftRef))
    return "insight.by cannot use the creator's craft references as evidence.";
  if (master) {
    const learningIssue=learningReviewIssue(raw,sent.learning);
    if (learningIssue) return learningIssue;
  }
  if (stop && !master && !cardRequest && (sent.format==="short_post" || sent.format==="long_post")) {
    const lengthIssue=postLengthIssue(String(raw.sample||""), sent.creatorEvidence);
    if (lengthIssue) return lengthIssue;
  }
  return "";
}
