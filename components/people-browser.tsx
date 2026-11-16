"use client";

import { useRef, useState } from "react";
import { CadenceDeck } from "@/components/cadence-card";
import { EngageDeck } from "@/components/engage-card";
import type { CadenceCard } from "@/lib/dm-cadence";
import type { EngageCard } from "@/lib/networking";
import { stepIndex, type LeadPart, type LinkHost } from "@/lib/queues";

type ReplyItem = { card: EngageCard; leads: LeadPart[][] };
type Last<T> =
  | { kind: "next"; index: number; postIndex: number }
  | { kind: "tap"; eventId: string; undoEventId: string; index: number; postIndex: number; card: T; leads?: LeadPart[][]; undone: boolean };

function eventId(): string {
  const cryptoRef = globalThis.crypto;
  if (cryptoRef?.randomUUID) return cryptoRef.randomUUID();
  return `undo-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function ReplyBrowser({
  items: initial,
  initialIndex,
  initialPost,
  queue,
  host,
}: {
  items: ReplyItem[];
  initialIndex: number;
  initialPost: number;
  queue: string;
  host: LinkHost;
}) {
  const [items, setItems] = useState(initial);
  const [index, setIndex] = useState(Math.min(initialIndex, Math.max(initial.length - 1, 0)));
  const [postIndex, setPostIndex] = useState(initialPost);
  const [last, setLast] = useState<Last<EngageCard> | null>(null);
  const sent = useRef(new Set<string>());
  const card = items[index] || null;
  const next = items.length ? items[stepIndex(index, items.length, 1)] : null;

  function remember(nextIndex: number, nextPost: number) {
    const url = new URL(window.location.href);
    url.searchParams.set("queue", queue);
    url.searchParams.set("at", String(nextIndex));
    if (nextPost) url.searchParams.set("post", String(nextPost));
    else url.searchParams.delete("post");
    window.history.replaceState(null, "", url);
  }

  function move(direction: 1 | -1) {
    if (!items.length) return;
    if (direction === 1) setLast({ kind: "next", index, postIndex });
    const at = stepIndex(index, items.length, direction);
    setIndex(at);
    setPostIndex(0);
    remember(at, 0);
  }

  function act(id: string, _intent: string) {
    const current = items[index];
    if (!current) return;
    const at = index;
    const kept = items.filter((_, itemIndex) => itemIndex !== at);
    setLast({ kind: "tap", eventId: id, undoEventId: eventId(), index: at, postIndex, card: current.card, leads: current.leads, undone: false });
    setItems(kept);
    const nextAt = kept.length ? Math.min(at, kept.length - 1) : 0;
    setIndex(nextAt);
    setPostIndex(0);
    remember(nextAt, 0);
  }

  function undo() {
    if (!last) return;
    if (last.kind === "next") {
      setIndex(last.index);
      setPostIndex(last.postIndex);
      setLast(null);
      remember(last.index, last.postIndex);
      return;
    }
    if (last.undone || sent.current.has(last.eventId)) return;
    sent.current.add(last.eventId);
    const restored = items.slice();
    const at = Math.min(last.index, restored.length);
    restored.splice(at, 0, { card: last.card, leads: last.leads || [] });
    setItems(restored);
    setIndex(at);
    setPostIndex(last.postIndex);
    setLast({ ...last, undone: true });
    remember(at, last.postIndex);
    void fetch("/api/undo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ eventId: last.eventId, undoEventId: last.undoEventId, personId: last.card.id }),
      keepalive: true,
    });
  }

  const shared = {
    index,
    total: items.length,
    queue,
    host,
    canUndo: Boolean(last && !(last.kind === "tap" && last.undone)),
    onMove: move,
    onAct: act,
    onUndo: undo,
  };
  return (
    <>
      <EngageDeck {...shared} card={card?.card || null} postIndex={postIndex} lead={card?.leads[postIndex] || card?.leads[0] || []} onPost={(value) => { setPostIndex(value); remember(index, value); }} />
      {next && next.card.id !== card?.card.id ? (
        <div hidden>
          <EngageDeck {...shared} live={false} card={next.card} postIndex={0} lead={next.leads[0] || []} onPost={() => undefined} />
        </div>
      ) : null}
    </>
  );
}

export function CadenceBrowser({
  cards: initial,
  initialIndex,
  queue,
  host,
}: {
  cards: CadenceCard[];
  initialIndex: number;
  queue: string;
  host: LinkHost;
}) {
  const [cards, setCards] = useState(initial);
  const [index, setIndex] = useState(Math.min(initialIndex, Math.max(initial.length - 1, 0)));
  const [last, setLast] = useState<Last<CadenceCard> | null>(null);
  const sent = useRef(new Set<string>());
  const card = cards[index] || null;
  const next = cards.length ? cards[stepIndex(index, cards.length, 1)] : null;

  function remember(nextIndex: number) {
    const url = new URL(window.location.href);
    url.searchParams.set("queue", queue);
    url.searchParams.set("at", String(nextIndex));
    window.history.replaceState(null, "", url);
  }

  function move(direction: 1 | -1) {
    if (!cards.length) return;
    if (direction === 1) setLast({ kind: "next", index, postIndex: 0 });
    const at = stepIndex(index, cards.length, direction);
    setIndex(at);
    remember(at);
  }

  function act(id: string) {
    const current = cards[index];
    if (!current) return;
    const at = index;
    const kept = cards.filter((_, itemIndex) => itemIndex !== at);
    setLast({ kind: "tap", eventId: id, undoEventId: eventId(), index: at, postIndex: 0, card: current, undone: false });
    setCards(kept);
    const nextAt = kept.length ? Math.min(at, kept.length - 1) : 0;
    setIndex(nextAt);
    remember(nextAt);
  }

  function undo() {
    if (!last) return;
    if (last.kind === "next") {
      setIndex(last.index);
      setLast(null);
      remember(last.index);
      return;
    }
    if (last.undone || sent.current.has(last.eventId)) return;
    sent.current.add(last.eventId);
    const restored = cards.slice();
    const at = Math.min(last.index, restored.length);
    restored.splice(at, 0, last.card);
    setCards(restored);
    setIndex(at);
    setLast({ ...last, undone: true });
    remember(at);
    void fetch("/api/undo", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ eventId: last.eventId, undoEventId: last.undoEventId, personId: last.card.id }),
      keepalive: true,
    });
  }

  const shared = {
    index,
    total: cards.length,
    queue,
    host,
    canUndo: Boolean(last && !(last.kind === "tap" && last.undone)),
    onMove: move,
    onAct: act,
    onUndo: undo,
  };
  return (
    <>
      <CadenceDeck {...shared} card={card} />
      {next && next.id !== card?.id ? <div hidden><CadenceDeck {...shared} live={false} card={next} /></div> : null}
    </>
  );
}
