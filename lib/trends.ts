import type { DB } from "./db";
import { all, get, getSetting, run, setSetting, str } from "./sql";

export type TrendStage = "Early" | "Rising" | "Fading";

export type Trend = {
  id: number;
  stage: TrendStage;
  title: string;
  summary: string;
  sources: string[];
  draft: string;
  slot: string;
  seeded: boolean;
};

const REFRESH_GAP_MS = 56 * 60 * 60 * 1000;

const SEED: Array<Omit<Trend, "id" | "seeded">> = [
  {
    stage: "Rising",
    title: "Naming the slow part of the build",
    summary: "Builders are getting replies when a post names one concrete delay, not the launch.",
    sources: ["Public posts about a check-in that took too long to load", "Replies asking what they cut next"],
    draft: "The check-in took 40 seconds to load. Typing the note took 10 minutes. The slow part was the screen, not the sentence.",
    slot: "07:30",
  },
  {
    stage: "Early",
    title: "Replying before writing the next post",
    summary: "A few people are writing the day's post only after they have answered someone in the niche.",
    sources: ["Posts that start from a reply they sent that morning", "Questions about which conversation to answer first"],
    draft: "I replied to two people before writing this. The post is just the part of those replies I want to remember.",
    slot: "10:30",
  },
  {
    stage: "Fading",
    title: "Announcement posts with no scene",
    summary: "Short launch announcements without a specific week in them are getting fewer replies than they did.",
    sources: ["Launch posts with a feature list and no story", "Quiet reply counts under those posts"],
    draft: "Shipped a replies inbox today. The useful part was not the ship. It was noticing I had stopped opening X because the notifications were a pile.",
    slot: "19:00",
  },
];

export function ensureTrends(db: DB, now = new Date()): Trend[] {
  const count = Number(get(db, "SELECT COUNT(*) AS n FROM trends")?.n || 0);
  if (!count) {
    for (const item of SEED) {
      run(
        db,
        `INSERT INTO trends (stage, title, summary, sources, draft, slot, seeded) VALUES (?, ?, ?, ?, ?, ?, 1)`,
        [item.stage, item.title, item.summary, item.sources.join("\n"), item.draft, item.slot],
      );
    }
    setSetting(db, "trends_refreshed_at", now.toISOString());
  }
  const last = getSetting(db, "trends_refreshed_at");
  const due = !last || now.getTime() - new Date(last).getTime() > REFRESH_GAP_MS;
  setSetting(db, "trends_refresh_due", due ? "1" : "0");
  return listTrends(db);
}

export function listTrends(db: DB): Trend[] {
  return all(db, "SELECT * FROM trends ORDER BY id ASC").map(fromRow);
}

export function getTrend(db: DB, id: number): Trend | null {
  const row = get(db, "SELECT * FROM trends WHERE id = ?", [id]);
  return row ? fromRow(row) : null;
}

export function saveTrendDraft(db: DB, id: number, draft: string): void {
  run(db, "UPDATE trends SET draft = ? WHERE id = ?", [draft.trim(), id]);
}

export function trendsRefreshDue(db: DB): boolean {
  return getSetting(db, "trends_refresh_due") === "1";
}

/** Later hook for a 3-times-a-week refresh. V1 does not fetch anything here. */
export function markTrendsRefreshed(db: DB, now = new Date()): void {
  setSetting(db, "trends_refreshed_at", now.toISOString());
  setSetting(db, "trends_refresh_due", "0");
}

export function trendNotes(db: DB): string {
  return ensureTrends(db)
    .map((trend) => `${trend.stage}: ${trend.title}. ${trend.summary}`)
    .join("\n");
}

function fromRow(row: Record<string, unknown>): Trend {
  const stage = str(row.stage);
  return {
    id: Number(row.id),
    stage: stage === "Early" || stage === "Fading" ? stage : "Rising",
    title: str(row.title),
    summary: str(row.summary),
    sources: str(row.sources).split("\n").filter(Boolean),
    draft: str(row.draft),
    slot: str(row.slot),
    seeded: Number(row.seeded || 0) === 1,
  };
}
