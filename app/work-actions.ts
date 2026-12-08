"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { aiFromEnv } from "@/lib/ai";
import { askBrain } from "@/lib/brain";
import { saveCheckIn } from "@/lib/checkin";
import { getDb } from "@/lib/db";
import { addInboxItem, markInboxAnswered, markWarm, pullMentions } from "@/lib/inbox";
import { checkKnowledgeForTask, importKnowledge, saveAllowlist, syncAllowlist } from "@/lib/knowledge";
import { createHandoff } from "@/lib/handoff";
import { confirmPosted, dismissSlot, draftSlots, keepDraft, markSlotOpened, publishSlot, pullCalendar, saveSlotText, syncSlotsToNotion } from "@/lib/posts";
import { errMsg } from "@/lib/text";
import { getTrend, saveTrendDraft } from "@/lib/trends";
import { postIntent, setSpendCapCents } from "@/lib/xguard";

function bail(path: string, error: unknown): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(errMsg(error))}`);
}

export async function checkInAction(formData: FormData) {
  const spoke = String(formData.get("mode") || "") === "speak";
  try {
    const transcript = String(formData.get("transcript") || "");
    await saveCheckIn(getDb(), transcript, aiFromEnv());
    const { saveJournal } = await import("@/lib/content");
    if (transcript.trim()) saveJournal(getDb(), transcript);
  } catch (error) {
    bail("/", error);
  }
  revalidatePath("/");
  revalidatePath("/posts");
  redirect(spoke ? "/?saved=checkin&speak=1" : "/?saved=checkin");
}

export async function chatAction(formData: FormData) {
  try {
    const db=getDb();
    const notice=await checkKnowledgeForTask(db);
    if (notice) throw Error(notice);
    await askBrain(db, aiFromEnv(), String(formData.get("question") || ""));
  } catch (error) {
    bail("/", error);
  }
  revalidatePath("/");
  redirect("/today#chat");
}

export async function draftSlotsAction() {
  try {
    const db=getDb();
    const notice=await checkKnowledgeForTask(db);
    if (notice) throw Error(notice);
    await draftSlots(db, aiFromEnv(), new Date(), true);
    try {
      await syncSlotsToNotion(getDb());
    } catch {
      // Local drafts still stand if Notion is down.
    }
  } catch (error) {
    bail("/posts", error);
  }
  revalidatePath("/posts");
  revalidatePath("/");
  redirect("/posts?saved=drafts");
}

export async function postSlotAction(formData: FormData) {
  const id = Number(formData.get("id"));
  const intent = String(formData.get("intent") || "save");
  let url = "";
  try {
    const db = getDb();
    const slot = saveSlotText(db, id, String(formData.get("draft") || ""), String(formData.get("final") || ""));
    if (intent === "open") {
      markSlotOpened(db, id);
      const handoff = createHandoff(db, {
        kind: "post",
        instruction: "Post it on X, then come back.",
        buttonLabel: "Open X",
        openUrl: postIntent(slot.finalText),
        resumePath: "/posts",
        checkKind: "x_post",
        context: { slotId: String(id), text: slot.finalText },
      });
      url = `/handoff/${handoff.id}`;
    }
  } catch (error) {
    bail("/posts", error);
  }
  revalidatePath("/posts");
  revalidatePath("/");
  if (intent === "open") redirect(url);
  redirect("/posts?saved=edit");
}

export async function dismissSlotAction(formData: FormData) {
  try {
    dismissSlot(getDb(), Number(formData.get("id")));
  } catch (error) {
    bail("/posts", error);
  }
  revalidatePath("/posts");
  revalidatePath("/");
  redirect("/posts");
}

export async function confirmPostedAction(formData: FormData) {
  const id = Number(formData.get("id"));
  const answer = String(formData.get("answer") || "");
  try {
    if (answer === "yes") confirmPosted(getDb(), id);
    else keepDraft(getDb(), id);
  } catch (error) {
    bail("/posts", error);
  }
  revalidatePath("/posts");
  revalidatePath("/");
  redirect("/posts");
}

export async function publishSlotAction(formData: FormData) {
  const id = Number(formData.get("id"));
  try {
    publishSlot(getDb(), id, String(formData.get("url") || ""), {
      impressions: String(formData.get("impressions") || ""),
      likes: String(formData.get("likes") || ""),
      replies: String(formData.get("replies") || ""),
      reposts: String(formData.get("reposts") || ""),
    });
    try {
      await syncSlotsToNotion(getDb());
    } catch {
      // The local result is already saved.
    }
  } catch (error) {
    bail("/posts", error);
  }
  revalidatePath("/posts");
  revalidatePath("/");
  redirect("/posts?saved=published");
}

export async function pullCalendarAction() {
  try {
    await pullCalendar(getDb());
  } catch (error) {
    bail("/posts", error);
  }
  revalidatePath("/posts");
  redirect("/posts?saved=calendar");
}

export async function addInboxAction(formData: FormData) {
  let id = 0;
  try {
    id = addInboxItem(getDb(), {
      url: String(formData.get("url") || ""),
      text: String(formData.get("text") || ""),
      name: String(formData.get("name") || ""),
      handle: String(formData.get("handle") || ""),
    }).id;
  } catch (error) {
    bail("/replies", error);
  }
  revalidatePath("/replies");
  revalidatePath("/people");
  revalidatePath("/");
  redirect(`/replies/${id}`);
}

export async function pullInboxAction() {
  try {
    await pullMentions(getDb());
  } catch (error) {
    bail("/replies", error);
  }
  revalidatePath("/replies");
  revalidatePath("/");
  redirect("/replies?saved=pulled");
}

export async function draftInboxAction(formData: FormData) {
  const id = Number(formData.get("id"));
  try {
    const db = getDb();
    const { getInbox, saveInboxDraft } = await import("@/lib/inbox");
    const { addManualPost } = await import("@/lib/discover");
    const { draftReplies } = await import("@/lib/engage");
    const item = getInbox(db, id);
    if (!item) throw new Error("Reply not found.");
    let conversationId = 0;
    try {
      conversationId = (await addManualPost(db, aiFromEnv(), {
        url: item.url,
        text: item.text,
        name: item.authorName,
        handle: item.authorHandle,
      })).id;
    } catch {
      const { listConversations } = await import("@/lib/db");
      conversationId = listConversations(db).find((conversation) => conversation.url === item.url)?.id || 0;
    }
    if (!conversationId) throw new Error("Could not draft from that reply.");
    const drafted = await draftReplies(db, aiFromEnv(), conversationId);
    if (!drafted.replies.length) throw new Error("Manual mode is on. Write the reply yourself.");
    saveInboxDraft(db, id, drafted.replies[0]);
  } catch (error) {
    bail(`/replies/${id}`, error);
  }
  revalidatePath(`/replies/${id}`);
  redirect(`/replies/${id}?saved=draft`);
}

export async function answerInboxAction(formData: FormData) {
  const id = Number(formData.get("id"));
  const intent = String(formData.get("intent") || "sent");
  const reply = String(formData.get("reply") || "");
  let url = "";
  try {
    const db = getDb();
    const { getInbox } = await import("@/lib/inbox");
    const { rememberEdit } = await import("@/lib/checkin");
    const item = getInbox(db, id);
    if (!item) throw new Error("Reply not found.");
    rememberEdit(db, "inbox", id, String(formData.get("draft") || item.replyDraft || reply), reply);
    if (intent === "open") {
      const { markInboxOpened } = await import("@/lib/inbox");
      const { replyIntent } = await import("@/lib/xguard");
      markInboxOpened(db, id);
      url = replyIntent(reply, item.externalId);
    } else {
      markInboxAnswered(db, id, reply);
    }
  } catch (error) {
    bail(`/replies/${id}`, error);
  }
  revalidatePath("/replies");
  revalidatePath("/");
  if (intent === "open") redirect(url);
  redirect(`/replies/${id}?saved=sent`);
}

export async function warmAction(formData: FormData) {
  const id = Number(formData.get("id"));
  const handle = String(formData.get("handle") || "");
  try {
    markWarm(getDb(), handle, "They DM'd you or asked about the build.");
  } catch (error) {
    bail(`/people/${id}`, error);
  }
  revalidatePath(`/people/${id}`);
  revalidatePath("/");
  redirect(`/people/${id}?saved=warm`);
}

export async function saveSettingsAction(formData: FormData) {
  try {
    const db = getDb();
    saveAllowlist(db, String(formData.get("allowlist") || ""));
    const dollars = Number(formData.get("cap") || "0");
    setSpendCapCents(db, Math.round(dollars * 100));
  } catch (error) {
    bail("/settings", error);
  }
  revalidatePath("/settings");
  redirect("/settings?saved=1");
}

export async function syncNotionAction() {
  try {
    await syncAllowlist(getDb());
    await pullCalendar(getDb());
  } catch (error) {
    bail("/settings", error);
  }
  revalidatePath("/settings");
  revalidatePath("/posts");
  redirect("/settings?saved=sync");
}

export async function importKnowledgeAction(formData: FormData) {
  try {
    importKnowledge(getDb(), {
      title: String(formData.get("title") || ""),
      body: String(formData.get("body") || ""),
      url: String(formData.get("url") || ""),
    });
  } catch (error) {
    bail("/settings", error);
  }
  revalidatePath("/settings");
  redirect("/settings?saved=import");
}

export async function trendAction(formData: FormData) {
  const id = Number(formData.get("id"));
  const intent = String(formData.get("intent") || "open");
  let url = "/posts";
  try {
    const db = getDb();
    const trend = getTrend(db, id);
    if (!trend) throw new Error("That trend is gone.");
    const text = String(formData.get("final") || trend.draft).trim();
    if (!text) throw new Error("Write the post before opening X.");
    saveTrendDraft(db, id, text);
    if (intent === "open") {
      const handoff = createHandoff(db, {
        kind: "post",
        instruction: "Post it on X, then come back.",
        buttonLabel: "Open X",
        openUrl: postIntent(text),
        resumePath: "/posts",
        checkKind: "x_post",
        context: { text },
      });
      url = `/handoff/${handoff.id}`;
    }
  } catch (error) {
    bail("/posts", error);
  }
  revalidatePath("/posts");
  if (intent === "open") redirect(url);
  redirect("/posts?saved=edit");
}
