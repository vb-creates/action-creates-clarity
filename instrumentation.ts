export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.NEXT_PHASE==="phase-production-build" || process.env.NODE_ENV==="test" ||
        !process.env.ACC_ROUTINE_WEBHOOK_URL?.trim() || !process.env.ACC_ROUTINE_WEBHOOK_KEY?.trim()) return;
    const [{getDb},{startMyPostSyncWorker}]=await Promise.all([import("./lib/db"),import("./lib/my-post-sync-worker")]);
    startMyPostSyncWorker(getDb(),process.env);
  }
}
