"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { markReplyOpened, rememberEdit } from "@/lib/checkin";
import { getConversation, getDb } from "@/lib/db";
import { saveDiscoverPerson, skipDiscover, snoozePerson } from "@/lib/feed";
import { markInboxAnswered } from "@/lib/inbox";
import { markReplied } from "@/lib/engage";
import { errMsg } from "@/lib/text";
import { createHandoff } from "@/lib/handoff";
import { replyIntent } from "@/lib/xguard";
import { get, run, str } from "@/lib/sql";

function bail(path: string, error: unknown): never {
  redirect(`${path}?error=${encodeURIComponent(errMsg(error))}`);
}

export async function discoverAction(formData: FormData) {
  const id = Number(formData.get("id"));
  const intent = String(formData.get("intent") || "");
  const reply = String(formData.get("reply") || "");
  let next = "/discover";
  try {
    const db = getDb();
    if (intent === "draft") {
      const conversation = getConversation(db, id);
      if (!conversation) throw new Error("That conversation is gone.");
      const { draftStartingPoint } = await import("@/lib/prompts");
      const { aiFromEnv } = await import("@/lib/ai");
      const { voiceBlock } = await import("@/lib/checkin");
      const { methodText } = await import("@/lib/method");
      const text = await draftStartingPoint(aiFromEnv(), {
        text: conversation.text,
        handle: conversation.authorHandle,
        voice: voiceBlock(db),
        method: methodText(db),
      });
      run(db, "UPDATE conversations SET suggested_reply = ? WHERE id = ?", [text, id]);
    } else if (intent === "skip") skipDiscover(db, id, "skip");
    else if (intent === "reject") skipDiscover(db, id, "not_my_kind");
    else if (intent === "save") {
      saveDiscoverPerson(db, id);
      next = "/discover?saved=saved";
    } else if (intent === "notyet") {
      run(db, "UPDATE conversations SET intent_opened_at = NULL WHERE id = ?", [id]);
    } else if (intent === "sent") {
      const conversation = getConversation(db, id);
      const suggested = str(get(db, "SELECT suggested_reply FROM conversations WHERE id = ?", [id])?.suggested_reply);
      const text = reply || conversation?.replyText || suggested;
      if (conversation && text) markReplied(db, id, text);
    } else if (intent === "reply") {
      const conversation = getConversation(db, id);
      if (!conversation) throw new Error("That conversation is gone.");
      if (!reply.trim()) throw new Error("Write a reply first.");
      rememberEdit(db, "reply", id, str(get(db, "SELECT suggested_reply FROM conversations WHERE id = ?", [id])?.suggested_reply), reply);
      markReplyOpened(db, id);
      run(db, "UPDATE conversations SET suggested_reply = ? WHERE id = ?", [reply, id]);
      const handoff = createHandoff(db, {
        kind: "reply",
        instruction: "Reply on X, then come back.",
        buttonLabel: "Open X",
        openUrl: replyIntent(reply, conversation.externalId),
        resumePath: "/discover",
        checkKind: "x_post",
        context: { conversationId: String(id), text: reply },
      });
      next = `/handoff/${handoff.id}`;
    } else if (intent === "follow") {
      const conversation = getConversation(db, id);
      if (!conversation) throw new Error("That conversation is gone.");
      const handoff = createHandoff(db, {
        kind: "follow",
        instruction: `Open @${conversation.authorHandle} on X, then come back.`,
        buttonLabel: "Open profile",
        openUrl: `https://x.com/${conversation.authorHandle}`,
        resumePath: "/discover",
        checkKind: "none",
        context: { handle: conversation.authorHandle },
      });
      next = `/handoff/${handoff.id}`;
    }
  } catch (error) {
    bail("/discover", error);
  }
  revalidatePath("/discover");
  revalidatePath("/people");
  redirect(next);
}

export async function replyInboxAction(formData: FormData) {
  const id = Number(formData.get("id"));
  const intent = String(formData.get("intent") || "");
  const reply = String(formData.get("reply") || "");
  let next = "/replies";
  try {
    const db = getDb();
    const row = get(db, "SELECT * FROM inbox WHERE id = ?", [id]);
    if (!row) throw new Error("That reply is gone.");
    if (intent === "draft") {
      const { draftStartingPoint } = await import("@/lib/prompts");
      const { aiFromEnv } = await import("@/lib/ai");
      const { voiceBlock } = await import("@/lib/checkin");
      const { methodText } = await import("@/lib/method");
      const text = await draftStartingPoint(aiFromEnv(), {
        text: str(row.text),
        handle: str(row.author_handle),
        voice: voiceBlock(db),
        method: methodText(db),
      });
      run(db, "UPDATE inbox SET suggested_reply = ? WHERE id = ?", [text, id]);
    } else if (intent === "skip") run(db, "UPDATE inbox SET status = 'skipped' WHERE id = ?", [id]);
    else if (intent === "handled") {
      markInboxAnswered(db, id, reply || str(row.suggested_reply) || "Handled.");
      next = "/replies?saved=handled";
    } else if (intent === "save") {
      const { createPerson, getPersonByHandle } = await import("@/lib/db");
      const handle = str(row.author_handle);
      if (!getPersonByHandle(db, handle)) createPerson(db, { name: str(row.author_name) || handle, handle });
      next = "/replies?saved=saved";
    } else if (intent === "reply") {
      if (!reply.trim()) throw new Error("Write a reply first.");
      rememberEdit(db, "inbox", id, str(row.suggested_reply), reply);
      const handoff = createHandoff(db, {
        kind: "reply",
        instruction: "Reply on X, then come back.",
        buttonLabel: "Open X",
        openUrl: replyIntent(reply, str(row.external_id)),
        resumePath: "/replies",
        checkKind: "x_post",
        context: { inboxId: String(id), text: reply },
      });
      next = `/handoff/${handoff.id}`;
    }
  } catch (error) {
    bail("/replies", error);
  }
  revalidatePath("/replies");
  revalidatePath("/people");
  redirect(next);
}

export async function personAction(formData: FormData) {
  const id = Number(formData.get("id"));
  const intent = String(formData.get("intent") || "");
  let next = "/people/discovered";
  try {
    const db = getDb();
    if (intent === "snooze") snoozePerson(db, id);
    else if (intent === "stage") {
      const { savePerson } = await import("@/lib/engage");
      const { getPerson } = await import("@/lib/db");
      const person = getPerson(db, id);
      if (!person) throw new Error("Person not found.");
      savePerson(db, id, {
        name: person.name,
        handle: person.handle,
        notes: person.notes,
        tags: person.tags.join(", "),
        status: String(formData.get("status") || person.status),
        nextFollowUp: person.nextFollowUp || "",
      });
    } else if (intent === "reply") {
      const row = get(db, "SELECT latest_post_id, handle FROM people WHERE id = ?", [id]);
      const postId = str(row?.latest_post_id);
      const text = String(formData.get("reply") || "").trim();
      if (!postId) throw new Error("No post to reply to yet.");
      if (!text) throw new Error("Write a reply first.");
      const handoff = createHandoff(db, {
        kind: "reply",
        instruction: "Reply on X, then come back.",
        buttonLabel: "Open X",
        openUrl: replyIntent(text, postId),
        resumePath: "/people/discovered?due=1",
        checkKind: "x_post",
        context: { text },
      });
      next = `/handoff/${handoff.id}`;
    } else if (intent === "follow") {
      const row = get(db, "SELECT handle FROM people WHERE id = ?", [id]);
      const handle = str(row?.handle);
      if (!handle) throw new Error("No handle to open.");
      const handoff = createHandoff(db, {
        kind: "follow",
        instruction: `Open @${handle} on X, then come back.`,
        buttonLabel: "Open profile",
        openUrl: `https://x.com/${handle}`,
        resumePath: "/people/discovered?due=1",
        checkKind: "none",
        context: { handle },
      });
      next = `/handoff/${handoff.id}`;
    }
  } catch (error) {
    bail(`/people/discovered?due=1`, error);
  }
  revalidatePath("/people");
  revalidatePath("/");
  redirect(next);
}
