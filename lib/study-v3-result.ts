import { learningError, type LearningReceipt } from "./writing-learning";
import { editorialError } from "./editorial-review";
import { finishedCard } from "./text-card";
import { completeOutput } from "./study-formats";
import type { WriterControls } from "./write-controls";
type Obj = Record<string,unknown>;
const obj=(v:unknown):v is Obj=>!!v && typeof v==="object" && !Array.isArray(v);
const text=(v:unknown):v is string=>typeof v==="string" && !!v.trim();
const strings=(v:unknown):v is string[]=>Array.isArray(v) && v.every(text);
const rows=(v:unknown):v is Obj[]=>Array.isArray(v) && v.every(obj);
export type SentV3={learning?:LearningReceipt;mediaBasis?:string[];controls?:WriterControls;creator:string;post_id:string;format:string;founder:string[];notion:{id:string;r:string}[]};
type Ref={id:string;label:string;url?:string;use:string};
export type Details={
  source_summary?:string; evidence_notes?:string; refs:Ref[];insight?:{insight:string;why_it_matters:string;different:string;by:string[];steps?:string[];payoff?:string};
  context:{theme:string;topic:string;theme_source:string;topic_source?:string;notion_failed:string[]};
  moves:{n:number;job:string;device:string;creator_line:string;draft_line:string}[];
  claims:{text:string;type:string;by:string[]}[];dropped:string[];
};
const messages:Record<string,string>={
  body_truncated:"The request arrived cut off. Retry.",
  creator_post_unavailable:"This example's full text isn't in the writer's Study cache. Run Find outlier posts, then retry.",
  voice_guide_unavailable:"The writer's voice guide is missing. Tell Business Buddy.",
  no_founder_source:"Choose an idea or add a Journal entry, then retry.",
  claims_unsupported:"The writer couldn't make this draft without unsupported claims. Add a Journal entry with the facts, then retry.",
  spec_unavailable:"The writer's Write spec is missing. Tell Business Buddy.",
  insight_repackaged:"Couldn't find a fresh angle that isn't one of your past posts. Try again with a different Journal entry."
};
function reference(r:Obj,sent:SentV3) {
  if(!text(r.id)||!text(r.label)||!text(r.use)||!["structure","voice","claim","background","context","insight"].includes(r.use))return false;
  const url=typeof r.url==="string" && URL.canParse(r.url)?new URL(r.url):null;
  if(r.url!==undefined && (!url || url.protocol!=="https:" || url.username || url.password || url.port))return false;
  if(r.id.startsWith("x:"))return r.id==="x:"+sent.post_id && r.use==="structure" && r.url==="https://x.com/"+sent.creator+"/status/"+sent.post_id;
  if(/^post:\d+$/.test(r.id))return r.url==="https://x.com/VaibhavCreates/status/"+r.id.slice(5);
  if(r.id.startsWith("notion:")){
    const page=sent.notion.find(n=>n.id===r.id);
    return !!page && (r.use!=="claim" || page.r==="f") && !!url &&
      ["www.notion.so","notion.so","app.notion.com","www.notion.com","notion.com"].includes(url.hostname) &&
      url.pathname.replaceAll("-","").replace(/\/$/,"").toLowerCase().endsWith(page.id.slice(7).replaceAll("-","").toLowerCase());
  }
  if (/^learning:\d+$/.test(r.id) && url) {
    return ["www.notion.so","notion.so","app.notion.com","www.notion.com","notion.com"].includes(url.hostname)
      && /(?:^|[/-])(?:[0-9a-f]{32}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/i.test(url.pathname);
  }
  if(!/^(?:voice-guide:\d{4}-\d\d-\d\d|weekly-theme:\d{4}-\d\d-\d\d|creator-notes:[\w-]+|signature:v1#\d+|learning:\d+)$/.test(r.id) || r.use==="claim" && !/^(signature:|learning:)/.test(r.id))return false;
  return !url || url.origin==="https://github.com" && url.pathname.startsWith("/vb-creates/action-creates-clarity/");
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
  if(!obj(raw)||raw.v!==3||!text(raw.generated_at)||!Number.isFinite(Date.parse(raw.generated_at)))return bad;
  if (raw.status==="rejected" && sent.controls?.editorial && ["controls_version","image_kind","caption","card_headline","card_body","card_footer","design","style","editorial"].some(k=>Object.hasOwn(raw,k))) return bad;
  if(raw.status==="rejected")return obj(raw.error)&&text(raw.error.code)&&text(raw.error.detail) && raw.sample===undefined ?
    (cardRequest ? raw.error.code+" · " : "")+(Object.hasOwn(messages,raw.error.code)?messages[raw.error.code]:raw.error.detail):bad;
  const learningIssue=learningError(raw,sent.learning);
  if (learningIssue) return learningIssue;
  const editorialIssue=editorialError(raw,sent.controls,sent.mediaBasis);
  if (editorialIssue) return editorialIssue;
  if (cardRequest && [raw.source_summary,raw.evidence_notes].some(s=>s!==undefined && !text(s))) return bad;
  if (cardRequest && (sent.format!=="image_post" || !finishedCard(raw))) return "The writer must return a finished caption, headline and card body. Check the text-card handler before retrying.";
  if (!cardRequest && raw.image_kind==="text_card") return bad;
  if ((!cardRequest || raw.pattern!==undefined) && !text(raw.pattern)) return bad;
  if(raw.status!=="ok"||raw.draft_format!==sent.format||(!cardRequest && !text(raw.sample))||!strings(raw.sources))return bad;
  const sources=new Set(raw.sources), pages=sent.notion;
  const controls=sent.controls;
  const allowed=new Set([...sent.founder,...pages.map(p=>p.id),...(controls?.posts || []),...(controls?.subject ? [controls.subject.id] : [])]);
  if (!sources.size || !raw.sources.every(id=>allowed.has(id))) return bad;
  if (controls) {
    if (raw.controls_version!==1 || (!cardRequest && !completeOutput(sent.format,String(raw.sample)))) return bad;
    if ([controls.idea,controls.journal,controls.notion,controls.subject?.id].some(id=>id && !sources.has(id))) return bad;
    const prefix={idea:"idea:",journal:"journal:",notion:"notion:",posts:"post:",own:"subject:",all:"",auto:""}[controls.source];
    if (prefix && !raw.sources.some(id=>id.startsWith(prefix))) return bad;
  } else if(!sent.founder.some(id=>sources.has(id))) return bad;
  if(!rows(raw.refs)||!raw.refs.every(r=>reference(r,sent))||new Set(raw.refs.map(r=>r.id)).size!==raw.refs.length)return bad;
  const refs=raw.refs;
  if (controls && raw.sources.some(id=>(id.startsWith("post:") || id.startsWith("notion:")) && !refs.some(r=>r.id===id))) return bad;
  if (controls && controls.source!=="auto" && controls.source!=="all") {
    // Structure, voice and theme stay available in every mode. A restricted
    // evidence choice cannot be bypassed by citing other facts as references.
    if (refs.some(r=>["claim","background","insight"].includes(String(r.use)) && !allowed.has(String(r.id)))) return bad;
  }
  const known=(id:string)=>sources.has(id)||refs.some(r=>r.id===id);
  if(!rows(raw.moves)||!raw.moves.every(m=>Number.isSafeInteger(m.n)&&Number(m.n)>0&&[m.job,m.device,m.draft_line,m.creator_line].every(text)&&Array.from(String(m.creator_line)).length<=80))return bad;
  if(!rows(raw.claims)||!raw.claims.every(c=>text(c.text)&&text(c.type)&&strings(c.by)&&
    (c.by.length>0||c.type==="framing")&&c.by.every(id=>known(id) && (c.type==="framing" ||
      ["interpretation","belief","story","decision"].includes(String(c.type)) && refs.some(r=>r.id===id &&
        (r.use==="insight" || r.use==="claim") && (/^(learning:|signature:|post:)/.test(id) || pages.some(p=>p.id===id && p.r==="f"))) ||
      sources.has(id) && (id.startsWith("journal:") || (id.startsWith("idea:") || id.startsWith("subject:")) && ["belief","idea","opinion","interpretation"].includes(String(c.type))) ||
      refs.some(r=>r.id===id && r.use==="claim" && (id.startsWith("post:")||pages.some(p=>p.id===id && p.r==="f")))))))return bad;
  if(!strings(raw.dropped)||!obj(raw.context)||typeof raw.context.theme!=="string"||typeof raw.context.topic!=="string"||
     !text(raw.context.theme_source)||raw.context.topic_source!==undefined && !text(raw.context.topic_source)||!strings(raw.context.notion_failed)||
     !raw.context.notion_failed.every(id=>pages.some(p=>p.id===id)&&!sources.has(id)&&!refs.some(r=>r.id===id)))return bad;
  const i=raw.insight;
  if(i!==undefined && (!obj(i)||![i.insight,i.why_it_matters,i.different].every(text)||!strings(i.by)||!i.by.every(known)))return bad;
  return "";
}
