import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export const FEED_LABEL = "acc-feed";
export const FEED_ISSUE_TITLES = [
  "acc-feed/network5_pool.json",
  "acc-feed/vb_replies_sync.json",
  "acc-feed/suggested_replies.json",
  "acc-feed/my_post_comments.json",
  "acc-feed/my_posts.json",
  "acc-feed/outliers.json",
  "acc-feed/trending.json",
  "acc-feed/weekly_theme.json",
  "acc-feed/write_sample.json",
] as const;

export const WRITE_SAMPLE_ISSUE = "acc-feed/write_sample.json";

export type WriteSampleBody = {
  generated_at: string;
  request_id: string;
  pattern: string;
  sample: string;
  sources: string[];
};

const ISSUE_URL = "https://api.github.com/repos/vb-creates/action-creates-clarity/issues?labels=acc-feed&state=open&per_page=20";
const MAX_BODY = 60000;

export type FeedIssue = { title?: string; body?: string };

export function githubToken(env: Partial<NodeJS.ProcessEnv>, credential: (input: string) => string = gitCredential): string {
  const configured = env.GITHUB_TOKEN?.trim() || "";
  if (configured) return configured;
  return credential("protocol=https\nhost=github.com\n\n");
}

export function gitCredential(input: string): string {
  try {
    const result = spawnSync("git", ["credential", "fill"], {
      input,
      encoding: "utf8",
      timeout: 5000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    const match = /^password=(.*)$/m.exec(result.stdout || "");
    return match?.[1]?.trim() || "";
  } catch {
    return "";
  }
}

export function compactFeedBody(title: string, value: { generated_at?: string; vb_replies?: Array<{ reply_created_at?: string }> }): string {
  const copy = JSON.parse(JSON.stringify(value)) as { vb_replies?: Array<{ reply_created_at?: string }> };
  let text = JSON.stringify(copy);
  if (text.length <= MAX_BODY || !title.endsWith("vb_replies_sync.json") || !Array.isArray(copy.vb_replies)) return text;
  copy.vb_replies.sort((a, b) => String(a.reply_created_at || "").localeCompare(String(b.reply_created_at || "")));
  while (copy.vb_replies.length && JSON.stringify(copy).length > MAX_BODY) copy.vb_replies.shift();
  return JSON.stringify(copy);
}

function newer(next: string, previous: string): boolean {
  const left = Date.parse(next);
  const right = Date.parse(previous);
  if (!Number.isFinite(left)) return false;
  if (!Number.isFinite(right)) return true;
  return left > right;
}

function readJson(file: string): Record<string, unknown> | null {
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function destination(root: string, title: string): string {
  if (title.endsWith("suggested_replies.json")) return path.join(root, "data", "suggested_replies.json");
  return path.join(root, "data", "import", "feed", path.basename(title));
}

function mergeSuggestions(previous: Record<string, unknown> | null, incoming: Record<string, unknown>): Record<string, unknown> {
  const prevDay = String(previous?.date || previous?.generated_at || "").slice(0, 10);
  const nextDay = String(incoming.date || incoming.generated_at || "").slice(0, 10);
  if (!previous || (prevDay && nextDay && prevDay !== nextDay)) return incoming;
  const before = (previous.by_post_id || {}) as Record<string, unknown>;
  const after = (incoming.by_post_id || {}) as Record<string, unknown>;
  return { ...incoming, by_post_id: { ...before, ...after } };
}

export function applyFeedIssues(issues: FeedIssue[], root: string): { applied: string[]; error: string } {
  const applied: string[] = [];
  let error = "";
  for (const issue of issues) {
    const title = String(issue.title || "");
    if (!FEED_ISSUE_TITLES.includes(title as (typeof FEED_ISSUE_TITLES)[number])) continue;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(String(issue.body || "").trim()) as Record<string, unknown>;
    } catch {
      error = "Couldn't read one result. Previous data was kept.";
      continue;
    }
    const stamp = String(parsed.generated_at || "");
    const file = destination(root, title);
    const previous = readJson(file);
    if (previous && !newer(stamp, String(previous.generated_at || ""))) continue;
    const next = title.endsWith("suggested_replies.json") ? mergeSuggestions(previous, parsed) : parsed;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
    applied.push(title);
  }
  return { applied, error };
}

export async function pullAccFeed(options: {
  env: Partial<NodeJS.ProcessEnv>;
  root?: string;
  fetchImpl?: typeof fetch;
  credential?: (input: string) => string;
}): Promise<{ applied: string[]; error: string }> {
  const token = githubToken(options.env, options.credential);
  if (!token) return { applied: [], error: "GitHub token is not set. Nothing was fetched." };
  try {
    const response = await (options.fetchImpl || fetch)(ISSUE_URL, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": "acc",
      },
    });
    if (!response.ok) return { applied: [], error: "Couldn't check GitHub for results." };
    const rows = await response.json() as FeedIssue[];
    if (!Array.isArray(rows)) return { applied: [], error: "Couldn't check GitHub for results." };
    return applyFeedIssues(rows.filter((row) => row.title !== WRITE_SAMPLE_ISSUE), options.root || process.cwd());
  } catch {
    return { applied: [], error: "Couldn't check GitHub for results." };
  }
}

export function localWriteSample(root = process.cwd()): WriteSampleBody | null {
  const file = path.join(root, "data", "import", "feed", "write_sample.json");
  if (!fs.existsSync(file)) return null;
  try {
    return parseWriteSample(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function parseWriteSample(body: string): WriteSampleBody | null {
  try {
    const parsed = JSON.parse(body) as Record<string, unknown>;
    const sources = Array.isArray(parsed.sources) ? parsed.sources.map((item) => String(item || "").trim()).filter(Boolean) : [];
    const sample = String(parsed.sample || "").trim();
    const requestId = String(parsed.request_id || "").trim();
    if (!sample || !requestId) return null;
    return {
      generated_at: String(parsed.generated_at || ""),
      request_id: requestId,
      pattern: String(parsed.pattern || ""),
      sample,
      sources,
    };
  } catch {
    return null;
  }
}

export async function pullWriteSample(options: {
  env: Partial<NodeJS.ProcessEnv>;
  root?: string;
  fetchImpl?: typeof fetch;
  credential?: (input: string) => string;
}): Promise<{ issue: WriteSampleBody | null; error: string }> {
  const token = githubToken(options.env, options.credential);
  if (!token) return { issue: null, error: "GitHub token is not set. Nothing was fetched." };
  try {
    const response = await (options.fetchImpl || fetch)(ISSUE_URL, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "User-Agent": "acc",
      },
    });
    if (!response.ok) return { issue: null, error: "Couldn't check GitHub for results." };
    const rows = await response.json() as FeedIssue[];
    if (!Array.isArray(rows)) return { issue: null, error: "Couldn't check GitHub for results." };
    const found = rows.find((row) => row.title === WRITE_SAMPLE_ISSUE);
    if (!found) return { issue: null, error: "" };
    applyFeedIssues([found], options.root || process.cwd());
    return { issue: parseWriteSample(String(found.body || "")), error: "" };
  } catch {
    return { issue: null, error: "Couldn't check GitHub for results." };
  }
}
