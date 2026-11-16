"use client";

import React from "react";
import { DraftLabel } from "@/components/draft-link";
import { EngageKeys } from "@/components/engage-keys";
import { TapButton, TapProvider } from "@/components/people-taps";
import type { CadenceCard } from "@/lib/dm-cadence";
import { goHref, httpsLink, istDay, type LinkHost } from "@/lib/queues";

const names: Record<string, string> = {
  dm_day1_due: "DM Day 1",
  day4_due: "Day 4 follow-up",
  sell_due: "Newsletter invite",
  in_conversation: "In conversation",
  dormant: "Dormant",
  invited: "Invited",
};

export function CadenceDeck({
  card,
  index,
  total,
  queue,
  host,
  canUndo,
  syncToken = 0,
  live = true,
  onMove,
  onAct,
  onUndo,
}: {
  card: CadenceCard | null;
  index: number;
  total: number;
  queue: string;
  host: LinkHost;
  canUndo: boolean;
  syncToken?: number;
  live?: boolean;
  onMove: (direction: 1 | -1) => void;
  onAct: (eventId: string, intent: string) => void;
  onUndo: () => void;
}) {
  const profile = card ? httpsLink(`https://x.com/${card.handle}`, host) : "";
  const canSend = queue === "dm_day1_due" || queue === "day4_due" || queue === "sell_due";
  const sendIntent = queue === "sell_due" ? "sent_invite" : "sent_dm";
  const sendLabel = queue === "sell_due" ? "I sent the invite" : "I sent the DM";
  const openLabel = card?.openDm.includes("/messages/compose") ? "Open DM" : "Open profile";
  return (
    <TapProvider personId={card?.id || 0} canUndo={canUndo} syncToken={syncToken} onMove={onMove} onAct={onAct} onUndo={onUndo}>
    <article className="chat-card" data-person={card?.handle || ""} data-index={index}>
      {card && live ? <EngageKeys doneId={`sent-${card.id}`} /> : null}
      <div className="chat-tools">
        <span className="pill">{total ? `${index + 1} / ${total}` : "0 / 0"}</span>
        <div className="actions">
          <TapButton intent="back" label="Back" />
          <TapButton intent="undo" label="Undo" />
          {card && canSend ? <TapButton id={`sent-${card.id}`} intent={sendIntent} label={sendLabel} primary fields={{ queue, draftText: card.draft?.text || "" }} /> : null}
          {card ? <TapButton intent="replied_dm" label="They replied to my DM" fields={{ queue, draftText: card.draft?.text || "" }} /> : null}
          <TapButton intent="skip" label="Skip" />
          <TapButton intent="next" label="Next" />
        </div>
      </div>
      {card ? (
        <>
          <p className="chat-lead">
            <span className="kicker">{names[queue] || "Cadence"}</span>
            {card.due ? <span> · {istDay(card.due)}</span> : null}
            {card.dueLabel ? <span> · {card.dueLabel}</span> : null}
          </p>
          <p className="chat-lead">
            {profile ? <a href={goHref(profile)} target="_blank" rel="noopener noreferrer">{card.name}</a> : card.name}
            <span> (@{card.handle})</span>
          </p>
          {canSend ? (
            <>
              {card.why ? <p>{card.why}</p> : null}
              {card.whatToSend ? <p>{card.whatToSend}</p> : <p className="hint">No DM context from Reply guy yet</p>}
              {card.history.length ? (
                <ul className="draft-list">
                  {card.history.map((item, itemIndex) => (
                    <li key={`${item.date}-${itemIndex}`}>
                      {item.when || item.date ? <span>{item.when || istDay(item.date)} · </span> : null}
                      <span>{item.who}</span>
                      {item.text ? <span> · {item.text}</span> : null}
                      {item.link && goHref(httpsLink(item.link, host)) ? <> · <a href={goHref(httpsLink(item.link, host))} target="_blank" rel="noopener noreferrer">Open</a></> : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : null}
          {card.reason && !canSend ? <p>{card.reason}</p> : null}
          {card.reasonUrl && !canSend ? <p><a className="open-post" href={goHref(card.reasonUrl)} target="_blank" rel="noopener noreferrer">Open</a></p> : null}
          {card.variations.length ? (
            <>
              {card.draftNote ? <p className="hint">{card.draftNote}</p> : null}
              <ul className="draft-list">
                {card.variations.map((item) => (
                  <li key={item.label + item.text}><DraftLabel href="" text={item.text} label={item.label} mode="copy" /></li>
                ))}
              </ul>
            </>
          ) : <p className="hint">No DM draft yet, waiting on Reply guy</p>}
          {card.openDm && goHref(card.openDm) ? <p><a className="btn" href={goHref(card.openDm)} target="_blank" rel="noopener noreferrer">{openLabel}</a></p> : null}
          <p className="hint">J or N next · B back · U undo · S skip{canSend ? " · D sent" : ""}</p>
        </>
      ) : <p className="empty">Nothing in this queue.</p>}
    </article>
    </TapProvider>
  );
}
