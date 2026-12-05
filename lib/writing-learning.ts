import { createHash } from "node:crypto";
import type { DB } from "./db";
import { all, str } from "./sql";
import { studyTerms } from "./study-outline";
import { cardCopy, parseCardDraft } from "./text-card";
import { originalsSQL } from "./writing-events";
import { hasCredentialMaterial } from "./credential-screen";
import { REVIEW_REASON_MAX } from "./writing-feedback";

type Selection = {mode:string; allowed:ReadonlySet<string>; query:string; format:string; focus?:string[]; budgetBytes?:number;creatorEvidence?:boolean;explicitScope?:boolean;fullReasons?:boolean;
  actionableEditorial?:{allowed:ReadonlySet<string>;query:string;example?:{postId:string;instructions:string}}};
type Preference = {id:string; signal:string; observations?:number; before?:string; after?:string; sample?:string; reason?:string;creator?:string;feedback_scope?:"general"|"topic"};
type Argument = {id:string; state:"published"|"explored"; text:string; source_ids:string[]; topic?:string; decision?:string; usage?:string; saved_excerpt?:string; associated_request?:string};
type Ranked<T> = {value:T;score:number;order:number;general?:boolean};
// Ceiling for the full-brief writing_learning object. Not a quota: a narrow
// topic keeps fewer items. Editorial feedback is never dropped entirely.
export const LEARNING_BRIEF_BYTES = 3_000;
export const V3_LEARNING_BRIEF_BYTES = 8_000;
const clip=(s:string,n:number)=>Array.from(s).slice(0,n).join("");
export function markedExcerpt(text:string,limit:number) {
  const chars=Array.from(text);
  const marker="[…]";
  return chars.length>limit ? chars.slice(0,limit-marker.length).join("")+marker : text;
}
function copy(s:string) { const card=parseCardDraft(s);return card ? cardCopy(card) : s; }

export function recentWritingHistory(db:DB) {
  const drafts=all(db,`SELECT d.request_id,d.text,json_extract(v.response,'$.insight.insight') AS subject
    FROM (SELECT request_id,sample AS text,MAX(created_at) AS latest FROM (${originalsSQL})
    GROUP BY request_id ORDER BY latest DESC, request_id DESC LIMIT 8) d
    LEFT JOIN study_write_v3 v ON v.request_id=d.request_id ORDER BY d.latest DESC,d.request_id DESC`);
  const posts=all(db,"SELECT id,text FROM content_posts WHERE example=0 AND removed=0 AND text_state='full' ORDER BY created_at DESC,id DESC LIMIT 8");
  return [
    ...drafts.map(row=>({id:"draft:"+row.request_id,kind:"draft" as const,text:copy(str(row.text)),subject:str(row.subject).trim()})),
    ...posts.filter(row=>/^\d+$/.test(str(row.id))).map(row=>({id:"post:"+row.id,kind:"post" as const,text:str(row.text),subject:""})),
  ].filter(row=>!hasCredentialMaterial([row.text,row.subject]));
}

export function recentWritingSubjects(db:DB, evidenceIds:ReadonlySet<string>) {
  const seen=new Set<string>();
  return recentWritingHistory(db).flatMap(({id,kind,text,subject})=>{
    const value=subject || text.trim().split(/\r?\n/u)[0].trim();
    if (!value || evidenceIds.has(id) || seen.has(id)) return [];
    seen.add(id);
    return [{id,kind,subject:markedExcerpt(value,240)}];
  });
}

export function argumentSignature(value:string) {
  return createHash("sha256").update(value.normalize("NFKC").toLowerCase().replace(/\s+/gu," ").trim()).digest("hex");
}
function signature(s:string) {return argumentSignature(s);}
// The brief stores the passages the writer was given. Their hashes are the
// replayable part of the receipt saved with the request.
export function receiptForLearning(learning:unknown): LearningReceipt | undefined {
  if (!learning || typeof learning!=="object" || Array.isArray(learning)) return;
  const row=learning as {editorial?:{id?:string}[];arguments?:{id?:string;text?:string}[]};
  const editorial=Array.isArray(row.editorial)?row.editorial.map(item=>String(item?.id||"")).filter(Boolean):[];
  const args=Array.isArray(row.arguments)?row.arguments:[];
  return {editorial,arguments:args.map(item=>String(item?.id||"")).filter(Boolean),hashes:args.map(item=>argumentSignature(typeof item?.text==="string"?item.text:""))};
}
function top<T>(items:Ranked<T>[],limit:number) {
  return items.sort((a,b)=>b.score-a.score || b.order-a.order).slice(0,limit).map(r=>r.value);
}
function packLearning<T>(items:Ranked<T>[],budget:number):T[] {
  const positive=items.filter(item=>item.score>0);
  const topScore=Math.max(0,...positive.map(item=>item.score));
  const ranked=(positive.length ? positive.filter(item=>item.score>=topScore/3) : [...items]).sort((a,b)=>b.score-a.score||b.order-a.order);
  const kept:T[]=[];
  let used=0;
  for (const row of ranked) {
    const size=Buffer.byteLength(JSON.stringify(row.value))+1;
    if (used+size>budget) continue;
    kept.push(row.value);used+=size;
  }
  return kept;
}

function selectPreferences(items:Ranked<Preference>[],budget:number,actionable=false) {
  const edits=items.filter(item=>!item.value.id.startsWith("review:"));
  const priority=(item:Ranked<Preference>)=>item.value.reason ? (actionable && item.general ? 1 : 0) : /rejected|approved/.test(item.value.signal) ? 2 : 3;
  const ordered=[...items].sort((a,b)=>priority(a)-priority(b) ||
    (priority(a)===3 ? b.score-a.score : 0) || b.order-a.order);
  const first=ordered[0];
  if (!first) return [];
  const comparison=edits.find(item=>item.order===first.order && item.value.signal.includes("preferred draft")) ||
    (actionable ? edits.sort((a,b)=>b.score-a.score || b.order-a.order)[0] : undefined);
  const general=ordered.find(item=>item.general);
  const firstItems=[first,comparison,general].filter((item):item is Ranked<Preference>=>Boolean(item));
  const chosen:Preference[]=[];
  let used=2;
  for (const {value} of new Set([...firstItems,...ordered])) {
    if(chosen.length>=6) break;
    const size=Buffer.byteLength(JSON.stringify(value))+Number(chosen.length>0);
    if (used+size>budget) continue;
    chosen.push(value);
    used+=size;
  }
  return chosen;
}

// Older "general" reviews contain whole arguments and examples alongside
// craft advice. Reuse only standalone writing directions across subjects.
function portableWritingAdvice(reason:string) {
  const standalone=/^(?:prefer (?:natural|conversational|plain|simple|direct|concrete|specific|shorter|clear)\b|use (?:plain|simple|direct|conversational) (?:language|wording|phrasing|sentences)\b|(?:add|use) (?:a |the )?(?:list|framework)\b|avoid (?:manufactur\w+|generic|formulaic|forced|repetiti\w+|unnecessary|stock)\b|keep (?:the scope of the underlying idea|the creator.s central idea)\b)/iu;
  const craft=/\b(?:language|wording|phrasing|sentences?|progression|openings?|endings?|lines?|lists?|frameworks?|scope|voice|tone|clever|depth|rhythm|hooks?|structure)\b/iu;
  const topicDependent=/\b(?:this (?:example|post|draft|subject|topic|argument)|that (?:example|post|draft|subject|topic|argument)|above|below|here|(?:about|discussing|regarding|such as)\b)/iu;
  return reason.trim().split(/(?<=[.!?])\s+|\n+/u).map(line=>line.trim().replace(/^[-*]\s+/u,"")).filter(line=>
    standalone.test(line) && (craft.test(line) || /^keep the creator.s central idea\b/iu.test(line)) && !topicDependent.test(line)
  ).join(" ");
}

// Locate the changed span even when the edit is buried in a long article.
// Both ends of a long replacement are retained. Full revisions stay in SQLite.
function comparison(before:string,after:string) {
  const a=Array.from(before),b=Array.from(after);
  let head=0,tail=0;
  while(head<a.length && head<b.length && a[head]===b[head]) head++;
  while(tail<a.length-head && tail<b.length-head && a[a.length-1-tail]===b[b.length-1-tail]) tail++;
  const excerpt=(chars:string[])=>{
    const change=chars.slice(Math.max(0,head-60),Math.min(chars.length,chars.length-tail+60));
    return change.length<=440 ? change.join("") : change.slice(0,220).join("")+" … "+change.slice(-219).join("");
  };
  const signals=[];
  if (before.split("\n")[0]!==after.split("\n")[0]) signals.push("opening changed");
  if (before.split("\n").at(-1)!==after.split("\n").at(-1)) signals.push("ending changed");
  if (before.split("\n").length!==after.split("\n").length) signals.push("line structure changed");
  signals.push(a.length===b.length ? "reworded" : a.length>b.length ? "shortened" : "expanded");
  return {signal:signals.join(", "),before:excerpt(a),after:excerpt(b)};
}

export function writingLearning(db:DB,selection:Selection) {
  const combined=["all","auto"].includes(selection.mode);
  const terms=studyTerms(selection.query);
  const overlap=(s:string)=>[...studyTerms(s)].filter(t=>terms.has(t)).length;
  const rows=all(db,`SELECT o.*,v.response,v.sent FROM (${originalsSQL}) o
    LEFT JOIN study_write_v3 v ON v.request_id=o.request_id ORDER BY o.created_at,o.request_id`);
  const samples=new Map(rows.map(r=>[str(r.request_id),r]));
  function readContext(id:string) {
    const row=samples.get(id);
    const response=JSON.parse(str(row?.response)||"null");
    const sent=JSON.parse(str(row?.sent)||"null");
    const sources:string[]=Array.isArray(response?.sources) ? response.sources : [];
    // Historical Notion/post references also have to belong to today's eligible set.
    const referenced:string[]=(Array.isArray(response?.refs) ? response.refs : []).map((r:{id:string})=>r.id).filter((ref:string)=>/^(notion:|post:)/.test(ref));
    const provenance=[...sources,...referenced];
    const admissible=combined && sources.length>0 && provenance.every(s=>selection.allowed.has(s));
    const editorialAllowed=selection.actionableEditorial?.allowed;
    const editorialAdmissible=combined && sources.length>0 && Boolean(editorialAllowed && provenance.every(s=>editorialAllowed.has(s)));
    const creator=Array.isArray(sent?.creatorEvidence) ? sent.creatorEvidence.filter((text:unknown)=>typeof text==="string").join("\n\n") : "";
    return {row,response,sources,admissible,editorialAdmissible,format:str(sent?.format),postId:str(sent?.post_id),
      instructions:str(sent?.controls?.instructions).trim(),creator};
  }
  const contexts=new Map([...samples.keys()].map(id=>[id,readContext(id)]));
  const unknown=readContext("");
  const context=(id:string)=>contexts.get(id) || unknown;
  const editorial:Ranked<Preference>[]=[];
  const explored:Ranked<Argument>[]=[];
  const published:Ranked<Argument>[]=[];
  const hashes=new Map<string,string>();
  const latest=new Map<string,string>();
  const counts=new Map<string,number>();
  const usage=new Map<string,string>();
  const savedVersions=new Map<string,string>();
  const editorialTerms=studyTerms(selection.actionableEditorial?.query || selection.query);
  function topicalFit(ctx:ReturnType<typeof readContext>,editedText="") {
    const example=selection.actionableEditorial?.example;
    if (example && ctx.postId===example.postId && ctx.instructions===example.instructions && ctx.format===selection.format) return true;
    const history=[str(ctx.response?.context?.topic),str(ctx.response?.creator_idea?.idea),editedText].join(" ");
    return [...studyTerms(history)].filter(term=>/\p{L}/u.test(term) && editorialTerms.has(term)).length>=2;
  }
  const events=all(db,`SELECT e.*,v.draft,v.final_text FROM writing_events e LEFT JOIN voice_edits v ON v.id=e.edit_id ORDER BY e.id DESC`);
  for(const e of events) {
    const id=str(e.request_id), action=str(e.action);
    if (id && action==="saved" && e.edit_id!=null && !savedVersions.has(id)) savedVersions.set(id,copy(str(e.final_text)));
    if (id && (action==="saved" || action==="send_opened") && !usage.has(id)) usage.set(id,action);
    const ctx=context(id);
    const formatBoost=Number(ctx.format===selection.format);
    if(action==="approved" || action==="rejected") {
      if(latest.has(id)) continue;
      latest.set(id,action);
      const sample=copy(str(ctx.row?.sample));
      const general=e.feedback_scope==="general";
      const sameTopic=topicalFit(ctx);
      const originalReason=str(e.reason).trim();
      const portable=general ? portableWritingAdvice(originalReason) : "";
      const value:Preference={id:"review:"+e.id,signal:action};
      if (selection.actionableEditorial) {
        // The outcome remains in history. Only a founder-authored reason or
        // an actual authorized comparison goes in the editorial instructions.
        if (!ctx.editorialAdmissible) continue;
        const reason=sameTopic ? originalReason : portable;
        const before=copy(str(e.draft)),after=copy(str(e.final_text));
        const reasonFits=reason && Array.from(reason).length<=REVIEW_REASON_MAX && !hasCredentialMaterial([reason,originalReason]);
        const editFits=e.edit_id!=null && before!==after && !hasCredentialMaterial([before,after]) &&
          sameTopic;
        const scope=portable && reason===portable ? "general" : "topic";
        if (reasonFits) {
          Object.assign(value,{reason,feedback_scope:scope});
          // The founder's reason carries the instruction. Do not let a
          // second copy of the rejected draft crowd out an actual correction.
          if (sameTopic && selection.creatorEvidence && ctx.creator && !hasCredentialMaterial(ctx.creator)) value.creator=markedExcerpt(ctx.creator,300);
          editorial.push({value,score:formatBoost+overlap(reason),order:Number(e.id),general:!sameTopic});
        }
        if (editFits) {
          const delta=comparison(before,after);
          // The receiver accepts feedback_scope only on the decision entry.
          editorial.push({value:{id:"edit:"+e.id,signal:"topic-specific preferred draft comparison",
            before:delta.before,after:delta.after},score:formatBoost+overlap(delta.before)+overlap(delta.after),order:Number(e.id)});
        }
        continue;
      }
      if(ctx.admissible && !hasCredentialMaterial([sample,e.reason])) {
        value.sample=clip(sample,440);
        const reason=str(e.reason);
        if (reason.trim() && selection.fullReasons && Array.from(reason).length>REVIEW_REASON_MAX) continue;
        if(reason.trim()) value.reason=selection.fullReasons ? reason : markedExcerpt(reason,320);
        if(selection.explicitScope && (value.reason || e.edit_id!=null)) value.feedback_scope=general ? "general" : "topic";
        if(selection.creatorEvidence && ctx.creator && !hasCredentialMaterial(ctx.creator)) value.creator=markedExcerpt(ctx.creator,300);
        if (e.edit_id!=null && !hasCredentialMaterial([e.draft,e.final_text])) {
          const delta=comparison(copy(str(e.draft)),copy(str(e.final_text)));
          editorial.push({value:{id:"edit:"+e.id,signal:general ? "general preferred draft comparison" : "topic-specific preferred draft comparison",
            before:delta.before,after:delta.after},score:formatBoost+overlap(delta.before)+overlap(delta.after),order:Number(e.id),general});
        }
      }
      editorial.push({value,score:formatBoost+overlap(value.reason||"")+overlap(value.sample||""),order:Number(e.id),general});
    } else if(e.edit_id!=null) {
      const before=copy(str(e.draft)),after=copy(str(e.final_text));
      if (selection.actionableEditorial && (before===after || !topicalFit(ctx,ctx.row ? "" : before+" "+after) ||
          !(ctx.editorialAdmissible || combined && e.authored===1) || hasCredentialMaterial([before,after]))) continue;
      const delta=comparison(before,after);
      if(before===after) delta.signal="card presentation changed";
      const value:Preference={id:"edit:"+e.id,signal:delta.signal};
      if((selection.actionableEditorial || ctx.admissible || combined && e.authored===1) && !hasCredentialMaterial([before,after]))
        Object.assign(value,{before:delta.before,after:delta.after});
      counts.set(delta.signal,(counts.get(delta.signal)||0)+1);
      editorial.push({value,score:formatBoost+overlap(value.before||"")+overlap(value.after||""),order:Number(e.id)});
    }
  }
  // Older content edits lack request/source lineage. Reuse their form without exposing their text.
  const legacy=selection.actionableEditorial ? [] : all(db,"SELECT id,draft,final_text FROM voice_edits WHERE kind='content' AND draft<>final_text AND NOT EXISTS (SELECT 1 FROM writing_events e WHERE e.edit_id=voice_edits.id) ORDER BY id");
  for (const e of legacy) {
    const {signal}=comparison(str(e.draft),str(e.final_text));
    counts.set(signal,(counts.get(signal)||0)+1);
    editorial.push({value:{id:"legacy-edit:"+e.id,signal},score:0,order:-1});
  }
  for(const e of editorial) if(counts.has(e.value.signal)) e.value.observations=counts.get(e.value.signal);
  let order=0;
  for(const [id,row] of samples) {
    const ctx=context(id);
    if(!ctx.admissible) continue;
    const text=copy(str(row.sample)),insight=str(ctx.response?.insight?.insight)||text;
    const topic=str(ctx.response?.context?.topic);
    const saved=savedVersions.get(id);
    if (hasCredentialMaterial([text,insight,topic,saved])) continue;
    const value:Argument={id:"draft:"+id,state:"explored",text:clip(insight,480),topic:clip(topic,140),
      source_ids:ctx.sources,decision:latest.get(id)||"no recorded decision",usage:usage.get(id)||"no recorded use"};
    if (saved) value.saved_excerpt=clip(saved,480);
    const focus=selection.focus || [];
    explored.push({value,score:overlap(insight+" "+topic+" "+(saved||""))+Number(ctx.format===selection.format)+2*focus.filter(s=>ctx.sources.includes(s)).length,order:++order});
    hashes.set(value.id,signature(text));
    if(saved) hashes.set("saved:"+id,signature(saved));
  }
  const metrics=new Map<string,Record<string,number>>();
  const links=all(db,`SELECT s.post_id,e.request_id,e.scope,e.revision,s.text FROM content_sends s
    JOIN writing_events e ON e.send_id=s.id WHERE s.status='confirmed' AND s.post_id<>''
    AND NOT EXISTS (SELECT 1 FROM content_sends other WHERE other.id<>s.id AND other.text=s.text)`);
  const posts=all(db,"SELECT * FROM content_posts WHERE example=0 AND removed=0 AND text_state='full' ORDER BY created_at,id");
  const identical=new Map<string,number>();
  for(const p of posts) identical.set(str(p.text),(identical.get(str(p.text))||0)+1);
  for(const p of posts) {
    const id="post:"+p.id, text=str(p.text);
    if(!selection.allowed.has(id) || !["all","auto","posts"].includes(selection.mode) || !text.trim() || hasCredentialMaterial(text)) continue;
    const linksForPost=links.filter(l=>l.post_id===p.id && l.text===p.text);
    const value:Argument={id,state:"published",text:clip(text,480),source_ids:[id]};
    if(combined && identical.get(text)===1 && linksForPost.length===1 && linksForPost[0].request_id)
      value.associated_request=str(linksForPost[0].request_id);
    published.push({value,score:overlap(text),order:++order});
    hashes.set(id,signature(text));
    const observed:Record<string,number>={};
    for(const k of ["views","likes","replies","reposts","bookmarks","signups"])
      if(typeof p[k]==="number") observed[k]=Number(p[k]);
    if(Object.keys(observed).length) metrics.set(id,observed);
  }
  // Keep an explicit decision visible even after a long editing session, and vice versa.
  const decisions=editorial.filter(e=>e.value.id.startsWith("review:"));
  const edits=editorial.filter(e=>!e.value.id.startsWith("review:"));
  const first=[...top(decisions,1),...top(edits,1)];
  let preferences=[...first,...top(editorial.filter(e=>!first.includes(e.value)),6-first.length)];
  let argumentsUsed=[...top(explored,4),...top(published,4)];
  if (selection.budgetBytes) {
    const ceiling=selection.budgetBytes;
    preferences=selectPreferences(editorial, ceiling-50, Boolean(selection.actionableEditorial));
    const spent=Buffer.byteLength(JSON.stringify(preferences));
    argumentsUsed=packLearning([...explored,...published], Math.max(0, ceiling-spent)).slice(0,8);
    const fit=()=>Buffer.byteLength(JSON.stringify({v:1,editorial:preferences,arguments:argumentsUsed,audience:argumentsUsed.filter(a=>metrics.has(a.id)).map(a=>({post_id:a.id,metrics:metrics.get(a.id)!}))}));
    while (fit()>ceiling && argumentsUsed.length) argumentsUsed=argumentsUsed.slice(0,-1);
    while (fit()>ceiling && preferences.length>1) preferences=preferences.slice(0,-1);
  }
  const audience=argumentsUsed.filter(a=>metrics.has(a.id)).map(a=>({post_id:a.id,metrics:metrics.get(a.id)!}));
  const brief={v:1,editorial:preferences,arguments:argumentsUsed,audience};
  const receipt={editorial:preferences.map(e=>e.id),arguments:argumentsUsed.map(a=>a.id),hashes:[...new Set(hashes.values())]};
  return {brief,receipt};
}

export type LearningReceipt=ReturnType<typeof writingLearning>["receipt"];
// Hard: a verbatim repeat of an explored or published argument.
export function learningRepeatError(raw:Record<string,unknown>,receipt:LearningReceipt|undefined) {
  if(!receipt) return "";
  const output=raw.image_kind==="text_card" ? [raw.caption,raw.card_headline,raw.card_body,raw.card_footer].filter(Boolean).join("\n\n") : str(raw.sample);
  return receipt.hashes.includes(signature(output)) ? "The draft repeats a previously explored or published argument verbatim." : "";
}
// Supplementary: the writer's own learning_review metadata.
export function learningReviewIssue(raw:Record<string,unknown>,receipt:LearningReceipt|undefined) {
  if(!receipt) return "";
  const review=raw.learning_review as {v?:number;editorial_id?:string|null;argument_id?:string|null;application?:string;new_perspective?:string;draft_quote?:string}|undefined;
  const output=raw.image_kind==="text_card" ? [raw.caption,raw.card_headline,raw.card_body,raw.card_footer].filter(Boolean).join("\n\n") : str(raw.sample);
  if(!review || review.v!==1 || !(receipt.editorial.length ? receipt.editorial.includes(review.editorial_id || "") : review.editorial_id===null) ||
    !(receipt.arguments.length ? receipt.arguments.includes(review.argument_id || "") : review.argument_id===null))
    return "The writer did not return a matching writing-learning review.";
  const written=(value:unknown):value is string=>typeof value==="string" && Boolean(value.trim());
  if ((receipt.editorial.length && !written(review.application)) || (receipt.arguments.length && !written(review.new_perspective)) ||
    ((receipt.editorial.length || receipt.arguments.length) && (!written(review.draft_quote) || !output.includes(review.draft_quote))))
    return "The learning review needs a concrete explanation and an exact line from this draft.";
  return "";
}
export function learningError(raw:Record<string,unknown>,receipt:LearningReceipt|undefined) {
  return learningRepeatError(raw,receipt) || learningReviewIssue(raw,receipt);
}
