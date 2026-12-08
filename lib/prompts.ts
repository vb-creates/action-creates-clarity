import type { ChatMessage } from "./types";
import { parseModelJson } from "./text";
import type { Ai } from "./types";

export function talkingPoints(text: string): string[] {
  const parts = text
    .split(/\n+|(?<=[.?!])\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 24);
  return [...new Set(parts)].slice(0, 3).map((part) => (part.length > 120 ? `${part.slice(0, 117).trim()}…` : part));
}

export function manualReply(text: string): string {
  const point = talkingPoints(text)[0] || text.trim().slice(0, 90);
  return `Still sitting with this line: ${point} What was the moment that made you write it?`;
}

export function buildPostMessages(input: {
  voice: string;
  method: string;
  checkIn: string;
  slots: string[];
  performance: string;
  trends: string;
  sources: Array<{ title: string; excerpt: string }>;
}): ChatMessage[] {
  return [
    {
      role: "system",
      content: `TASK: posts
Write one X post per slot. This is a starting point he will edit. Do not tell him to post it unchanged.
Use only the check-in, his voice block, the method notes, the trend notes, the knowledge excerpts, and the performance notes. If a detail is not in those sources, leave it out.
${input.voice}
Method, formats and principles only:
${input.method || "ACC method: one real observation, no invented result."}
No offers and no funnels. Do not pitch.
Return JSON only: {"posts":[{"slot":"07:30","idea":"","text":""}]}`,
    },
    {
      role: "user",
      content: JSON.stringify({
        slots: input.slots,
        checkIn: input.checkIn,
        performance: input.performance,
        trends: input.trends,
        sources: input.sources,
      }),
    },
  ];
}

export function buildReplyMessages(input: {
  voice: string;
  method: string;
  handle: string;
  text: string;
  points: string[];
}): ChatMessage[] {
  return [
    {
      role: "system",
      content: `TASK: reply
Write one reply as a starting point he will edit. Ground it in one specific line of their post and in his voice block.
Do not tell him to copy it as-is. Do not pitch, sell, or add a call to action.
Use only their post, the talking points, his voice, and the method notes. Do not invent his experience.
${input.voice}
Method:
${input.method || "One useful observation from work he actually did."}
Return JSON only: {"reply":""}`,
    },
    {
      role: "user",
      content: JSON.stringify({
        authorHandle: input.handle,
        post: input.text,
        talkingPoints: input.points,
      }),
    },
  ];
}

export async function draftStartingPoint(
  ai: Ai,
  input: { text: string; handle: string; voice: string; method: string },
): Promise<string> {
  if (!ai.configured) return manualReply(input.text);
  try {
    const content = await ai.complete(
      buildReplyMessages({
        voice: input.voice,
        method: input.method,
        handle: input.handle,
        text: input.text,
        points: talkingPoints(input.text),
      }),
    );
    const parsed = parseModelJson(content) as { reply?: string };
    const reply = String(parsed.reply || "").trim();
    return reply || manualReply(input.text);
  } catch {
    return manualReply(input.text);
  }
}
