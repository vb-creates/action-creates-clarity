// Days are local calendar dates written "YYYY-MM-DD". Day arithmetic runs in UTC so
// daylight saving changes can never add or drop a day.
const DAY_MS = 86400000;
const PLAIN_DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function pad(value: number): string {
    return String(value).padStart(2, "0");
}
function toUtc(day: string): number {
    const [year, month, date] = day.split("-").map(Number);
    return Date.UTC(year, month - 1, date);
}
/** "YYYY-MM-DD" in local time. A string that is already a day is returned as it is. */
export function localDay(d: Date | string = new Date()): string {
    if (typeof d === "string" && PLAIN_DAY.test(d))
        return d;
    const date = typeof d === "string" ? new Date(d) : d;
    return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date) : "";
}
export function addDays(day: string, n: number): string {
    return new Date(toUtc(day) + n * DAY_MS).toISOString().slice(0, 10);
}
/** b - a in whole days. */
export function daysBetween(a: string, b: string): number {
    return Math.round((toUtc(b) - toUtc(a)) / DAY_MS);
}
/** Monday of that week. */
export function weekStart(day: string): string {
    const daysSinceMonday = (new Date(toUtc(day)).getUTCDay() + 6) % 7;
    return addDays(day, -daysSinceMonday);
}
export function nowIso(): string {
    return new Date().toISOString();
}
/** A day for people to read, e.g. "4 Dec". */
export function shortDay(day: string): string {
    const [, month, date] = day.split("-").map(Number);
    return `${date} ${MONTHS[month - 1]}`;
}
