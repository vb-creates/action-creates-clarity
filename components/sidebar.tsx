"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const links = [
  { href: "/content", label: "Content" },
  { href: "/people", label: "People" },
];

export function Sidebar({ ai, name, handle, unified = false }: { ai: boolean; name: string; handle: string; unified?: boolean }) {
  const pathname = usePathname();
  const isVb = !name.trim() || /^vb$/i.test(name.trim());
  const shown = isVb ? "Vaibhav" : name.trim();
  const at = handle || (isVb ? "VaibhavCreates" : "");
  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="mark" aria-hidden="true">A</span>
        <strong>ACC</strong>
        <Link className="settings-gear" href="/settings" aria-label="Settings" title="Settings" aria-current={pathname === "/settings" ? "page" : undefined}><span aria-hidden="true">⚙</span></Link>
      </div>
      <nav className="nav" aria-label="Primary">
        {links.map((link) => {
          const active = pathname === link.href || pathname.startsWith(link.href + "/");
          if (unified && link.href === "/people") {
            // The read-only People layout needs its own request when entered from Content.
            return <a key={link.href} href={link.href}>{link.label}</a>;
          }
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
