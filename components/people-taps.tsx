"use client";

import React, { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { advanceTap, dropTap, requestTap, tapButtonView, type TapRecord } from "@/lib/taps";

const STORAGE = "acc-pending-taps";

const TapContext = createContext<{
  pending: string;
  canUndo: boolean;
  go: (intent: string, fields?: Record<string, string>) => void;
} | null>(null);

export function useTap() {
  return useContext(TapContext);
}

export function TapProvider({
  personId,
  canUndo = false,
  syncToken = 0,
  onMove,
  onAct,
  onUndo,
  children,
}: {
  personId: number;
  canUndo?: boolean;
  syncToken?: number;
  onMove: (direction: 1 | -1) => void;
  onAct: (eventId: string, intent: string) => void;
  onUndo: () => void;
  children: ReactNode;
}) {
  const [pending, setPending] = useState("");
  useEffect(() => {
    setPending("");
  }, [personId, syncToken]);

  function go(intent: string, fields: Record<string, string> = {}) {
    if (intent === "next") {
      onMove(1);
      return;
    }
    if (intent === "back") {
      onMove(-1);
      return;
    }
    if (intent === "undo") {
      if (!canUndo) return;
      onUndo();
      return;
    }
    if (pending) return;
    const result = requestTap(readQueue(), {
      personId,
      action: intent,
      nextHref: "",
      backHref: "",
      fields: { ...fields, personId: String(personId), intent },
    });
    if (!result.accepted) return;
    writeQueue(result.queue);
    setPending(intent);
    void fetch("/api/tap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(result.tap),
      keepalive: true,
    });
    advanceTap(result.tap);
    onAct(result.tap.eventId, intent);
  }

  return <TapContext.Provider value={{ pending, canUndo, go }}>{children}</TapContext.Provider>;
}

export function TapButton({
  intent,
  label,
  id,
  primary = false,
  ghost = false,
  fields = {},
}: {
  intent: string;
  label: string;
  id?: string;
  primary?: boolean;
  ghost?: boolean;
  fields?: Record<string, string>;
}) {
  const tap = useContext(TapContext);
  const view = tapButtonView({ intent, label, pending: tap?.pending || "", canUndo: Boolean(tap?.canUndo) });
  return (
    <button
      id={id}
      type="button"
      className={primary ? "btn primary" : ghost ? "btn ghost" : "btn"}
      disabled={view.disabled}
      onClick={() => tap?.go(intent, fields)}
    >
      {view.text}
    </button>
  );
}

export function TapSync() {
  const [toast, setToast] = useState("");
  const [failed, setFailed] = useState<TapRecord | null>(null);

  useEffect(() => {
    const queue = readQueue();
    if (!queue.length) return;
    setToast("Saved");
    const timer = window.setTimeout(() => setToast(""), 1600);
    for (const tap of queue) void sendTap(tap, setFailed);
    return () => window.clearTimeout(timer);
  }, []);

  async function retry() {
    if (!failed) return;
    setToast("Saved");
    await sendTap(failed, setFailed);
  }

  function undo() {
    if (!failed) return;
    writeQueue(dropTap(readQueue(), failed.eventId));
    setFailed(null);
  }

  return (
    <>
      {toast ? <span className="toast" role="status">{toast}</span> : null}
      {failed ? (
        <span className="toast toast-error" role="alert">
          Couldn&apos;t save that.
          <button type="button" onClick={() => void retry()}>Retry</button>
          <button type="button" onClick={undo}>Undo</button>
        </span>
      ) : null}
    </>
  );
}

async function sendTap(tap: TapRecord, setFailed: (tap: TapRecord | null) => void) {
  try {
    const response = await fetch("/api/tap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(tap),
    });
    const body = await response.json() as { ok?: boolean };
    if (response.ok && body.ok) {
      writeQueue(dropTap(readQueue(), tap.eventId));
      setFailed(null);
      return;
    }
  } catch {
    // Keep the event until Retry succeeds.
  }
  setFailed(tap);
}

function readQueue(): TapRecord[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(STORAGE) || "[]") as TapRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeQueue(queue: TapRecord[]) {
  sessionStorage.setItem(STORAGE, JSON.stringify(queue));
}
