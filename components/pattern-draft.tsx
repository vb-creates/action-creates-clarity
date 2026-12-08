"use client";

import { useEffect, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { markSentAction, newSampleAction, reviewWritingAction } from "@/app/content/actions";
import { linesForStep, type NoteLine } from "@/lib/pattern-flow";
import { postIntent } from "@/lib/post-link";
import { useWriteBuffer } from "./write-buffer";
import { blankCard, parseCardDraft, cardCopy } from "@/lib/text-card";
import { TextCardEditor } from "./text-card-editor";
import { SampleLive } from "@/components/sample-live";
import { editorVersion } from "@/lib/write-editor";
import { REVIEW_REASON_MAX, reviewReasonLength } from "@/lib/writing-feedback";

function joinSteps(parts: string[]): string {
  return parts.map((part) => part.trim()).filter(Boolean).join("\n\n");
}

export function UsePatternButton() {
  const { pending } = useFormStatus();
  return <button className="text-link" type="submit" disabled={pending} aria-live="polite">
    {pending ? "Opening your draft…" : "Use this pattern"}
  </button>;
}

export function PatternDraft({
  steps,
  lines,
  initial,
  prefill = false,
  sampleId="",savedOrigin="",decision="",revision,
  defaultGeneralFeedback=false,
  fullFeedback=false,
  textCard = false,
  managedGeneration = false,
  scope = "main",
  newInsight,
  generate = newSampleAction,
  send = markSentAction,
  requestId,
  loadHref,
  sample = "",
  previousSampleLabel = "",
  finalRejection = false,
  sources = "",
  example = false,
  pendingSample = false,
  startedAt = "",
  note = "",
  avatar,
  sentText = "",
  waiting = false,
  confirmedUrl = "",
}: {
  steps: string[];
  lines: NoteLine[];
  initial: string;
  prefill?: boolean;
  textCard?:boolean;
  sampleId?:string; savedOrigin?:string; decision?:string; revision?:number;
  defaultGeneralFeedback?:boolean;
  fullFeedback?:boolean;
  managedGeneration?:boolean;
  scope?: string;
  newInsight?: () => Promise<void>;
  generate?: () => Promise<void>;
  send?: (body: string, origin?:string, revision?:number) => Promise<void>;
  loadHref?: string;
  requestId?: string;
  sample?: string;
  previousSampleLabel?: string;
  finalRejection?: boolean;
  sources?: string;
  example?: boolean;
  pendingSample?: boolean;
  startedAt?: string;
  note?: string;
  avatar?: string;
  sentText?: string;
  waiting?: boolean;
  confirmedUrl?: string;
}) {
  const [parts, setParts] = useState<string[]>(() => steps.map(() => ""));
  const { editorRef, text, edited, edit:updateBuffer, origin:bufferOrigin, warning, recovery } = useWriteBuffer(scope, initial);
  const [base, setBase] = useState<string | null>(null);
  const [liveSample, setLiveSample] = useState(sample);
  const [liveId,setLiveId]=useState(sampleId);
  const [reason,setReason]=useState("");
  const [preferred,setPreferred]=useState("");
  const [general,setGeneral]=useState(defaultGeneralFeedback);
  const [review,setReview]=useState(decision);
  useEffect(()=>{setLiveId(sampleId);setReview(decision);setReason("");setPreferred("");setGeneral(defaultGeneralFeedback);},[sampleId,decision,defaultGeneralFeedback]);
  const reasonLength=reviewReasonLength(reason);
  const reasonTooLong=reasonLength>REVIEW_REASON_MAX;
  const [liveSources, setLiveSources] = useState(sources);
  const {text: shown, requestId: origin} = editorVersion(
    {text, requestId:savedOrigin},
    edited ? {text, requestId:bufferOrigin} : null,
    prefill ? {text:liveSample, requestId:liveId} : null,
  );
  const edit=(value:string)=>updateBuffer(value,origin);
  useEffect(() => { setLiveSample(sample); setLiveSources(sources); }, [sample, sources]);
  const [sentNow, setSentNow] = useState("");
  const [pending, start] = useTransition();

  const card = textCard ? parseCardDraft(shown) || blankCard : null;
  const postText = card ? card.caption : shown;
  function displayCopy(value:string) {
    const parsed=textCard && parseCardDraft(value);
    return parsed ? cardCopy(parsed) : value;
  }
  const same = postText.trim() === sentText.trim() && sentText.trim() !== "";
  const justSent = sentNow !== "" && postText.trim() === sentNow;
  const showingSample = Boolean(liveSample.trim()) && shown.trim() === liveSample.trim();
  const priorSample = liveId === sampleId ? previousSampleLabel : "";

  function setPart(index: number, value: string) {
    const next = parts.slice();
    next[index] = value;
    setParts(next);
    const original = base ?? shown;
    setBase(original);
    edit(joinSteps([original, ...next]));
  }

  function decide(value:"approved"|"rejected") {
    if (value==="rejected" && reasonTooLong) return;
    start(async()=>{
      await reviewWritingAction(scope,liveId,value,reason,preferred,general);
      setReview(value);
    });
  }
  function post() {
    const body = postText.trim();
    if (!body) return;
    window.open(postIntent(body), "_blank", "noopener,noreferrer");
    setSentNow(body);
    start(() => { void send(body,origin,shown===initial ? revision : undefined); });
  }

  return (
    <div className="x-compose">
      <input type="hidden" name="writingOrigin" value={origin} />
      <div className="identity">
        {avatar ? <img className="avatar" src={avatar} alt="" /> : <span className="avatar">V</span>}
        <div>
          <strong>Vaibhav</strong>
          <p className="hint">@VaibhavCreates</p>
        </div>
      </div>
      {showingSample ? <p className="tag">{priorSample || "Sample, edit before posting"}</p> : null}
      {example && showingSample ? <p className="tag">Example data</p> : null}
      {card ? <TextCardEditor card={card} captionRef={editorRef} edit={next=>edit(JSON.stringify(next))}/> : <textarea ref={editorRef} id="write-editor" name="draft" aria-label="My draft in my words" rows={8} value={shown} onChange={(event) => { setBase(null); setParts(steps.map(() => "")); edit(event.target.value); }} />}
      {showingSample && liveSources ? <p className="hint">{liveSources}</p> : null}
      {recovery && <details><summary>Recover earlier unsaved text</summary><p className="post-copy">{displayCopy(recovery)}</p></details>}
      {warning ? <p role="alert">{warning}</p> : null}
      {liveSample ? <details open={!showingSample}><summary>{priorSample || "Review sample"}</summary><p className="post-copy">{displayCopy(liveSample)}</p>
        <p className="hint">{liveSources}</p>
        {liveId && !example && <div className="tool-row">
          <button type="button" className="btn" aria-pressed={review==="approved"} disabled={pending} onClick={()=>decide("approved")}>Approve</button>
          <button type="button" className="btn" aria-pressed={review==="rejected"} disabled={pending || reasonTooLong} onClick={()=>decide("rejected")}>Reject</button>
          <details><summary>Add optional feedback</summary>
            <label>Reason<textarea rows={2} value={reason} aria-invalid={reasonTooLong} onChange={e=>setReason(e.target.value)} /></label>
            <small aria-live="polite">{reasonLength}/{REVIEW_REASON_MAX}{reasonTooLong ? " · Shorten the reason before saving." : ""}</small>
            {!fullFeedback && !reasonTooLong && reasonLength>320 && <small>The full reason is saved. The writing brief includes an excerpt.</small>}
            <label>Preferred draft<textarea rows={3} value={preferred} onChange={e=>setPreferred(e.target.value)} /></label>
            <label><input type="checkbox" checked={general} onChange={e=>setGeneral(e.target.checked)} /> Reuse writing advice across topics</label>
          </details>
          {review && <small role="status">{review==="approved" ? "Sample approved" : "Sample rejected"}</small>}
        </div>}
        <button type="button" className="btn" onClick={() => { updateBuffer(liveSample,liveId); setBase(null); setParts(steps.map(() => "")); }}>Replace editor text</button>
        {!card && <button type="button" className="btn" onClick={() => { updateBuffer(joinSteps([shown, liveSample]),shown && origin!==liveId ? "" : liveId); setBase(null); setParts(steps.map(() => "")); }}>Append sample to draft</button>}
      </details> : null}
      <SampleLive loadHref={loadHref} key={requestId || startedAt} retry={newInsight || generate} requestId={requestId} pending={pendingSample} startedAt={startedAt} note={note} finalRejection={finalRejection} onReady={(next, from) => { setLiveSample(next); setLiveSources(from); setLiveId(requestId || ""); setReview(""); setReason(""); setPreferred(""); setGeneral(defaultGeneralFeedback); }} />
      {!managedGeneration && newInsight && !pendingSample && <button className="btn" type="button" disabled={pending} onClick={() => start(newInsight)}>New sample</button>}
      <p className="hint compose-count">{postText.length} characters · no quota</p>
      <button className="btn primary" type="button" onClick={post} disabled={!postText.trim() || pending}>Post on X</button>
      {!managedGeneration && (!scope.startsWith("study:") || (!liveSample && !pendingSample && !note)) &&
        <button className="btn" type="button" onClick={() => start(async () => { await generate(); })} disabled={pending}>{scope.startsWith("study:") ? "Generate draft" : "New sample"}</button>}
      {!confirmedUrl && (justSent || (waiting && same)) ? <p className="hint">sent to X, waiting for sync</p> : null}
      {confirmedUrl && (same || justSent) ? <a href={confirmedUrl} target="_blank" rel="noopener noreferrer">{confirmedUrl}</a> : null}
      <p className="hint">ACC does not post. This opens X with your words so you can post them.</p>
      {!card && steps.length ? (
        <details className="step-optional">
          <summary>Write by steps</summary>
          {steps.map((step, index) => {
            const matches = linesForStep(step, lines);
            const journal = matches.filter((line) => line.source === "journal");
            const notion = matches.filter((line) => line.source === "notion");
            const citations = new Map(notion.flatMap(line => line.url ? [[line.url, line.title] as const] : []));
            return (
              <label key={step} className="field">
                <span className="hint">{step}</span>
                {journal.length ? <p className="hint">From your Journal</p> : null}
                {matches.length ? (
                  <select aria-label={step} value="" onChange={(event) => { if (event.target.value) setPart(index, event.target.value); }}>
                    <option value="">Choose a line</option>
                    {matches.filter(line=>line.source === "idea").map(line=><option key={line.title} value={line.text}>{line.title}: {line.text}</option>)}
                    {journal.map((line) => <option key={`j-${line.text}`} value={line.text}>From your Journal</option>)}
                    {notion.map((line) => <option key={`n-${line.title}-${line.text}`} value={line.text}>From Notion: {line.title}</option>)}
                  </select>
                ) : null}
                {Array.from(citations, ([url, title]) => <a key={url} href={url} target="_blank" rel="noopener noreferrer">From Notion: {title}</a>)}
                <textarea rows={2} aria-label={step} value={parts[index]} onChange={(event) => setPart(index, event.target.value)} />
              </label>
            );
          })}
        </details>
      ) : null}
    </div>
  );
}
