"use client";

import { usePathname } from "next/navigation";
import { Sidebar } from "@/components/sidebar";

export function Shell({
  children,
  unified,
  ai,
  name,
  handle,
}: {
  children: React.ReactNode;
  unified: boolean;
  ai: boolean;
  name: string;
  handle: string;
}) {
  const pathname = usePathname();
  if (pathname === "/welcome") return <div className="marketing">{children}</div>;
  return (
    <div className={unified ? "shell unified-shell" : "shell"}>
      <Sidebar ai={ai} name={name} handle={handle} />
      <main className="main">
        <div className="wrap">{children}</div>
      </main>
    </div>
  );
}
