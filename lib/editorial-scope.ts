import type { DB } from "./db";
import { get } from "./sql";
import type { StudyFormat } from "./study-formats";

export type Scope = "root" | "sequence" | "article" | "accompanying_text" | "inspected_media";
export type Editorial = {v:1;scope:Scope;evidence_rev:string;members?:string[]};
export type ScopeChoice = {scope:Scope;format:StudyFormat};
export type ScopeEvidence = {revision:string;basis:string[];choices:ScopeChoice[];members:{id:string;label:string}[];ambiguous:boolean};
export const scopeLabels:Record<Scope,string>={root:"Root post",sequence:"Thread sequence",article:"Full article",accompanying_text:"Accompanying text",inspected_media:"Inspected media"};
export function editorialEnabled(env:Partial<NodeJS.ProcessEnv>) {
  return env.STUDY_WRITE_V==="3" && env.STUDY_WRITE_CONTROLS==="1" && env.STUDY_WRITE_EDITORIAL==="1";
}
// Build scope choices from the incoming run alone. Merged display fields may
// come from an older delivery and cannot attest to what the writer cached.
export function scopeEvidence(row:Record<string,unknown>,revision:string,longpostRule:boolean):ScopeEvidence {
  const choices:ScopeChoice[]=[];
  const basis=(row.analysis as {basis?:string[]})?.basis || [];
  const text=typeof row.text==="string" ? row.text.trim() : "";
  const full=row.text_state==="full" && text && (longpostRule || row.longpost_rule===2 || Array.from(text).length<250);
  const root:ScopeChoice={scope:"root",format:row.format==="long_post" || Array.from(text).length>280 ? "long_post":"short_post"};
  const sequence=Array.isArray(row.thread_posts) && row.thread_complete===true ? row.thread_posts : [];
  const members=sequence.map((p:{link:string;text:string})=>({id:p.link.split("/").at(-1)!,label:p.text.slice(0,100)}));
  const reply=sequence.length===2 ? sequence[1].text : "";
  const promotional=/\b(subscribe|sign up|link in|join my|follow me|my newsletter)\b/i.test(reply) ||
    /(?:^|\n)(?:use|try|get|download|join) [^\n]{1,60}:?\s*https?:\/\//i.test(reply);
  const ambiguous=sequence.length===2 && (promotional || /https?:\/\//.test(sequence[1].text));
  if (members.length>=2) choices.push({scope:"sequence",format:"thread"});
  if (row.format==="article" && row.article_complete===true) choices.push({scope:"article",format:"article"});
  if (full && (row.format==="image_post" || row.format==="video")) {
    const format=row.format==="video" ? "video_script" : "image_post";
    if (basis.some(b=>["image","transcript","timed_video"].includes(b))) choices.push({scope:"inspected_media",format});
    choices.push({scope:"accompanying_text",format});
  }
  if (full) {if (promotional) choices.unshift(root); else choices.push(root);}
  return {revision,basis,choices,members,ambiguous};
}
export function readScope(db:DB,link:string):ScopeEvidence | undefined {
  const row=get(db,"SELECT raw FROM study_sources WHERE link=?",[link]);
  return row && JSON.parse(String(row.raw)).acc_scope;
}
export function selectScope(evidence:ScopeEvidence | undefined,requested?:Editorial) {
  if (!evidence?.choices.length || requested && (requested.v!==1 || requested.evidence_rev!==evidence.revision))
    throw Error("This example needs its matching Study delivery before editorial generation. Sync the existing feed.");
  const choice=requested ? evidence.choices.find(c=>c.scope===requested.scope) : evidence.choices[0];
  if (!choice) throw Error("The selected example scope is unavailable in this Study revision.");
  const members=requested?.members;
  if (members && (choice.scope!=="sequence" || members.length<2 || !members.every((id,i)=>typeof id==="string" && /^\d+$/.test(id) &&
      evidence.members.findIndex(m=>m.id===id)>(i ? evidence.members.findIndex(m=>m.id===members[i-1]) : -1))))
    throw Error("Choose at least two verified thread posts in their original order.");
  const marker:Editorial={v:1,scope:choice.scope,evidence_rev:evidence.revision,...(members?{members}:{})};
  return {marker,format:choice.format};
}