"use client";

import { useEffect, useRef, useState } from "react";
import { CadenceDeck } from "@/components/cadence-card";
import { EngageDeck } from "@/components/engage-card";
import type { CadenceCard } from "@/lib/dm-cadence";
import { advanceDeck, mergePeople } from "@/lib/feed-merge";
import type { EngageCard } from "@/lib/networking";
import { stepIndex, type LeadPart, type LinkHost } from "@/lib/queues";

export type ReplyItem = { card: EngageCard; leads: LeadPart[][] };
export type PeoplePatch = { token: number; items: ReplyItem[]; cards: CadenceCard[] };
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
  patch,
  onCount,
}: {
  items: ReplyItem[];
  initialIndex: number;
  initialPost: number;
  queue: string;
  host: LinkHost;
  patch?: PeoplePatch | null;
  onCount?: (count: number) => void;
}) {
  const [items, setItems] = useState(initial);
  const [index, setIndex] = useState(Math.min(initialIndex, Math.max(initial.length - 1, 0)));
  const [postIndex, setPostIndex] = useState(initialPost);
  const [last, setLast] = useState<Last<EngageCard> | null>(null);
  const sent = useRef(new Set<string>());
  const seen = useRef(0);
  const itemsRef = useRef(items);
  const indexRef = useRef(index);
  itemsRef.current = items;
  indexRef.current = index;
  useEffect(() => {
    if (!patch || patch.token === seen.current) return;
    seen.current = patch.token;
    const merged = mergePeople({ current: itemsRef.current, incoming: patch.items, index: indexRef.current, id: (item) => item.card.id });
    setItems(merged.items);
    setIndex(merged.index);
  }, [patch]);
  useEffect(() => { onCount?.(items.length); }, [items.length, onCount]);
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
    const nextDeck = advanceDeck(items, at);
    setLast({ kind: "tap", eventId: id, undoEventId: eventId(), index: at, postIndex, card: current.card, leads: current.leads, undone: false });
    setItems(nextDeck.items);
    setIndex(nextDeck.index);
    setPostIndex(0);
    remember(nextDeck.index, 0);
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
      <EngageDeck key={card?.card.id || "empty"} {...shared} syncToken={patch?.token || 0} card={card?.card || null} postIndex={postIndex} lead={card?.leads[postIndex] || card?.leads[0] || []} onPost={(value) => { setPostIndex(value); remember(index, value); }} />
      {next && next.card.id !== card?.card.id ? (
        <div hidden>
          <EngageDeck key={`next-${next.card.id}`} {...shared} live={false} card={next.card} postIndex={0} lead={next.leads[0] || []} onPost={() => undefined} />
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
  patch,
  onCount,
}: {
  cards: CadenceCard[];
  initialIndex: number;
  queue: string;
  host: LinkHost;
  patch?: PeoplePatch | null;
  onCount?: (count: number) => void;
}) {
  const [cards, setCards] = useState(initial);
  const [index, setIndex] = useState(Math.min(initialIndex, Math.max(initial.length - 1, 0)));
  const [last, setLast] = useState<Last<CadenceCard> | null>(null);
  const sent = useRef(new Set<string>());
  const seen = useRef(0);
  const cardsRef = useRef(cards);
  const indexRef = useRef(index);
  cardsRef.current = cards;
  indexRef.current = index;
  useEffect(() => {
    if (!patch || patch.token === seen.current) return;
    seen.current = patch.token;
    const merged = mergePeople({ current: cardsRef.current, incoming: patch.cards, index: indexRef.current, id: (item) => item.id });
    setCards(merged.items);
    setIndex(merged.index);
  }, [patch]);
  useEffect(() => { onCount?.(cards.length); }, [cards.length, onCount]);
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
    const nextDeck = advanceDeck(cards, at);
    setLast({ kind: "tap", eventId: id, undoEventId: eventId(), index: at, postIndex: 0, card: current, undone: false });
    setCards(nextDeck.items);
    setIndex(nextDeck.index);
    remember(nextDeck.index);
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
      <CadenceDeck key={card?.id || "empty"} {...shared} syncToken={patch?.token || 0} card={card} />
      {next && next.id !== card?.id ? <div hidden><CadenceDeck key={`next-${next.id}`} {...shared} live={false} card={next} /></div> : null}
    </>
  );
}
