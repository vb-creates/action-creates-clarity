// X API v2 recent search. The only file that talks to the X API. Never throws: any
// failure is an empty list, so Discover keeps working with bulk paste alone.

import type { Candidate } from "@/lib/types";

/** Everything in a Candidate that comes from X. */
export type FoundPost = Pick<
  Candidate,
  | "tweetId"
  | "url"
  | "text"
  | "handle"
  | "name"
  | "xUserId"
  | "avatarUrl"
  | "followers"
  | "likes"
  | "replies"
  | "reposts"
  | "postedAt"
>;

type Search = (query: string, max: number) => Promise<FoundPost[]>;

const ENDPOINT = "https://api.x.com/2/tweets/search/recent";
const TIMEOUT_MS = 10_000;
const MIN_RESULTS = 10;
const MAX_RESULTS = 100;

let fake: Search | null = null;

function bearerToken(): string {
  return process.env.X_BEARER_TOKEN?.trim() ?? "";
}

export function xSearchStatus(): { on: boolean } {
  return { on: fake !== null || bearerToken() !== "" };
}

export function setXSearchForTests(next: Search | null): void {
  fake = next;
}

export async function searchRecent(query: string, max: number): Promise<FoundPost[]> {
  if (fake) return fake(query, max).catch(() => []);
  const token = bearerToken();
  if (!token || !query.trim()) return [];
  try {
    const response = await fetch(`${ENDPOINT}?${searchParams(query, max).toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      console.error(`ACC X search: request failed with status ${response.status}.`);
      return [];
    }
    return readResults(await response.json());
  } catch (error) {
    console.error(`ACC X search: request failed (${error instanceof Error ? error.name : "unknown error"}).`);
    return [];
  }
}

function searchParams(query: string, max: number): URLSearchParams {
  const count = Math.min(MAX_RESULTS, Math.max(MIN_RESULTS, Math.round(max)));
  return new URLSearchParams({
    query,
    max_results: String(count),
    "tweet.fields": "created_at,public_metrics,author_id,lang",
    expansions: "author_id",
    "user.fields": "name,username,profile_image_url,public_metrics",
  });
}

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null;
}

function records(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function count(metrics: unknown, key: string): number {
  const value = isRecord(metrics) ? metrics[key] : 0;
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** The API returns text with &amp;, &lt; and &gt; escaped. */
function unescape(value: string): string {
  return value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

function readResults(body: unknown): FoundPost[] {
  if (!isRecord(body)) return [];
  const users = new Map(records(isRecord(body.includes) ? body.includes.users : []).map((user) => [text(user.id), user]));
  return records(body.data).flatMap((tweet) => {
    const user = users.get(text(tweet.author_id));
    const handle = text(user?.username);
    const tweetId = text(tweet.id);
    if (!user || !handle || !tweetId) return [];
    return [
      {
        tweetId,
        url: `https://x.com/${handle}/status/${tweetId}`,
        text: unescape(text(tweet.text)),
        handle,
        name: text(user.name) || handle,
        xUserId: text(user.id),
        avatarUrl: text(user.profile_image_url),
        followers: count(user.public_metrics, "followers_count"),
        likes: count(tweet.public_metrics, "like_count"),
        replies: count(tweet.public_metrics, "reply_count"),
        reposts: count(tweet.public_metrics, "retweet_count"),
        postedAt: text(tweet.created_at),
      },
    ];
  });
}
