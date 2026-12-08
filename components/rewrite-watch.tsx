"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { ARTICLE_POLL_MS } from "@/lib/article-status";

export function RewriteWatch({ requestId, status }: { requestId: string; status: string }) {
  const router = useRouter();
  useEffect(() => {
    if (!requestId) return;
    let stop = false;
    async function look() {
      const response = await fetch(`/api/article/status?request=${encodeURIComponent(requestId)}`, { cache: "no-store" });
      if (!response.ok || stop) return;
      const data = await response.json() as { status?: string };
      if (data.status && data.status !== status) router.refresh();
    }
    void look();
    const poll = window.setInterval(() => { void look(); }, ARTICLE_POLL_MS);
    return () => { stop = true; window.clearInterval(poll); };
  }, [requestId, status, router]);
  return null;
}
