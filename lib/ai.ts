import type { Ai, ChatMessage } from "./types";

export type AiEnv = {
  ACC_AI_API_KEY?: string;
  OPENAI_API_KEY?: string;
  ACC_AI_BASE_URL?: string;
  ACC_AI_MODEL?: string;
};

export function aiFromEnv(env: AiEnv | NodeJS.ProcessEnv = process.env, fetchImpl: typeof fetch = fetch): Ai {
  const apiKey = env.ACC_AI_API_KEY?.trim() || env.OPENAI_API_KEY?.trim() || "";
  const baseUrl = (env.ACC_AI_BASE_URL?.trim() || "https://api.openai.com/v1").replace(/\/$/, "");
  const model = env.ACC_AI_MODEL?.trim() || "gpt-4o-mini";
  return {
    configured: Boolean(apiKey),
    model,
    async complete(messages: ChatMessage[]) {
      if (!apiKey) throw new Error("AI is not configured.");
      const response = await fetchImpl(`${baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ model, temperature: 0.7, messages }),
        signal: AbortSignal.timeout(30000),
      });
      const payload = (await response.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: unknown } }>;
        error?: { message?: string };
      } | null;
      if (!response.ok) {
        const detail = payload?.error?.message;
        throw new Error(detail ? `AI request failed: ${detail}` : `AI request failed (${response.status}).`);
      }
      const content = payload?.choices?.[0]?.message?.content;
      const text = readContent(content);
      if (!text) throw new Error("AI returned an empty response.");
      return text;
    },
  };
}

function readContent(content: unknown): string {
  if (typeof content === "string") return content.trim();
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && "text" in part) return String((part as { text?: string }).text || "");
        return "";
      })
      .join("")
      .trim();
  }
  return "";
}
