export const FIT_AREAS = ["positioning", "content", "media", "distribution"] as const;

export type FitOption = { id: string; theyHave: string; theyLack: string; weCanDo: string };
export type FitView = { verdict: string; reasoning: string; options: FitOption[]; leftOut: number; writtenAt: string; writtenBy: string } | null;
export type ProfileView = { bio: string; followers: number | null; pinned: string; recentPosts: number | null; links: string[]; newsletter: string; fetchedAt: string } | null;
export type OptionDraft = { v: number; text: string; label: string; sourcePostUrl: string; missingSource: boolean };

export function readFit(value: unknown): FitView {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const options = Array.isArray(row.options) ? row.options : [];
  const kept: FitOption[] = [];
  let leftOut = 0;
  for (const item of options) {
    if (!item || typeof item !== "object") continue;
    const option = item as Record<string, unknown>;
    const id = String(option.id || "").trim();
    if (!FIT_AREAS.includes(id as (typeof FIT_AREAS)[number])) {
      leftOut += 1;
      continue;
    }
    kept.push({ id, theyHave: String(option.they_have || ""), theyLack: String(option.they_lack || ""), weCanDo: String(option.we_can_do || "") });
  }
  return {
    verdict: String(row.verdict || ""),
    reasoning: String(row.reasoning || ""),
    options: kept,
    leftOut,
    writtenAt: String(row.written_at || ""),
    writtenBy: String(row.written_by || ""),
  };
}

export function readProfile(value: unknown): ProfileView {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const followers = typeof row.followers === "number" ? row.followers : null;
  const posts = Array.isArray(row.recent_posts) ? row.recent_posts.length : null;
  const links = Array.isArray(row.links) ? row.links.map((item) => String(item || "")).filter(Boolean) : [];
  const newsletter = row.newsletter == null ? "" : typeof row.newsletter === "string" ? row.newsletter : row.newsletter ? "yes" : "no";
  return {
    bio: String(row.bio || ""),
    followers,
    pinned: String(row.pinned || ""),
    recentPosts: posts,
    links,
    newsletter,
    fetchedAt: String(row.fetched_at || ""),
  };
}

export function draftsForOption(raw: unknown, optionId: string): OptionDraft[] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [];
  const list = (raw as Record<string, unknown>)[optionId];
  if (!Array.isArray(list)) return [];
  return list.slice(0, 5).map((item, index) => {
    const row = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const source = String(row.source_post_url || "");
    return {
      v: Number(row.v) || index + 1,
      text: String(row.text || ""),
      label: String(row.label || `V${index + 1}`),
      sourcePostUrl: source,
      missingSource: !source.trim(),
    };
  }).filter((item) => item.text.trim());
}
