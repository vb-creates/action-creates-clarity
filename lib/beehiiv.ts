export const DEFAULT_PUBLICATION_ID = "pub_11a227d2-ffb0-41bb-a2a6-51da74225fe0";

export type BeehiivEnv = NodeJS.ProcessEnv | { BEEHIIV_API_KEY?: string; BEEHIIV_PUBLICATION_ID?: string };

export function beehiivConfig(env: BeehiivEnv = process.env): { key: string; publicationId: string } | null {
  const key = env.BEEHIIV_API_KEY?.trim() || "";
  if (!key) return null;
  return { key, publicationId: env.BEEHIIV_PUBLICATION_ID?.trim() || DEFAULT_PUBLICATION_ID };
}

export type BeehiivSubscription = {
  id: string;
  email: string;
  status: string;
  createdAt: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmContent: string;
  referringSite: string;
  opens: number | null;
  clicks: number | null;
  statsKnown: boolean;
};

type RawSub = {
  id?: string;
  email?: string;
  status?: string;
  created?: number | string;
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  utm_content?: string | null;
  referring_site?: string | null;
  stats?: { emails_received?: number; open_rate?: number; click_rate?: number; unique_opens?: number; unique_clicks?: number } | null;
};

export function parseSubscription(row: RawSub): BeehiivSubscription | null {
  const id = String(row.id || "").trim();
  if (!id) return null;
  const createdAt = createdIso(row.created);
  const stats = row.stats;
  const statsKnown = Boolean(stats && (stats.unique_opens != null || stats.unique_clicks != null || stats.emails_received != null || stats.open_rate != null || stats.click_rate != null));
  const opens = statsKnown ? numberOrNull(stats?.unique_opens) ?? (stats?.open_rate && stats.open_rate > 0 ? 1 : stats?.open_rate === 0 ? 0 : null) : null;
  const clicks = statsKnown ? numberOrNull(stats?.unique_clicks) ?? (stats?.click_rate && stats.click_rate > 0 ? 1 : stats?.click_rate === 0 ? 0 : null) : null;
  return {
    id,
    email: String(row.email || ""),
    status: String(row.status || ""),
    createdAt,
    utmSource: String(row.utm_source || ""),
    utmMedium: String(row.utm_medium || ""),
    utmCampaign: String(row.utm_campaign || ""),
    utmContent: String(row.utm_content || ""),
    referringSite: String(row.referring_site || ""),
    opens,
    clicks,
    statsKnown: statsKnown && (opens != null || clicks != null),
  };
}

export type BeehiivHealth = {
  ok: boolean;
  publication_id: string;
  active_subscribers: number;
  fetched_subscriptions: number;
  with_utm: number;
  error?: string;
};

export async function beehiivHealth(env: BeehiivEnv, fetchImpl: typeof fetch): Promise<BeehiivHealth> {
  const publicationId = env.BEEHIIV_PUBLICATION_ID?.trim() || DEFAULT_PUBLICATION_ID;
  const config = beehiivConfig(env);
  if (!config) {
    return { ok: false, publication_id: publicationId, active_subscribers: 0, fetched_subscriptions: 0, with_utm: 0, error: "Add your Beehiiv key." };
  }
  try {
    const subs = await listSubscriptions(env, fetchImpl);
    return {
      ok: true,
      publication_id: config.publicationId,
      active_subscribers: subs.filter((sub) => sub.status.toLowerCase() === "active").length,
      fetched_subscriptions: subs.length,
      with_utm: subs.filter((sub) => sub.utmSource || sub.utmMedium || sub.utmCampaign || sub.utmContent).length,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Beehiiv request failed.";
    return {
      ok: false,
      publication_id: config.publicationId,
      active_subscribers: 0,
      fetched_subscriptions: 0,
      with_utm: 0,
      error: message.split(config.key).join("redacted"),
    };
  }
}

export async function listSubscriptions(env: BeehiivEnv, fetchImpl: typeof fetch): Promise<BeehiivSubscription[]> {
  const config = beehiivConfig(env);
  if (!config) return [];
  const found: BeehiivSubscription[] = [];
  for (let page = 1; page <= 20; page += 1) {
    const url = new URL(`https://api.beehiiv.com/v2/publications/${config.publicationId}/subscriptions`);
    url.searchParams.set("limit", "100");
    url.searchParams.set("page", String(page));
    url.searchParams.append("expand[]", "stats");
    const response = await fetchImpl(url, { headers: { Authorization: `Bearer ${config.key}` } });
    if (!response.ok) throw new Error(`Beehiiv returned ${response.status}.`);
    const body = await response.json() as { data?: RawSub[]; total_pages?: number };
    for (const row of body.data || []) {
      const parsed = parseSubscription(row);
      if (parsed) found.push(parsed);
    }
    if (!body.total_pages || page >= body.total_pages) break;
  }
  return found;
}

function createdIso(value: number | string | undefined): string {
  if (typeof value === "number" && Number.isFinite(value)) return new Date(value > 10_000_000_000 ? value : value * 1000).toISOString();
  if (typeof value === "string" && value.trim()) return value;
  return "";
}

function numberOrNull(value: number | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
