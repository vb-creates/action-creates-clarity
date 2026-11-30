"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { retrySampleAction, retryStudyRequestAction, cancelWriteRequestAction } from "@/app/content/actions";
import { SAMPLE_POLL_MS, statusText } from "@/lib/sample-clock";

export function SampleLive({
  pending,
  startedAt,
  note,
  onReady,
  requestId,
  retry,
  loadHref = "?tab=write&load=1",
}: {
  pending: boolean;
  startedAt: string;
  note: string;
  requestId?: string;
  loadHref?: string;
  retry?: () => Promise<void>;
  onReady?: (sample: string, sources: string) => void;
}) {
  const router=useRouter();
  const [recovered,setRecovered] = useState(false);
  const [resendWarning,setResendWarning] = useState(false);
  const [failure, setFailure] = useState(note);
  const [ready, setReady] = useState(false);
  const [deliveryNote, setDeliveryNote] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [stillPending, setStillPending] = useState(pending);
  const [busy, start] = useTransition();
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const elapsed = startedAt ? Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000)) : 0;
  const slow = stillPending && !failure && !ready && elapsed >= 180;
  const study = loadHref.includes("outline=");
  const stopPolling = slow && !study;
  const line = statusText({ pending: stillPending, elapsed, note: failure, ready });

  useEffect(() => { setFailure(note); }, [note]);
  useEffect(() => { setStillPending(pending); setDeliveryNote(""); }, [pending, requestId]);

  useEffect(() => {
    if (!stillPending || failure || ready || stopPolling) return;
    let stopped = false;
    let checking = false;
    async function check() {
      if (checking) return;
      checking = true;
      try {
        const response = await fetch(`/api/write-sample/status?id=${encodeURIComponent(requestId || "")}`, { cache: "no-store" });
        const data = await response.json() as { v3?: boolean; phase?: string; note?: string; sample?: string; sources?: string };
        if (stopped) return;
        setDeliveryNote(data.phase === "slow" ? data.note || "" : "");
        if (data.phase === "ready") {
          setReady(true);
          if (data.v3) router.refresh();
          readyRef.current?.(data.sample || "", data.sources || "");

          return;
        }
        if (data.phase === "idle") {
          setStillPending(false);
          return;
        }
        if (data.phase === "failed") {
          setFailure(data.note || "Failed: Couldn't check for the sample.");
          setStillPending(false);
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
  }, [stillPending, failure, ready, stopPolling, requestId, router]);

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
      {deliveryNote && <p className="hint">{deliveryNote}</p>}
      {slow && !deliveryNote && <p className="hint">{study ? "Still checking for this request. Load sample checks the same result immediately." : "No matching draft arrived in three minutes. Use Load sample before retrying."}</p>}
      {failure || slow ? <button className="btn" type="button" onClick={() => start(() => recover())} disabled={busy}>Retry</button> : null}
      {resendWarning && <><p className="hint" role="alert">The previous request may still finish. Resending can incur another generation charge.</p>
        <button type="button" className="btn" disabled={busy} onClick={()=>start(()=>recover(true))}>Resend and allow another charge</button></>}
      {pending && !ready && requestId && <button type="button" className="btn" disabled={busy} onClick={()=>start(async()=>{
        await cancelWriteRequestAction(requestId); setStillPending(false); router.refresh();
      })}>Release pending request</button>}
      {(pending || requestId && failure) && !ready ? <a className="text-link" href={loadHref}>Load sample</a> : null}
    </div>
  );
}
