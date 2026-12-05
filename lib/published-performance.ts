import type { DB } from "./db";

export function ensurePublishedPerformance(db: DB) {
  db.exec(`CREATE TABLE IF NOT EXISTS published_post_metrics (
    post_id TEXT NOT NULL, measured_at TEXT NOT NULL,
    views INTEGER, replies INTEGER, reposts INTEGER, likes INTEGER, bookmarks INTEGER,
    PRIMARY KEY (post_id, measured_at)
  )`);
}

export function recordPublishedMetrics(db: DB, post: {id:string; createdAt:string; measuredAt:string; views:number|null;
  replies:number|null; reposts:number|null; likes:number|null; bookmarks:number|null}) {
  const measured = Date.parse(post.measuredAt);
  const created = Date.parse(post.createdAt);
  const metrics = [post.views, post.replies, post.reposts, post.likes, post.bookmarks];
  if (!Number.isFinite(created) || !Number.isFinite(measured) || measured < created ||
      !metrics.some(value => value != null && Number.isSafeInteger(value) && value >= 0)) return;
  db.prepare(`INSERT INTO published_post_metrics VALUES(?,?,?,?,?,?,?) ON CONFLICT(post_id, measured_at) DO UPDATE SET
    views=COALESCE(excluded.views,views), replies=COALESCE(excluded.replies,replies), reposts=COALESCE(excluded.reposts,reposts),
    likes=COALESCE(excluded.likes,likes), bookmarks=COALESCE(excluded.bookmarks,bookmarks)`)
    .run(post.id, new Date(measured).toISOString(), ...metrics.map(value => value != null && Number.isSafeInteger(value) && value >= 0 ? value : null));
}
