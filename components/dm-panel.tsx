"use client";

import { useState } from "react";
import type { CadenceCard } from "@/lib/dm-cadence";
import { linkify } from "@/lib/linkify";
import { assetIdForDraft, subscribeUrl } from "@/lib/subscribe-link";
import { goHref, httpsLink, type LinkHost } from "@/lib/x-link";

export function DmPanel({ card, host }: { card: CadenceCard; host: LinkHost }) {
  const [optionId, setOptionId] = useState(card.fit?.options[0]?.id || "");
  const optionDrafts = optionId ? card.draftsByOption[optionId] || [] : [];
  const profileUrl = goHref(httpsLink(`https://x.com/${card.handle}`, host));
  const openDm = card.openDm ? goHref(card.openDm) : "";
  return (
    <div className="dm-x">
      <section>
        <p className="kicker">Who</p>
        {profileUrl ? <p><a href={profileUrl} target="_blank" rel="noopener noreferrer">{card.name} (@{card.handle})</a></p> : <p>{card.name} (@{card.handle})</p>}
        {card.profile ? (
          <>
            <p>{card.profile.bio || "Bio not in the feed."}</p>
            <p className="hint">
              {card.profile.followers == null ? "Followers unknown" : `${card.profile.followers} followers`}
              {card.profile.newsletter ? ` · newsletter: ${card.profile.newsletter}` : " · newsletter unknown"}
              {card.profile.links.length ? ` · ${card.profile.links.join(", ")}` : " · no links in the feed"}
            </p>
            {card.profile.pinned ? <p className="hint">Pinned: {card.profile.pinned}</p> : <p className="hint">No pinned post in the feed.</p>}
            {card.profile.recentPosts == null ? <p className="hint">Recent posts not in the feed.</p> : <p className="hint">{card.profile.recentPosts} recent posts stored.</p>}
          </>
        ) : <p className="hint">No profile from Reply guy yet.</p>}
      </section>
      <section>
        <p className="kicker">History</p>
        {card.history.length ? (
          <ol className="thread">
            {card.history.map((item, index) => {
              const href = item.link ? goHref(httpsLink(item.link, host)) : "";
              return (
                <li key={`${item.date}-${index}`}>
                  <p>{item.who}{item.when ? ` · ${item.when}` : ""}</p>
                  {item.text ? <p>{item.text}</p> : <p className="hint">No post text in the feed.</p>}
                  {href ? <p><a href={href} target="_blank" rel="noopener noreferrer">Open this post</a></p> : <p className="hint">No status URL for this line.</p>}
                </li>
              );
            })}
          </ol>
        ) : <p className="hint">No history in the feed.</p>}
      </section>
      <section>
        <p className="kicker">Why DM</p>
        {card.fit ? (
          <>
            <p>{card.fit.verdict ? `Verdict: ${card.fit.verdict}` : "No verdict in the fit note."}</p>
            <p>{card.fit.reasoning || "No reasoning in the fit note."}</p>
            {card.fit.leftOut ? <p className="hint">{card.fit.leftOut} options left out. Only positioning, content, media, and distribution are shown.</p> : null}
          </>
        ) : card.why ? null : <p className="hint">No fit note from Brand Strategist yet.</p>}
        {card.why ? <LinkedText text={card.why} /> : null}
        {card.whatToSend ? <p>{card.whatToSend}</p> : <p className="hint">No DM context from Reply guy yet</p>}
      </section>
      <section>
        <p className="kicker">Options</p>
        {card.fit?.options.length ? (
          <div className="actions">
            {card.fit.options.map((option) => (
              <button key={option.id} type="button" className={option.id === optionId ? "pill" : "btn"} onClick={() => setOptionId(option.id)}>
                {option.id}
              </button>
            ))}
          </div>
        ) : <p className="hint">No options from Brand Strategist yet.</p>}
        {optionId && card.fit ? <p className="hint">{card.fit.options.find((option) => option.id === optionId)?.weCanDo || "No detail for this option."}</p> : null}
        {optionId && !optionDrafts.length ? <p className="hint">No drafts for this option from Reply guy yet.</p> : null}
        {!optionDrafts.length && card.draftNote ? <p className="hint">{card.draftNote}</p> : null}
        {!optionDrafts.length && card.variations.length ? (
          <div>
            {card.variations.map((draft, index) => {
              const assetId = assetIdForDraft(card.handle, "day1", index + 1);
              const sell = subscribeUrl({ medium: "dm", playbook: "networking", assetId });
              return (
                <div key={`${draft.label}-${index}`}>
                  <button type="button" className="draft-label" onClick={() => copyThenOpen(`${draft.text}\n${sell}`, openDm)}>{draft.label}</button>
                  <p>{draft.text}</p>
                  <p className="hint">{sell}</p>
                </div>
              );
            })}
          </div>
        ) : null}
        {!optionDrafts.length && !card.variations.length && !optionId ? <p className="hint">No DM draft yet, waiting on Reply guy</p> : null}
        {optionDrafts.length ? (
          <div>
            {optionDrafts.map((draft) => {
              const assetId = assetIdForDraft(card.handle, optionId, draft.v);
              const sell = subscribeUrl({ medium: "dm", playbook: "networking", assetId });
              return (
                <div key={assetId} className={draft.missingSource ? "gap" : undefined}>
                  {draft.missingSource ? <p className="hint">This draft has no source post.</p> : null}
                  <button type="button" className="draft-label" onClick={() => copyThenOpen(`${draft.text}\n${sell}`, openDm)}>{draft.label}</button>
                  <p>{draft.text}</p>
                  {draft.sourcePostUrl ? <p><a href={goHref(httpsLink(draft.sourcePostUrl, host))} target="_blank" rel="noopener noreferrer">Source post</a></p> : null}
                  <p className="hint">{sell}</p>
                </div>
              );
            })}
          </div>
        ) : null}
        {openDm ? <p><a className="btn" href={openDm} target="_blank" rel="noopener noreferrer">{card.openDm.includes("/messages/compose") ? "Open DM" : "Open profile"}</a></p> : null}
      </section>
    </div>
  );
}

function LinkedText({ text }: { text: string }) {
  return <p>{linkify(text).map((part, index) => part.href ? <a key={index} href={part.href} target="_blank" rel="noopener noreferrer">{part.text}</a> : <span key={index}>{part.text}</span>)}</p>;
}

function copyThenOpen(text: string, href: string) {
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
    // The async clipboard call below is the second attempt.
  }
  area.remove();
  void navigator.clipboard?.writeText(text);
  if (href) window.open(href, "_blank", "noopener,noreferrer");
}
