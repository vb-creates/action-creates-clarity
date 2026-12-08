"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { addReplyLog, updateReplyLog } from "@/lib/reply-log";
import { errMsg } from "@/lib/text";

function bail(error: unknown): never {
  redirect(`/people/log?error=${encodeURIComponent(errMsg(error))}`);
}

export async function addReplyLogAction(formData: FormData) {
  try {
    addReplyLog(getDb(), {
      postUrl: String(formData.get("postUrl") || ""),
      authorHandle: String(formData.get("authorHandle") || ""),
      postText: String(formData.get("postText") || ""),
      whyItFits: String(formData.get("whyItFits") || ""),
      replyText: String(formData.get("replyText") || ""),
      status: String(formData.get("status") || "drafted"),
      entryDate: String(formData.get("entryDate") || ""),
      followUpDate: String(formData.get("followUpDate") || ""),
    });
  } catch (error) {
    bail(error);
  }
  revalidatePath("/people/log");
  redirect("/people/log?saved=added");
}

export async function updateReplyLogAction(formData: FormData) {
  try {
    updateReplyLog(getDb(), Number(formData.get("id")), {
      replyText: String(formData.get("replyText") || ""),
      status: String(formData.get("status") || ""),
      followUpDate: String(formData.get("followUpDate") || ""),
    });
  } catch (error) {
    bail(error);
  }
  revalidatePath("/people/log");
  redirect("/people/log?saved=edited");
}
