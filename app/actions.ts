"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { aiFromEnv } from "@/lib/ai";
import { markReplyOpened, rememberEdit } from "@/lib/checkin";
import { createPerson, dismissConversation, getConversation, getDb, saveProfile } from "@/lib/db";
import { createHandoff } from "@/lib/handoff";
import { replyIntent } from "@/lib/xguard";
import { addManualPost, pullFromX } from "@/lib/discover";
import {
  addNote,
  draftFollowUp,
  draftPost,
  draftReplies,
  logSentDm,
  markReplied,
  publishPost,
  savePerson,
  savePostDraft,
} from "@/lib/engage";
import { errMsg } from "@/lib/text";

function bail(path: string, error: unknown): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}error=${encodeURIComponent(errMsg(error))}`);
}

export async function saveProfileAction(formData: FormData) {
  try {
    saveProfile(getDb(), {
      whoHelp: String(formData.get("whoHelp") || ""),
      problem: String(formData.get("problem") || ""),
      keywords: String(formData.get("keywords") || ""),
      voice: String(formData.get("voice") || ""),
      examples: String(formData.get("examples") || ""),
    });
  } catch (error) {
    bail("/setup", error);
  }
  revalidatePath("/setup");
  revalidatePath("/");
  redirect("/setup?saved=1");
}

export async function pullFromXAction() {
  let added = 0;
  try {
    added = (await pullFromX(getDb(), aiFromEnv())).added;
  } catch (error) {
    bail("/discover", error);
  }
  revalidatePath("/discover");
  revalidatePath("/");
  redirect(`/discover?added=${added}`);
}

export async function addManualAction(formData: FormData) {
  let id = 0;
  try {
    const conversation = await addManualPost(getDb(), aiFromEnv(), {
      url: String(formData.get("url") || ""),
      text: String(formData.get("text") || ""),
      name: String(formData.get("name") || ""),
      handle: String(formData.get("handle") || ""),
    });
    id = conversation.id;
  } catch (error) {
    bail("/discover", error);
  }
  revalidatePath("/discover");
  revalidatePath("/");
  redirect(`/discover/${id}`);
}

export async function draftRepliesAction(formData: FormData) {
  const id = Number(formData.get("id"));
  let manual = false;
  try {
    manual = (await draftReplies(getDb(), aiFromEnv(), id)).mode === "manual";
  } catch (error) {
    bail(`/discover/${id}`, error);
  }
  revalidatePath(`/discover/${id}`);
  redirect(manual ? `/discover/${id}?notice=manual` : `/discover/${id}?saved=drafts`);
}

export async function markRepliedAction(formData: FormData) {
  const id = Number(formData.get("id"));
  const intent = String(formData.get("intent") || "sent");
  const reply = String(formData.get("reply") || "");
  const draft = String(formData.get("draft") || "");
  if (intent === "open") {
    let url = "";
    try {
      const db = getDb();
      const conversation = getConversation(db, id);
      if (!conversation) throw new Error("Conversation not found.");
      if (!reply.trim()) throw new Error("Write a reply before opening X.");
      rememberEdit(db, "reply", id, draft || reply, reply);
      markReplyOpened(db, id);
      const handoff = createHandoff(db, {
        kind: "reply",
        instruction: "Reply on X, then come back.",
        buttonLabel: "Open X",
        openUrl: replyIntent(reply, conversation.externalId),
        resumePath: `/discover/${id}`,
        checkKind: "x_post",
        context: { conversationId: String(id), text: reply },
      });
      url = `/handoff/${handoff.id}`;
    } catch (error) {
      bail(`/discover/${id}`, error);
    }
    revalidatePath("/");
    revalidatePath(`/discover/${id}`);
    redirect(url);
  }
  let personId = 0;
  try {
    const db = getDb();
    rememberEdit(db, "reply", id, draft || reply, reply);
    personId = markReplied(db, id, reply).person.id;
  } catch (error) {
    bail(`/discover/${id}`, error);
  }
  revalidatePath("/");
  revalidatePath("/discover");
  revalidatePath("/people");
  redirect(`/people/${personId}?saved=reply`);
}

export async function dismissAction(formData: FormData) {
  const id = Number(formData.get("id"));
  try {
    dismissConversation(getDb(), id);
  } catch (error) {
    bail("/discover", error);
  }
  revalidatePath("/discover");
  revalidatePath("/");
  redirect("/discover?saved=dismissed");
}

export async function addPersonAction(formData: FormData) {
  let personId = 0;
  try {
    personId = createPerson(getDb(), {
      name: String(formData.get("name") || ""),
      handle: String(formData.get("handle") || ""),
    }).id;
  } catch (error) {
    bail("/people", error);
  }
  revalidatePath("/people");
  redirect(`/people/${personId}`);
}

export async function updatePersonAction(formData: FormData) {
  const id = Number(formData.get("id"));
  try {
    savePerson(getDb(), id, {
      name: String(formData.get("name") || ""),
      handle: String(formData.get("handle") || ""),
      notes: String(formData.get("notes") || ""),
      tags: String(formData.get("tags") || ""),
      status: String(formData.get("status") || ""),
      nextFollowUp: String(formData.get("nextFollowUp") || ""),
    });
  } catch (error) {
    bail(`/people/${id}`, error);
  }
  revalidatePath(`/people/${id}`);
  revalidatePath("/people");
  revalidatePath("/");
  redirect(`/people/${id}?saved=person`);
}

export async function addNoteAction(formData: FormData) {
  const id = Number(formData.get("id"));
  try {
    addNote(getDb(), id, String(formData.get("body") || ""));
  } catch (error) {
    bail(`/people/${id}`, error);
  }
  revalidatePath(`/people/${id}`);
  redirect(`/people/${id}?saved=note`);
}

export async function draftDmAction(formData: FormData) {
  const id = Number(formData.get("id"));
  let manual = false;
  try {
    manual = (await draftFollowUp(getDb(), aiFromEnv(), id)).mode === "manual";
  } catch (error) {
    bail(`/people/${id}`, error);
  }
  revalidatePath(`/people/${id}`);
  redirect(manual ? `/people/${id}?notice=manual#dm` : `/people/${id}?saved=dmdraft#dm`);
}

export async function logDmAction(formData: FormData) {
  const id = Number(formData.get("id"));
  try {
    logSentDm(getDb(), id, String(formData.get("body") || ""));
  } catch (error) {
    bail(`/people/${id}`, error);
  }
  revalidatePath(`/people/${id}`);
  revalidatePath("/");
  redirect(`/people/${id}?saved=dm#dm`);
}

export async function draftPostAction(formData: FormData) {
  const id = Number(formData.get("id"));
  try {
    const result = await draftPost(getDb(), aiFromEnv(), id);
    if (result.mode === "manual") throw new Error("Manual mode is on. Write this post yourself.");
  } catch (error) {
    bail("/", error);
  }
  revalidatePath("/");
  redirect("/?saved=draft");
}

export async function saveIdeaAction(formData: FormData) {
  const id = Number(formData.get("id"));
  const intent = String(formData.get("intent") || "save");
  const draft = String(formData.get("draft") || "");
  try {
    if (intent === "publish") publishPost(getDb(), id, draft, String(formData.get("url") || ""));
    else savePostDraft(getDb(), id, draft);
  } catch (error) {
    bail("/", error);
  }
  revalidatePath("/");
  redirect(intent === "publish" ? "/?saved=published" : "/?saved=draft");
}
