export const SUBSCRIBE_BASE = "https://vaibhavvb.beehiiv.com/subscribe";
export const PLAYBOOKS = ["networking", "x-howto", "lead-magnet", "collab", "plug"] as const;
export type Playbook = (typeof PLAYBOOKS)[number];
export type UtmMedium = "organic" | "dm" | "plug";

export function assetIdForDraft(handle: string, optionId: string, variation: number): string {
  const handlePart = handle.trim().replace(/^@+/, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
  const optionPart = optionId.trim().toLowerCase().replace(/[^a-z0-9]+/g, "") || "day1";
  const version = Number.isFinite(variation) && variation > 0 ? variation : 1;
  return `dm-${handlePart}-${optionPart}-v${version}`;
}

export function subscribeUrl(input: { medium: UtmMedium; playbook: string; assetId: string }): string {
  const url = new URL(SUBSCRIBE_BASE);
  url.searchParams.set("utm_source", "x");
  url.searchParams.set("utm_medium", input.medium);
  url.searchParams.set("utm_campaign", input.playbook);
  url.searchParams.set("utm_content", input.assetId);
  return url.toString();
}
