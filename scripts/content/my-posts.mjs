import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import { postsFromBundle, textState } from "./x-read.mjs";

export const VB_USER_ID = "1841650704361881600";

export function standalonePost(post) {
  if (!post) return false;
  if (post.in_reply_to_user_id) return false;
  const refs = post.referenced_posts || post.referenced_tweets || post.referenced || [];
  if (refs.some((item) => item && (item.type === "replied_to" || item.type === "retweeted"))) return false;
  if (post.conversation_id && String(post.conversation_id) !== String(post.id)) return false;
  return Boolean(post.id && String(post.text || "").trim());
}

export function median(values) {
  const numbers = values.map(Number).filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!numbers.length) return null;
  const mid = Math.floor(numbers.length / 2);
  if (numbers.length % 2) return numbers[mid];
  return (numbers[mid - 1] + numbers[mid]) / 2;
}

function metricsOf(post) {
  const metrics = post.public_metrics || {};
  return {
    views: numberOrNull(metrics.impression_count ?? post.views),
    replies: numberOrNull(metrics.reply_count ?? post.replies),
    reposts: numberOrNull(metrics.repost_count ?? metrics.retweet_count ?? post.reposts),
    likes: numberOrNull(metrics.like_count ?? post.likes),
    bookmarks: numberOrNull(metrics.bookmark_count ?? post.bookmarks),
  };
}

function numberOrNull(value) {
  if (value == null || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function shapePost(post, { notePostKept = false } = {}) {
  const metrics = metricsOf(post);
  return {
    id: String(post.id),
    text: String(post.note_tweet?.text || post.text || ""),
    text_state: post.note_tweet?.text ? "full" : post.text_state || textState(post, notePostKept),
    created_at: String(post.created_at || ""),
    views: post.views ?? metrics.views,
    replies: post.replies ?? metrics.replies,
    reposts: post.reposts ?? metrics.reposts,
    likes: post.likes ?? metrics.likes,
    bookmarks: post.bookmarks ?? metrics.bookmarks,
    name: String(post.name || ""),
    handle: String(post.handle || ""),
    avatar: String(post.avatar || ""),
    media: Array.isArray(post.media) ? post.media : [],
  };
}

function asPosts(raw, opts = {}) {
  if (raw && !Array.isArray(raw) && (raw.data || raw.includes)) return postsFromBundle(raw, opts);
  return raw || [];
}

export function buildMyPosts(postsRaw, baselineRaw = postsRaw, opts = {}) {
  const posts = [];
  const seen = new Set();
  for (const post of asPosts(postsRaw, opts)) {
    if (!standalonePost(post)) continue;
    const shaped = shapePost(post, opts);
    if (seen.has(shaped.id)) continue;
    seen.add(shaped.id);
    posts.push(shaped);
  }
  const baselineViews = asPosts(baselineRaw).filter(standalonePost).map((post) => metricsOf(post).views).filter((value) => value != null);
  return {
    generated_at: new Date().toISOString(),
    posts,
    baseline: median(baselineViews),
    baseline_n: baselineViews.length,
  };
}

function read(file) {
  const body = JSON.parse(fs.readFileSync(file, "utf8"));
  // Keep a raw X bundle whole, so postsFromBundle resolves note_tweet text, media links and authors.
  if (body && !Array.isArray(body) && Array.isArray(body.data) && body.includes) return body;
  if (Array.isArray(body)) return body;
  if (Array.isArray(body.data)) return body.data;
  // Previously generated feed files have no evidence that long-post fields were retained.
  if (Array.isArray(body.posts)) return body.posts.map(post => ({...post, text_state:post.text_state || "unknown"}));
  return [];
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const postsIndex = process.argv.indexOf("--posts");
  const baseIndex = process.argv.indexOf("--baseline");
  const outIndex = process.argv.indexOf("--out");
  if (postsIndex < 0 || outIndex < 0) {
    console.error("Usage: node scripts/content/my-posts.mjs --posts <raw.json> --baseline <raw.json> --out <my_posts.json> [--note-post-kept]");
    process.exit(1);
  }
  const posts = read(process.argv[postsIndex + 1]);
  const baseline = baseIndex >= 0 ? read(process.argv[baseIndex + 1]) : posts;
  // --note-post-kept: the X read requested note_post and the connector kept it, so a post
  // without note_tweet is complete. Without the flag, 250+ character posts are "excerpt".
  const payload = buildMyPosts(posts, baseline, { notePostKept: process.argv.includes("--note-post-kept") });
  fs.mkdirSync(path.dirname(process.argv[outIndex + 1]), { recursive: true });
  fs.writeFileSync(process.argv[outIndex + 1], `${JSON.stringify(payload)}\n`);
  const excerpts = payload.posts.filter((post) => post.text_state !== "full").length;
  console.log(`my_posts: ${payload.posts.length} (${excerpts} excerpt), baseline ${payload.baseline}`);
}
