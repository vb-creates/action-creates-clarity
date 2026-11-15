"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  addCadenceNote,
  confirmReplied,
  confirmScreenshot,
  engagePerson,
  fetchPublicPost,
  importCandidates,
  invitePerson,
  loadCadence,
  logCandidateReply,
  markAssetSent,
  recordExchange,
  optOutPerson,
  pastePost,
  pickCandidate,
  replyInCadence,
  saveAssetDraft,
  saveCandidateAngles,
  saveNewsletterSettings,
  savePersonAngles,
  saveScreenshotDraft,
  skipCandidate,
  subscribePerson,
  toggleNewsletter,
  writeScreenshot,
} from "@/lib/cadence-store";
import { getDb } from "@/lib/db";
import { recognizeTweet } from "@/lib/ocr";
import { DEFAULT_PEOPLE_IMPORT, importPeopleFile, importPeopleJson } from "@/lib/import-people";
import { istDate } from "@/lib/ist";
import { enqueueCadenceTap, nextDueOf, pullFeed, pushAccOutbox, stageMark } from "@/lib/acc-sync";
import { dmTapPlan, type DmQueue } from "@/lib/cadence";
import { DEFAULT_FEED, syncPeopleFile } from "@/lib/sync-feed";
import { run } from "@/lib/sql";
import { errMsg, parseXPostUrl } from "@/lib/text";

function bail(path: string, error: unknown): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(errMsg(error))}`);
}

export async function importCandidatesAction(formData: FormData) {
  try {
    const file = formData.get("file");
    const pasted = String(formData.get("json") || "");
    const raw = file instanceof File && file.size ? await file.text() : pasted;
    if (!raw.trim()) throw new Error("Choose a JSON file or paste the JSON.");
    importCandidates(getDb(), raw);
  } catch (error) {
    bail("/find", error);
  }
  revalidatePath("/find");
  redirect("/find?saved=import");
}

export async function pastePostAction(formData: FormData) {
  try {
    await pastePost(getDb(), String(formData.get("postUrl") || ""));
  } catch (error) {
    bail("/find", error);
  }
  revalidatePath("/find");
  redirect("/find?saved=paste");
}

export async function candidateAction(formData: FormData) {
  const id = Number(formData.get("id"));
  const intent = String(formData.get("intent") || "");
  let next = "/find";
  try {
    const db = getDb();
    const angles = {
      agree: String(formData.get("agree") || ""),
      nuance: String(formData.get("nuance") || ""),
      perspective: String(formData.get("perspective") || ""),
      resource: String(formData.get("resource") || ""),
    };
    if (intent === "angles" || intent === "replied" || intent === "pick") saveCandidateAngles(db, id, angles);
    if (intent === "skip") skipCandidate(db, id);
    if (intent === "pick") next = `/people/${pickCandidate(db, id)}`;
    if (intent === "replied") {
      const link = String(formData.get("replyUrl") || "");
      let text = "";
      if (link.trim()) {
        try {
          const parsed = parseXPostUrl(link);
          const post = await fetchPublicPost(parsed.url, parsed.statusId, fetch);
          text = post.text;
        } catch {
          text = "";
        }
      }
      logCandidateReply(db, id, link, text);
      next = "/find?saved=replied";
    }
  } catch (error) {
    bail("/find", error);
  }
  revalidatePath("/find");
  revalidatePath("/people");
  redirect(next);
}

function safeReturn(value: string, fallback: string): string {
  if (value.startsWith("/") && !value.startsWith("//") && !value.includes("://")) return value;
  return fallback;
}

export async function personCadenceAction(formData: FormData) {
  const personId = Number(formData.get("personId"));
  const intent = String(formData.get("intent") || "");
  const back = safeReturn(String(formData.get("returnTo") || ""), `/people/${personId}`);
  try {
    const db = getDb();
    const before = loadCadence(db, personId);
    if (intent === "angles") {
      savePersonAngles(db, personId, {
        agree: String(formData.get("agree") || ""),
        nuance: String(formData.get("nuance") || ""),
        perspective: String(formData.get("perspective") || ""),
        resource: String(formData.get("resource") || ""),
      });
    } else if (intent === "replied") {
      const link = String(formData.get("replyUrl") || formData.get("postUrl") || "");
      confirmReplied(db, personId, link, new Date(), String(formData.get("draftText") || ""), Number(formData.get("draftId") || 0));
    } else if (intent === "log_vb" || intent === "log_them") {
      const side = intent === "log_vb" ? "vb" : "them";
      recordExchange(db, personId, {
        side,
        date: String(formData.get("exchangeDate") || istDate()),
        link: String(formData.get("link") || ""),
        note: String(formData.get("note") || ""),
      });
    } else if (intent === "engage") {
      engagePerson(db, personId, {
        what: String(formData.get("what") || ""),
        interests: String(formData.get("interests") || ""),
        goals: String(formData.get("goals") || ""),
        notes: String(formData.get("notes") || ""),
        sourceUrl: String(formData.get("sourceUrl") || ""),
        screenshotPath: String(formData.get("screenshotPath") || ""),
      });
    } else if (intent === "asset") {
      saveAssetDraft(
        db,
        Number(formData.get("assetId")),
        String(formData.get("body") || ""),
        String(formData.get("dmText") || ""),
        String(formData.get("writerDraft") || ""),
      );
    } else if (intent === "sent") {
      const assetId = Number(formData.get("assetId"));
      saveAssetDraft(
        db,
        assetId,
        String(formData.get("body") || ""),
        String(formData.get("dmText") || ""),
        String(formData.get("writerDraft") || ""),
      );
      markAssetSent(db, assetId, String(formData.get("sentOn") || ""));
    } else if (intent === "they_replied") {
      const state = loadCadence(db, personId);
      if (state && (state.stage === "public" || state.stage === "engaging") && !state.day1Due) {
        recordExchange(db, personId, {
          side: "them",
          date: istDate(),
          link: String(formData.get("replyUrl") || ""),
          note: "",
        });
      } else replyInCadence(db, personId);
    }
    else if (intent === "sent_dm" || intent === "replied_dm") {
      const queue = String(formData.get("queue") || "dm_day1_due") as DmQueue;
      const today = istDate();
      const plan = dmTapPlan(queue, today, intent === "sent_dm" ? "sent" : "replied");
      if (intent === "sent_dm" && queue === "day4_due") {
        run(db, "UPDATE cadence SET followup_sent_on = ? WHERE person_id = ?", [today, personId]);
      } else if (intent === "sent_dm") {
        run(db, "UPDATE cadence SET dm_sent_on = ? WHERE person_id = ?", [today, personId]);
      } else {
        run(db, "UPDATE cadence SET dm_replied_on = ?, status = 'in_conversation', stage = 'conversation', replied = 1 WHERE person_id = ?", [today, personId]);
      }
      try {
        enqueueCadenceTap(db, {
          personId,
          action: plan.action,
          draftText: String(formData.get("draftText") || ""),
          stageBefore: plan.stageBefore,
          stageAfter: plan.stageAfter,
          nextDue: plan.nextDue,
        });
      } catch {
        // The cadence row is already saved. The outbox retry picks up a later tap.
      }
    }
    else if (intent === "opt_out") optOutPerson(db, personId);
    else if (intent === "newsletter") toggleNewsletter(db, personId, formData.get("on") === "1");
    else if (intent === "invited") invitePerson(db, personId);
    else if (intent === "subscribed") subscribePerson(db, personId);
    else if (intent === "note") addCadenceNote(db, personId, String(formData.get("body") || ""));
    else if (intent === "context") {
      const current = loadCadence(db, personId);
      if (!current) throw new Error("This person is not in the cadence.");
      run(
        db,
        "UPDATE cadence SET context_what = ?, context_interests = ?, context_goals = ?, context_notes = ? WHERE person_id = ?",
        [
          String(formData.get("what") || ""),
          String(formData.get("interests") || ""),
          String(formData.get("goals") || ""),
          String(formData.get("notes") || ""),
          personId,
        ],
      );
    }
    const after = loadCadence(db, personId);
    if (before && after && (intent === "replied" || intent === "they_replied" || intent === "opt_out")) {
      const action = intent === "replied" ? "vb_replied" : intent === "they_replied" ? "they_replied" : "opt_out";
      try {
        enqueueCadenceTap(db, {
          personId,
          action,
          draftId: intent === "replied" ? Number(formData.get("draftId") || 0) : 0,
          stageBefore: stageMark(before),
          stageAfter: stageMark(after),
          nextDue: nextDueOf(after),
        });
      } catch {
        // The cadence row is already saved. The outbox retry picks up a later tap.
      }
    }
  } catch (error) {
    bail(back, error);
  }
  revalidatePath("/people");
  revalidatePath(`/people/${personId}`);
  revalidatePath("/");
  redirect(`${back}${back.includes("?") ? "&" : "?"}saved=cadence`);
}

export async function uploadScreenshotAction(formData: FormData) {
  let id = 0;
  try {
    const file = formData.get("screenshot");
    if (!(file instanceof File) || !file.size) throw new Error("Choose a screenshot.");
    const bytes = Buffer.from(await file.arrayBuffer());
    const filePath = writeScreenshot(bytes);
    const prefill = await recognizeTweet(bytes);
    id = saveScreenshotDraft(getDb(), { filePath, ...prefill });
  } catch (error) {
    bail("/find", error);
  }
  revalidatePath("/find");
  redirect(`/find/confirm/${id}`);
}

export async function confirmScreenshotAction(formData: FormData) {
  const draftId = Number(formData.get("draftId"));
  let personId = 0;
  try {
    personId = confirmScreenshot(getDb(), {
      handle: String(formData.get("handle") || ""),
      name: String(formData.get("name") || ""),
      postText: String(formData.get("postText") || ""),
      postUrl: String(formData.get("postUrl") || ""),
      what: String(formData.get("what") || ""),
      interests: String(formData.get("interests") || ""),
      goals: String(formData.get("goals") || ""),
      notes: String(formData.get("notes") || ""),
      screenshotPath: String(formData.get("screenshotPath") || ""),
      direction: String(formData.get("direction") || "") === "vb" ? "vb" : "them",
    });
  } catch (error) {
    bail(`/find/confirm/${draftId}`, error);
  }
  revalidatePath("/people");
  redirect(`/people/${personId}?saved=cadence`);
}

export async function saveNewsletterAction(formData: FormData) {
  try {
    saveNewsletterSettings(getDb(), String(formData.get("themes") || ""), String(formData.get("link") || ""));
  } catch (error) {
    bail("/settings", error);
  }
  revalidatePath("/settings");
  redirect("/settings?saved=1");
}

export async function importPeopleAction(formData: FormData) {
  try {
    const file = formData.get("file");
    const db = getDb();
    if (file instanceof File && file.size) importPeopleJson(db, await file.text());
    else importPeopleFile(db, DEFAULT_PEOPLE_IMPORT);
  } catch (error) {
    bail("/settings", error);
  }
  revalidatePath("/settings");
  revalidatePath("/");
  revalidatePath("/people");
  redirect("/settings?saved=people");
}

export async function saveLinkHostAction(formData: FormData) {
  const host = String(formData.get("host") || "") === "x.com" ? "x.com" : "twitter.com";
  const { setSetting } = await import("@/lib/sql");
  setSetting(getDb(), "link_host", host);
  revalidatePath("/settings");
  revalidatePath("/people");
  redirect("/settings?saved=host");
}

export async function syncNowAction() {
  const db = getDb();
  try {
    await pullFeed(db);
    await pushAccOutbox(db);
  } catch (error) {
    bail("/settings", error);
  }
  revalidatePath("/settings");
  revalidatePath("/people");
  redirect("/settings?saved=acc");
}

export async function syncFeedAction(formData: FormData) {
  try {
    const file = formData.get("file");
    const db = getDb();
    if (file instanceof File && file.size) {
      const { syncPeopleJson } = await import("@/lib/import-people");
      const { setSetting } = await import("@/lib/sql");
      const result = syncPeopleJson(db, await file.text());
      setSetting(db, "feed_synced_at", new Date().toISOString());
      setSetting(db, "feed_new", String(result.new));
      setSetting(db, "feed_updated", String(result.updated));
      setSetting(db, "feed_unchanged", String(result.unchanged));
      setSetting(db, "feed_drafts", String(result.drafts));
      setSetting(db, "feed_rejected", JSON.stringify(result.rejected));
    } else {
      syncPeopleFile(db, DEFAULT_FEED);
    }
  } catch (error) {
    bail("/settings", error);
  }
  revalidatePath("/settings");
  revalidatePath("/");
  revalidatePath("/people");
  redirect("/settings?saved=feed");
}
