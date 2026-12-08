import type { DB } from "./db";
import { getSetting, setSetting } from "./sql";
import { istDate } from "./ist";

export const MY_POST_FEED = "acc-feed/my_posts.json";
const WAIT_MS=5*60*1000;

export function myPostSyncStatus(db:DB, now=new Date()) {
  const requested=getSetting(db,"my_posts_requested_at");
  const received=getSetting(db,"content_metrics_at");
  const note=getSetting(db,"my_posts_request_note");
  const pending=Boolean(requested) && !(Date.parse(received)>=Date.parse(requested));
  if (note === "rejected") return {phase:"failed",message:"The post sync was rejected. Your existing posts are still available. Try again after checking the connection."} as const;
  if (note === "blocked") return {phase:"failed",message:"Post sync could not start. Check the routine connection or wait for the current request to finish."} as const;
  if (pending && now.getTime()-Date.parse(requested)<WAIT_MS) return {phase:"waiting",message:note==="uncertain" ? "The routine did not confirm receipt. Checking GitHub before sending again." : "Post sync requested. Waiting for Business Buddy to publish the results."} as const;
  if (pending) return {phase:"slow",message:"No new post delivery arrived. Check results before requesting another sync."} as const;
  if (received) return {phase:"imported",message:"Last delivery imported."} as const;
  return {phase:"idle",message:"No published-post delivery has been imported yet."} as const;
}

export function beginMyPostSync(db:DB, now=new Date()) {
  if (myPostSyncStatus(db,now).phase==="waiting") return false;
  setSetting(db,"my_posts_requested_at",now.toISOString());
  setSetting(db,"my_posts_request_note","");
  return true;
}

export function myPostsAttemptedToday(db:DB, day:string) {
  if (getSetting(db,"my_posts_attempt_day")===day || getSetting(db,"network_batch_day")===day) return true;
  const requested=Date.parse(getSetting(db,"my_posts_requested_at"));
  return Number.isFinite(requested) && istDate(new Date(requested))===day;
}
