import {
  addInteraction,
  commitReply,
  getConversation,
  getIdea,
  getPerson,
  getProfile,
  listConversations,
  listInteractions,
  listOpenIdeas,
  listPeople,
  publishIdea,
  saveDmDraft,
  saveIdeaDraft,
  setReplyOptions,
  updatePerson,
  type DB,
} from "./db";
import {
  addDays,
  clip,
  followUpLabel,
  localISODate,
  parseDateField,
  parseModelJson,
  parseTags,
  parseXPostUrl,
} from "./text";
import { voiceBlock } from "./checkin";
import type { Ai, Conversation, Person, PersonStatus, PostIdea } from "./types";

export async function draftReplies(
  db: DB,
  ai: Ai,
  conversationId: number,
): Promise<{ mode: "ai" | "manual"; replies: string[] }> {
  const conversation = getConversation(db, conversationId);
  if (!conversation) throw new Error("Conversation not found.");
  if (!ai.configured) return { mode: "manual", replies: [] };

  const profile = getProfile(db);
  const content = await ai.complete([
    {
      role: "system",
      content: `TASK: replies
You draft X replies for the user. Return 2 or 3 replies.
Rules:
- Sound like their voice and writing principles
- One to three sentences, each reply under 280 characters
- Add a specific observation, question, or useful detail
- Do not pitch, sell, name a product, or add a call to action
- No hashtags, no emojis, no quotation marks around the whole reply
- Use only the post plus the voice block. Do not invent his experience.
${voiceBlock(db)}
Return JSON only: {"replies":["...","..."]}`,
    },
    {
      role: "user",
      content: JSON.stringify({
        whoYouHelp: profile.whoHelp,
        problem: profile.problem,
        voice: clip(profile.voice, 1500),
        examples: clip(profile.examples, 1500),
        post: {
          authorName: conversation.authorName,
          authorHandle: conversation.authorHandle,
          text: conversation.text,
        },
      }),
    },
  ]);
  const parsed = parseModelJson(content) as { replies?: unknown };
  const replies = Array.isArray(parsed.replies)
    ? parsed.replies.map((reply) => String(reply).trim()).filter(Boolean).slice(0, 3)
    : [];
  if (replies.length < 2) throw new Error("AI returned too few replies. Try again.");
  setReplyOptions(db, conversationId, replies);
  return { mode: "ai", replies };
}

export function markReplied(db: DB, conversationId: number, replyText: string, now = new Date()): { person: Person } {
  return { person: commitReply(db, conversationId, replyText, now) };
}

export async function draftFollowUp(
  db: DB,
  ai: Ai,
  personId: number,
): Promise<{ mode: "ai" | "manual"; dm: string }> {
  const person = getPerson(db, personId);
  if (!person) throw new Error("Person not found.");
  if (!ai.configured) return { mode: "manual", dm: "" };

  const profile = getProfile(db);
  const history = listInteractions(db, personId).slice(0, 8).reverse();
  const content = await ai.complete([
    {
      role: "system",
      content: `TASK: dm
Draft one short follow-up DM the user can copy into X.
Use the history. Be specific and genuine.
Do not pitch, sell, or include a link. Under 500 characters.
Return JSON only: {"dm":"..."}`,
    },
    {
      role: "user",
      content: JSON.stringify({
        voice: clip(profile.voice, 1200),
        whoYouHelp: profile.whoHelp,
        person: {
          name: person.name,
          handle: person.handle,
          status: person.status,
          notes: clip(person.notes, 1000),
        },
        history: history.map((item) => ({ kind: item.kind, body: clip(item.body, 500), at: item.createdAt })),
      }),
    },
  ]);
  const parsed = parseModelJson(content) as { dm?: unknown };
  const dm = String(parsed.dm || "").trim();
  if (!dm) throw new Error("AI returned an empty DM.");
  saveDmDraft(db, personId, dm.slice(0, 2000));
  return { mode: "ai", dm: dm.slice(0, 2000) };
}

export function logSentDm(db: DB, personId: number, body: string, now = new Date()): void {
  const followUp = addDays(localISODate(now), 7);
  addInteraction(db, { personId, kind: "dm", body, followUp, dmDraft: body.trim() }, now);
}

export function addNote(db: DB, personId: number, body: string, now = new Date()): void {
  addInteraction(db, { personId, kind: "note", body }, now);
}

export function savePerson(
  db: DB,
  id: number,
  input: { name: string; handle: string; notes: string; tags: string; status: string; nextFollowUp: string },
): Person {
  return updatePerson(db, id, {
    name: input.name,
    handle: input.handle,
    notes: input.notes,
    tags: parseTags(input.tags),
    status: input.status as PersonStatus,
    nextFollowUp: parseDateField(input.nextFollowUp),
  });
}

export async function draftPost(db: DB, ai: Ai, ideaId: number): Promise<{ mode: "ai" | "manual"; draft: string }> {
  const idea = getIdea(db, ideaId);
  if (!idea) throw new Error("Post idea not found.");
  if (!ai.configured) return { mode: "manual", draft: idea.draft || "" };

  const profile = getProfile(db);
  const conversation = idea.conversationId ? getConversation(db, idea.conversationId) : null;
  const content = await ai.complete([
    {
      role: "system",
      content: `TASK: post
Draft one X post in the user's voice from the idea and the conversation that sparked it.
Specific and useful. No hashtag stuffing, no thread, no pitch.
Do not pitch. Under 500 characters.
Return JSON only: {"post":"..."}`,
    },
    {
      role: "user",
      content: JSON.stringify({
        whoYouHelp: profile.whoHelp,
        problem: profile.problem,
        voice: clip(profile.voice, 1500),
        examples: clip(profile.examples, 1500),
        idea: idea.title,
        conversation: conversation
          ? { authorHandle: conversation.authorHandle, text: clip(conversation.text, 500) }
          : null,
      }),
    },
  ]);
  const parsed = parseModelJson(content) as { post?: unknown };
  const draft = String(parsed.post || "").trim();
  if (!draft) throw new Error("AI returned an empty post.");
  const saved = saveIdeaDraft(db, ideaId, draft);
  return { mode: "ai", draft: saved.draft || draft };
}

export function savePostDraft(db: DB, ideaId: number, draft: string): PostIdea {
  return saveIdeaDraft(db, ideaId, draft);
}

export function publishPost(db: DB, ideaId: number, draft: string, urlInput: string): void {
  publishIdea(db, ideaId, draft, parseXPostUrl(urlInput).url);
}

export type TodayFollowUp = Person & { label: string; due: boolean };

export type Today = {
  today: string;
  toReply: Conversation[];
  followUps: TodayFollowUp[];
  ideas: PostIdea[];
};

export function getToday(db: DB, now = new Date()): Today {
  const today = localISODate(now);
  const horizon = addDays(today, 7);
  const followUps = listPeople(db, { dueBy: horizon }).slice(0, 8).map((person) => ({
    ...person,
    label: followUpLabel(person.nextFollowUp || today, today),
    due: (person.nextFollowUp || "") <= today,
  }));
  return {
    today,
    toReply: listConversations(db, "new").slice(0, 6),
    followUps,
    ideas: listOpenIdeas(db).slice(0, 4),
  };
}
