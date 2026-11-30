"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useState } from "react";
import { CommandPalette } from "@/components/command-palette";
import { Hotkeys } from "@/components/hotkeys";
import type { NavCounts } from "@/lib/nav";

interface NavItem {
  href: string;
  label: string;
  keys: string;
  count?: (counts: NavCounts) => number;
  /** Turn the count orange when someone replied and is waiting. */
  hot?: boolean;
}

const MAIN: NavItem[] = [
  { href: "/", label: "Queue", keys: "G Q", count: (c) => c.queue, hot: true },
  { href: "/discover", label: "Discover", keys: "G D", count: (c) => c.discover },
  { href: "/people", label: "People", keys: "G P", count: (c) => c.people },
  { href: "/write", label: "Write", keys: "G W" },
  { href: "/insights", label: "Insights", keys: "G I" },
];

const SETTINGS: NavItem = { href: "/settings", label: "Settings", keys: "G S" };

function isCurrent(pathname: string, href: string): boolean {
  return href === "/" ? pathname === "/" : pathname.startsWith(href);
}

function RailLink({ item, pathname, counts }: { item: NavItem; pathname: string; counts: NavCounts }) {
  const value = item.count?.(counts) ?? 0;
  const hot = item.hot && counts.hot > 0;
  return (
    <Link
      href={item.href}
      className="rail-link"
      aria-current={isCurrent(pathname, item.href) ? "page" : undefined}
      title={`${item.label} (${item.keys})`}
    >
      {item.label}
      {value > 0 && <span className={hot ? "count count-hot" : "count"}>{value}</span>}
    </Link>
  );
}

/** The app frame: rail, top bar with search, and the page. Onboarding gets the page only. */
export function Shell({ counts, handle, children }: { counts: NavCounts; handle: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const openPalette = useCallback(() => setPaletteOpen(true), []);

  if (pathname.startsWith("/onboarding")) {
    return (
      <div className="frame frame-bare">
        <main className="workspace">
          <div className="content">{children}</div>
        </main>
      </div>
    );
  }

  return (
    <div className="frame">
      <nav className="rail" aria-label="Main">
        <div className="rail-brand">
          ACC <small>{handle ? `@${handle}` : "Action creates clarity"}</small>
        </div>
        {MAIN.map((item) => (
          <RailLink key={item.href} item={item} pathname={pathname} counts={counts} />
        ))}
        <div className="rail-secondary">
          <RailLink item={SETTINGS} pathname={pathname} counts={counts} />
        </div>
        <div className="rail-foot">
          <span>
            Press <span className="kbd">?</span> for shortcuts
          </span>
          <span>ACC never sends anything. You press Send.</span>
        </div>
      </nav>
      <div className="workspace">
        <header className="topbar">
          <button type="button" className="search-trigger" onClick={openPalette}>
            Search people, jump anywhere
            <span className="kbd">⌘K</span>
          </button>
          <Link href="/people?add=1" className="btn btn-primary btn-sm" data-hotkey="n" data-hotkey-global="">
            Add person <span className="kbd">N</span>
          </Link>
        </header>
        <main className="content">{children}</main>
      </div>
      <Hotkeys onOpenPalette={openPalette} />
      {paletteOpen && <CommandPalette onClose={() => setPaletteOpen(false)} />}
    </div>
  );
}
