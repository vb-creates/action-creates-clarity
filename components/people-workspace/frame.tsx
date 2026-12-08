"use client";
import { usePathname } from "next/navigation";
import { isPeoplePath } from "@/lib/people-workspace/view";
import { useState, useCallback } from "react";
import { CommandPalette } from "./command-palette";
import { Hotkeys } from "./hotkeys";
export function PeopleFrame({ handle, counts, children }: {
    handle: string;
    counts?: {
        queue: number;
        people: number;
        discover: number;
    };
    children: React.ReactNode;
}) {
    const pathname = usePathname();
    const people = isPeoplePath(pathname);
    const [open, setOpen] = useState(false);
    const show = useCallback(() => setOpen(true), []);
    return <div className="people-workspace"><div className="frame">
 <nav className="rail" aria-label="Primary"><div className="rail-brand">ACC <small>{handle ? "@" + handle : ""}</small></div>
 <a className="rail-link" href="/content" aria-current={pathname === "/content" ? "page" : undefined}>Content</a>
 <a className="rail-link" href="/people" aria-current={people ? "page" : undefined}>People {counts && <span className="count" title="People in the working queue">{counts.queue}</span>}</a>
 <div className="rail-foot"><span>Press ? for shortcuts</span></div></nav>
 <div className="workspace"><header className="topbar"><button className="search-trigger" onClick={show}>Search local records, jump anywhere <span className="kbd">Ctrl K</span></button><a className="btn btn-ghost btn-sm" href="/settings" aria-label="Shared Settings">⚙</a></header><main className="content">{people ? children : <div className="unified-shell">{children}</div>}</main></div>
 <Hotkeys onOpenPalette={show}/>{open && <CommandPalette onClose={() => setOpen(false)}/>}</div></div>;
}
