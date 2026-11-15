"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { advanceTap, dropTap, requestTap, type TapRecord } from "@/lib/taps";

const STORAGE = "acc-pending-taps";

const TapContext = createContext<{
  disabled: boolean;
  go: (intent: string, fields?: Record<string, string>) => void;
} | null>(null);

export function TapProvider({
  personId,
  nextHref,
  backHref,
  children,
}: {
  personId: number;
  nextHref: string;
  backHref: string;
  children: ReactNode;
}) {
  const [disabled, setDisabled] = useState(false);

  function go(intent: string, fields: Record<string, string> = {}) {
    if (disabled) return;
    if (intent === "skip" || intent === "next") {
      setDisabled(true);
      window.location.assign(nextHref);
      return;
    }
    const result = requestTap(readQueue(), {
      personId,
      action: intent,
      nextHref,
      backHref,
      fields: { ...fields, personId: String(personId), intent },
    });
    if (!result.accepted) return;
    writeQueue(result.queue);
    setDisabled(true);
    void fetch("/api/tap", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(result.tap),
      keepalive: true,
    });
    window.location.assign(advanceTap(result.tap).href);
  }

  return <TapContext.Provider value={{ disabled, go }}>{children}</TapContext.Provider>;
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
  const disabled = tap?.disabled || false;
  const saving = disabled && intent !== "skip" && intent !== "next";
  return (
    <button
      id={id}
      type="button"
      className={primary ? "btn primary" : ghost ? "btn ghost" : "btn"}
      disabled={disabled}
      onClick={() => tap?.go(intent, fields)}
    >
      {saving ? "Saved" : label}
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
    const back = failed.backHref;
    setFailed(null);
    window.location.assign(back);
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
