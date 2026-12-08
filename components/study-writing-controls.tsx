"use client";

import React, { useState } from "react";
import { useFormStatus } from "react-dom";
import { configureStudyAction } from "@/app/content/actions";
import { scopeLabels, type ScopeEvidence, type Scope } from "@/lib/editorial-scope";
import type { WritePreferences } from "@/lib/write-controls";
import type { listIdeas } from "@/lib/content";

import { IDEA_TYPES } from "@/lib/idea-type";
import { formatIds, studyFormats, type StudyFormat } from "@/lib/study-formats";

const sourceNames = {
  own: "My own new idea", auto: "Automatic best match", idea: "My Idea Bank", journal: "My Journal",
  notion: "My Notion", posts: "My previous published posts", all: "Combine all my knowledge",
};

function SubmitSettings({again, blocked}:{again:boolean; blocked:boolean}) {
  const {pending, data} = useFormStatus();
  return <div className="tool-row">
    <button type="submit" name="intent" value="save" className="btn" disabled={pending}>Save settings</button>
    <button type="submit" name="intent" value={again ? "new" : "generate"} className="btn primary" disabled={pending || blocked}>
      {again ? "New sample" : "Generate draft"}
    </button>
    {pending && <span role="status">{data?.get("intent")==="save" ? "Saving settings…" : "Starting generation…"}</span>}
  </div>;
}

export function StudyWritingControls({outline, settings, evidence, original, ideas, journals, pages, previousRequest, pending, recovery, supported}:{
  evidence?:ScopeEvidence; original?:StudyFormat; outline:number; settings:WritePreferences; ideas:ReturnType<typeof listIdeas>;
  journals:{id:number;label:string}[]; pages:{id:string;title:string}[]; previousRequest:string;
  pending:boolean; recovery:boolean; supported:boolean;
}) {
  const [query,setQuery]=useState("");
  const [prefs,setPrefs]=useState(settings);
  const matching=ideas.filter(i=>i.id===prefs.ideaId || [i.text,i.source,i.sourceNote,i.readerProblem,i.know,i.nextAction,i.pattern].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  const idea=ideas.find(i=>i.id===prefs.ideaId);
  const keys=new Set([...Object.keys(settings),...Object.keys(prefs)] as (keyof WritePreferences)[]);
  const same=[...keys].every(key=>JSON.stringify(settings[key])===JSON.stringify(prefs[key]));
  return <form action={configureStudyAction} className="stack writing-controls" aria-label="Writing settings">
    <input type="hidden" name="outline" value={outline}/>
    <input type="hidden" name="previousRequest" value={previousRequest}/>
    {prefs.editorial && evidence && <>
      <p>{scopeLabels[prefs.editorial.scope]} · {studyFormats[prefs.format || original || "short_post"].label}</p>
      {evidence.ambiguous && <small>The self-reply may be promotional. Check the example scope if you want to include it.</small>}
      <details><summary>Example scope</summary>
        <input type="hidden" name="evidenceRevision" value={prefs.editorial.evidence_rev}/>
        <select aria-label="Example scope" name="scope" value={prefs.editorial.scope} onChange={e=>{
          const scope=e.target.value as Scope;
          setPrefs({...prefs,editorial:{v:1,scope,evidence_rev:evidence.revision},format:evidence.choices.find(c=>c.scope===scope)!.format});
        }}>{evidence.choices.map(c=><option key={c.scope} value={c.scope}>{scopeLabels[c.scope]}</option>)}</select>
        {prefs.editorial.scope==="sequence" && <fieldset><legend>Thread posts</legend>
          {evidence.members.map(m=><label key={m.id}><input type="checkbox" value={m.id}
            checked={!prefs.editorial?.members || prefs.editorial.members.includes(m.id)} onChange={e=>{
              const selected=evidence.members.filter(x=>x.id===m.id ? e.target.checked : !prefs.editorial?.members || prefs.editorial.members.includes(x.id)).map(x=>x.id);
              setPrefs({...prefs,editorial:{...prefs.editorial!,members:selected}});
            }}/>{m.label}</label>)}
          {prefs.editorial.members && <input type="hidden" name="members" value={prefs.editorial.members.join(",")}/>}
        </fieldset>}
      </details>
    </>}
    <label>Idea type<select name="ideaType" value={prefs.ideaType || "auto"} onChange={e=>setPrefs({...prefs,ideaType:e.target.value==="auto" ? undefined : e.target.value as NonNullable<WritePreferences["ideaType"]>})}>
      <option value="auto">Automatic</option>
      {IDEA_TYPES.map(type=><option key={type} value={type}>{type}</option>)}
    </select></label>
    <label>Output format<select name="format" value={prefs.format || original || ""} onChange={e=>setPrefs({...prefs,format:!prefs.editorial && e.target.value===original && settings.format!==original ? undefined : e.target.value as StudyFormat})}>
      {formatIds.map(id=><option key={id} value={id}>{studyFormats[id].label}</option>)}
    </select></label>
    {prefs.format && prefs.format!==original && <p className="hint">Cross-format adaptation from {original && studyFormats[original].label}. The example supplies the rhetorical moves.</p>}
    <label>Search ideas<input name="ideaSearch" type="search" value={query} placeholder="Search your Idea Bank" onChange={e=>setQuery(e.target.value)}/></label>
    <label>Idea<select name="ideaId" disabled={prefs.source==="own"} value={prefs.ideaId} onChange={e=>setPrefs({...prefs,ideaId:Number(e.target.value)})}>
      <option value="0">Automatic idea selection</option>
      {matching.map(i=><option key={i.id} value={i.id}>#{i.id} · {i.text}</option>)}
    </select></label>
    {idea && <section aria-label="Selected idea">
      <strong>Idea Bank #{idea.id}</strong><p className="post-copy">{idea.text}</p>
      {([["Source",idea.sourceNote],["Reader problem",idea.readerProblem],["What I know",idea.know],["Next action",idea.nextAction]]).map(([label,text])=>text && <p key={label}><strong>{label}</strong> · {text}</p>)}
    </section>}
    {prefs.winnerPostId ? <p className="hint">The original post anchors this variation. ACC searches all your approved knowledge for supporting material.</p> : <label>Knowledge source<select name="source" value={prefs.source} onChange={e=>setPrefs({...prefs,ideaId:e.target.value==="own" ? 0 : prefs.ideaId,subject:undefined,source:e.target.value as WritePreferences["source"],journalId:0,notionId:""})}>
      {Object.entries(sourceNames).map(([value,title])=><option key={value} value={value}>{title}</option>)}
    </select></label>}
    {(prefs.source==="own" || prefs.source==="all") && <label>{prefs.source==="own" ? "My new idea" : "Working subject (optional)"}<textarea rows={3} name="subject" value={prefs.subject || ""} onChange={e=>setPrefs({...prefs,subject:e.target.value})}/></label>}
    {prefs.source==="journal" && <label>Journal entry<select name="journalId" value={prefs.journalId} onChange={e=>setPrefs({...prefs,journalId:Number(e.target.value)})}>
      <option value="0">Best matching Journal entries</option>
      {journals.map(j=><option key={j.id} value={j.id}>{j.label}</option>)}
    </select></label>}
    {prefs.source==="notion" && <label>Notion page<select name="notionId" value={prefs.notionId} onChange={e=>setPrefs({...prefs,notionId:e.target.value})}>
      <option value="">Best matching approved pages</option>
      {pages.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}
    </select></label>}
    <label>Writer instructions<textarea rows={3} name="instructions" value={prefs.instructions} onChange={e=>setPrefs({...prefs,instructions:e.target.value})}/></label>
    {!supported && (prefs.source!=="auto" || prefs.instructions || prefs.format) && <p role="status">These settings need the Business Buddy controls update. You can save them now.</p>}
    <SubmitSettings again={Boolean(same && previousRequest)} blocked={Boolean(prefs.editorial?.members && prefs.editorial.members.length<2) || pending || (same && recovery)}/>
  </form>;
}
