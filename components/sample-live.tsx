"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { retrySampleAction, retryStudyRequestAction, cancelWriteRequestAction } from "@/app/content/actions";
import { SAMPLE_POLL_MS, SAMPLE_SLOW_SECONDS, statusText } from "@/lib/sample-clock";

export function SampleLive({
  pending,
  startedAt,
  note,
  onReady,
  requestId,
  retry,
  finalRejection = false,
  loadHref = "?tab=write&load=1",
}: {
  pending: boolean;
  startedAt: string;
  note: string;
  requestId?: string;
  finalRejection?: boolean;
  loadHref?: string;
  retry?: () => Promise<void>;
  onReady?: (sample: string, sources: string) => void;
}) {
  const router=useRouter();
  const [recovered,setRecovered] = useState(false);
  const [resendWarning,setResendWarning] = useState(false);
  const [failure, setFailure] = useState("");
  const [ready, setReady] = useState(false);
  const [deliveryNote, setDeliveryNote] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [stillPending, setStillPending] = useState(pending);
  const [busy, start] = useTransition();
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const elapsed = startedAt ? Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000)) : 0;
  const slow = stillPending && !failure && !ready && elapsed >= SAMPLE_SLOW_SECONDS;
  const study = loadHref.includes("outline=");
  const statusNote = failure || (!stillPending && !ready ? note : "");
  const line = statusText({ pending: stillPending, elapsed, note: statusNote, ready });
  const checkingNote = deliveryNote || (stillPending && !ready && !failure ? note : "");

  useEffect(() => {
    setStillPending(pending);
    setDeliveryNote("");
    if (pending) setFailure("");
  }, [pending, requestId]);

  useEffect(() => {
    if (!stillPending || failure || ready) return;
    let stopped = false;
    let checking = false;
    async function check() {
      if (checking) return;
      checking = true;
      try {
        const response = await fetch(`/api/write-sample/status?id=${encodeURIComponent(requestId || "")}`, { cache: "no-store" });
        if (!response.ok) throw new Error("Status unavailable");
        const data = await response.json() as { v3?: boolean; phase?: string; note?: string; sample?: string; sources?: string };
        if (stopped) return;
        setDeliveryNote(data.phase === "slow" ? data.note || "" : "");
        if (data.phase === "ready") {
          if (!data.sample?.trim()) {
            setDeliveryNote("The completed draft text is unavailable. ACC will keep checking.");
            return;
          }
          readyRef.current?.(data.sample, data.sources || "");
          setReady(true);
          if (data.v3) router.refresh();

          return;
        }
        if (data.phase === "idle") {
          setStillPending(false);
          return;
        }
        if (data.phase === "failed") {
          setFailure(data.note || "Failed: Couldn't check for the sample.");
          setStillPending(false);
          if (study) router.refresh();
        }
      } catch {
        if (stopped) return;
        setDeliveryNote("Couldn't check for the sample. Waiting to check again.");
      } finally {
        checking = false;
      }
    }
    void check();
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    const poll = window.setInterval(() => { void check(); }, SAMPLE_POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [stillPending, failure, ready, requestId, router, study]);

  async function recover(confirmed=false) {
    if (!requestId || !loadHref.includes("outline=")) {
      await (retry || retrySampleAction)();
      return;
    }
    const result=await retryStudyRequestAction(requestId,confirmed);
    setResendWarning(result==="uncertain");
    if (result==="ready") {
      setFailure(""); setStillPending(false); setReady(true); setRecovered(true);
    }
    if (result!=="uncertain") router.refresh();
  }

  if (!line) return null;
  return (
    <div className="sample-live">
      <p className="hint" aria-live="polite">{recovered ? "Existing result recovered" : line}</p>
      {checkingNote && <p className="hint">{checkingNote}</p>}
      {slow && !checkingNote && <p className="hint">ACC is still checking for this draft.</p>}
      {!finalRejection && (statusNote || (study && slow)) ? <button className="btn" type="button" onClick={() => start(() => recover())} disabled={busy}>Retry</button> : null}
      {resendWarning && <><p className="hint" role="alert">The previous request may still finish. Resending can incur another generation charge.</p>
        <button type="button" className="btn" disabled={busy} onClick={()=>start(()=>recover(true))}>Resend and allow another charge</button></>}
      {stillPending && !failure && !ready && requestId && <button type="button" className="btn" disabled={busy} onClick={()=>start(async()=>{
        await cancelWriteRequestAction(requestId); setStillPending(false); router.refresh();
      })}>Release pending request</button>}
      {!finalRejection && (stillPending || requestId && statusNote) && !ready ? <a className="text-link" href={loadHref}>Load sample</a> : null}
    </div>
  );
}
