import type { DB } from "./db";
import { pullAccFeed } from "./feed-issues";
import { istDate } from "./ist";
import { MY_POST_FEED, myPostsAttemptedToday } from "./my-post-sync";
import { requestDailyMyPosts } from "./network5";
import { setSetting } from "./sql";

const CHECK_MS=10*60*1000;

export async function runMyPostSyncCheck(db:DB, env:Partial<NodeJS.ProcessEnv>, options:{fetchImpl?:typeof fetch; now?:Date; root?:string}={}) {
  const now=options.now ?? new Date();
  const fetchImpl=options.fetchImpl ?? fetch;
  const bounded:typeof fetch=(input,init)=>fetchImpl(input,{...init,signal:init?.signal ?? AbortSignal.timeout(15000)});
  const result=await pullAccFeed({db,env,root:options.root,fetchImpl:bounded,onlyIssues:[MY_POST_FEED],includeMyPostsPages:true});
  setSetting(db,"my_posts_background_checked_at",now.toISOString());
  setSetting(db,"my_posts_background_error",result.error);
  if (!result.error && !myPostsAttemptedToday(db,istDate(now))) await requestDailyMyPosts(db,env,bounded,now);
  return result;
}

const worker=globalThis as typeof globalThis & { accPostSyncTimer?: ReturnType<typeof setInterval> };

export function startMyPostSyncWorker(db:DB, env:Partial<NodeJS.ProcessEnv>) {
  if (worker.accPostSyncTimer || !env.ACC_ROUTINE_WEBHOOK_URL?.trim() || !env.ACC_ROUTINE_WEBHOOK_KEY?.trim()) return;
  let checking=false;
  async function check() {
    if (checking) return;
    checking=true;
    try { await runMyPostSyncCheck(db,env); }
    catch { setSetting(db,"my_posts_background_error","Automatic published-post sync could not check for results."); }
    finally { checking=false; }
  }
  worker.accPostSyncTimer=setInterval(()=>{void check();},CHECK_MS);
  worker.accPostSyncTimer.unref();
  void check();
}
