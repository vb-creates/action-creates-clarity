"use server";

import { getDb } from "@/lib/db";
import { refreshPeopleResults } from "@/lib/people-workspace/sync";
import { applyPeopleCommand, replyRevision, requestPeopleDiscovery } from "@/lib/people-workspace/actions";
import { cachedDiscoveryPool, discoverSnapshot, peopleSnapshot } from "@/lib/people-workspace/store";
import { requestPeopleReply, type ReplyWriterState } from "@/lib/people-workspace/reply-writer";
import { get } from "@/lib/sql";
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
    result = await refreshPeopleResults(db);
  } else if (action === "accept" || action === "dismiss") {
    result = applyPeopleCommand(db, { action, batch: value("batch"), postId: value("postId"), reason: value("reason") });
  } else if (action === "discover_reply") {
    result = applyPeopleCommand(db, { action, batch: value("batch"), postId: value("postId"), text: value("text"), suggestion: value("suggestion") });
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
  if (result.ok || action === "check_results") revalidatePath("/people");
  return result;
}

export async function suggestDiscoverReply(_previous: ReplyWriterState, form: FormData): Promise<ReplyWriterState> {
  if (process.env.ACC_UNIFIED_SHELL !== "1") return {phase:"blocked",message:"The unified workspace is disabled."};
  const db = getDb();
  const personId = Number(form.get("personId"));
  if (Number.isSafeInteger(personId) && personId > 0) {
    const person = peopleSnapshot(db).find(row => row.id === personId);
    const target = person?.openTarget;
    const flow = get(db, "SELECT * FROM people_flow WHERE person_id=?", [personId]);
    if (person && target && person.state.next === "reply" && target.tweetId === form.get("postId") &&
      replyRevision(person, flow) === form.get("revision")) {
      return requestPeopleReply(db, process.env, fetch, {...target,handle:person.handle,context:person.replyContext});
    }
    return {phase:"blocked",message:"This conversation changed. Refresh the Daily Queue before requesting a suggestion."};
  }
  const pool = cachedDiscoveryPool();
  const candidate = pool?.generated_at === form.get("batch")
    ? discoverSnapshot(db, pool).find(post => post.tweetId === form.get("postId")) : undefined;
  if (!candidate) return {phase:"blocked",message:"This recommendation changed. Refresh Discover before requesting a suggestion."};
  return requestPeopleReply(db, process.env, fetch, candidate);
}
