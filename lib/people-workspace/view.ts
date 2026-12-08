import type { PersonState } from "./types";
export function isDue(state: PersonState, _today: string) { return ["reply", "dm1", "dm2", "ask"].includes(state.next); }
export function safeSourceUrl(url: string) { try {
    const u = new URL(url);
    return u.protocol === "https:" && ["x.com", "twitter.com", "www.x.com", "www.twitter.com"].includes(u.hostname) && !u.username && !u.password;
}
catch {
    return false;
} }
export function profileUrl(handle: string) { return "https://x.com/" + encodeURIComponent(handle.replace(/^@/, "")); }
export function ageLabel(stamp: string, now: Date) { const hours = Math.floor((now.getTime() - Date.parse(stamp)) / 3600000); return Number.isFinite(hours) ? hours < 24 ? hours + "h ago" : Math.floor(hours / 24) + "d ago" : "Unknown"; }
export function compactNumber(n: number | null) { return n === null ? "Unknown" : new Intl.NumberFormat("en", { notation: "compact" }).format(n); }

export function isPeoplePath(href: string): boolean {
    const pathname = href.split("?")[0];
    return pathname === "/people" || pathname.startsWith("/people/");
}
