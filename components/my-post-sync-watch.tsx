"use client";

import { useEffect, useTransition } from "react";
import { useRouter } from "next/navigation";

export function MyPostSyncWatch({ waiting }: { waiting:boolean }) {
  const router=useRouter();
  const [checking,startTransition]=useTransition();
  useEffect(()=>{
    if (!waiting) return;
    const timer=window.setInterval(()=>{
      if (document.visibilityState==="visible") router.refresh();
    },15000);
    return ()=>window.clearInterval(timer);
  },[router,waiting]);
  return <button className="btn" type="button" disabled={checking} onClick={()=>startTransition(()=>router.refresh())}>
    {checking ? "Checking…" : "Check results"}
  </button>;
}
