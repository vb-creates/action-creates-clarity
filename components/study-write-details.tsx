import React from "react";
import type { Details } from "@/lib/study-v3-result";

function quotedSource(value: string | undefined) {
  if (!value || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  return <> · <a href={value} target="_blank" rel="noopener noreferrer">{value}</a></>;
}

export function StudyWriteDetails({value,labels,card=false}:{value:Details;card?:boolean;labels:Record<string,{label:string}>}) {
  const {insight,context}=value;
  return <details><summary>How this was written</summary>
    {card && value.source_summary && <p>{value.source_summary}</p>}
    {card && value.evidence_notes && <p>{value.evidence_notes}</p>}
    {insight && <section><h3>Insight</h3><p>{insight.insight}</p><p>{insight.why_it_matters}</p>
      {Array.isArray(insight.steps) && insight.steps.every(s=>typeof s==="string") && <ol>{insight.steps.map((step,i)=><li key={i}>{step}</li>)}</ol>}{typeof insight.payoff==="string" && insight.payoff && <p>{insight.payoff}</p>}
      <p>{insight.different}</p><p>{insight.by.join(", ")}</p></section>}
    {context.theme_source!=="unspecified" && <><h3>Context</h3><p>{context.theme_source==="none"?"No theme used":context.theme+" · "+context.theme_source}</p>
    <p>{[context.topic,context.topic_source].filter(Boolean).join(" · ")}</p></>}
    {context.notion_failed.map(id=><p key={id}>Notion page not readable by the writer: {labels[id]?.label || id}</p>)}
    <h3>References</h3>{value.refs.map(r=><p key={r.id}>{r.url?<a href={r.url} target="_blank" rel="noopener noreferrer">{r.label}</a>:r.label}{quotedSource(r.origin_url)} · {r.use}</p>)}
    <h3>Moves</h3>{value.moves.map((m,i)=><p key={i}>{m.n}. {m.job} · {m.device}<br/>{m.creator_line} → {m.draft_line}</p>)}
    <h3>Claims</h3>{value.claims.map((c,i)=><p key={i}>{c.text} · {c.type} · {c.by.join(", ")}</p>)}
    {value.dropped.length>0 && <><h3>Dropped</h3>{value.dropped.map((d,i)=><p key={i}>{d}</p>)}</>}
  </details>;
}
