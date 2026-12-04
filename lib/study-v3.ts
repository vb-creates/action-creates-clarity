import type { KnowledgeSource, WriterControls } from "./write-controls";
import type { DB } from "./db";
import { istDate } from "./ist";
import { all, get } from "./sql";
import { bestPassage, studyTerms } from "./study-outline";
import { listIdeas, listJournal } from "./content";
import { STUDY_WRITE_BYTES } from "./study-write-transport";
import { hasCredentialMaterial } from "./credential-screen";

export type Founder = {id:string; d?:string; t:string; cut?:true};
export type NotionRef = {id:string; r:"g"|"f"|"x"};
export type V3Input = {mediaBasis?:string[];controls?:WriterControls;format:string; post_id:string; creator:string; theme:string; topic:string; voice:string; notion:NotionRef[]; founder:Founder[]};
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

export function founderPassages(db:DB,query:string,ideaId:number,source:KnowledgeSource="auto",journalId=0,today=istDate(),complete=false,budgetBytes?:number):{label:string;source:Founder}[] {
  const terms=studyTerms(query);
  const fullText=complete || budgetBytes!==undefined;
  const notes=[...listJournal(db).map(j=>({id:"journal:"+j.id,d:j.day,label:"Journal #"+j.id+" · "+j.day,body:j.body})),
    ...listIdeas(db).map(i=>({id:"idea:"+i.id,d:"",label:"Idea Bank #"+i.id,body:[i.text,i.know,i.readerProblem,i.nextAction,...(fullText ? [i.sourceNote,i.pattern] : [])].filter(Boolean).join("\n")}))];
  const recent=new Set(all(db,"SELECT sent FROM study_write_v3 ORDER BY rowid DESC LIMIT 4")
    .flatMap(row=>JSON.parse(String(row.sent)).founder || []));
  const words=[...terms];
  const phrases=words.slice(1).map((word,i)=>words[i]+" "+word);
  const ranked=notes.filter(n=>{
    if(hasCredentialMaterial(n.body)) return false;
    if(n.id==="idea:"+ideaId) return true;
    if(source==="journal") return n.id.startsWith("journal:") && (!journalId || n.id==="journal:"+journalId);
    if(source==="idea") return n.id.startsWith("idea:");
    return source==="auto" || source==="all";
  }).map(n=>{
    const p=bestPassage(n.body,terms);
    const tokens=studyTerms(p.text);
    const related=phrases.filter(phrase=>p.text.toLowerCase().includes(phrase)).length;
    return {...n,...p,tokens,score:p.score+Math.min(2,related),selected:n.id==="idea:"+ideaId,pinned:n.id==="journal:"+journalId};
  }).filter(n=>n.text && (n.selected || n.pinned || n.score>0 || complete))
    .sort((a,b)=>Number(b.selected)-Number(a.selected)||Number(b.pinned)-Number(a.pinned)||b.score-a.score||
      Number(b.d===today)-Number(a.d===today)||Number(recent.has(a.id))-Number(recent.has(b.id))||
      b.d.localeCompare(a.d)||Number(b.id.split(":")[1])-Number(a.id.split(":")[1]));
  // Full-brief ceiling: keep pinned notes whole, then relevant notes whose score
  // is at least a third of the best score, stopping at the byte ceiling. A note
  // is not split unless it is the only relevant note and it alone exceeds the ceiling.
  if (budgetBytes!==undefined) {
    const pins=ranked.filter(n=>n.selected||n.pinned);
    const rest=ranked.filter(n=>!n.selected&&!n.pinned&&n.score>0);
    const top=Math.max(0,...rest.map(n=>n.score));
    const floor=top/3;
    const ordered=[...pins,...rest.filter(n=>n.score>=floor).sort((a,b)=>b.score-a.score)];
    const chosen:typeof ranked=[];
    let used=0;
    for (const n of ordered) {
      if (!n.selected&&!n.pinned&&chosen.some(old=>{
        const common=[...n.tokens].filter(t=>old.tokens.has(t)).length;
        return common/Math.max(1,n.tokens.size+old.tokens.size-common)>=.8||n.text===old.text;
      })) continue;
      const size=Buffer.byteLength(JSON.stringify({label:n.label,source:{id:n.id,t:n.body}}));
      if (n.selected||n.pinned) {chosen.push(n);used+=size;continue;}
      if (used+size>budgetBytes) continue;
      chosen.push(n);used+=size;
    }
    if (!chosen.length&&rest[0]) {
      const n=rest[0];
      const t=limit(n.body,Math.max(0,budgetBytes-160));
      if (t) return [{label:n.label,source:{id:n.id,...(n.d?{d:n.d}:{}),t,...(t!==n.body.trim()?{cut:true}:{})}}];
    }
    return chosen.map(n=>({label:n.label,source:{id:n.id,...(n.d?{d:n.d}:{}),t:n.body}}));
  }
  if (complete) return ranked.map(n=>({label:n.label,source:{id:n.id,...(n.d ? {d:n.d} : {}),t:n.body}}));
  const chosen:typeof ranked=[];
  function add(n:typeof ranked[number] | undefined) {
    if (!n || chosen.length>=3 || chosen.includes(n)) return;
    if (!n.selected && !n.pinned && chosen.some(old=>{
      const common=[...n.tokens].filter(t=>old.tokens.has(t)).length;
      return common/Math.max(1,n.tokens.size+old.tokens.size-common)>=.8 || n.text===old.text;
    })) return;
    chosen.push(n);
  }
  ranked.filter(n=>n.selected || n.pinned).forEach(add);
  if (source==="auto" || source==="all") {
    add(ranked.find(n=>n.d===today));
    for (const n of ranked.filter(n=>n.d && n.d!==today)) {
      const count=chosen.length; add(n); if (chosen.length>count) break;
    }
  }
  for (const n of ranked) if (!n.d || !chosen.some(old=>old.d===n.d)) add(n);
  ranked.forEach(add);
  return chosen.map(n=>{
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
    ...(input.voice?{voice:limit(input.voice,120)}:{}),notion:input.notion.slice(0,3),...(input.controls?{controls:{...input.controls}}:{}),founder};
  const fits=()=>Buffer.byteLength(JSON.stringify(body))<=STUDY_WRITE_BYTES;
  if (body.controls) {
    const controls=body.controls;
    const pins=new Set([controls.idea,controls.journal].filter(Boolean));
    const pages=body.notion;
    const posts=controls.posts || [];
    if (controls.source==="posts" && posts.length) controls.posts=posts.slice(0,1);
    else delete controls.posts;
    const optional=founder.filter(f=>!pins.has(f.id));
    body.founder=founder.filter(f=>pins.has(f.id));
    body.notion=pages.filter(p=>p.id===controls.notion || controls.source==="notion" && !controls.notion && p===pages[0]);
    const {theme,voice,topic}=body;
    delete body.theme;delete body.voice;delete body.topic;
    if (!fits() || [...pins].some(id=>!body.founder.some(f=>f.id===id)) || controls.notion && !body.notion.some(p=>p.id===controls.notion)) return null;
    // Share remaining space between evidence sources before adding optional
    // hints. Every shortened source still carries its own ID and excerpt flag.
    for (const [i,f] of optional.entries()) {
      const remaining=STUDY_WRITE_BYTES-Buffer.byteLength(JSON.stringify(body));
      const allowance=Math.max(0,Math.floor(remaining/(optional.length-i))-Buffer.byteLength(JSON.stringify({...f,t:"",cut:true}))-2);
      let excerpt="",bytes=0;
      for (const c of f.t) {
        bytes+=Buffer.byteLength(JSON.stringify(c))-2;
        if (bytes>allowance) break;
        excerpt+=c;
      }
      excerpt=excerpt.trimEnd();
      if (!excerpt) continue;
      body.founder.push(excerpt===f.t?f:{...f,t:excerpt,cut:true});
      if (!fits()) body.founder.pop();
    }
    for (const page of pages.filter(p=>!body.notion.includes(p))) {body.notion.push(page);if (!fits()) body.notion.pop();}
    for (const post of posts) {
      if (controls.posts?.includes(post)) continue;
      const previous=controls.posts;
      controls.posts=[...(previous || []),post];
      if (!fits()) {if (previous) controls.posts=previous;else delete controls.posts;break;}
    }
    for (const [key,value] of [["topic",topic],["theme",theme],["voice",voice]] as const) {
      if (value) {body[key]=value;if (!fits()) delete body[key];}
    }
    if (controls.source==="journal" && !body.founder.some(f=>f.id.startsWith("journal:")) ||
        controls.source==="idea" && !body.founder.some(f=>f.id.startsWith("idea:"))) return null;
    return (body.founder.length || body.notion.length || controls.posts?.length || controls.subject) ? {serialized:JSON.stringify(body),body}:null;
  }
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
