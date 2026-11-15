import React from "react";
import { DraftLabel } from "@/components/draft-link";
import { EngageKeys } from "@/components/engage-keys";
import { TapButton, TapProvider } from "@/components/people-taps";
import type { CadenceCard } from "@/lib/dm-cadence";
import { goHref, httpsLink, istDay, type LinkHost } from "@/lib/queues";

const names: Record<string, string> = {
  dm_day1_due: "DM Day 1",
  day4_due: "Day 4 follow-up",
  in_conversation: "In conversation",
  dormant: "Dormant",
};

export function CadenceDeck({
  card,
  index,
  total,
  queue,
  host,
}: {
  card: CadenceCard | null;
  index: number;
  total: number;
  queue: string;
  host: LinkHost;
}) {
  const next = total ? (index + 1) % total : 0;
  const nextHref = `/people?queue=${queue}&at=${next}`;
  const profile = card ? httpsLink(`https://x.com/${card.handle}`, host) : "";
  const canSend = queue === "dm_day1_due" || queue === "day4_due";
  const backHref = `/people?queue=${queue}&at=${index}`;
  return (
    <TapProvider personId={card?.id || 0} nextHref={nextHref} backHref={backHref}>
    <article className="chat-card">
      {card ? <EngageKeys nextHref={nextHref} doneId={`sent-${card.id}`} /> : null}
      <div className="chat-tools">
        <span className="pill">{total ? `${index + 1} / ${total}` : "0 / 0"}</span>
        <div className="actions">
          {card && canSend ? <TapButton id={`sent-${card.id}`} intent="sent_dm" label="I sent the DM" primary fields={{ queue, draftText: card.draft?.text || "" }} /> : null}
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
          {card.reason ? <p>{card.reason}</p> : null}
          {card.reasonUrl ? <p><a className="open-post" href={goHref(card.reasonUrl)} target="_blank" rel="noopener noreferrer">Open</a></p> : null}
          {card.draft ? (
            <ul className="draft-list">
              <li><DraftLabel href="" text={card.draft.text} label={card.draft.label} mode="copy" /></li>
            </ul>
          ) : <p className="hint">No DM draft yet, waiting on Reply guy</p>}
          {card.openDm ? <p><a href={goHref(card.openDm)} target="_blank" rel="noopener noreferrer">{card.openDm.includes("/messages/compose") ? "Open DM" : "Open profile"}</a></p> : null}
          <p className="hint">J or N next · S skip{canSend ? " · D sent" : ""}</p>
        </>
      ) : <p className="empty">Nothing in this queue.</p>}
    </article>
    </TapProvider>
  );
}
