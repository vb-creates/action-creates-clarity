import { contextualPassage, studySimilarity, studyTerms } from "./study-outline";

export const FULL_BRIEF_KNOWLEDGE = 10_000;
export const STUDY_WRITER_V31 = "acc.study.writer.v3.1";
export const STUDY_WRITER_V32 = "acc.study.writer.v3.2";
export const STUDY_PATTERN_CONTRACT = "acc.study.writer.v3.3";

const pillars = {
  "Writing": studyTerms("writing draft drafts editing revision revise essay essays sentences paragraph prose argument clarity storytelling reader readers"),
  "Distribution on X": studyTerms("distribution audience reach replies conversations published publishing posts timeline reposts engagement visibility"),
  "Systems thinking": studyTerms("systems feedback bottleneck constraints loop cycle workflow tradeoffs leverage dependencies incentives measurement process"),
};
export const STUDY_PILLAR_QUERY = Object.values(pillars).flatMap(terms=>[...terms]).join(" ");
const positioning = studyTerms("ideas useful reader audience creator practical repeatable build offer independent");
type Pillar = keyof typeof pillars;
type Exclusion = "writing_guidance" | "no_content" | "not_relevant" | "duplicate" | "byte_budget" | "archived" | "screened";
export type KnowledgeSelection = {
  topic: string;
  theme_source: "founder_subject" | "selected_idea" | "authorized_knowledge" | "creator_idea";
  pillar?: Pillar;
  topic_source?: string;
  sent: string[];
  excerpted: string[];
  reasons?: Record<string,{via:"pinned"|"selected_idea"|"idea_terms"|"breadth"|"semantic"|"hybrid"|"keyword"|"exact";matched_terms:string[]}>;
  method?: "semantic"|"hybrid";
  excluded: Partial<Record<Exclusion, string[]>>;
};
export const knowledgeExclusionLabels: Record<Exclusion,string> = {
  writing_guidance: "Writing guidance is available for craft only.",
  no_content: "No usable text was synced.",
  not_relevant: "No sufficiently relevant passage matched the working idea.",
  duplicate: "The same passage was already selected.",
  archived: "Archived or superseded knowledge.",
  screened: "Source did not pass credential screening.",
  byte_budget: "The excerpt did not fit the evidence budget.",
};
export type KnowledgeCandidate = {
  id: string; label?: string; body: string; url?: string; role?: string;
  pinned?: boolean; craft?: boolean; area?: string; founderExcerpt?: string;
};
type Selected = {id:string;label?:string;url?:string;role?:string;text:string;cut?:true};

export const NO_IDEA_MATCH = "Nothing in your approved knowledge fits this post’s idea yet. Nothing was sent.";

// These theme groups are plain data. Edit them to tune related-word matching.
const themes = [
  "want wants wanting desire craving chasing enough contentment satisfied satisfaction scarcity",
  "poor poverty rich riches wealth money income savings freedom financial accumulation",
  "attention focus mind awareness meditation mindful stillness distraction concentration",
  "habit habits incentives incentive behaviour behavior bias motivation impulse",
  "philosophy meaning values wisdom judgement judgment ethics purpose",
  "psychology emotion emotions fear anxiety identity belief beliefs",
  "writing drafts editing revision sentences argument essays storytelling",
  "distribution audience reach replies published reposts engagement networking",
  "systems feedback constraints bottleneck loop workflow tradeoffs dependencies",
].map(studyTerms);
const framing = new Set("love sentence quote quoted post thread words quote unquote favorite favourite saying says said read reading thought thoughts really just idea here never always people person someone somebody something much little".split(" "));
const archived = /\b(?:archive|archived|historical|deprecated|superseded)\b/iu;
const projectOps = /\b(?:checklist|launch|roadmap|sprint|changelog|runbook)\b/iu;

export function selectCombinedKnowledge(candidates:KnowledgeCandidate[], subject:string, creatorText:string,
  selectedIdea?:{id:string;text:string}, history:ReadonlySet<string>[] = []) {
  const explicit=subject.trim() || selectedIdea?.text.trim();
  const creatorTerms=[...studyTerms(creatorText)].filter(term=>term.length<=40 && !framing.has(term) && /\p{L}/u.test(term)).slice(0,32);
  const direct=explicit ? studyTerms(explicit) : new Set(creatorTerms);
  const expanded=new Set(themes.filter(group=>[...direct].some(term=>group.has(term))).flatMap(group=>[...group]));
  for (const term of direct) expanded.delete(term);
  const query=new Set([...direct,...expanded]);
  const weight=(term:string)=>direct.has(term) ? 3 : 1;
  if (!direct.size) return null;
  const reasons:NonNullable<KnowledgeSelection["reasons"]>={};
  const selection:KnowledgeSelection={topic:explicit || creatorTerms.join(" "), theme_source:subject.trim() ? "founder_subject" :
    selectedIdea ? "selected_idea" : "creator_idea", ...(selectedIdea && !subject.trim() ? {topic_source:selectedIdea.id} : {}),
    sent:[],excerpted:[],reasons,excluded:{}};
  const ranked=candidates.map(({body,craft,pinned,id,area,...context})=>{
    const path=context.label?.replace(/^Notion · /u,"").split(" / ") || [];
    const archive=Boolean(context.url && path.some(part=>archived.test(part)));
    const ops=Boolean(context.url && (/^projects$/iu.test(path[0]?.trim() || "") || path.some(part=>projectOps.test(part))));
    const match=contextualPassage(body,query,850,weight);
    const words=studyTerms(match.text);
    const matched=[...query].filter(term=>words.has(term));
    const overlap=matched.reduce((score,term)=>score+weight(term),0);
    const pillar=Math.max(...Object.values(pillars).map(terms=>[...terms].filter(term=>words.has(term)).length));
    const novelty=Math.max(0,...history.map(prior=>studySimilarity(words,prior)));
    const source:Selected={id,...context,text:pinned ? body : match.text,...(!pinned && match.cut ? {cut:true}:{})};
    const reason:Exclusion|undefined=archive && !pinned ? "archived" : craft && !pinned ? "writing_guidance" :
      !source.text.trim() ? "no_content" : !overlap && !pinned ? "not_relevant" : undefined;
    return {source,area:area || id.split(":")[0],pinned,archive,craft,score:ops ? overlap/2 : overlap,ops,pillar,novelty,matched,reason};
  }).sort((a,b)=>b.score-a.score || Number(a.ops)-Number(b.ops) || a.novelty-b.novelty ||
    b.pillar-a.pillar || a.source.id.localeCompare(b.source.id));
  if (!ranked.some(row=>!row.archive && !row.craft && row.score>0)) return null;

  const included:Selected[]=[];
  const passages=new Set<string>();
  const counts={founder:0,notion:0,posts:0};
  const groups=new Map<string,typeof ranked>();
  let bytes=6;
  function exclude(id:string,reason:Exclusion) { (selection.excluded[reason] ||= []).push(id); }
  function include(row:typeof ranked[number],via:NonNullable<KnowledgeSelection["reasons"]>[string]["via"]) {
    const {source}=row;
    const group=source.url ? "notion" : source.id.startsWith("post:") ? "posts" : "founder";
    const size=Buffer.byteLength(JSON.stringify(source))+Number(counts[group]>0);
    if (!row.pinned && passages.has(source.text.trim())) {exclude(source.id,"duplicate");return;}
    if (!row.pinned && bytes+size>FULL_BRIEF_KNOWLEDGE) {exclude(source.id,"byte_budget");return;}
    included.push(source);
    selection.sent.push(source.id);
    reasons[source.id]={via,matched_terms:row.matched.slice(0,8)};
    if (source.cut) selection.excerpted.push(source.id);
    passages.add(source.text.trim());
    counts[group]++;
    bytes+=size;
  }
  for (const row of ranked) {
    if (row.reason) {exclude(row.source.id,row.reason);continue;}
    if (row.pinned) {include(row,selectedIdea?.id===row.source.id ? "selected_idea" : "pinned");continue;}
    const rows=groups.get(row.area) || [];
    rows.push(row);
    groups.set(row.area,rows);
  }
  const queues=[...groups.values()];
  let round=0;
  while (queues.length) {
    for (let i=0;i<queues.length;) {
      const queue=queues[i];
      include(queue.shift()!,round===0 ? "idea_terms" : "breadth");
      if (queue.length) i++;
      else queues.splice(i,1);
    }
    round++;
  }
  return {selection,creatorTerms,included,allowed:new Set(ranked.filter(row=>!row.reason && !row.craft).map(row=>row.source.id))};
}
