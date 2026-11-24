import type { DB } from "./db";
import { get } from "./sql";
import { bestPassage, studyTerms } from "./study-outline";
import { listIdeas, listJournal } from "./content";
import { STUDY_WRITE_BYTES } from "./study-write-transport";

export type Founder = {id:string; d?:string; t:string; cut?:true};
export type NotionRef = {id:string; r:"g"|"f"|"x"};
export type V3Input = {format:string; post_id:string; creator:string; theme:string; topic:string; voice:string; notion:NotionRef[]; founder:Founder[]};
export function verifiedPost(db:DB,link:string):string {
  const row=get(db,"SELECT raw FROM study_sources WHERE link=?",[link]);
  if (!row) return "";
  const raw=JSON.parse(String(row.raw));
  // The mandatory missing list came from the validated delivery, even for older imports.
  return raw.text_state==="full" && (raw.verified_full===true || Array.isArray(raw.missing) && !raw.missing.includes("full_post_text")) && typeof raw.text==="string" ? raw.text : "";
}

export function founderPassages(db:DB,query:string,ideaId:number) {
  const terms=studyTerms(query);
  const notes=[...listJournal(db).map(j=>({id:"journal:"+j.id,d:j.day,label:"Journal #"+j.id+" · "+j.day,body:j.body})),
    ...listIdeas(db).map(i=>({id:"idea:"+i.id,d:"",label:"Idea Bank #"+i.id,body:[i.text,i.know,i.readerProblem,i.nextAction].filter(Boolean).join("\n")}))];
  return notes.map(n=>({...n,...bestPassage(n.body,terms),selected:n.id==="idea:"+ideaId}))
    .filter(n=>n.text && (n.selected || n.score>0)).sort((a,b)=>Number(b.selected)-Number(a.selected)||b.score-a.score)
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
    ...(input.voice?{voice:limit(input.voice,120)}:{}),notion:input.notion.slice(0,3),founder};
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
  if(!fits() && founder.length)shorten(founder[0],400);
  return founder.length && fits()?{serialized:JSON.stringify(body),body}:null;
}
