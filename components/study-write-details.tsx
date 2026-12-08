import React from "react";
import type { Details, V42Candidate } from "@/lib/study-v3-result";
import { knowledgeExclusionLabels, type KnowledgeSelection } from "@/lib/study-knowledge-selection";

function quotedSource(value: string | undefined) {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  return <> · <a href={value} target="_blank" rel="noopener noreferrer">{value}</a></>;
}

export function StudyWriteDetails({value,labels,selection,card=false,ideaType,patterns}:{value?:Details|null;card?:boolean;
  labels:Record<string,{label:string}>;selection?:KnowledgeSelection;ideaType?:string;patterns?:V42Candidate[]|null}) {
  const pattern=value?.editorial?.pattern;
  const review=value?.editorial?.review;
  const source=(id:string)=>labels[id]?.label || id;
  const chosen=value?.pattern_ref;
  const candidate=chosen && patterns?.find(row=>row.id===chosen.id);
  const shownIdea=chosen?.idea_type || ideaType;
  const retrieval=selection?.retrieval;
  return <details><summary>How this was written</summary>
    {(chosen || shownIdea || retrieval) && <section>
      <h3>Pattern</h3>
      {chosen && <p>{chosen.origin==="creator"
        ? `Creator · ${chosen.id} · ${chosen.structure_type} · ${chosen.why}${chosen.override_reason ? ` · override: ${chosen.override_reason}` : ""}`
        : `Your winner · post ${chosen.id.replace(/^post:/u,"")} · ${candidate?.reach_vs_usual ?? ""}× usual reach · ${chosen.structure_type} · ${chosen.why}`}</p>}
      {shownIdea && <p>Idea type · {shownIdea}</p>}
      {retrieval && <p>Retrieval: {retrieval.queries} queries · threshold {retrieval.threshold} · top scores {retrieval.top_scores.join(", ")}</p>}
      {chosen && <p>Quality checks: passed</p>}
    </section>}
    {selection && <section>
      <h3>Knowledge selection</h3>
      <p>{selection.topic}</p>
      <p>{selection.pillar && selection.pillar+" · "}{selection.theme_source==="founder_subject" ? "Subject you supplied" :
        selection.theme_source==="selected_idea" ? "Idea Bank selection" :
        selection.theme_source==="creator_idea" ? (selection.method ? "Search based on the selected creator example" : "Search terms from the creator’s idea") : "Derived from approved knowledge"}
        {selection.topic_source && " · "+source(selection.topic_source)}</p>
      <details><summary>{selection.sent.length} sent of {selection.sent.length+Object.values(selection.excluded).reduce((sum,ids)=>sum+ids.length,0)} considered</summary><ul>
        {selection.sent.map(id=><li key={id}>{source(id)}{selection.excerpted?.includes(id) && " · excerpt"}
          {selection.reasons?.[id] && " · "+[selection.reasons[id].via.replaceAll("_"," "),...selection.reasons[id].matched_terms].join(", ")}</li>)}
      </ul></details>
      {Object.entries(selection.excluded).map(([reason,ids])=><details key={reason}>
        <summary>{ids.length} excluded · {knowledgeExclusionLabels[reason as keyof typeof knowledgeExclusionLabels]}</summary>
        <ul>{ids.map(id=><li key={id}>{source(id)}</li>)}</ul>
      </details>)}
    </section>}
    {value && <StudyResultDetails value={value} labels={labels} card={card} />}
    {pattern && <section>
      <h3>Pattern analysis</h3>
      <dl>{([
        ["Opening",pattern.opening],["Sentence form",pattern.sentence_form],["Closing",pattern.closing],
        ["Repetition",pattern.repetition],["Paragraphs",pattern.paragraphs],["Visual basis",pattern.visual_basis],
        ["Why the draft departs from the pattern",pattern.override],
        ["Length range",pattern.length_range && `${pattern.length_range.min}–${pattern.length_range.max} ${pattern.length_range.unit}`],
      ]).filter(([,text])=>text).map(([label,text])=><React.Fragment key={label}><dt>{label}</dt><dd>{text}</dd></React.Fragment>)}</dl>
      <h4>Sequence</h4><ol>{pattern.sequence.map((step,index)=><li key={index}>{step}</li>)}</ol>
      <h4>Essential</h4><ul>{pattern.essential.map((step,index)=><li key={index}>{step}</li>)}</ul>
      {pattern.flexible.length>0 && <><h4>Flexible</h4><ul>{pattern.flexible.map((step,index)=><li key={index}>{step}</li>)}</ul></>}
      {!!pattern.applications?.length && <><h4>How the borrowed moves serve the argument</h4>
        <ol>{pattern.applications.map(app=><li key={app.n} value={app.n}>{app.reason}</li>)}</ol></>}
    </section>}
    {review && <details><summary>Writer’s self-review</summary><dl>
      {Object.entries(review).map(([key,item])=><React.Fragment key={key}><dt>{key.replaceAll("_"," ")}</dt>
        <dd>{typeof item==="string" ? item : item.outcome+" · "+item.reason}</dd></React.Fragment>)}
    </dl></details>}
  </details>;
}

function StudyResultDetails({value,labels,card}:{value:Details;card:boolean;labels:Record<string,{label:string}>}) {
  const {insight,context}=value;
  return <>
    {value.creator_idea && <section><h3>Creator idea</h3><dl>
      <dt>Idea</dt><dd>{value.creator_idea.idea}</dd>
      <dt>Why it works</dt><dd>{value.creator_idea.why_it_works}</dd>
      <dt>Technique</dt><dd>{value.creator_idea.technique}</dd>
      <dt>Original angle</dt><dd>{value.creator_idea.own_angle}</dd>
    </dl></section>}
    {!!value.source_fit?.length && <section><h3>Why these sources fit</h3><ul>
      {value.source_fit.map(item=><li key={item.id}>{labels[item.id]?.label || item.id} · {item.why}</li>)}
    </ul></section>}
    {card && value.source_summary && <p>{value.source_summary}</p>}
    {card && value.evidence_notes && <p>{value.evidence_notes}</p>}
    {insight && <section><h3>Insight</h3><p>{insight.insight}</p><p>{insight.why_it_matters}</p>
      {Array.isArray(insight.steps) && insight.steps.every(s=>typeof s==="string") && <ol>{insight.steps.map((step,i)=><li key={i}>{step}</li>)}</ol>}{typeof insight.payoff==="string" && insight.payoff && <p>{insight.payoff}</p>}
      <p>{insight.different}</p><p>{insight.by.join(", ")}</p></section>}
    {context.theme_source!=="unspecified" && <><h3>Context</h3>{context.theme && <p>{context.theme}</p>}
    <p>{[context.topic,context.topic_source].filter(Boolean).join(" · ")}</p></>}
    {context.notion_failed.map(id=><p key={id}>Notion page not readable by the writer: {labels[id]?.label || id}</p>)}
    <h3>References</h3>{value.refs.map(r=><p key={r.id}>{r.url?<a href={r.url} target="_blank" rel="noopener noreferrer">{r.label}</a>:r.label}{quotedSource(r.origin_url)} · {r.use}</p>)}
    <h3>Moves</h3>{value.moves.map((m,i)=><p key={i}>{m.n}. {m.job} · {m.device}<br/>{m.creator_line} → {m.draft_line}</p>)}
    <h3>Claims</h3>{value.claims.map((c,i)=><p key={i}>{c.text} · {c.type} · {c.by.join(", ")}</p>)}
    {value.dropped.length>0 && <><h3>Dropped</h3>{value.dropped.map((d,i)=><p key={i}>{d}</p>)}</>}
  </>;
}
