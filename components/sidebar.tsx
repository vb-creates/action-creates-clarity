"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/", label: "Today" },
  { href: "/content", label: "Content" },
  { href: "/discover", label: "Discover" },
  { href: "/replies", label: "Replies" },
  { href: "/find", label: "Find" },
  { href: "/people", label: "People" },
  { href: "/ledger", label: "Ledger" },
  { href: "/settings", label: "Settings" },
];

export function Sidebar({ ai, name, handle }: { ai: boolean; name: string; handle: string }) {
  const pathname = usePathname();
  const isVb = !name.trim() || /^vb$/i.test(name.trim());
  const shown = isVb ? "Vaibhav" : name.trim();
  const at = handle || (isVb ? "VaibhavCreates" : "");
  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="mark" aria-hidden="true">A</span>
        <strong>ACC</strong>
      </div>
      <nav className="nav" aria-label="Primary">
        {links.map((link) => {
          const active = link.href === "/" ? pathname === "/" : pathname.startsWith(link.href);
          return (
            <Link key={link.href} href={link.href} className={active ? "active" : undefined} aria-current={active ? "page" : undefined}>
              {link.label}
            </Link>
          );
        })}
      </nav>
      <div className="side-foot">
        <span className="avatar sm" aria-hidden="true">{shown.slice(0, 1)}</span>
        <div>
          <strong>{shown}</strong>
          {at ? <span>@{at}</span> : null}
          <span className={ai ? "status" : "status off"}>{ai ? "AI drafts on" : "Manual mode"}</span>
        </div>
      </div>
    </aside>
  );
}
