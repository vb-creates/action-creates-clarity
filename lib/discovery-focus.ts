import { defaultFocus, excludedConversation, matchTopics, pillars, topics } from "../scripts/network5/discovery-focus.mjs";
import { hasCredentialMaterial } from "./credential-screen";
import { istDate } from "./ist";
import { knowledgeIndex } from "./notion-tree";
import { all, getSetting, str } from "./sql";
import { combinedCandidates } from "./study-writer";
import { readVbSync, type VbSyncFile } from "./vb-sync";
import { normalizePreferences } from "./write-controls";
import type { DB } from "./db";
import type { PoolPerson } from "./network5";

const DAY = 86_400_000;
const groups = { spaces: 3, replies: 3, posts: 2, notes: 1, feedback: 3, skips: -0.6 } as const;
type Group = keyof typeof groups;
type Evidence = { kind: Group; body: string; at: string };
type Profile = { ids: string[]; weights: Record<string, number>; counted: Partial<Record<Group, number>> };

export function recordDiscoveryJudgment(db: DB, person: PoolPerson, judgment: "interesting" | "off_topic", reason: string, now = new Date()) {
  const post = person.recent_post;
  if (!/^\d+$/u.test(post.id) || !post.text.trim() || hasCredentialMaterial(post.text)) return false;
  const signal = "discovery_" + judgment;
  return Boolean(db.prepare("INSERT INTO taste_signals(signal,handle,author_id,post_id,post_text,followers,reason,at) " +
    "SELECT ?,?,?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM taste_signals WHERE signal=? AND post_id=?)")
    .run(signal, person.username.toLowerCase().replace(/^@/, ""), person.user_id, post.id, post.text, person.followers,
      reason, now.toISOString(), signal, post.id).changes);
}

export function deriveDiscoveryFocus(evidence: Evidence[], now: Date): Profile {
  const corpus = new Map<Group, Evidence[]>();
  const counted: Profile["counted"] = {};
  const observed = new Set<string>();
  for (const row of evidence) {
    const body = row.body.trim();
    const time = Date.parse(row.at);
    const key = row.kind + ":" + body.toLowerCase().replace(/\s+/gu, " ");
    if (!body || !Number.isFinite(time) || time > now.getTime() || observed.has(key) || hasCredentialMaterial(body)) continue;
    observed.add(key);
    corpus.set(row.kind, [...(corpus.get(row.kind) || []), row]);
  }

  const weights: Record<string, number> = Object.fromEntries(topics.map(topic => [topic.id, defaultFocus.includes(topic.id) ? 0.4 : 0]));
  for (const [kind, rows] of corpus) {
    const counts = new Map<string, number>();
    for (const row of rows) {
      // Every page or conversation gets one vote per category. A long transcript
      // and repeated keywords cannot outweigh an entire source group.
      const mentioned = matchTopics(row.body);
      if (!mentioned.length) continue;
      counted[kind] = (counted[kind] || 0) + 1;
      const age = (now.getTime() - Date.parse(row.at)) / DAY;
      const ageWeight = Math.pow(0.5, age / (kind === "notes" ? 180 : 30));
      for (const hit of mentioned) counts.set(hit.topic.id, (counts.get(hit.topic.id) || 0) + ageWeight / Math.sqrt(mentioned.length));
    }
    for (const [id, hits] of counts) weights[id] += groups[kind] * Math.min(1, hits / Math.max(1, Math.sqrt(rows.length)));
  }
  for (const id of Object.keys(weights)) weights[id] = Math.max(0, Math.round(weights[id] * 100) / 100);
  const dayNumber = Date.parse(istDate(now)) / DAY;
  const ids = pillars.flatMap(pillar => {
    const ranked = topics.filter(topic => topic.pillar === pillar).sort((a, b) => weights[b.id] - weights[a.id]);
    // Two evidence-led slots and one rotating slot maintain breadth as interests change.
    return [ranked[0].id, ranked[1].id, ranked[2 + dayNumber % (ranked.length - 2)].id];
  });
  return { ids, weights, counted };
}

type CachedProfile = { date: string; refreshAfter: number; signature: string; profile: Profile };
const cache = new WeakMap<DB, CachedProfile>();
let lastFile: (CachedProfile & { file: string }) | undefined;

export function discoveryFocus(db: DB, now = new Date(), replies?: VbSyncFile["vb_replies"]): Profile {
  const stamp = getSetting(db, "notion_last_success");
  const identity = all(db, `SELECT (SELECT MAX(id) FROM taste_signals) AS signals,
    (SELECT MAX(created_at) FROM content_posts WHERE example=0 AND removed=0) AS posts`)[0];
  const signature = JSON.stringify([stamp, identity, getSetting(db, "notion_allowlist"), getSetting(db, "taste_weights_after")]);
  const file = db.location?.();
  const cached = file && lastFile?.file === file ? lastFile : cache.get(db);
  if (!replies && cached && cached.date === istDate(now) && cached.signature === signature && cached.refreshAfter > now.getTime()) return cached.profile;

  const { graph } = knowledgeIndex(db);
  const posts = new Map(all(db, `SELECT id,created_at FROM content_posts WHERE example=0 AND removed=0
    ORDER BY created_at DESC LIMIT 90`).map(row => ["post:" + row.id, str(row.created_at)]));
  const evidence = combinedCandidates(db, normalizePreferences(), true).flatMap((row): Evidence[] => {
    if (row.craft || !row.body.trim() || /\b(?:archived|superseded|runbook|credentials|transport)\b/iu.test(row.label || "")) return [];
    if (posts.has(row.id)) return [{ kind: "posts", body: row.body, at: posts.get(row.id)! }];
    if (!row.id.startsWith("notion:")) return [];
    const node = graph[row.id.slice(7)];
    if (!node?.edited) return [];
    const isSpace = (row.body.match(/^\s*\[?\d{1,3}:\d{2}:\d{2}/gmu) || []).length >= 8 ||
      /\b(?:X Space|Spaces transcript|conversation transcript|speakers are not label)/iu.test(node.title + "\n" + row.body.slice(0, 1200));
    return [{ kind: isSpace ? "spaces" : "notes", body: row.body, at: node.edited }];
  });

  for (const reply of replies ?? (process.env.NODE_ENV === "test" ? [] : readVbSync()?.vb_replies ?? [])) {
    if (!/^\d+$/u.test(reply.reply_id) || !reply.reply_text?.trim()) continue;
    evidence.push({ kind: "replies", body: reply.reply_text + "\n" + (reply.original_post?.text || ""), at: reply.reply_created_at });
  }
  const cutoff = getSetting(db, "taste_weights_after");
  const signals = all(db, `SELECT signal,post_text,final_text,reason,at FROM taste_signals
    WHERE datetime(at)>=datetime(?) AND (?='' OR datetime(at)>datetime(?)) ORDER BY id DESC LIMIT 100`,
  [new Date(now.getTime() - 120 * DAY).toISOString(), cutoff, cutoff]);
  for (const row of signals) {
    if (row.signal === "replied" || row.signal === "discovery_interesting") {
      evidence.push({ kind: "feedback", body: [row.post_text, row.final_text].map(str).join("\n"), at: str(row.at) });
    }
    if (row.signal === "skip" && row.reason === "Off-topic" && !excludedConversation(str(row.post_text))) {
      evidence.push({ kind: "skips", body: str(row.post_text), at: str(row.at) });
    }
  }
  const profile = deriveDiscoveryFocus(evidence, now);
  if (!replies) {
    const entry = { date: istDate(now), signature, profile, refreshAfter: now.getTime() + 5 * 60_000 };
    if (file) lastFile = { ...entry, file };
    else cache.set(db, entry);
  }
  return profile;
}
