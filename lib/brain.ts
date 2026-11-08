import type { DB } from "./db";
import { all, run, str } from "./sql";
import { retrieve, type SourceHit } from "./knowledge";
import { parseModelJson } from "./text";
import type { Ai } from "./types";

export type ChatTurn = { id: number; role: "user" | "assistant"; body: string; sources: SourceHit[] };

export function listChat(db: DB): ChatTurn[] {
  return all(db, "SELECT * FROM chat_messages ORDER BY id ASC LIMIT 40").map((row) => ({
    id: Number(row.id),
    role: str(row.role) === "user" ? "user" : "assistant",
    body: str(row.body),
    sources: parseSources(str(row.sources)),
  }));
}

export async function askBrain(db: DB, ai: Ai, question: string, now = new Date()): Promise<ChatTurn> {
  const text = question.trim();
  if (!text) throw new Error("Ask something first.");
  if (text.length > 2000) throw new Error("Keep the question shorter.");
  run(db, "INSERT INTO chat_messages (role, body, sources, created_at) VALUES ('user', ?, '', ?)", [text, now.toISOString()]);
  const sources = retrieve(db, text, 4);
  const answer = ai.configured ? await answerWithAi(ai, text, sources) : answerFromSources(text, sources);
  const id = run(db, "INSERT INTO chat_messages (role, body, sources, created_at) VALUES ('assistant', ?, ?, ?)", [
    answer,
    JSON.stringify(sources.map((source) => ({ title: source.title, notionId: source.notionId }))),
    now.toISOString(),
  ]);
  return { id, role: "assistant", body: answer, sources };
}

function answerFromSources(question: string, sources: SourceHit[]): string {
  if (!sources.length) {
    return `I don't have "${question}" in the check-ins, knowledge pages, or X activity saved here.`;
  }
  const lines = sources.map((source) => `From ${source.title}: ${source.excerpt}`);
  return lines.join("\n\n");
}

async function answerWithAi(ai: Ai, question: string, sources: SourceHit[]): Promise<string> {
  if (!sources.length) {
    return `I don't have that in the check-ins, knowledge pages, or X activity saved here.`;
  }
  try {
    const content = await ai.complete([
      {
        role: "system",
        content: `TASK: brain
Answer only from the supplied sources. Do not use outside knowledge. If the sources do not contain the answer, say you don't have it in memory.
Name the source title you used. No contrast flips. No pitch.
Return JSON only: {"answer":""}`,
      },
      { role: "user", content: JSON.stringify({ question, sources }) },
    ]);
    const parsed = parseModelJson(content) as { answer?: string };
    const answer = String(parsed.answer || "").trim();
    return answer || answerFromSources(question, sources);
  } catch {
    return answerFromSources(question, sources);
  }
}

function parseSources(value: string): SourceHit[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as Array<{ title?: string; notionId?: string }>;
    return parsed.map((item) => ({
      title: String(item.title || "Source"),
      notionId: String(item.notionId || ""),
      excerpt: "",
      kind: "saved",
    }));
  } catch {
    return [];
  }
}
