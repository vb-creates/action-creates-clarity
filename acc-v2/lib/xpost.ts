// Reads one public X post without an API key. Never throws: a failed lookup is null,
// and the caller falls back to asking the user to paste the text.

import type { FetchedPost } from "@/lib/types";

const TIMEOUT_MS = 8000;
const POST_URL =
  /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/(\w{1,15})\/status(?:es)?\/(\d+)(?:[/?#].*)?$/i;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
};

interface PostRef {
  handle: string;
  tweetId: string;
}

export function parsePostUrl(input: string): PostRef | null {
  const match = POST_URL.exec(input.trim());
  return match ? { handle: match[1], tweetId: match[2] } : null;
}

export async function fetchPost(input: string): Promise<FetchedPost | null> {
  const ref = parsePostUrl(input);
  if (!ref) return null;
  return (await fromSyndication(ref)) ?? (await fromOembed(ref));
}

function canonicalUrl(handle: string, tweetId: string): string {
  return `https://x.com/${handle}/status/${tweetId}`;
}

async function getJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    return isRecord(body) ? body : null;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] !== "#") return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
    const isHex = body[1].toLowerCase() === "x";
    const code = isHex ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** The same token the embedded-post widget on any website sends. */
function syndicationToken(tweetId: string): string {
  return ((Number(tweetId) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
}

/** The t.co links X appends to the text for attached photos and video. */
function mediaLinks(data: Record<string, unknown>): string[] {
  const media = isRecord(data.entities) ? data.entities.media : null;
  if (!Array.isArray(media)) return [];
  return media.map((item) => (isRecord(item) ? asString(item.url) : "")).filter(Boolean);
}

/** A media link at the end says nothing about the post, so it is left out. */
function stripTrailingMediaLink(text: string, links: string[]): string {
  const trimmed = text.trimEnd();
  const link = links.find((candidate) => trimmed.endsWith(candidate));
  return link ? trimmed.slice(0, -link.length).trimEnd() : trimmed;
}

async function fromSyndication(ref: PostRef): Promise<FetchedPost | null> {
  const params = new URLSearchParams({ id: ref.tweetId, token: syndicationToken(ref.tweetId), lang: "en" });
  const data = await getJson(`https://cdn.syndication.twimg.com/tweet-result?${params.toString()}`);
  const user = data && isRecord(data.user) ? data.user : null;
  const handle = asString(user?.screen_name);
  if (!data || !user || !handle || typeof data.text !== "string") return null;
  const tweetId = asString(data.id_str) || ref.tweetId;
  return {
    tweetId,
    url: canonicalUrl(handle, tweetId),
    text: decodeEntities(stripTrailingMediaLink(data.text, mediaLinks(data))),
    handle,
    name: asString(user.name) || handle,
    xUserId: asString(user.id_str),
    avatarUrl: asString(user.profile_image_url_https),
  };
}

/** The post text is the first paragraph of the embed's blockquote. */
function textFromEmbedHtml(html: string): string | null {
  const paragraph = /<blockquote[^>]*>\s*<p[^>]*>([\s\S]*?)<\/p>/i.exec(html);
  if (!paragraph) return null;
  const text = paragraph[1]
    .replace(/<a[^>]*>\s*pic\.(?:twitter|x)\.com\/[^<]*<\/a>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  return decodeEntities(text).trim();
}

function handleFromAuthorUrl(authorUrl: string): string {
  return /\.com\/(\w{1,15})\/?$/.exec(authorUrl)?.[1] ?? "";
}

async function fromOembed(ref: PostRef): Promise<FetchedPost | null> {
  const params = new URLSearchParams({ url: canonicalUrl(ref.handle, ref.tweetId), omit_script: "1" });
  const data = await getJson(`https://publish.twitter.com/oembed?${params.toString()}`);
  const text = data ? textFromEmbedHtml(asString(data.html)) : null;
  if (!data || text === null) return null;
  const handle = handleFromAuthorUrl(asString(data.author_url)) || ref.handle;
  return {
    tweetId: ref.tweetId,
    url: canonicalUrl(handle, ref.tweetId),
    text,
    handle,
    name: asString(data.author_name) || handle,
    xUserId: "",
    avatarUrl: "",
  };
}
