"use client";

import { usePathname } from "next/navigation";
import { PeopleFrame } from "@/components/people-workspace/frame";
import { Sidebar } from "@/components/sidebar";

export function Shell({
  children,
  unified,
  ai,
  name,
  handle,
  counts,
}: {
  children: React.ReactNode;
  unified: boolean;
  counts?: { queue:number; people:number; discover:number };
  ai: boolean;
  name: string;
  handle: string;
}) {
  const pathname = usePathname();
  if (pathname === "/welcome") return <div className="marketing">{children}</div>;
  if (unified) return <PeopleFrame handle={handle} counts={counts}>{children}</PeopleFrame>;
  return (
    <div className="shell">
      <Sidebar ai={ai} name={name} handle={handle} />
      <main className="main">
        <div className="wrap">
          {children}
        </div>
      </main>
    </div>
  );
}
