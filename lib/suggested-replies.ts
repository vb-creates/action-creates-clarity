import fs from "node:fs";
import path from "node:path";
import { SYNC_REPO } from "./acc-sync";

export type SuggestionFile = {
  generated_at?: string;
  date?: string;
  by_post_id?: Record<string, { handle?: string; options?: string[]; discovery_review?: {
    version: 1; verdict: "recommend" | "skip" | "uncertain"; observation: string;
    evidence: { post_id: string; quote: string }[];
  } }>;
};

export function readSuggestions(repoDir = SYNC_REPO, root = process.cwd()): SuggestionFile {
  const deliveries: SuggestionFile[] = [];
  for (const file of [path.join(repoDir, "feed", "suggested_replies.json"), path.join(root, "data", "suggested_replies.json")]) {
    if (!fs.existsSync(file)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as SuggestionFile;
      if (parsed && typeof parsed === "object") deliveries.push(parsed);
    } catch {
      continue;
    }
  }
  const stamp = (file: SuggestionFile) => Date.parse(file.generated_at || "") || 0;
  const [older, newer] = deliveries.sort((a, b) => stamp(a) - stamp(b));
  if (!newer) return older || {};
  return { ...older, ...newer, by_post_id: { ...older.by_post_id, ...newer.by_post_id } };
}

export function optionsFor(postId: string, file: SuggestionFile, inline: string[] = []): string[] {
  const options = file.by_post_id?.[postId]?.options;
  const fromFile = Array.isArray(options) ? options.filter(item => typeof item === "string") : [];
  const merged = [...inline, ...fromFile].map((item) => item.trim()).filter(Boolean);
  return [...new Set(merged)].slice(0, 3);
}
