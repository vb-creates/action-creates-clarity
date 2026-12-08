import type { Editorial } from "./editorial-scope";
import { createHash } from "node:crypto";
import { studyFormats, type StudyFormat } from "./study-formats";
import type { DB } from "./db";
import { get, str } from "./sql";
import { IDEA_TYPES, type IdeaType } from "./idea-type";

export const knowledgeSources = ["auto","all","idea","journal","notion","posts","own"] as const;
export type KnowledgeSource = typeof knowledgeSources[number];
export type WritePreferences = {
  editorial?:Editorial; ideaId:number; source:KnowledgeSource; journalId:number; notionId:string; instructions:string; format?:StudyFormat; subject?:string;
  winnerPostId?:string;
  ideaType?: IdeaType;
};
export type WriterControls = {
  editorial?:Editorial; output?: "text_card"; version:1; source:KnowledgeSource; idea?:string; journal?:string; notion?:string;
  instructions?:string; source_format?:StudyFormat; basis?:"written_only"|"transcript"; subject?:{id:string;text:string}; posts?:string[]; previous?:{request_id:string;angle:string};
};

export function normalizePreferences(input:Partial<WritePreferences> = {}):WritePreferences {
  const source=input.source ?? "auto";
  if (!knowledgeSources.includes(source)) throw new Error("Choose a listed knowledge source.");
  const id=(v:number | undefined)=>{
    const n=Number(v ?? 0);
    if (!Number.isSafeInteger(n) || n<0) throw new Error("Invalid source selection.");
    return n;
  };
  if (input.format && !Object.hasOwn(studyFormats,input.format)) throw new Error("Unknown output format.");
  return {...(input.editorial ? {editorial:input.editorial}:{}),ideaId:source==="own" ? 0 : id(input.ideaId),source,journalId:source==="journal"?id(input.journalId):0,
    notionId:source==="notion"?(input.notionId || "").replace(/^notion:/,"").toLowerCase():"",
    instructions:input.instructions ?? "", ...(input.format ? {format:input.format}:{}),
    ...(input.winnerPostId && /^\d+$/u.test(input.winnerPostId) ? {winnerPostId:input.winnerPostId}:{}),
    ...(input.ideaType && (IDEA_TYPES as readonly string[]).includes(input.ideaType) ? {ideaType:input.ideaType}:{}),
    ...(source==="own" || source==="all" && input.subject?.trim() ? {subject:input.subject || ""}:{})};
}
export function preferenceKey(prefs:WritePreferences):string {
  return createHash("sha256").update(JSON.stringify(["write-v3",normalizePreferences(prefs)])).digest("hex");
}
export function loadPreferences(db:DB,id:number):WritePreferences {
  const row=get(db,"SELECT d.material_key,p.settings FROM study_drafts d LEFT JOIN study_write_preferences p ON p.draft_id=d.id WHERE d.id=?",[id]);
  if(row?.settings) return normalizePreferences(JSON.parse(str(row.settings)));
  return normalizePreferences({ideaId:Number(/^v3:Idea Bank #(\d+)$/.exec(str(row?.material_key))?.[1] || 0)});
}
