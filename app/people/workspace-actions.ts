"use server";

import { getDb } from "@/lib/db";
import { getSetting, setSetting } from "@/lib/sql";
import { pullAccFeed } from "@/lib/feed-issues";
import { applyPeopleCommand, requestPeopleDiscovery } from "@/lib/people-workspace/actions";
import { revalidatePath } from "next/cache";

export async function runPeopleAction(_previous: {ok: boolean; message: string}, form: FormData) {
  if (process.env.ACC_UNIFIED_SHELL !== "1") return { ok: false, message: "The unified workspace is disabled." };
  const db = getDb();
  const value = (key: string) => String(form.get(key) || "");
  const action = value("action");
  let result: { ok: boolean; message: string };
  if (action === "request_discovery") {
    result = await requestPeopleDiscovery(db, process.env, fetch);
  } else if (action === "check_results") {
    const pulled = await pullAccFeed({ db, onlyIssue: "acc-feed/network5_pool.json", env: process.env, fetchImpl: fetch });
    const imported = pulled.applied.some(name => name.endsWith("/network5_pool.json"));
    if (imported && getSetting(db, "feed_awaiting") === "1") setSetting(db, "feed_awaiting", "0");
    result = pulled.error ? { ok: false, message: pulled.error }
      : { ok: true, message: imported ? "Discovery results updated." : "No newer discovery results yet." };
  } else if (action === "accept" || action === "dismiss") {
    result = applyPeopleCommand(db, { action, batch: value("batch"), postId: value("postId"), reason: value("reason") });
  } else if (action === "refresh_queue") {
    result = applyPeopleCommand(db, { action });
  } else if (action === "reply" || action === "skip" || action === "they_replied" || action === "dm_started") {
    const personId = Number(value("personId"));
    if (!Number.isSafeInteger(personId) || personId < 1) return { ok: false, message: "Select a person first." };
    result = applyPeopleCommand(db, { action, personId, revision: value("revision"), postId: value("postId"),
      text: value("text"), suggestion: value("suggestion"), reason: value("reason") });
  } else {
    return { ok: false, message: "Select a People action." };
  }
  if (result.ok) revalidatePath("/people");
  return result;
}
