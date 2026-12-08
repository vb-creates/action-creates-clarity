export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.NEXT_PHASE==="phase-production-build" || process.env.NODE_ENV==="test") return;
    const posts=Boolean(process.env.ACC_ROUTINE_WEBHOOK_URL?.trim() && process.env.ACC_ROUTINE_WEBHOOK_KEY?.trim());
    const knowledge=Boolean(process.env.ACC_NOTION_TOKEN?.trim());
    if (!posts && !knowledge) return;
    const {getDb}=await import("./lib/db");
    const db=getDb();
    if (posts) (await import("./lib/my-post-sync-worker")).startMyPostSyncWorker(db,process.env);
    if (knowledge) (await import("./lib/knowledge")).startKnowledgeSyncWorker(db,process.env);
  }
}
