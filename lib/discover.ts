import { aiFromEnv } from "./ai";
import { searchTerms } from "./checkin";
import { getProfile, saveDiscovered, type DB } from "./db";
import { buildSearchQuery, keywordScore, normalizeHandle, parseModelJson, parseXPostUrl } from "./text";
import { assertCanCall, recordCall } from "./xguard";
import type { Ai, Conversation, RankedPost, XPost } from "./types";

type FetchLike = typeof fetch;

type XTweet = {
  id?: string;
  text?: string;
  author_id?: string;
  note_tweet?: { text?: string };
};

type XUser = { id?: string; name?: string; username?: string };

type XSearchPayload = {
  data?: XTweet[];
  includes?: { users?: XUser[] };
  errors?: Array<{ message?: string }>;
  detail?: string;
  title?: string;
};

export async function pullFromX(
  db: DB,
  ai: Ai = aiFromEnv(),
  env: { ACC_X_BEARER_TOKEN?: string } | NodeJS.ProcessEnv = process.env,
  fetchImpl: FetchLike = fetch,
): Promise<{ added: number; conversations: Conversation[] }> {
  const token = env.ACC_X_BEARER_TOKEN?.trim() || "";
  if (!token) throw new Error("Add ACC_X_BEARER_TOKEN to search X. You can still paste a post.");
  assertCanCall(db, "search");
  const profile = getProfile(db);
  const keywords = [...profile.keywords];
  for (const term of searchTerms(db)) {
    if (!keywords.some((keyword) => keyword.toLowerCase() === term.toLowerCase())) keywords.push(term);
  }
  const query = buildSearchQuery(keywords);
  recordCall(db, "search");
  const posts = await searchRecentPosts({ token, query, fetchImpl });
  const ranked = await rankPosts(posts, profile.keywords, profile, ai);
  const conversations = saveDiscovered(db, ranked, "x");
  return { added: conversations.length, conversations };
}

export async function addManualPost(
  db: DB,
  ai: Ai,
  input: { url: string; text: string; name?: string; handle?: string },
  now = new Date(),
): Promise<Conversation> {
  const parsed = parseXPostUrl(input.url);
  const handle = input.handle?.trim() ? normalizeHandle(input.handle) : parsed.handle;
  const name = (input.name || "").trim().slice(0, 80) || handle;
  const text = input.text.trim();
  if (!text) throw new Error("Paste the post text.");
  if (text.length > 5000) throw new Error("That post is too long to store.");
  const profile = getProfile(db);
  const [ranked] = await rankPosts(
    [
      {
        externalId: parsed.statusId,
        authorName: name,
        authorHandle: handle,
        text,
        url: parsed.url,
      },
    ],
    profile.keywords,
    profile,
    ai,
  );
  const saved = saveDiscovered(db, [ranked], "manual", now);
  if (!saved.length) throw new Error("That post is already in Discover.");
  return saved[0];
}

export async function searchRecentPosts(options: {
  token: string;
  query: string;
  fetchImpl?: FetchLike;
  maxResults?: number;
}): Promise<XPost[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const maxResults = Math.min(100, Math.max(10, options.maxResults ?? 20));
  const endpoint = new URL("https://api.twitter.com/2/tweets/search/recent");
  endpoint.searchParams.set("query", options.query);
  endpoint.searchParams.set("max_results", String(maxResults));
  endpoint.searchParams.set("tweet.fields", "author_id,created_at,text,note_tweet");
  endpoint.searchParams.set("expansions", "author_id");
  endpoint.searchParams.set("user.fields", "name,username");

  const response = await fetchImpl(endpoint, {
    headers: { Authorization: `Bearer ${options.token}` },
    signal: AbortSignal.timeout(30000),
  });
  const payload = (await response.json().catch(() => null)) as XSearchPayload | null;
  if (!response.ok) {
    const detail = payload?.errors?.[0]?.message || payload?.detail || payload?.title;
    throw new Error(detail ? `X search failed: ${detail}` : `X search failed (${response.status}).`);
  }
  if (payload?.errors?.length && !payload.data?.length) {
    throw new Error(payload.errors[0]?.message || "X search failed.");
  }

  const users = new Map<string, XUser>();
  for (const user of payload?.includes?.users || []) {
    if (user.id) users.set(user.id, user);
  }

  const posts: XPost[] = [];
  for (const tweet of payload?.data || []) {
    const user = tweet.author_id ? users.get(tweet.author_id) : undefined;
    const username = user?.username || "";
    if (!tweet.id || !/^[A-Za-z0-9_]{1,15}$/.test(username)) continue;
    const text = (tweet.note_tweet?.text || tweet.text || "").trim();
    if (!text) continue;
    const handle = username.toLowerCase();
    posts.push({
      externalId: tweet.id,
      authorName: (user?.name || handle).slice(0, 80),
      authorHandle: handle,
      text,
      url: `https://x.com/${handle}/status/${tweet.id}`,
    });
  }
  return posts;
}

export async function rankPosts(
  posts: XPost[],
  keywords: string[],
  profile: { whoHelp: string; problem: string },
  ai: Ai,
): Promise<RankedPost[]> {
  const keyworded: RankedPost[] = posts.map((post) => {
    const scored = keywordScore(post.text, keywords);
    return { ...post, score: scored.score, why: scored.why };
  });
  if (!ai.configured || keyworded.length === 0) return keyworded.sort(byScore);

  try {
    const content = await ai.complete([
      {
        role: "system",
        content: `TASK: rank
You rank X posts for a solo builder who wants conversations worth joining.
Score each post from 0 to 100 for how worth a genuine reply it is, given who they help and the problem they solve.
"why" is one short sentence naming the overlap. Do not pitch.
Return JSON only: {"items":[{"id":"externalId","score":80,"why":"..."}]}`,
      },
      {
        role: "user",
        content: JSON.stringify({
          whoYouHelp: profile.whoHelp,
          problem: profile.problem,
          keywords,
          posts: keyworded.map((post) => ({
            externalId: post.externalId,
            author: post.authorHandle,
            text: post.text.slice(0, 500),
          })),
        }),
      },
    ]);
    const parsed = parseModelJson(content) as { items?: Array<{ id?: string; score?: number; why?: string }> };
    const byId = new Map((parsed.items || []).map((item) => [String(item.id), item]));
    const merged = keyworded.map((post) => {
      const item = byId.get(post.externalId);
      if (!item || typeof item.why !== "string" || !item.why.trim()) return post;
      const score = Number(item.score);
      if (!Number.isFinite(score)) return post;
      return { ...post, score: Math.min(100, Math.max(0, Math.round(score))), why: item.why.trim().slice(0, 280) };
    });
    return merged.sort(byScore);
  } catch {
    return keyworded.sort(byScore);
  }
}

function byScore(a: { score: number }, b: { score: number }): number {
  return b.score - a.score;
}
