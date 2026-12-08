import type { DB } from "./db";
import { listKnowledge } from "./knowledge";
import { knowledgeIndex } from "./notion-tree";
import { CONTENT_MAP_PAGE_ID, SEED_PAGES, STRATEGY_PAGE_ID, VOICE_PAGE_ID, WRITING_PAGE_ID } from "./seed";
import { hasCredentialMaterial } from "./credential-screen";
import { founderVoiceComparison } from "./founder-voice";
import { packMasterStrategy, packPriority, writingMethodsText } from "./article-reading";
import { studyPassages } from "./study-master-retrieval";
import { studyTerms } from "./study-outline";

export const MASTER_GUIDANCE_IDS = new Set([STRATEGY_PAGE_ID, CONTENT_MAP_PAGE_ID, VOICE_PAGE_ID, WRITING_PAGE_ID]);

type Slot = {id:string; title:string; url:string; text:string; excerpt:boolean};
export type MasterStudyGuidance = {
  brand_strategy:Slot|null;content_strategy:Slot|null;founder_voice:Slot|null;writing_system:Slot|null;unavailable:string[];
};

export function loadMasterStudyGuidance(db:DB, format:string, query="", excerptBytes?:number):MasterStudyGuidance {
  const index=knowledgeIndex(db);
  const pages=listKnowledge(db);
  const formatTerms=studyTerms(format.replaceAll("_"," "));
  const unavailable:string[]=[];
  function read(id:string, role:string, pack:(body:string)=>string) {
    const page=pages.find(row=>row.notionId.toLowerCase()===id && row.syncedAt &&
      row.body.trim() && !SEED_PAGES.some(seed=>seed.notionId===id&&seed.body===row.body));
    if (!page || !index.eligible(id) || hasCredentialMaterial([page.body,page.title,page.url])) {
      unavailable.push(role);
      return null;
    }
    const text=pack(page.body);
    if (!text || hasCredentialMaterial(text)) { unavailable.push(role);return null; }
    return {id:"notion:"+id,title:page.title,url:page.url || "https://www.notion.so/"+id,text,excerpt:text!==page.body.trim()};
  }
  const matchFormat=(body:string, limit:number)=>{
    const wanted=new Set([...formatTerms,...(excerptBytes ? studyTerms(query) : [])]);
    const rows=studyPassages({id:"guidance",body}).map(row=>{
      const text=[row.section,row.text].filter(Boolean).join("\n");
      const words=studyTerms(text);
      return {text,score:[...wanted].filter(word=>words.has(word)).length};
    });
    const first=rows[0];
    const rest=rows.slice(1).sort((a,b)=>b.score-a.score);
    return packPriority([first?.text || "",...rest.map(row=>row.text)],limit).text;
  };
  function fit(text:string, body:string) {
    if (!excerptBytes || Buffer.byteLength(text)<=excerptBytes) return text;
    return matchFormat(body, excerptBytes);
  }
  return {
    brand_strategy:read(STRATEGY_PAGE_ID,"brand strategy",body=>fit(packMasterStrategy(body).text, body)),
    content_strategy:read(CONTENT_MAP_PAGE_ID,"content strategy",body=>fit(matchFormat(body,4_000), body)),
    founder_voice:read(VOICE_PAGE_ID,"founder voice",body=>fit(founderVoiceComparison(body,format,query) || matchFormat(body,3_000), body)),
    writing_system:read(WRITING_PAGE_ID,"writing system",body=>fit(writingMethodsText(body).text || matchFormat(body,3_000), body)),
    unavailable
  };
}
