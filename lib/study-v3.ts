import type { KnowledgeSource, WriterControls } from "./write-controls";
import type { DB } from "./db";
import { get } from "./sql";
import { bestPassage, studyTerms } from "./study-outline";
import { listIdeas, listJournal } from "./content";
import { STUDY_WRITE_BYTES } from "./study-write-transport";

export type Founder = {id:string; d?:string; t:string; cut?:true};
export type NotionRef = {id:string; r:"g"|"f"|"x"};
export type V3Input = {controls?:WriterControls;format:string; post_id:string; creator:string; theme:string; topic:string; voice:string; notion:NotionRef[]; founder:Founder[]};
export function verifiedPost(db:DB,link:string):string {
  const row=get(db,"SELECT raw FROM study_sources WHERE link=?",[link]);
  if (!row) return "";
  const raw=JSON.parse(String(row.raw));
  if (raw.text_state !== "full" || typeof raw.text !== "string" || !raw.text.trim()) return "";
  if (raw.missing?.includes("full_post_text") && raw.verified_full !== true) return "";
  return raw.longpost_rule === 2 || Array.from(raw.text).length < 250 ? raw.text : "";
}

// A verified article body or ordered thread can stand on its own even when the
// linking post is only a preview. Other media never upgrades the root text.
export function usableCreatorText(db:DB,link:string) {
  const row=get(db,"SELECT raw FROM study_sources WHERE link=?",[link]);
  if (!row) return "";
  const raw=JSON.parse(String(row.raw));
  if (raw.format==="article" && raw.article_complete===true && typeof raw.article_body==="string") return raw.article_body;
  if (raw.format==="thread" && raw.thread_complete===true && Array.isArray(raw.thread_posts))
    return raw.thread_posts.map((p:{text:string})=>p.text).join("\n\n");
  if (raw.format==="video" && typeof raw.transcript==="string" && raw.transcript.trim()) return raw.transcript;
  return verifiedPost(db,link);
}

export function limitedStudyBasis(db:DB,link:string):"written_only"|"transcript" | undefined {
  const row=get(db,"SELECT raw FROM study_sources WHERE link=?",[link]);
  if (!row) return;
  const raw=JSON.parse(String(row.raw));
  switch (raw.format) {
    case "video":
      if (raw.analysis?.basis?.includes("timed_video")) return;
      return raw.transcript ? "transcript" : "written_only";
    case "article": return raw.article_complete ? undefined : "written_only";
    case "thread": return raw.thread_complete ? undefined : "written_only";
    case "image_post": return raw.analysis?.basis?.includes("image") ? undefined : "written_only";
  }
}

export function founderPassages(db:DB,query:string,ideaId:number,source:KnowledgeSource="auto",journalId=0) {
  const terms=studyTerms(query);
  const notes=[...listJournal(db).map(j=>({id:"journal:"+j.id,d:j.day,label:"Journal #"+j.id+" · "+j.day,body:j.body})),
    ...listIdeas(db).map(i=>({id:"idea:"+i.id,d:"",label:"Idea Bank #"+i.id,body:[i.text,i.know,i.readerProblem,i.nextAction].filter(Boolean).join("\n")}))];
  return notes.filter(n=>{
    if(n.id==="idea:"+ideaId) return true;
    if(source==="journal") return n.id.startsWith("journal:") && (!journalId || n.id==="journal:"+journalId);
    if(source==="idea") return n.id.startsWith("idea:");
    return source==="auto" || source==="all";
  }).map(n=>({...n,...bestPassage(n.body,terms),selected:n.id==="idea:"+ideaId, pinned:n.id==="journal:"+journalId}))
    .filter(n=>n.text && (n.selected || n.pinned || n.score>0)).sort((a,b)=>Number(b.selected)-Number(a.selected)||Number(b.pinned)-Number(a.pinned)||b.score-a.score)
    .slice(0,3).map(n=>{
      const t=Array.from(n.text).slice(0,850).join("");
      return {label:n.label,source:{id:n.id,...(n.d?{d:n.d}:{}),t,...(t!==n.body.trim()?{cut:true as const}:{})}};
    });
}
function limit(value:string,max:number) {
  let text="",size=0;
  for(const c of value.trim()){size+=Buffer.byteLength(c);if(size>max)break;text+=c;}
  return text.trimEnd();
}
export function packV3(input:V3Input,request_id:string,again:boolean) {
  const {format,post_id,creator}=input;
  const founder=input.founder.map(s=>({...s}));
  const body={kind:"write_sample",request_id,v:3,format,post_id,creator,...(again?{again:true}:{}),
    ...(input.theme?{theme:limit(input.theme,160)}:{}),...(input.topic?{topic:limit(input.topic,160)}:{}),
    ...(input.voice?{voice:limit(input.voice,120)}:{}),notion:input.notion.slice(0,3),...(input.controls?{controls:input.controls}:{}),founder};
  const fits=()=>Buffer.byteLength(JSON.stringify(body))<=STUDY_WRITE_BYTES;
  function shorten(source:Founder,min:number) {
    const ends=[...source.t.matchAll(/[.!?。！？](?=\s|$)/gu)].map(m=>m.index!+m[0].length).reverse();
    for(const end of ends){
      if(fits() || Buffer.byteLength(source.t.slice(0,end))<min) break;
      if(end<source.t.length){source.t=source.t.slice(0,end);source.cut=true;}
    }
  }
  if(!fits())delete body.theme;
  for(const secondary of founder.slice(1).reverse())shorten(secondary,200);
  if(!fits() && founder.length===3)founder.pop();
  if(!fits())body.notion=body.notion.slice(0,1);
  if(!fits())delete body.voice;
  if(!fits() && body.topic)body.topic=limit(body.topic,80);
  if(!fits() && founder.length && founder[0].id!==body.controls?.idea)shorten(founder[0],400);
  const remoteEvidence = body.controls && (body.notion.length || body.controls.posts?.length || body.controls.subject);
  return (founder.length || remoteEvidence) && fits()?{serialized:JSON.stringify(body),body}:null;
}
