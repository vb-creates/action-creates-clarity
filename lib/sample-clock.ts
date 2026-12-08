export const SAMPLE_SENT_SECONDS = 20;
export const SAMPLE_SLOW_SECONDS = 300; // measured Branch N runs: 184 s and 216 s from brief to delivery (1 Dec 2026)
export const SAMPLE_POLL_MS = 4000; // one Notion read per poll; well under Notion's ~3 req/s average

export const SAMPLE_SETUP = "Failed: ACC webhook settings missing in .env.local";
export const SAMPLE_POST_FAILED = "Failed: The sample request didn't go through. Try again in a minute.";
export const SAMPLE_SLOW = "Taking longer than usual";
export const SAMPLE_READY = "Sample ready to review";
export const SAMPLE_NOT_READY = "Not ready yet. Tap Load sample again in a minute.";

export function clockLabel(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function elapsedSeconds(createdAt: string, now = new Date()): number {
  const start = Date.parse(createdAt);
  if (!Number.isFinite(start)) return 0;
  return Math.max(0, Math.floor((now.getTime() - start) / 1000));
}

export function statusText(input: { pending: boolean; elapsed: number; note: string; ready: boolean }): string {
  if (input.note) return input.note;
  if (input.ready) return SAMPLE_READY;
  if (!input.pending) return "";
  if (input.elapsed >= SAMPLE_SLOW_SECONDS) return SAMPLE_SLOW;
  const clock = clockLabel(input.elapsed);
  if (input.elapsed < SAMPLE_SENT_SECONDS) return `Sent to writer · ${clock}`;
  return `Writing your sample · ${clock}`;
}
