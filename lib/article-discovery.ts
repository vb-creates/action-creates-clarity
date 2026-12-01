import type { DB } from "./db";
import { readComments } from "./network5";
import { readVbSync } from "./vb-sync";
import { isVbAccount } from "./text";
import { all, getSetting, str } from "./sql";
import { studyCreator } from "./study";
import { contextualPassage, studyTerms } from "./study-outline";

export type TopicMode = "broad" | "project";
export type TopicBasis = "demand_led" | "audience_led" | "knowledge_led" | "project_led";
export type TopicEvidence = { id: string; label: string; url: string; kind: "trend" | "creator" | "audience" | "knowledge" | "publication" | "project"; current?: boolean; excerpt?: string };
export type TopicSuggestion = { title: string; why: string; central_idea?: string; reader_change?: string; unique_perspective?: string; basis?: TopicBasis; evidence?: TopicEvidence[] };

type Comment = ReturnType<typeof readComments>[number];
type Reply = NonNullable<NonNullable<ReturnType<typeof readVbSync>>["replies_to_vb"]>[number] & { in_reply_to_post_id?: string };
export type DiscoveryFeeds = { comments: Comment[]; replies: Reply[] };
type Signal = TopicEvidence & { text: string; published_at: string };
const day = 86_400_000;
const noQuery = new Set<string>();

function xPost(url: string, id: string) {
  const match = /^https:\/\/x\.com\/([\w]{1,15})\/status\/(\d+)$/.exec(url);
  return match?.[2] === id ? match[1] : "";
}

function current(date: string, now: Date) {
  const age = now.getTime() - Date.parse(date);
  return Number.isFinite(age) && age >= 0 && age <= 7 * day;
}

function metrics(row: Record<string, unknown>) {
  return Object.fromEntries(["views", "likes", "replies", "reposts", "bookmarks"].flatMap(key =>
    typeof row[key] === "number" && Number.isFinite(row[key]) && row[key] >= 0 ? [[key, row[key]]] : []));
}

function publicReplies(db: DB, feeds: DiscoveryFeeds, now: Date) {
  const owners = new Map(all(db, "SELECT id,text FROM content_posts WHERE example=0 AND removed=0").map(row => [str(row.id), str(row.text)]));
  const candidates = [
    ...feeds.comments.map(comment => ({ id: comment?.id, url: comment?.url, text: comment?.text, date: comment?.created_at, parent: comment?.on_post?.id })),
    ...feeds.replies.map(reply => ({ id: reply?.post_id, url: reply?.url, text: reply?.text, date: reply?.created_at, parent: reply?.in_reply_to_post_id })),
  ];
  const items = new Map<string, Signal & { post_id: string; post_url: string; post_excerpt: string }>();
  for (const row of candidates) {
    const { id, url, date, parent } = row;
    const text = str(row.text).trim();
    const handle = id && url ? xPost(url, id) : "";
    const terms = studyTerms(text);
    if (!id || !url || !handle || isVbAccount(handle) || !parent || !owners.has(parent) ||
        !date || !Number.isFinite(Date.parse(date)) || (terms.size < 5 && !(text.includes("?") && terms.size >= 2))) continue;
    items.set(id, { id: "reply:" + id, label: "Public reply by @" + handle, url, kind: "audience",
      text: contextualPassage(text, noQuery, 500).text, published_at: date, current: current(date, now),
      post_id: "post:" + parent, post_url: "https://x.com/VaibhavCreates/status/" + parent,
      post_excerpt: contextualPassage(owners.get(parent)!, noQuery, 260).text });
  }
  const ranked = [...items.values()].sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at));
  const seen = new Set<string>();
  const first = ranked.filter(row => seen.has(row.post_id) ? false : Boolean(seen.add(row.post_id)));
  return [...first, ...ranked.filter(row => !first.includes(row))].slice(0, 12);
}

export function discoverySignals(db: DB, mode: TopicMode, now: Date, feeds?: DiscoveryFeeds) {
  const trendSnapshot = getSetting(db, "trending_generated_at");
  const trends = all(db, "SELECT * FROM content_trending WHERE example=0 ORDER BY posted DESC").flatMap(row => {
    const id = str(row.link).split("/").at(-1) || "";
    if (!xPost(str(row.link), id) || !str(row.text).trim()) return [];
    return [{ id: "trend:" + id, kind: "trend" as const, label: str(row.topic) || "Cached trend post", url: str(row.link),
      text: contextualPassage(str(row.text), noQuery, 600).text, published_at: str(row.posted), captured_at: trendSnapshot,
      current: current(str(row.posted), now) && current(trendSnapshot, now), metrics: metrics(row) }];
  });
  const creatorPosts = all(db, "SELECT link,stamp,raw FROM study_sources ORDER BY stamp DESC").flatMap(row => {
    let raw: Record<string, unknown>;
    try { raw = JSON.parse(str(row.raw)); } catch { return []; }
    if (!raw || typeof raw !== "object") return [];
    const url = str(row.link);
    const handle = studyCreator(raw.handle, url);
    const text = str(raw.text || raw.excerpt);
    if (!handle || !text.trim()) return [];
    const observed = metrics(raw);
    return [{ id: "creator:" + url.split("/").at(-1), kind: "creator" as const, label: "Study post by @" + handle, url,
      handle, text: contextualPassage(text, noQuery, 700).text, published_at: str(raw.created_at), captured_at: str(row.stamp),
      current: current(str(raw.created_at), now), metrics: observed }];
  });
  const creators = new Map<string, typeof creatorPosts>();
  for (const post of creatorPosts) {
    const rows = creators.get(post.handle) || [];
    rows.push(post);
    creators.set(post.handle, rows);
  }
  const selectedCreators = [...creators.values()].flatMap(rows => rows.sort((a, b) =>
    (b.metrics.views ?? -1) - (a.metrics.views ?? -1)).slice(0, 3));
  const audience = publicReplies(db, feeds ?? { comments: readComments(), replies: readVbSync()?.replies_to_vb || [] }, now);
  const notes = all(db, "SELECT id,audience_feedback FROM article_projects WHERE trim(audience_feedback)!='' ORDER BY updated_at DESC LIMIT 8")
    .map(row => ({ id: "article-feedback:" + row.id, label: "Recorded article feedback", url: "", kind: "audience" as const,
      text: contextualPassage(str(row.audience_feedback), noQuery, 350).text }));
  const limitations = [
    ...(!trends.some(row => row.current) ? ["No recent verified trend snapshot. Cached older examples cannot establish current demand."] : []),
    ...(selectedCreators.length ? ["Creator metrics are historical snapshots without a comparable per-creator baseline."] : ["No relevant creator performance is cached."]),
    ...(audience.length ? ["Public replies are a partial historical sample. Reach and isolated comments do not establish market demand."] : ["No substantial public replies could be linked to your synced posts. Reply counts do not reveal what readers said."]),
    ...(audience.length && !audience.some(row => row.current) ? ["All linked public replies are older than seven days."] : []),
    "Commercial potential and recurring unmet needs are hypotheses unless supported by multiple independent observations.",
  ];
  return { version: 1 as const, mode, trends: trends.slice(0, 12), creator_posts: selectedCreators, audience_replies: audience, audience_notes: notes, limitations };
}

export function discoveryEvidence(brief: Record<string, unknown>, passages: { id: string; label: string; url: string; text: string }[]) {
  const evidence = new Map<string, TopicEvidence>();
  function add(item: unknown, kind: TopicEvidence["kind"]) {
    if (!item || typeof item !== "object") return;
    const row = item as Partial<TopicEvidence> & { text?: string; reach_ratio?: number };
    if (typeof row.id !== "string" || evidence.has(row.id)) return;
    const url = typeof row.url === "string" && URL.canParse(row.url) ? new URL(row.url) : null;
    const defaultLabel = typeof row.reach_ratio === "number" && Number.isFinite(row.reach_ratio) ? `Published post · ${row.reach_ratio.toFixed(1)}× usual reach rate` : "Published post";
    const excerpt = typeof row.text === "string" ? contextualPassage(row.text, noQuery, 450).text : "";
    evidence.set(row.id, { id: row.id, label: typeof row.label === "string" && row.label.trim() ? row.label : defaultLabel,
      kind, url: url?.protocol === "https:" && !url.username && !url.password && !url.port ? url.href : "",
      ...(excerpt ? { excerpt } : {}),
      ...(typeof row.current === "boolean" ? { current: row.current } : {}) });
  }
  if (Array.isArray(brief.resonant_posts)) for (const row of brief.resonant_posts) add(row, "publication");
  for (const row of passages) add(row, row.id.startsWith("post:") ? "publication" : "knowledge");
  const signals = brief.discovery as Record<string, unknown> | undefined;
  if (!signals || signals.version !== 1) return evidence;
  for (const [key, kind] of [["trends", "trend"], ["creator_posts", "creator"], ["audience_replies", "audience"], ["audience_notes", "audience"], ["project_gaps", "project"]] as const) {
    const rows = signals[key];
    if (Array.isArray(rows)) for (const row of rows) add(row, kind);
  }
  return evidence;
}
