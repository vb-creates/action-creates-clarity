import type { DB } from "./db";
import { get, run, str } from "./sql";
import { xConnected } from "./xguard";

export const GOAL_OPTIONS = [
  ["explore", "Explore ideas and people on X"],
  ["independent", "Turn interests or skills into a one-person business"],
  ["launch", "Build or launch something and find customers on X"],
  ["grow", "Grow an existing product or business through X"],
  ["brand", "Grow a personal brand and audience on X"],
  ["relationships", "Meet like-minded people and form genuine relationships"],
  ["research", "Learn potential customers' real problems through X conversations"],
] as const;

export const NEIGHBOURHOODS = [
  ["Build in Public", "Share what you actually create and learn"],
  ["Indie Hacking", "Independent makers and lean businesses"],
  ["Entrepreneurship & Startups", "Early-stage building and experiments"],
  ["SaaS", "Software products and subscriptions"],
  ["AI", "Artificial intelligence and applications"],
  ["Software & Dev", "Programming and practical development"],
  ["Design & UX", "Experiences, products and interfaces"],
  ["Marketing & Growth", "Positioning, distribution and acquisition"],
  ["X Growth", "Writing and relationships on X"],
  ["Creator Economy", "Independent creators and digital work"],
  ["Crypto & Finance", "Finance, markets and crypto"],
  ["Self-improvement", "Learning, agency and behavior"],
] as const;

export const PACE_OPTIONS = [
  ["Light", "Short, sustainable sessions"],
  ["Modest", "Consistent focused progress"],
  ["Hardcore", "Deeper time investment"],
] as const;

export type Direction = {
  name: string;
  goals: string[];
  customGoal: string;
  interests: string[];
  influences: string[];
  duration: number | null;
  pace: string;
  pastPosts: string;
  step: number;
  completed: boolean;
  skipped: boolean;
  reopened: boolean;
};

const empty = (): Direction => ({
  name: "",
  goals: [],
  customGoal: "",
  interests: [],
  influences: [],
  duration: null,
  pace: "",
  pastPosts: "",
  step: 0,
  completed: false,
  skipped: false,
  reopened: false,
});

export function getDirection(db: DB): Direction {
  const row = get(db, "SELECT * FROM direction WHERE id = 1");
  if (!row) return empty();
  return {
    name: str(row.name),
    goals: str(row.goals).split("\n").filter(Boolean),
    customGoal: str(row.custom_goal),
    interests: str(row.interests).split("\n").filter(Boolean),
    influences: str(row.influences).split("\n").filter(Boolean),
    duration: row.duration == null || row.duration === "" ? null : Number(row.duration),
    pace: str(row.pace),
    pastPosts: str(row.past_posts),
    step: Number(row.step || 0),
    completed: Number(row.completed || 0) === 1,
    skipped: Number(row.skipped || 0) === 1,
    reopened: Number(row.reopened || 0) === 1,
  };
}

export function needsOnboarding(db: DB): boolean {
  const direction = getDirection(db);
  if (direction.reopened) return true;
  return !direction.completed && !direction.skipped;
}

function ensure(db: DB): void {
  if (!get(db, "SELECT id FROM direction WHERE id = 1")) {
    run(db, "INSERT INTO direction (id) VALUES (1)");
  }
}

export function saveDirection(
  db: DB,
  patch: Partial<{
    name: string;
    goals: string[];
    customGoal: string;
    interests: string[];
    influences: string[];
    duration: number | null;
    pace: string;
    pastPosts: string;
    step: number;
    completed: boolean;
    skipped: boolean;
    reopened: boolean;
  }>,
): Direction {
  ensure(db);
  const current = getDirection(db);
  const next = { ...current, ...patch };
  if (next.interests.length > 3) throw new Error("Pick up to three neighbourhoods.");
  run(
    db,
    `UPDATE direction SET
      name = ?, goals = ?, custom_goal = ?, interests = ?, influences = ?,
      duration = ?, pace = ?, past_posts = ?, step = ?, completed = ?, skipped = ?, reopened = ?
     WHERE id = 1`,
    [
      next.name.trim().slice(0, 80),
      next.goals.join("\n"),
      next.customGoal.trim().slice(0, 240),
      next.interests.join("\n"),
      next.influences.join("\n"),
      next.duration,
      next.pace,
      next.pastPosts.slice(0, 8000),
      next.step,
      next.completed ? 1 : 0,
      next.skipped ? 1 : 0,
      next.reopened ? 1 : 0,
    ],
  );
  if (next.pastPosts.trim()) {
    const existing = get(db, "SELECT id FROM knowledge_pages WHERE notion_id = ?", ["past-posts"]);
    if (existing) {
      run(db, "UPDATE knowledge_pages SET body = ?, title = ? WHERE notion_id = ?", [
        next.pastPosts.trim(),
        "Past posts",
        "past-posts",
      ]);
    } else {
      run(
        db,
        "INSERT INTO knowledge_pages (notion_id, title, url, kind, body, synced_at) VALUES ('past-posts', 'Past posts', '', 'past-posts', ?, NULL)",
        [next.pastPosts.trim()],
      );
    }
  }
  return getDirection(db);
}

export function goalLabel(id: string): string {
  return GOAL_OPTIONS.find((option) => option[0] === id)?.[1] || id;
}

export function xReady(): boolean {
  return Boolean(process.env.ACC_X_CLIENT_ID?.trim());
}

export function xStatus(db: DB): "connected" | "ready" | "unconfigured" {
  if (xConnected(db)) return "connected";
  if (xReady()) return "ready";
  return "unconfigured";
}
