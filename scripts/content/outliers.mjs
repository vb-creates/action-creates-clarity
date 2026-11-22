import fs from "node:fs";
import path from "node:path";
import { postsFromBundle } from "./x-read.mjs";

export function rowsFromBundle(raw) {
  return postsFromBundle(raw).map((post) => ({
    ...post,
    link: post.handle ? `https://x.com/${post.handle}/status/${post.id}` : "",
    user: { username: post.handle, name: post.name, profile_image_url: post.avatar },
    images: post.media,
  }));
}

const BRAND_HANDLES = new Set(["beehiiv"]);

export function isCreatorAccount(user = {}) {
  const handle = String(user.username || user.handle || "").replace(/^@/, "").toLowerCase();
  if (!handle || BRAND_HANDLES.has(handle)) return false;
  const kind = String(user.account_type || user.type || "").toLowerCase();
  if (user.brand === true || kind === "brand" || kind === "company") return false;
  const bio = String(user.description || user.bio || "").toLowerCase();
  if (/\b(official account|we are a company|our platform)\b/.test(bio)) return false;
  return true;
}

export function outlierRatio(post) {
  const views = Number(post.views);
  const usual = Number(post.usual);
  if (!Number.isFinite(views) || !Number.isFinite(usual) || usual <= 0) return null;
  return views / usual;
}

export function qualifyOutliers(rows) {
  const kept = [];
  for (const row of rows || []) {
    const user = row.user || row;
    if (!isCreatorAccount(user)) continue;
    const ratio = outlierRatio(row);
    if (ratio == null || ratio < 3) continue;
    kept.push({ ...row, ratio });
  }
  return kept;
}

function read(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURL(import.meta.url))) {
  const index = process.argv.indexOf("--in");
  const outIndex = process.argv.indexOf("--out");
  if (index < 0 || outIndex < 0) {
    console.error("Usage: node scripts/content/outliers.mjs --in <rows.json> --out <acc-feed/outliers.json>");
    process.exit(1);
  }
  const rows = read(process.argv[index + 1]);
  const kept = qualifyOutliers(Array.isArray(rows) ? rows : rows.rows || []);
  const payload = { generated_at: new Date().toISOString(), rows: kept };
  fs.mkdirSync(path.dirname(process.argv[outIndex + 1]), { recursive: true });
  fs.writeFileSync(process.argv[outIndex + 1], `${JSON.stringify(payload)}\n`);
  console.log(`outliers: ${kept.length}`);
}

function fileURL(url) {
  return new URL(url).pathname;
}
