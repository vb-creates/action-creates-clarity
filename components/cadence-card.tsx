"use client";

import React from "react";
import { EngageKeys } from "@/components/engage-keys";
import { TapButton, TapProvider } from "@/components/people-taps";
import type { CadenceCard } from "@/lib/dm-cadence";
import { DmPanel } from "@/components/dm-panel";
import { goHref, httpsLink, istDay, type LinkHost } from "@/lib/queues";

const names: Record<string, string> = {
  dm_day1_due: "DM Day 1",
  day4_due: "Day 4 review",
  sell_due: "Later conversation",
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
  const brainQueue = queue === "dm_day1_due" || queue === "day4_due";
  const laterTalk = queue === "in_conversation" || queue === "sell_due";
  const sentFields = { queue, draftText: card?.draft?.text || "" };
  const markSent = Boolean(card && brainQueue);
  return (
    <TapProvider personId={card?.id || 0} canUndo={canUndo} syncToken={syncToken} onMove={onMove} onAct={onAct} onUndo={onUndo}>
    <article className="chat-card" data-person={card?.handle || ""} data-index={index}>
      {card && live ? <EngageKeys mode={markSent ? "dm" : "review"} fields={sentFields} /> : null}
      <div className="chat-tools">
        <span className="pill">{total ? `${index + 1} / ${total}` : "0 / 0"}</span>
        <div className="actions">
          <TapButton intent="back" label="Back" />
          <TapButton intent="undo" label="Undo" />
          {markSent ? <TapButton id={`sent-${card?.id || 0}`} intent="sent_dm" label="I sent the DM" primary fields={sentFields} /> : null}
          {card ? <TapButton intent="replied_dm" label="They replied to my DM" fields={sentFields} /> : null}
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
          {brainQueue ? <DmPanel card={card} host={host} queue={queue} /> : null}
          {laterTalk ? <p>A newsletter invite, when the conversation has earned it, is offered without a link: happy to send it if you want.</p> : null}
          {card.reason && !brainQueue ? <p>{card.reason}</p> : null}
          {card.reasonUrl && !brainQueue ? <p><a className="open-post" href={goHref(card.reasonUrl)} target="_blank" rel="noopener noreferrer">Open</a></p> : null}
          <p className="hint">J or N next · B back · U undo · S skip{markSent ? " · D sent" : ""}</p>
        </>
      ) : <p className="empty">Nothing in this queue.</p>}
    </article>
    </TapProvider>
  );
}
