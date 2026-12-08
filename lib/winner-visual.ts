import { createHash } from "node:crypto";
import { hasCredentialMaterial } from "./credential-screen";
import type { MediaItem } from "./content";
import { mediaList } from "./content";
import type { DB } from "./db";
import { listKnowledge } from "./knowledge";
import { knowledgeIndex } from "./notion-tree";
import { get, getSetting, setSetting, str } from "./sql";
import { contextualPassage, studyTerms } from "./study-outline";
import { subscribeUrl } from "./subscribe-link";

const reviewKey = (postId: string) => "winner_visual_v1:" + postId;
const assets = (media: MediaItem[]) => [...new Set(media.filter(item => item.type === "photo")
  .map(item => item.url || item.preview).filter(Boolean).map(url => url.split("?")[0]))];
const words = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

export function winnerPresentation(media: MediaItem[]) {
  const photos = assets(media).length;
  const video = media.some(item => item.type === "video");
  return {
    photos,
    label: video ? photos ? "Mixed photo and video post" : "Video post" : photos > 1 ? "Multi-image post" : photos ? "Single-image post" : "",
  };
}

function mediaFingerprint(media: MediaItem[]) {
  return createHash("sha256").update(JSON.stringify(assets(media))).digest("hex");
}

export function winnerVisualReview(db: DB, postId: string, media?: MediaItem[]) {
  if (!/^\d+$/u.test(postId)) return undefined;
  const raw = getSetting(db, reviewKey(postId));
  if (!raw) return undefined;
  try {
    const review = JSON.parse(raw) as { notes?: string; format?: string; fingerprint?: string };
    if (!review.notes || hasCredentialMaterial(review)) return undefined;
    const current = media ?? mediaList(get(db,"SELECT images FROM content_posts WHERE id=? AND removed=0 AND example=0",[postId])?.images);
    return { notes: review.notes, format: review.format || "", current: review.fingerprint === mediaFingerprint(current) && assets(current).length > 0 };
  } catch {
    return undefined;
  }
}

export function saveWinnerVisualReview(db: DB, postId: string, format: string, notes: string) {
  const post = /^\d+$/u.test(postId) && get(db,"SELECT images FROM content_posts WHERE id=? AND removed=0 AND example=0",[postId]);
  const media = post ? mediaList(post.images) : [];
  const label = format.trim();
  const description = notes.trim();
  if (!assets(media).length || !description || description.length > 4000 ||
    !label || label.length > 80 || hasCredentialMaterial([label, description])) {
    throw Error("Add a format and observations for the saved images, without credentials.");
  }
  setSetting(db, reviewKey(postId), JSON.stringify({ notes: description, format: label, fingerprint: mediaFingerprint(media) }));
}

const angles = [
  { id: "yourself", pillar: "Build Yourself", subject: "Which practice should you try first to build a skill?", query: "learning deliberate practice habits attention focus meditation feedback skills",
    design: "Compare a few practices by the problem they solve. Give each card one practical test." },
  { id: "audience", pillar: "Build an Audience", subject: "What should you publish when you want a real conversation?", query: "writing audience distribution listening questions dialogue publishing conversation trust feedback",
    design: "Show a concrete before-and-after example and explain how the change invites a better response." },
  { id: "business", pillar: "Build a Business", subject: "What evidence tells you an idea is worth building?", query: "business customer discovery experiments research validation demand pricing offers customer interviews",
    design: "Make a decision guide that pairs each type of evidence with the smallest next test." },
] as const;

export function winnerVisualOpportunities(db: DB, postId: string, media?: MediaItem[]) {
  const review = winnerVisualReview(db, postId, media);
  if (!review?.current) return [];
  const index = knowledgeIndex(db);
  const pages = listKnowledge(db).filter(page => {
    const id = page.notionId.toLowerCase();
    const role = index.graph[id]?.role || "";
    return page.syncedAt && index.eligible(id) && !/guidance|operational/i.test(role) &&
      !hasCredentialMaterial([page.title,page.url,page.body]) && page.body.trim();
  });
  const used = new Set<string>();
  const referenced = studyTerms(review.notes);
  const fingerprints = words(review.notes);
  const pairs = new Set(fingerprints.slice(1).map((word,index)=>fingerprints[index]+" "+word));
  return angles.map(angle => {
    const query = studyTerms(angle.query);
    const reading = pages.filter(page => !used.has(page.notionId)).flatMap(page => {
      const passage = contextualPassage(page.body, query, 440);
      const titleTerms = [...studyTerms(page.title)];
      const titleWords = words(page.title);
      const exactReference = titleWords.slice(1).some((word,index)=>word.length>=3 && titleWords[index].length>=3 && pairs.has(titleWords[index]+" "+word));
      return passage.score >= 2 ? [{ title: page.title, url: /^https:\/\//u.test(page.url) ? page.url : "", id:page.notionId, excerpt: passage.text,
        score: passage.score + titleTerms.filter(term => query.has(term)).length
          + Math.min(3,titleTerms.filter(term => referenced.has(term)).length) + (exactReference ? 6 : 0) }] : [];
    }).sort((a,b)=>b.score-a.score || a.title.localeCompare(b.title))[0];
    if (reading) used.add(reading.id);
    return { ...angle, reading };
  });
}

const winnerCampaign = "x-howto";
const variantTag = (draftId: number) => "winner-draft-" + draftId;
export function winnerNewsletterLink(draftId: number) {
  return subscribeUrl({ medium: "organic", playbook: winnerCampaign, assetId: variantTag(draftId) });
}

export function winnerNewsletterEvidence(db: DB, draftId: number) {
  const counts = get(db,`SELECT COUNT(*) AS signups, SUM(CASE WHEN lower(status) IN ('active','inactive') THEN 1 ELSE 0 END) AS confirmed
    FROM growth_subscribers WHERE utm_source='x' AND utm_medium='organic' AND utm_campaign=? AND utm_content=?`,
    [winnerCampaign, variantTag(draftId)]);
  const signups = Number(counts?.signups || 0);
  return signups ? { signups, confirmed: Number(counts?.confirmed || 0) } : null;
}
