import fs from "node:fs";
import path from "node:path";
import { isCreatorAccount } from "./outliers.mjs";
import { postsFromBundle } from "./x-read.mjs";

const TOPICS = [
  { label: "Newsletters", terms: ["newsletters", "newsletter"] },
  { label: "Email lists", terms: ["email lists", "email list", "mailchimp", "email platforms", "email platform"] },
  { label: "Writing", terms: ["copywriting", "storytelling", "hooks"] },
];

function foundTerm(text, term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|[^a-z0-9])(${escaped})(?:[^a-z0-9]|$)`, "i").exec(String(text || ""));
  return match ? match[1] : "";
}

const POST_URL = /^https:\/\/x\.com\/[A-Za-z0-9_]{1,15}\/status\/\d+$/;

export function verifiedPostLink(post) {
  const given = String(post.link || "");
  if (given) return POST_URL.test(given) ? given : "";
  const handle = String(post.handle || post.user?.username || "").replace(/^@/, "");
  const id = String(post.id || "");
  if (/^[A-Za-z0-9_]{1,15}$/.test(handle) && /^\d+$/.test(id)) return `https://x.com/${handle}/status/${id}`;
  return "";
}

function asPosts(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && (Array.isArray(raw.data) || (raw.includes && typeof raw.includes === "object"))) return postsFromBundle(raw);
  return raw?.posts || raw?.rows || [];
}

export function groupTrending(raw) {
  const buckets = new Map(TOPICS.map((topic) => [topic.label, []]));
  for (const post of asPosts(raw)) {
    const user = post.user || { username: post.handle };
    if (!isCreatorAccount(user)) continue;
    const link = verifiedPostLink(post);
    if (!link || !String(post.text || "").trim()) continue;
    const topic = TOPICS.find((item) => item.terms.some((term) => foundTerm(post.text, term)));
    if (!topic) continue;
    const said = topic.terms.map((term) => foundTerm(post.text, term)).find(Boolean);
    buckets.get(topic.label).push({
      id: String(post.id || link.split("/").pop()),
      link,
      name: String(post.name || ""),
      handle: String(post.handle || user.username || ""),
      avatar: String(post.avatar || ""),
      text: String(post.text),
      created_at: String(post.created_at || post.posted || ""),
      views: post.views ?? null,
      replies: post.replies ?? null,
      reposts: post.reposts ?? null,
      likes: post.likes ?? null,
      bookmarks: post.bookmarks ?? null,
      media: Array.isArray(post.media) ? post.media : [],
      why: `The post says "${said}".`,
    });
  }
  const topics = [];
  for (const topic of TOPICS) {
    const posts = buckets.get(topic.label)
      .sort((a, b) => Number(b.views || 0) - Number(a.views || 0) || a.id.localeCompare(b.id))
      .slice(0, 3);
    if (posts.length >= 2) topics.push({ label: topic.label, posts });
  }
  return { generated_at: new Date().toISOString(), topics };
}

function fileURL(url) {
  return new URL(url).pathname;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURL(import.meta.url))) {
  const input = process.argv.indexOf("--in");
  const out = process.argv.indexOf("--out");
  if (input < 0 || out < 0) {
    console.error("Usage: node scripts/content/trending.mjs --in <raw.json> --out <trending.json>");
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(process.argv[input + 1], "utf8"));
  const payload = groupTrending(raw);
  fs.mkdirSync(path.dirname(process.argv[out + 1]), { recursive: true });
  fs.writeFileSync(process.argv[out + 1], `${JSON.stringify(payload)}\n`);
  console.log(`trending: ${payload.topics.length} topics`);
}
