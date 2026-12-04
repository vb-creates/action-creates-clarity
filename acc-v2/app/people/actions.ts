"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { DM_KINDS, type AddPostState, type DmKind } from "@/components/people/kinds";
import { aiStatus } from "@/lib/ai";
import { draftDm, draftReplies } from "@/lib/drafts";
import { cleanHandle } from "@/lib/links";
import {
  addEvent,
  addTarget,
  addVoiceSample,
  deletePerson,
  getPerson,
  getProfile,
  getTarget,
  isBlocked,
  listEvents,
  listVoiceSamples,
  saveTargetAiDrafts,
  saveTargetDraft,
  setTargetStatus,
  undoLastEvent,
  updatePersonNote,
  upsertPerson,
} from "@/lib/store";
import type { EventKind, Person, Target } from "@/lib/types";
import { fetchPost, parsePostUrl } from "@/lib/xpost";

/** Drafts are written from the newest few samples of the user's voice. */
const VOICE_SAMPLE_LIMIT = 12;

/** Events the user records with one tap, without any text. */
const TAP_EVENTS: EventKind[] = ["they_replied", "they_dmed", "topic_touched", "won", "opted_out", "revived"];

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function refresh(): void {
  revalidatePath("/", "layout");
}

function isDmKind(kind: string): kind is DmKind {
  return (DM_KINDS as readonly string[]).includes(kind);
}

function sameHandle(a: string, b: string): boolean {
  return cleanHandle(a).toLowerCase() === cleanHandle(b).toLowerCase();
}

/** Blocked accounts are never added; the People page says why. */
function refuseIfBlocked(account: { handle: string; xUserId?: string }): void {
  if (isBlocked(account)) redirect(`/people?blocked=${encodeURIComponent(cleanHandle(account.handle))}`);
}

async function writeReplyDrafts(person: Person, target: Target): Promise<void> {
  if (!aiStatus().on || !target.text || target.aiDrafts.length > 0) return;
  const drafts = await draftReplies({
    profile: getProfile(),
    samples: listVoiceSamples(VOICE_SAMPLE_LIMIT),
    post: { text: target.text, handle: person.handle, name: person.name },
    history: listEvents(person.id),
  });
  if (drafts.length > 0) saveTargetAiDrafts(target.id, drafts);
}

export async function addPersonFromLink(formData: FormData): Promise<void> {
  const url = field(formData, "url");
  if (!url) redirect("/people");

  const post = await fetchPost(url);
  if (!post) redirect(`/people?add=manual&url=${encodeURIComponent(url)}`);
  refuseIfBlocked({ handle: post.handle, xUserId: post.xUserId });

  const person = upsertPerson({
    handle: post.handle,
    name: post.name,
    xUserId: post.xUserId,
    avatarUrl: post.avatarUrl,
    note: field(formData, "note"),
  });
  const target = addTarget(person.id, { url: post.url, tweetId: post.tweetId, text: post.text });
  await writeReplyDrafts(person, target);

  refresh();
  redirect(`/people/${person.id}`);
}

/** The fallback when the post could not be read: the user types who and what. */
export async function addPersonManually(formData: FormData): Promise<void> {
  const url = field(formData, "url");
  const handle = cleanHandle(field(formData, "handle"));
  if (!handle) redirect(`/people?add=manual&url=${encodeURIComponent(url)}`);
  refuseIfBlocked({ handle });

  const person = upsertPerson({ handle, name: field(formData, "name"), note: field(formData, "note") });
  const parsed = parsePostUrl(url);
  const text = field(formData, "text");
  if (parsed && text) {
    const target = addTarget(person.id, { url, tweetId: parsed.tweetId, text });
    await writeReplyDrafts(person, target);
  }

  refresh();
  redirect(`/people/${person.id}`);
}

/** Saves a pasted post link as the next post to reply to for someone already in ACC. */
export async function addPostForPerson(_previous: AddPostState, formData: FormData): Promise<AddPostState> {
  const person = getPerson(Number(formData.get("personId")));
  const url = field(formData, "url");
  const parsed = parsePostUrl(url);
  if (!person || !parsed) return { error: "That does not look like a link to a post on X." };

  const post = await fetchPost(url);
  if (post && !sameHandle(post.handle, person.handle)) {
    return { error: `That post is by @${post.handle}, not @${person.handle}.` };
  }

  // When the post cannot be read, keep the link anyway: the user reads it on X.
  const target = addTarget(
    person.id,
    post ? { url: post.url, tweetId: post.tweetId, text: post.text } : { url, tweetId: parsed.tweetId, text: "" },
  );
  if (target.status !== "open") {
    return { error: "You already replied to or skipped that post. Paste a different one." };
  }
  await writeReplyDrafts(person, target);

  refresh();
  return { error: "" };
}

export async function saveReplyDraft(targetId: number, text: string): Promise<void> {
  saveTargetDraft(targetId, text);
  refresh();
}

export async function markReplySent(formData: FormData): Promise<void> {
  const target = getTarget(Number(formData.get("targetId")));
  const text = field(formData, "text");
  if (target && target.status === "open" && text) {
    addEvent(target.personId, "i_replied", { text, draftText: target.aiDrafts[0] ?? "", url: target.url });
    setTargetStatus(target.id, "replied");
    addVoiceSample(text, "sent_reply");
  }
  refresh();
}

export async function skipTarget(formData: FormData): Promise<void> {
  setTargetStatus(Number(formData.get("targetId")), "skipped");
  refresh();
}

/** Returns DM drafts to the box that asked. They are not stored until one is sent. */
export async function writeDmDrafts(personId: number, kind: DmKind): Promise<string[]> {
  const person = getPerson(personId);
  if (!person || !isDmKind(kind)) return [];
  const drafts = await draftDm({
    profile: getProfile(),
    samples: listVoiceSamples(VOICE_SAMPLE_LIMIT),
    person: { handle: person.handle, name: person.name, note: person.note },
    history: person.events,
    kind,
  });
  refresh();
  return drafts;
}

export async function markDmSent(formData: FormData): Promise<void> {
  const personId = Number(formData.get("personId"));
  const kind = field(formData, "kind");
  const text = field(formData, "text");
  if (getPerson(personId) && isDmKind(kind) && text) {
    addEvent(personId, kind === "ask" ? "ask_sent" : "dm_sent", { text, draftText: field(formData, "draftText") });
    addVoiceSample(text, "sent_dm");
  }
  refresh();
}

export async function recordEvent(personId: number, kind: EventKind): Promise<void> {
  if (TAP_EVENTS.includes(kind)) addEvent(personId, kind);
  refresh();
}

export async function undoLast(personId: number): Promise<void> {
  undoLastEvent(personId);
  refresh();
}

export async function saveNote(personId: number, formData: FormData): Promise<void> {
  updatePersonNote(personId, field(formData, "note"));
  refresh();
}

export async function removePerson(personId: number): Promise<void> {
  deletePerson(personId);
  refresh();
  redirect("/people");
}
