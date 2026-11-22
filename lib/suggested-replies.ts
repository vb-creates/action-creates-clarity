import fs from "node:fs";
import path from "node:path";
import { SYNC_REPO } from "./acc-sync";

export type SuggestionFile = {
  generated_at?: string;
  date?: string;
  by_post_id?: Record<string, { handle?: string; options?: string[] }>;
};

export function readSuggestions(repoDir = SYNC_REPO): SuggestionFile {
  for (const file of [path.join(repoDir, "feed", "suggested_replies.json"), path.join("data", "suggested_replies.json")]) {
    if (!fs.existsSync(file)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as SuggestionFile;
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      continue;
    }
  }
  return {};
}

export function optionsFor(postId: string, file: SuggestionFile, inline: string[] = []): string[] {
  const fromFile = file.by_post_id?.[postId]?.options || [];
  const merged = [...inline, ...fromFile].map((item) => item.trim()).filter(Boolean);
  return [...new Set(merged)].slice(0, 3);
}
