import { contextualPassage, studyTerms } from "./study-outline";

export const FULL_BRIEF_KNOWLEDGE = 10_000;
export const STUDY_WRITER_V31 = "acc.study.writer.v3.1";
export const STUDY_PATTERN_CONTRACT = "acc.study.writer.v3.2";

const pillars = {
  "Writing": studyTerms("writing draft drafts editing revision revise essay essays sentences paragraph prose argument clarity storytelling reader readers"),
  "Distribution on X": studyTerms("distribution audience reach replies conversations published publishing posts timeline reposts engagement visibility"),
  "Systems thinking": studyTerms("systems feedback bottleneck constraints loop cycle workflow tradeoffs leverage dependencies incentives measurement process"),
};
export const STUDY_PILLAR_QUERY = Object.values(pillars).flatMap(terms=>[...terms]).join(" ");
const positioning = studyTerms("ideas useful reader audience creator practical repeatable build offer independent");
type Pillar = keyof typeof pillars;
type Exclusion = "writing_guidance" | "no_content" | "not_relevant" | "duplicate" | "byte_budget";
export type KnowledgeSelection = {
  topic: string;
  theme_source: "founder_subject" | "selected_idea" | "authorized_knowledge";
  pillar: Pillar;
  topic_source?: string;
  sent: string[];
  excerpted: string[];
  excluded: Partial<Record<Exclusion, string[]>>;
};
export const knowledgeExclusionLabels: Record<Exclusion,string> = {
  writing_guidance: "Writing guidance is available for craft only.",
  no_content: "No usable text was synced.",
  not_relevant: "No matching terms for the working idea.",
  duplicate: "The same passage was already selected.",
  byte_budget: "The excerpt did not fit the evidence budget.",
};
export type KnowledgeCandidate = {
  id: string; label?: string; body: string; url?: string; role?: string;
  pinned?: boolean; craft?: boolean;
};
type Selected = {id:string;label?:string;url?:string;role?:string;text:string;cut?:true};

function overlap(a:ReadonlySet<string>,b:ReadonlySet<string>) {
  return [...a].filter(word=>b.has(word)).length;
}

export function selectCombinedKnowledge(candidates:KnowledgeCandidate[], subject:string, instructions:string,
  selectedIdea?:{id:string;text:string}) {
  const explicit=subject.trim() || selectedIdea?.text.trim() || "";
  const manual=studyTerms(instructions);
  const eligible=candidates.filter(row=>row.body.trim() && !row.craft);
  const intended=studyTerms(explicit);
  // Every permitted body can propose a working idea. The scores count matches
  // with the requested subject and editorial pillars, never prose features.
  const matches=eligible.flatMap(row=>Object.entries(pillars).map(([pillar,terms])=>{
    const passage=contextualPassage(row.body,terms,240);
    const topicTerms=studyTerms(passage.text);
    return {row,pillar:pillar as Pillar,passage,alignment:overlap(terms,topicTerms),
      focus:overlap(intended,topicTerms),direction:overlap(manual,topicTerms),positioning:overlap(positioning,topicTerms)};
  })).filter(row=>row.alignment>0 && (!explicit || row.focus>0))
    .sort((a,b)=>b.focus-a.focus || b.direction-a.direction || b.alignment-a.alignment || b.positioning-a.positioning ||
      a.row.id.localeCompare(b.row.id));
  const anchor=matches[0];
  const explicitPillar=(Object.keys(pillars) as Pillar[]).map(pillar=>({pillar,score:overlap(intended,pillars[pillar])}))
    .sort((a,b)=>b.score-a.score)[0];
  const pillar=explicitPillar.score ? explicitPillar.pillar : anchor?.pillar;
  const topic=explicit || anchor?.passage.text;
  if (!topic || !pillar) return null;
  const topicSource=subject.trim() ? undefined : selectedIdea?.id || anchor?.row.id;
  const query=studyTerms(topic);
  if (!query.size) return null;
  const selection:KnowledgeSelection={topic, theme_source:subject.trim() ? "founder_subject" : selectedIdea ?
    "selected_idea" : "authorized_knowledge", pillar, ...(topicSource ? {topic_source:topicSource} : {}),sent:[],excerpted:[],excluded:{}};
  const ranked=candidates.map(({body,craft,pinned,id,...context})=>{
    const match=contextualPassage(body,query);
    const words=studyTerms(match.text);
    const mandatory=Boolean(pinned || (!explicit && id===topicSource));
    const score=overlap(query,studyTerms(body));
    const source:Selected={id,...context,text:pinned ? body : match.text, ...(!pinned && match.cut ? {cut:true} : {})};
    return {source,craft,mandatory,score,alignment:overlap(pillars[pillar],words),direction:overlap(manual,words)};
  }).sort((a,b)=>Number(b.mandatory)-Number(a.mandatory) || b.score-a.score || b.alignment-a.alignment ||
    b.direction-a.direction || a.source.id.localeCompare(b.source.id));
  const included:Selected[]=[];
  const passages=new Set<string>();
  const counts={founder:0,notion:0,posts:0};
  let bytes=6; // Three serialized source arrays.
  for (const {source,craft,mandatory,score} of ranked) {
    const group=source.url ? "notion" : source.id.startsWith("post:") ? "posts" : "founder";
    const size=Buffer.byteLength(JSON.stringify(source))+Number(counts[group]>0);
    const reason=craft && !mandatory ? "writing_guidance" : !source.text.trim() ? "no_content" :
      !mandatory && !score ? "not_relevant" : !mandatory && passages.has(source.text.trim()) ? "duplicate" :
      !mandatory && bytes+size>FULL_BRIEF_KNOWLEDGE ? "byte_budget" : undefined;
    if (reason) {(selection.excluded[reason] ||= []).push(source.id);continue;}
    included.push(source);
    selection.sent.push(source.id);
    if (source.cut) selection.excerpted.push(source.id);
    passages.add(source.text.trim());
    counts[group]++;
    bytes+=size;
  }
  return {selection,included,allowed:new Set(eligible.map(row=>row.id))};
}
