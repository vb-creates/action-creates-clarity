import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { hasCredentialMaterial } from "./credential-screen";
import { FOUNDER_EXPERIENCE_ROLE } from "./founder-experience";
import { MASTER_STUDY_EVIDENCE_BYTES } from "./study-master-contract";
import { conceptQueries } from "./study-concepts";
import { studyTerms } from "./study-outline";
import type { KnowledgeCandidate, KnowledgeSelection } from "./study-knowledge-selection";

export type StudyPassage = {source: KnowledgeCandidate; text: string; section: string; index: number; founder?: true; timed?: true};
type Choice = {id:string;label?:string;url?:string;role?:string;text:string;cut?:true};
type Scores = (passages: string[], queries: string[]) => Promise<number[]>;
const bytes = (value:string) => Buffer.byteLength(value);
const SOURCE_CONTEXT_BYTES = 2_600;
const heading = /^\s{0,3}#{1,6}\s+(.+)/u;
const archive = /\b(?:archive|archived|historical|deprecated|superseded)\b/iu;
const identifier = /\b(?:[A-Z][A-Z0-9]{1,16}-\d+|(?:notion|journal|idea|post):[a-f\d-]+)\b/gu;
const timestamp = /^\[(\d{2,3}):(\d{2}):(\d{2})\]\s+\S/u;

function transcriptWindows(source:KnowledgeCandidate, lines:string[]):StudyPassage[] {
  const entries=lines.flatMap(line=>{
    const text=line.trim();
    const time=timestamp.exec(text);
    return time ? [{text,second:Number(time[1])*3600+Number(time[2])*60+Number(time[3])}] : [];
  });
  if (entries.length<8 || entries.some((entry,i)=>i>0 && entry.second<entries[i-1].second)) return [];
  const rows:StudyPassage[]=[];
  for (let start=0; start<entries.length;) {
    const startSecond=entries[start].second;
    let end=start, text="";
    while (end<entries.length && entries[end].second-startSecond<=75) {
      const next=text ? text+"\n"+entries[end].text : entries[end].text;
      if (text && bytes(next)>1_650) break;
      text=next;
      end++;
    }
    if (end-start>=3) rows.push({source,text,section:"",index:rows.length,timed:true});
    let next=start+1;
    while (next<end && entries[next].second-startSecond<35) next++;
    start=next;
  }
  return rows;
}

function pieces(block:string) {
  const result:string[]=[];
  let part="";
  for (const token of block.match(/\S+\s*|\s+/gu) ?? []) {
    if (bytes(part)+bytes(token)>1_200 && part.trim()) { result.push(part.trim()); part=""; }
    if (bytes(token)<=1_200) { part+=token; continue; }
    for (const char of token) {
      if (bytes(part)+bytes(char)>1_200) { result.push(part.trim()); part=""; }
      part+=char;
    }
  }
  if (part.trim()) result.push(part.trim());
  return result;
}

export function studyPassages(source: KnowledgeCandidate): StudyPassage[] {
  const lines=source.body.split(/\r?\n/u);
  const timed=transcriptWindows(source,lines);
  if(timed.length){
    if(source.founderExcerpt) timed.push({source,text:source.founderExcerpt,section:"",index:timed.length,founder:true});
    return timed;
  }
  const rows:StudyPassage[]=[];
  let section="";
  let current="";
  function flush() {
    if (current.trim()) rows.push({source,text:current.trim(),section,index:rows.length});
    current="";
  }
  // Keep a short sequence of related blocks together, including consecutive
  // table rows and list items. Long blocks are split without discarding text.
  for (const line of lines) {
    const title=heading.exec(line)?.[1];
    if (title) { flush(); section=title.trim(); continue; }
    if (!line.trim()) { flush(); continue; }
    const blocks=pieces(line);
    for (const text of blocks) {
      if (current && bytes(current)+bytes(text)>1_200) flush();
      current=current ? current+"\n"+text : text;
    }
  }
  flush();
  if (!rows.length && section) rows.push({source,text:source.body.trim(),section:"",index:0});
  if (source.founderExcerpt) rows.push({source,text:source.founderExcerpt,section:"",index:rows.length,founder:true});
  return rows;
}

function anchors(subject:string, creator:string, idea?:{id:string;text:string}) {
  const selected=subject.trim() || idea?.text.trim();
  const text=selected || creator.trim();
  const paragraphs=text.split(/\n\s*\n/u).filter(part=>part.trim());
  // A short label can be the visible topic without being a useful standalone
  // search query. Let the text that explains it drive retrieval.
  const first=paragraphs[0]?.trim() || "";
  const skipLabel=!selected && paragraphs.length>1 && /^[^\n]{1,100}:$/u.test(first) &&
    paragraphs.slice(1).join(" ").trim().split(/\s+/u).length>=12;
  const substantive=skipLabel ? paragraphs.slice(1) : paragraphs;
  // Spread limited encoding work across long selections. This is a search
  // anchor, not a claim that an embedding has analysed the creator's idea.
  const chosen=substantive.length<=6 ? substantive : Array.from({length:6},(_,i)=>substantive[Math.round(i*(substantive.length-1)/5)]);
  return {topic:selected || first.split(/\r?\n/u)[0].slice(0,300) || "", queries:chosen.filter(Boolean),
    theme:subject.trim() ? "founder_subject" as const : idea ? "selected_idea" as const : "creator_idea" as const};
}

export function rankStudyPassages(rows:StudyPassage[], queries:string[], scores:number[], method:"semantic"|"hybrid") {
  const wanted=studyTerms(queries.join(" "));
  const exact=new Set(queries.join(" ").match(identifier) ?? []);
  const words=rows.map(row=>studyTerms(row.text+" "+row.section));
  const counts=new Map<string,number>();
  for (const word of wanted) counts.set(word,words.filter(set=>set.has(word)).length);
  const candidates=rows.map((row,index)=>{
    const matched=[...wanted].filter(word=>words[index].has(word));
    const lexical=matched.reduce((sum,word)=>sum+Math.log1p(rows.length/(1+(counts.get(word) || 0))),0);
    const direct=[...(row.text.match(identifier) || []),row.source.id].some(word=>exact.has(word));
    return {row,semantic:scores[index],lexical,matched,direct,index};
  });
  const semantic=candidates.filter(row=>row.semantic>=0.60).sort((a,b)=>b.semantic-a.semantic || a.index-b.index);
  const keyword=candidates.filter(row=>row.matched.length>=2).sort((a,b)=>b.lexical-a.lexical || a.index-b.index);
  const semanticRank=new Map(semantic.map((row,i)=>[row.index,i]));
  const keywordRank=new Map(keyword.map((row,i)=>[row.index,i]));
  const fusion=(row:typeof candidates[number])=>
    (semanticRank.has(row.index) ? 2/(10+semanticRank.get(row.index)!) : 0)+
    (keywordRank.has(row.index) && method==="hybrid" ? 1/(10+keywordRank.get(row.index)!) : 0);
  // Preserve ordinary relevance and abstention. Prefer an owner-confirmed
  // excerpt over its surrounding page when their relevance is comparable.
  const founderScores=new Map(candidates.flatMap(hit=>hit.row.founder && fusion(hit)>0 ? [[hit.row.source.id,hit.semantic] as const] : []));
  return candidates.filter(hit=>{
    const founder=founderScores.get(hit.row.source.id);
    return (hit.direct || fusion(hit)>0) && (hit.row.founder || hit.direct || founder===undefined || hit.semantic>founder+0.02);
  })
    .sort((a,b)=>Number(b.direct)-Number(a.direct)||fusion(b)-fusion(a)||b.semantic-a.semantic||a.index-b.index);
}

function selectionBody(row:StudyPassage) {
  return row.section ? row.section+"\n"+row.text : row.text;
}

export type V42RetrievalOptions = {revision?: "v4.2"; anchorText?: string; anchorId?: string; ideaType?: string; env?: Partial<NodeJS.ProcessEnv>};

export async function selectMasterStudyKnowledge(
  candidates: KnowledgeCandidate[], subject:string, creator:string, idea: {id:string;text:string}|undefined,
  embed: Scores, budget=MASTER_STUDY_EVIDENCE_BYTES, method:"semantic"|"hybrid"="semantic",
  options?: V42RetrievalOptions
) {
  if (options?.revision === "v4.2") return selectV42Knowledge(candidates, subject, creator, idea, embed, budget, method, options);
  const { topic,queries,theme }=anchors(subject,creator,idea);
  if (!topic && !candidates.some(row=>row.pinned)) return null;
  const selection:KnowledgeSelection={topic:topic || "Use the selected material",theme_source:theme,sent:[],excerpted:[],reasons:{},excluded:{},method};
  if (idea && !subject.trim()) selection.topic_source=idea.id;
  const exclude=(id:string, reason:keyof KnowledgeSelection["excluded"])=>{ (selection.excluded[reason] ||= []).push(id); };
  const eligible=candidates.filter(row=>{
    if (hasCredentialMaterial(row)) { exclude(row.id,"screened"); return false; }
    if (row.craft) { exclude(row.id,"writing_guidance"); return false; }
    if (row.url&&archive.test(row.label || "")&&!row.pinned) { exclude(row.id,"archived"); return false; }
    if (!row.body.trim()) { exclude(row.id,"no_content"); return false; }
    return true;
  });
  const rows=eligible.filter(row=>!row.pinned).flatMap(studyPassages);
  const vectorScores=rows.length && queries.length ? await embed(rows.map(selectionBody),queries) : rows.map(()=>-1);
  if (vectorScores.length!==rows.length || vectorScores.some(score=>!Number.isFinite(score))) throw Error("Semantic search did not return a usable index.");
  const ranked=rankStudyPassages(rows,queries,vectorScores,method);
  const bySource=new Map<string,StudyPassage[]>();
  for (const row of rows) {
    const source=bySource.get(row.source.id) || [];
    source.push(row);
    bySource.set(row.source.id,source);
  }
  const selected=new Map<string,Choice>();
  const spans=new Map<string,StudyPassage[]>();
  const index=new Map(eligible.map(row=>[row.id,row]));
  const format=(row:KnowledgeCandidate,text:string,founder=false):Choice=>({id:row.id,label:row.label,url:row.url,
    role:founder ? FOUNDER_EXPERIENCE_ROLE : row.role,text,...(text!==row.body.trim()?{cut:true}:{})});
  const exceeded=new Set<string>();
  function offer(row:Choice, ceiling=budget) {
    const planned=[...selected.values()].filter(value=>value.id!==row.id).concat(row);
    if (bytes(JSON.stringify(planned))>ceiling) { exceeded.add(row.id); return false; }
    selected.set(row.id,row);
    return true;
  }
  for (const source of eligible.filter(row=>row.pinned)) {
    if (!offer(format(source,source.body.trim()))) return {tooLarge:true as const};
    selection.reasons![source.id]={via:idea?.id===source.id ? "selected_idea" : "pinned",matched_terms:[]};
  }
  const copied=new Set<string>();
  const duplicates=new Set<string>();
  const fits=new Set(ranked.map(row=>row.row.source.id));
  function include(hit:typeof ranked[number], addContext:boolean, ceiling=budget) {
    const {row}=hit;
    const source=row.source;
    const previous=spans.get(source.id) || [];
    if (previous.length && Boolean(previous[0].founder)!==Boolean(row.founder)) return;
    if (previous.length && row.timed) return;
    const included=previous.some(part=>part.index===row.index);
    if (included && !addContext) return;
    const normalized=row.text.replace(/\s+/gu," ").trim().toLowerCase();
    if (!included && copied.has(normalized)) { duplicates.add(source.id);return; }
    const adjacent=bySource.get(source.id)?.[row.index+1];
    const expansion=addContext && !row.founder && !row.timed && adjacent && !adjacent.founder && adjacent.section===row.section && !previous.some(part=>part.index===adjacent.index) &&
      bytes(adjacent.text)+bytes(row.text)<=SOURCE_CONTEXT_BYTES ? [adjacent] : [];
    function withSpans(parts:StudyPassage[]) {
      const next=[...new Map([...previous,...parts].map(part=>[part.index,part])).values()].sort((a,b)=>a.index-b.index);
      let text="";
      for (const [i,part] of next.entries()) {
        const prior=next[i-1];
        text+=prior ? (prior.index+1===part.index ? "\n" : "\n\n[Separate excerpt]\n\n") : "";
        text+=prior?.index+1===part.index && prior.section===part.section ? part.text : selectionBody(part);
      }
      if ((!row.founder && bytes(text)>SOURCE_CONTEXT_BYTES) || !offer(format(source,text,Boolean(row.founder)),ceiling)) return false;
      spans.set(source.id,next);
      return true;
    }
    const expanded=expansion.length>0 && withSpans([row,...expansion]);
    if (!expanded && (included || !withSpans([row]))) return;
    copied.add(normalized);
    selection.reasons![source.id] ||= {via:hit.direct ? "exact" : hit.semantic>=0.60 ?
      (hit.matched.length>=2 && method==="hybrid" ? "hybrid" : "semantic") : "keyword",matched_terms:hit.matched.slice(0,8)};
  }
  // Cover several relevant sources before one document can consume the budget
  // with repeated hits. Leave the remainder for context and strong follow-ups.
  const primaryBudget=Math.floor(budget*0.7);
  const visited=new Set(selected.keys());
  for (const hit of ranked) {
    const id=hit.row.source.id;
    if (visited.has(id)) continue;
    visited.add(id);
    include(hit,false,primaryBudget);
  }
  for (const hit of ranked) include(hit,true);
  const included=[...selected.values()];
  if (!included.length) return null;
  for (const source of index.values()) {
    const row=selected.get(source.id);
    if (!row) exclude(source.id,exceeded.has(source.id) ? "byte_budget" : duplicates.has(source.id) ? "duplicate" : "not_relevant");
    else {
      selection.sent.push(source.id);
      if (row.cut) selection.excerpted.push(source.id);
    }
  }
  return {selection,included,allowed:new Set([...fits,...selected.keys()]),editorialAllowed:new Set(index.keys())};
}

function v42Queries(subject: string, anchorText: string) {
  const base=[subject.trim(), anchorText.trim()].filter(Boolean);
  const concepts=conceptQueries(subject.trim() || anchorText.trim(), 3);
  return [...base, ...concepts].filter(Boolean).slice(0, 5);
}

async function selectV42Knowledge(
  candidates: KnowledgeCandidate[], subject:string, creator:string, idea:{id:string;text:string}|undefined,
  embed: Scores, budget:number, method:"semantic"|"hybrid", options: V42RetrievalOptions
) {
  const anchorText=options.anchorText ?? "";
  const queries=v42Queries(subject, anchorText);
  const topic=subject.trim() || anchorText.trim() || creator.trim().split(/\r?\n/u)[0]?.slice(0,300) || "";
  const theme=subject.trim() ? "founder_subject" as const : idea ? "selected_idea" as const : "creator_idea" as const;
  if (!topic && !candidates.some(row=>row.pinned)) return null;
  const selection:KnowledgeSelection={topic:topic || "Use the selected material",theme_source:theme,sent:[],excerpted:[],reasons:{},excluded:{},method};
  if (idea && !subject.trim()) selection.topic_source=idea.id;
  const exclude=(id:string, reason:keyof KnowledgeSelection["excluded"])=>{ (selection.excluded[reason] ||= []).push(id); };
  const eligible=candidates.filter(row=>{
    if (hasCredentialMaterial(row)) { exclude(row.id,"screened"); return false; }
    if (row.craft) { exclude(row.id,"writing_guidance"); return false; }
    if (row.url&&archive.test(row.label || "")&&!row.pinned) { exclude(row.id,"archived"); return false; }
    if (!row.body.trim()) { exclude(row.id,"no_content"); return false; }
    return true;
  });
  const rows=eligible.filter(row=>!row.pinned).flatMap(studyPassages);
  const bodies=rows.map(selectionBody);
  const perQuery:number[][]=[];
  for (const query of queries) {
    const scores=bodies.length ? await embed(bodies,[query]) : [];
    if (scores.length!==bodies.length || scores.some(score=>!Number.isFinite(score))) throw Error("Semantic search did not return a usable index.");
    perQuery.push(scores);
  }
  const maxScores=bodies.map((_,index)=>perQuery.reduce((best,column)=>Math.max(best,column[index] ?? -1),-1));
  const rankedScores=maxScores.filter(score=>score>=0).sort((a,b)=>b-a);
  const env=options.env ?? process.env;
  const floor=Number(env.ACC_STUDY_SEMANTIC_MIN ?? 0.52);
  const threshold=Math.max(Number.isFinite(floor) ? floor : 0.52, (rankedScores[0] ?? 0) - 0.10);
  const top_scores=Array.from({length:5},(_,index)=>Number((rankedScores[index] ?? 0).toFixed(2)));
  selection.retrieval={queries:queries.length,threshold:Number(threshold.toFixed(2)),top_scores};
  const queryTerms=queries.map(query=>studyTerms(query));
  const passageTerms=rows.map(row=>studyTerms(row.text+" "+row.section));
  const exact=new Set(queries.join(" ").match(identifier) ?? []);
  const founderSource=new Set(rows.filter(row=>row.founder).map(row=>row.source.id));
  const bestBySource=new Map<string,number>();
  rows.forEach((row,index)=>bestBySource.set(row.source.id,Math.max(bestBySource.get(row.source.id) ?? -1,maxScores[index] ?? -1)));
  function tierOf(source:KnowledgeCandidate) {
    if (source.pinned || source.id===options.anchorId) return 0;
    if (source.role===FOUNDER_EXPERIENCE_ROLE || founderSource.has(source.id) || /^(?:journal|idea):/u.test(source.id)) return 1;
    if (source.id.startsWith("post:")) return 2;
    return 3;
  }
  const selected=new Map<string,Choice>();
  const spans=new Map<string,StudyPassage[]>();
  const index=new Map(eligible.map(row=>[row.id,row]));
  const format=(row:KnowledgeCandidate,text:string,founder=false):Choice=>({id:row.id,label:row.label,url:row.url,
    role:founder ? FOUNDER_EXPERIENCE_ROLE : row.role,text,...(text!==row.body.trim()?{cut:true}:{})});
  const exceeded=new Set<string>();
  const duplicates=new Set<string>();
  const copied=new Set<string>();
  function offer(row:Choice) {
    const planned=[...selected.values()].filter(value=>value.id!==row.id).concat(row);
    if (bytes(JSON.stringify(planned))>budget) { exceeded.add(row.id); return false; }
    selected.set(row.id,row);
    return true;
  }
  for (const source of eligible.filter(row=>row.pinned)) {
    if (!offer(format(source,source.body.trim()))) return {tooLarge:true as const};
    selection.reasons![source.id]={via:idea?.id===source.id ? "selected_idea" : "pinned",matched_terms:[]};
  }
  function addPassage(row:StudyPassage, via:NonNullable<KnowledgeSelection["reasons"]>[string]["via"], matched:string[]) {
    const source=row.source;
    if (source.pinned) return false;
    const previous=spans.get(source.id) || [];
    if (previous.length>=2 || previous.some(part=>part.index===row.index)) return false;
    if (previous.length && Boolean(previous[0].founder)!==Boolean(row.founder)) return false;
    const normalized=row.text.replace(/\s+/gu," ").trim().toLowerCase();
    if (copied.has(normalized)) { duplicates.add(source.id); return false; }
    if (!selected.has(source.id) && selected.size>=8) return false;
    const next=[...previous,row].sort((a,b)=>a.index-b.index);
    let text="";
    for (const [i,part] of next.entries()) {
      const prior=next[i-1];
      text+=prior ? (prior.index+1===part.index ? "\n" : "\n\n[Separate excerpt]\n\n") : "";
      text+=prior?.index+1===part.index && prior.section===part.section ? part.text : selectionBody(part);
    }
    if ((!row.founder && bytes(text)>SOURCE_CONTEXT_BYTES) || !offer(format(source,text,Boolean(row.founder)))) return false;
    spans.set(source.id,next);
    copied.add(normalized);
    selection.reasons![source.id] ||= {via,matched_terms:matched.slice(0,8)};
    return true;
  }
  type Hit={row:StudyPassage;score:number;matched:string[]};
  function queueFor(tier:number, queryIndex:number):Hit[] {
    const terms=queryTerms[queryIndex] || new Set<string>();
    const hits:Hit[]=[];
    rows.forEach((row,index)=>{
      if (tierOf(row.source)!==tier || row.source.id===options.anchorId) return;
      if (tier===3 && !developsPoint(row)) return;
      const score=perQuery[queryIndex]?.[index] ?? -1;
      const matched=[...terms].filter(term=>passageTerms[index].has(term));
      const direct=[...(row.text.match(identifier) || []),row.source.id].some(word=>exact.has(word));
      if (score>=threshold || direct) hits.push({row,score,matched});
    });
    return hits.sort((a,b)=>Number(b.row.founder)-Number(a.row.founder) || b.score-a.score || a.row.index-b.row.index);
  }
  function packTier(tier:number, postCap?:number) {
    const queues=queries.map((_,queryIndex)=>queueFor(tier,queryIndex));
    let posts=0;
    let guard=0;
    while (queues.some(queue=>queue.length) && guard++<5000) {
      let progressed=false;
      for (const queue of queues) {
        while (queue.length) {
          const hit=queue.shift()!;
          const id=hit.row.source.id;
          if (postCap!==undefined && !selected.has(id) && posts>=postCap) continue;
          const via=hit.score>=threshold && hit.matched.length>=2 && method==="hybrid" ? "hybrid" : hit.score>=threshold ? "semantic" : "exact";
          if (addPassage(hit.row,via,hit.matched)) {
            if (postCap!==undefined && (spans.get(id)?.length || 0)===1) posts++;
            progressed=true;
            break;
          }
        }
      }
      if (!progressed) break;
    }
  }
  const externalCap = options.ideaType === "practical" || options.ideaType === "story" ? 0
    : options.ideaType === "reflective" || options.ideaType === "emotional" || options.ideaType === "observational" || options.ideaType === "contrarian" ? 1
    : undefined;
  const subjectWords = new Set((subject.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []));
  function developsPoint(row: StudyPassage) {
    if (externalCap === undefined) return true;
    const words = (row.text + " " + row.section).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
    return words.filter(word => subjectWords.has(word)).length >= 2;
  }
  if (queries.length) {
    packTier(1);
    packTier(2,3);
    if (externalCap !== 0) packTier(3, externalCap);
  }
  const included=[...selected.values()];
  if (!included.length) return null;
  selection.sent=[...selected.keys()];
  for (const id of selection.sent) if (selected.get(id)?.cut) selection.excerpted.push(id);
  for (const source of index.values()) {
    if (selected.has(source.id)) continue;
    const best=bestBySource.get(source.id) ?? -1;
    exclude(source.id, exceeded.has(source.id) ? "byte_budget" : duplicates.has(source.id) ? "duplicate" : best>=0.2 && best<threshold ? "below_threshold" : "not_relevant");
  }
  const fits=new Set([...bestBySource].filter(([,score])=>score>=threshold).map(([id])=>id));
  return {selection,included,allowed:new Set([...fits,...selected.keys()]),editorialAllowed:new Set(index.keys())};
}

export function masterStudyScores(env:Partial<NodeJS.ProcessEnv>, prune=false):Scores {
  if (env.ACC_STUDY_LEXICAL_EMBED === "1") {
    return async (passages, queries) => {
      const wanted = new Set(queries.join(" ").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 3));
      return passages.map(text => {
        const hit = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => wanted.has(word)).length;
        return hit ? Math.min(0.93, 0.58 + hit * 0.04) : 0.12;
      });
    };
  }
  return (passages,queries)=>new Promise((resolveScores,reject)=>{
    const root=env.ACC_STUDY_EMBEDDINGS_DIR?.trim();
    if (!root) { reject(Error("The local BGE-small runtime is not configured."));return; }
    const database=resolve(env.ACC_DB_PATH || join(process.cwd(),"data","acc.sqlite"));
    const worker=spawn(process.execPath,["--disable-warning=ExperimentalWarning",join(process.cwd(),"scripts","study-embeddings.mjs")],{
      env:{NODE_ENV:"production",SystemRoot:process.env.SystemRoot,PATH:process.env.PATH,TEMP:process.env.TEMP,TMP:process.env.TMP},
      stdio:["pipe","pipe","ignore"],windowsHide:true,timeout:180_000
    });
    const output:Buffer[]=[];
    worker.stdout.on("data",(chunk:Buffer)=>output.push(chunk));
    worker.on("error",reject);
    worker.stdin.on("error",reject);
    worker.on("close",code=>{
      if (code!==0) { reject(Error("The local BGE-small runtime did not finish."));return; }
      try {resolveScores(JSON.parse(Buffer.concat(output).toString("utf8")));}
      catch {reject(Error("The local embedding response was invalid."));}
    });
    worker.stdin.end(JSON.stringify({root:resolve(root),cache:database+".study-bge-small.sqlite",passages,queries,prune}));
  });
}
