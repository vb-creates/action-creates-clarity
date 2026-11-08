"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/", label: "Today" },
  { href: "/posts", label: "Posts" },
  { href: "/discover", label: "Discover" },
  { href: "/replies", label: "Replies" },
  { href: "/people", label: "People" },
  { href: "/setup", label: "Setup" },
  { href: "/settings", label: "Settings" },
];

export function Sidebar({ ai, x }: { ai: boolean; x: boolean }) {
  const pathname = usePathname();
  return (
    <aside className="sidebar">
      <div className="brand">
        <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="8" fill="#f6f1e7" />
          <path d="M8 17l5 5 11-12" fill="none" stroke="#14211f" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        <div>
          <strong>ACC</strong>
          <span>Action Creates Clarity</span>
        </div>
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
        <p className={ai ? "status" : "status off"}>{ai ? "AI drafts on" : "Manual mode"}</p>
        <p className={x ? "status" : "status off"}>{x ? "X search on" : "Paste posts by hand"}</p>
        <p className="side-note">You copy and post everything yourself.</p>
      </div>
    </aside>
  );
}
