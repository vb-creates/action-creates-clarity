"use client";

import { ContentSearch } from "@/components/people-workspace/content-search";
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
  if (unified && (pathname === "/people" || pathname.startsWith("/people/"))) return <PeopleFrame handle={handle} counts={counts || {queue:0,people:0,discover:0}}>{children}</PeopleFrame>;
  if (pathname === "/welcome") return <div className="marketing">{children}</div>;
  return (
    <div className={unified ? "shell unified-shell" : "shell"}>
      <Sidebar unified={unified} ai={ai} name={name} handle={handle} />
      <main className="main">
        <div className="wrap">
          {unified && pathname === "/content" && <ContentSearch />}
          {children}
        </div>
      </main>
    </div>
  );
}
