"use client";

import { usePathname } from "next/navigation";
import { Sidebar } from "@/components/sidebar";

export function Shell({
  children,
  ai,
  name,
  handle,
}: {
  children: React.ReactNode;
  ai: boolean;
  name: string;
  handle: string;
}) {
  const pathname = usePathname();
  if (pathname === "/welcome") return <div className="marketing">{children}</div>;
  return (
    <div className="shell">
      <Sidebar ai={ai} name={name} handle={handle} />
      <main className="main">
        <div className="wrap">{children}</div>
      </main>
    </div>
  );
}
