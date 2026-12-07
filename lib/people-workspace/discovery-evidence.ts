import type { DiscoveryPost, PoolPerson } from "../network5";
import { discoveryWindowKind } from "../discovery";
import { optionsFor, type SuggestionFile } from "../suggested-replies";
import { parseXPostUrl } from "../text";
import { assessConversation, independentConversation } from "../../scripts/network5/discovery-focus.mjs";

export function authorExamples(person: PoolPerson, batch: string, now: Date, weights: Record<string, number>) {
  const examples: DiscoveryPost[] = [];
  const rows = Array.isArray(person.author_examples) ? person.author_examples : [];
  for (const row of rows.slice(0, 2)) {
    if (!row || typeof row.text !== "string" || row.text.length > 600 || Date.parse(row.created_at) > now.getTime()
      || discoveryWindowKind(row.created_at, batch) !== "keep" || !assessConversation(row.text, weights)) continue;
    try {
      const url = parseXPostUrl(row.url);
      if (url.statusId !== row.id || url.handle.toLowerCase() !== person.username.toLowerCase().replace(/^@/, "")) continue;
    } catch { continue; }
    if ([person.recent_post, ...examples].every(post => independentConversation(post, row))) examples.push(row);
  }
  return examples;
}

export function discoveryReview(person: PoolPerson, examples: DiscoveryPost[], suggestions: SuggestionFile) {
  const entry = suggestions.by_post_id?.[person.recent_post.id];
  const review = entry?.discovery_review;
  if (!review || review.version !== 1 || !["recommend", "skip", "uncertain"].includes(review.verdict)
    || typeof entry.handle !== "string" || entry.handle.toLowerCase().replace(/^@/, "") !== person.username.toLowerCase().replace(/^@/, "")
    || typeof review.observation !== "string" || !review.observation.trim() || review.observation.length > 240
    || !Array.isArray(review.evidence) || !review.evidence.length || review.evidence.length > 2) return null;
  const sources = new Map([person.recent_post, ...examples].map(post => [post.id, post.text]));
  if (!review.evidence.every(item => item && typeof item.quote === "string" && item.quote.trim().length >= 16
    && sources.get(item.post_id)?.includes(item.quote.trim()))) return null;
  if (review.verdict === "recommend" && !optionsFor(person.recent_post.id, suggestions).length) return null;
  return review;
}
