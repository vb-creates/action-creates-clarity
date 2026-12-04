"use client";

import React, { useState } from "react";
import type { CadenceCard } from "@/lib/dm-cadence";
import { NO_DM_LINE, day1Copy, day1Url, decideDm, reviewStop } from "@/lib/dm-brain";
import { useTap } from "@/components/people-taps";
import { goHref, type LinkHost } from "@/lib/x-link";

export function DmPanel({ card, host, queue }: { card: CadenceCard; host: LinkHost; queue: string }) {
  const brain = card.brain;
  const decision = decideDm(brain);
  const stop = reviewStop({
    queue,
    replied: card.dmReplied,
    valueHistory: brain?.record.value_history,
    declined: brain?.declined || false,
  });
  const showDm = decision.showDm && !stop;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(decision.text);
  const [armed, setArmed] = useState(false);
  const [rated, setRated] = useState("");
  const taps = useTap();
  const openDm = card.openDm ? goHref(card.openDm) : "";
  const tally = card.tally;
  return (
    <div className="dm-brain">
      <p className="kicker">Relationship</p>
      <p>{brain?.relationshipLabel || "Relationship level unknown"}{brain?.state ? ` · ${brain.state}` : ""}</p>
      {brain?.relationshipReason ? <p>{shown(brain.relationshipReason)}</p> : null}
      {queue === "day4_due" ? <p className="hint">Day 4 review. This date is a review, not a send.</p> : null}
      {card.reviewDay4 ? <p className="hint">Day 4 review {card.reviewDay4}</p> : null}
      {card.reviewDay7 ? <p className="hint">Day 7 review {card.reviewDay7}</p> : null}
      {card.reviewNext ? <p className="hint">Review {card.reviewNext}{card.reviewReason ? `: ${card.reviewReason}` : ""}</p> : null}
      <p className="kicker">ACC's read</p>
      {brain?.facts.length ? brain.facts.map((fact, index) => {
        const source = day1Url(fact.sourceUrl);
        return (
          <p key={`${fact.text}-${index}`} className="brain-fact">{shown(fact.text)}{source ? <> · <a href={linkFor(source)} target="_blank" rel="noopener noreferrer">{source}</a></> : fact.sourceUrl ? <span className="hint"> · source not linked</span> : <span className="hint"> · source missing</span>}</p>
        );
      }) : <p className="hint">No facts in the feed.</p>}
      {brain?.inferences.length ? brain.inferences.map((item, index) => (
        <p key={`${item.text}-${index}`} className="brain-inference">{shown(item.text)} · confidence {item.confidence == null ? "unknown" : item.confidence}</p>
      )) : <p className="hint">No inferences in the feed.</p>}
      {brain?.unknowns.length ? brain.unknowns.map((item, index) => <p key={`${item}-${index}`} className="brain-unknown">{shown(item)}</p>) : <p className="hint">No unknowns in the feed.</p>}
      <p className="kicker">Posture</p>
      <p>Expertise: {brain?.expertiseLevel || "unknown"}{brain?.expertiseEvidence ? ` · ${shown(brain.expertiseEvidence)}` : ""}{brain?.expertiseConfidence == null ? " · confidence unknown" : ` · confidence ${brain.expertiseConfidence}`}</p>
      <p>Posture: {brain?.posture || "unknown"}{brain?.postureNote ? ` · ${brain.postureNote}` : ""}</p>
      {brain?.postureReason ? <p>{shown(brain.postureReason)}</p> : null}
      <p className="kicker">Next move</p>
      <p>{brain?.bestMove || "unknown"}{brain?.confidence == null ? " · confidence unknown" : ` · confidence ${brain.confidence}`}</p>
      {brain?.needQuote ? <p>Need: {shown(brain.needQuote)}{day1Url(brain.needUrl) ? <> · <a href={linkFor(day1Url(brain.needUrl))} target="_blank" rel="noopener noreferrer">{day1Url(brain.needUrl)}</a></> : null}</p> : <p className="hint">No stated need in the feed.</p>}
      {brain?.needNote ? <p>{shown(brain.needNote)}</p> : null}
      <p className="kicker">Why</p>
      <p>{brain?.why ? shown(brain.why) : "No why in the feed."}</p>
      {brain?.rejectedMoves.length ? (
        <>
          <p className="kicker">Rejected moves</p>
          {brain.rejectedMoves.map((item) => <p key={item.move}>{item.move}: {item.reason ? shown(item.reason) : "reason missing"}</p>)}
        </>
      ) : null}
      {brain?.history.length ? (
        <>
          <p className="kicker">History</p>
          <ol className="thread">
            {brain.history.map((item, index) => {
              const href = day1Url(item.url) ? linkFor(day1Url(item.url)) : "";
              return (
                <li key={`${item.date}-${index}`}>
                  <p>{[item.date, item.type].filter(Boolean).join(" · ")}</p>
                  {item.note ? <p>{shown(item.note)}</p> : null}
                  {href ? <p><a href={href} target="_blank" rel="noopener noreferrer">{day1Url(item.url)}</a></p> : <p className="hint">No status URL for this line.</p>}
                </li>
              );
            })}
          </ol>
        </>
      ) : null}
      {stop ? <p className="brain-stop">{stop}</p> : null}
      {!stop && !decision.showDm ? (
        <div className="brain-stop">
          <p>{NO_DM_LINE}</p>
          {decision.reasons.map((reason) => <p key={reason}>{reason}</p>)}
        </div>
      ) : null}
      {showDm ? (
        <>
          <p className="kicker">Suggested DM</p>
          <textarea value={text} readOnly={!editing} onChange={(event) => setText(event.target.value)} rows={5} aria-label="Suggested DM" />
          {decision.alternatives.map((item, index) => (
            <p key={item}><button type="button" className="btn" onClick={() => { setText(item); setEditing(true); }}>Alternative {index + 1}</button> {item}</p>
          ))}
          {decision.artifact?.url ? <p>Artifact: <a href={decision.artifact.url} target="_blank" rel="noopener noreferrer">{decision.artifact.title || decision.artifact.url}</a></p> : null}
          <div className="actions">
            <button type="button" className="btn" onClick={() => sendManually(text, openDm, setArmed)}>Send manually</button>
            <button type="button" className="btn" onClick={() => setEditing(true)}>Edit</button>
            <button type="button" className="btn" onClick={() => taps?.go("no_dm", { queue, draftText: text })}>Don't DM</button>
            <button type="button" className="btn" onClick={() => taps?.go("remind_later", { queue, until: card.reviewNext, draftText: text })}>Remind me later</button>
          </div>
          {armed ? <p><button type="button" className="btn" onClick={() => taps?.go("sent_dm", { queue, draftText: text })}>I sent this</button></p> : null}
          <p className="kicker">Would I have sent this myself?</p>
          <div className="actions">
            <button type="button" className="btn" onClick={() => rate(card, queue, text, "yes", setRated)}>Yes</button>
            <button type="button" className="btn" onClick={() => rate(card, queue, text, "yes_after_edit", setRated)}>Yes after edit</button>
            <button type="button" className="btn" onClick={() => rate(card, queue, text, "no", setRated)}>No</button>
          </div>
          {rated ? <p className="hint">Saved: {rated}</p> : null}
        </>
      ) : (
        <>
          <div className="actions">
            <button type="button" className="btn" onClick={() => taps?.go("no_dm", { queue })}>Don't DM</button>
            <button type="button" className="btn" onClick={() => taps?.go("remind_later", { queue, until: card.reviewNext })}>Remind me later</button>
          </div>
          <p className="kicker">Would I have sent this myself?</p>
          <div className="actions">
            <button type="button" className="btn" onClick={() => rate(card, queue, "", "yes", setRated)}>Yes</button>
            <button type="button" className="btn" onClick={() => rate(card, queue, "", "yes_after_edit", setRated)}>Yes after edit</button>
            <button type="button" className="btn" onClick={() => rate(card, queue, "", "no", setRated)}>No</button>
          </div>
          {rated ? <p className="hint">Saved: {rated}</p> : null}
        </>
      )}
      <p className="hint">Tally: yes {tally.yes} · yes after edit {tally.yes_after_edit} · no {tally.no}</p>
      <p className="kicker">Evidence ACC used</p>
      {brain?.evidenceUrls.length ? brain.evidenceUrls.map((url) => {
        const clean = day1Url(url);
        return clean ? <p key={url}><a href={linkFor(clean)} target="_blank" rel="noopener noreferrer">{clean}</a></p> : <p key={url} className="hint">One evidence link is not shown.</p>;
      }) : <p className="hint">No evidence URLs in the feed.</p>}
    </div>
  );
}

function shown(value: string): string {
  return day1Copy(value).text;
}

function linkFor(url: string): string {
  const href = goHref(url);
  if (href) return href;
  return url.startsWith("https://") ? url : "";
}

function sendManually(text: string, href: string, arm: (value: boolean) => void) {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.left = "-9999px";
  document.body.appendChild(area);
  area.select();
  try {
    document.execCommand("copy");
  } catch {
    // The clipboard write below is the second attempt.
  }
  area.remove();
  void navigator.clipboard?.writeText(text);
  if (href) window.open(href, "_blank", "noopener,noreferrer");
  arm(true);
}

function rate(card: CadenceCard, queue: string, text: string, rating: string, setRated: (value: string) => void) {
  const eventId = crypto.randomUUID();
  void fetch("/api/tap", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      eventId,
      personId: card.id,
      action: "rate_dm",
      fields: { intent: "rate_dm", personId: String(card.id), queue, rating, draftText: text, eventId },
    }),
    keepalive: true,
  });
  setRated(rating);
}
