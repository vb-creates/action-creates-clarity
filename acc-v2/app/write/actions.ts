"use server";

import { revalidatePath } from "next/cache";
import { aiStatus } from "@/lib/ai";
import { draftPosts } from "@/lib/drafts";
import {
  addJournal,
  addMyPost,
  dismissMyPost,
  getProfile,
  listVoiceSamples,
  markMyPostPosted,
  updateMyPostText,
} from "@/lib/store";

function textField(formData: FormData, name: string): string {
  return String(formData.get(name) ?? "").trim();
}

function postId(formData: FormData): number | null {
  const id = Number(formData.get("id"));
  return Number.isInteger(id) && id > 0 ? id : null;
}

/** Only a web link is kept; anything else is dropped rather than stored. */
function webLink(value: string): string | undefined {
  return /^https?:\/\/\S+$/i.test(value) ? value : undefined;
}

/** AI drafts when it is on and answers; otherwise the entry itself, in the user's own words. */
async function draftsFrom(journal: string): Promise<string[]> {
  if (!aiStatus().on) return [journal];
  const options = await draftPosts({ profile: getProfile(), samples: listVoiceSamples(), journal });
  return options.length > 0 ? options : [journal];
}

export async function saveJournal(formData: FormData): Promise<void> {
  const text = textField(formData, "text");
  if (text) {
    const entry = addJournal(text);
    const drafts = await draftsFrom(text);
    // Added last to first, so the first option ends up as the newest draft.
    for (const draftText of drafts.reverse()) {
      addMyPost({ draftText, journalId: entry.id });
    }
  }
  revalidatePath("/", "layout");
}

export async function newBlankDraft(): Promise<void> {
  addMyPost({ draftText: "" });
  revalidatePath("/", "layout");
}

/** Called by the Post on X button before it opens X. */
export async function savePostText(id: number, text: string): Promise<void> {
  updateMyPostText(id, text);
  revalidatePath("/", "layout");
}

export async function markPosted(formData: FormData): Promise<void> {
  const id = postId(formData);
  const text = textField(formData, "text");
  if (id !== null && text) {
    markMyPostPosted(id, { text, url: webLink(textField(formData, "url")) });
  }
  revalidatePath("/", "layout");
}

export async function dismissPost(formData: FormData): Promise<void> {
  const id = postId(formData);
  if (id !== null) dismissMyPost(id);
  revalidatePath("/", "layout");
}
