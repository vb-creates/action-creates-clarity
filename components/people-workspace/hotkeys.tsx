"use client";
import { isPeoplePath } from "@/lib/people-workspace/view";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
/*
 * Keyboard shortcuts for the whole app.
 *
 * Pages opt in by marking an element with data-hotkey="<key>": pressing that key clicks it
 * (or focuses it, for a field). See findTarget for which one wins when several match.
 * data-hotkey="mod+enter" also works while typing in a field.
 */
const GO: Record<string, {
    href: string;
    label: string;
}> = {
    c: { href: "/content", label: "Content" },
    q: { href: "/people?section=queue", label: "Queue" },
    d: { href: "/people?section=discover", label: "Discover" },
    p: { href: "/people?section=relationships", label: "People" },
    w: { href: "/content?tab=write", label: "Write" },
    i: { href: "/people?section=insights", label: "Insights" },
    s: { href: "/settings", label: "Settings" },
};
const HELP: {
    keys: string[];
    label: string;
}[] = [
    { keys: ["Ctrl K"], label: "Search local records and pages" },
    { keys: ["J", "K"], label: "Next and previous item" },
    { keys: ["O"], label: "Open selected post on X" },
    { keys: ["E", "D"], label: "Edit reply, then confirm after sending" },
    { keys: ["A"], label: "Add a discovery to Daily Queue" },
    ...Object.entries(GO).map(([key, go]) => ({ keys: ["G", key.toUpperCase()], label: "Go to " + go.label })),
];
function isTyping(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLElement))
        return false;
    return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}
function isVisible(element: HTMLElement): boolean {
    return element.getClientRects().length > 0;
}
/**
 * With an active pane on the page, keys act only inside it (plus elements marked
 * data-hotkey-global), so a key the pane lacks never falls through to another card.
 */
function findTarget(key: string): HTMLElement | null {
    const selector = `[data-hotkey="${key}"]`;
    const scope = document.querySelector<HTMLElement>('[data-hotkey-scope="active"]');
    const candidates = scope
        ? [...scope.querySelectorAll<HTMLElement>(selector), ...document.querySelectorAll<HTMLElement>(`${selector}[data-hotkey-global]`)]
        : Array.from(document.querySelectorAll<HTMLElement>(selector));
    return candidates.find(isVisible) ?? null;
}
function trigger(element: HTMLElement): void {
    if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
        element.focus();
        const end = element.value.length;
        element.setSelectionRange(end, end);
        return;
    }
    if (element instanceof HTMLButtonElement && element.disabled)
        return;
    element.click();
}
export function Hotkeys({ onOpenPalette }: {
    onOpenPalette: () => void;
}) {
    const router = useRouter();
    const [helpOpen, setHelpOpen] = useState(false);
    useEffect(() => {
        let awaitingGo = false;
        let goTimer: ReturnType<typeof setTimeout> | undefined;
        function onKeyDown(event: KeyboardEvent) {
            if (event.defaultPrevented || event.isComposing || event.repeat || isTyping(event.target)) {
                awaitingGo = false;
                return;
            }
            const mod = event.metaKey || event.ctrlKey;
            const key = event.key.toLowerCase();
            if (mod && key === "k") {
                event.preventDefault();
                onOpenPalette();
                return;
            }
            if (mod && key === "enter") {
                const target = findTarget("mod+enter");
                if (target) {
                    event.preventDefault();
                    trigger(target);
                }
                return;
            }
            if (key === "escape") {
                setHelpOpen(false);
                if (isTyping(event.target))
                    (event.target as HTMLElement).blur();
                return;
            }
            if (mod || event.altKey || isTyping(event.target))
                return;
            if (awaitingGo) {
                awaitingGo = false;
                clearTimeout(goTimer);
                const go = GO[key];
                if (go) {
                    event.preventDefault();
                    if (isPeoplePath(go.href) === isPeoplePath(window.location.pathname)) router.push(go.href);
                    else window.location.assign(go.href);
                }
                return;
            }
            if (key === "g") {
                awaitingGo = true;
                goTimer = setTimeout(() => (awaitingGo = false), 1200);
                return;
            }
            if (key === "/") {
                event.preventDefault();
                onOpenPalette();
                return;
            }
            if (event.key === "?") {
                setHelpOpen((open) => !open);
                return;
            }
            const target = findTarget(key);
            if (target) {
                event.preventDefault();
                trigger(target);
            }
        }
        window.addEventListener("keydown", onKeyDown);
        return () => {
            window.removeEventListener("keydown", onKeyDown);
            clearTimeout(goTimer);
        };
    }, [router, onOpenPalette]);
    if (!helpOpen)
        return null;
    return (<div className="overlay" onClick={() => setHelpOpen(false)}>
      <div className="dialog" role="dialog" aria-label="Keyboard shortcuts" onClick={(event) => event.stopPropagation()}>
        <div className="card-head">
          <span className="card-title">Keyboard shortcuts</span>
          <span className="kbd">Esc</span>
        </div>
        <div className="dialog-body">
          {HELP.map((item) => (<div key={item.label} className="row-between option">
              <span>{item.label}</span>
              <span className="row-tight">
                {item.keys.map((part) => (<span key={part} className="kbd">
                    {part}
                  </span>))}
              </span>
            </div>))}
        </div>
      </div>
    </div>);
}
