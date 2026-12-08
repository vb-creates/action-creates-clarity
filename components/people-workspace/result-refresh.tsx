"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function PeopleResultRefresh() {
  const router = useRouter();
  useEffect(() => {
    const control = new AbortController();
    let checking = false;
    async function refresh() {
      if (document.visibilityState !== "visible" || checking) return;
      checking = true;
      try {
        const response = await fetch("/api/people/results", {method:"POST",signal:control.signal});
        if (response.ok && !control.signal.aborted) router.refresh();
      } catch { /* Keep the current view until the next result check. */ }
      finally { checking = false; }
    }
    void refresh();
    const timer = setInterval(() => void refresh(), 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      control.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);
  return null;
}
