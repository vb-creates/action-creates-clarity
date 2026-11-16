import type { DB } from "./db";
import type { BeehiivSubscription } from "./beehiiv";
import { listSubscriptions, beehiivConfig, type BeehiivEnv } from "./beehiiv";
import { istDate } from "./ist";
import { all, get, run, str } from "./sql";
import { PLAYBOOKS, subscribeUrl, type Playbook, type UtmMedium } from "./subscribe-link";

export const BASELINE_DAY = "2026-11-16";

export const BASELINE_ACQUISITION = [
  { source: "import direct", count: 53 },
  { source: "website direct", count: 17 },
  { source: "embed direct", count: 17 },
  { source: "website t.co referral", count: 13 },
  { source: "website instagram.com referral", count: 3 },
  { source: "website netlify.app referral", count: 2 },
];

export type GrowthAsset = {
  id: string;
  playbook: string;
  name: string;
  effort: string;
  decision: string;
  createdAt: string;
  url: string;
  signups: number;
  confirmed: number;
  qualifiedActive: number;
  unknownQualified: number;
};

export type SubscriberState = "yes" | "no" | "unknown";

export function subscriberStates(input: {
  status: string;
  createdAt: string;
  today: string;
  statsKnown: boolean;
  opens: number | null;
  clicks: number | null;
}): { reached: SubscriberState; optedIn: SubscriberState; confirmed: SubscriberState; active: SubscriberState; qualifiedActive: SubscriberState } {
  const status = input.status.trim().toLowerCase();
  const createdDay = input.createdAt.slice(0, 10);
  const reached: SubscriberState = "yes";
  const optedIn: SubscriberState = createdDay ? "yes" : "unknown";
  const confirmed: SubscriberState = status === "pending" || status === "validating" ? "no" : status === "active" || status === "inactive" ? "yes" : "unknown";
  const active: SubscriberState = status === "active" ? "yes" : status === "inactive" ? "no" : "unknown";
  let qualifiedActive: SubscriberState = "unknown";
  if (createdDay && input.today) {
    const age = daySpan(createdDay, input.today);
    if (age < 30) qualifiedActive = "no";
    else if (status === "inactive") qualifiedActive = "no";
    else if (!input.statsKnown || (input.opens == null && input.clicks == null)) qualifiedActive = "unknown";
    else if (status === "active" && ((input.opens || 0) > 0 || (input.clicks || 0) > 0)) qualifiedActive = "yes";
    else if (status === "active") qualifiedActive = "no";
  }
  return { reached, optedIn, confirmed, active, qualifiedActive };
}

export function seedBaseline(db: DB): void {
  const existing = get(db, "SELECT id FROM growth_snapshots WHERE taken_on = ? AND source = 'baseline'", [BASELINE_DAY]);
  if (existing) return;
  run(db, `INSERT INTO growth_snapshots (taken_on, source, active_subscribers, new_7d, churned_7d, net_7d, open_rate, click_rate, acquisition_json, created_at)
    VALUES (?, 'baseline', 105, 0, 3, -3, 0.2718, 0, ?, ?)`, [BASELINE_DAY, JSON.stringify(BASELINE_ACQUISITION), `${BASELINE_DAY}T12:10:00+05:30`]);
}

export function saveAsset(db: DB, input: { id?: string; playbook: string; name: string; effort?: string; medium?: UtmMedium }, now = new Date()): string {
  const playbook = PLAYBOOKS.includes(input.playbook as Playbook) ? input.playbook : "";
  if (!playbook) throw new Error("Pick a playbook.");
  const name = input.name.trim();
  if (!name) throw new Error("Name the asset.");
  const id = input.id?.trim() || `asset-${now.getTime()}`;
  const found = get(db, "SELECT id FROM growth_assets WHERE id = ?", [id]);
  if (!found) {
    run(db, "INSERT INTO growth_assets (id, playbook, name, effort, decision, created_at) VALUES (?, ?, ?, ?, '', ?)", [id, playbook, name, input.effort?.trim() || "", now.toISOString()]);
  }
  return id;
}

export function setDecision(db: DB, id: string, decision: string): void {
  const allowed = decision === "repeat" || decision === "change" || decision === "stop" ? decision : "";
  run(db, "UPDATE growth_assets SET decision = ? WHERE id = ?", [allowed, id]);
}

export function assetUrl(asset: { id: string; playbook: string }, medium: UtmMedium = "organic"): string {
  return subscribeUrl({ medium, playbook: asset.playbook, assetId: asset.id });
}

export function listAssets(db: DB): GrowthAsset[] {
  seedBaseline(db);
  const subs = all(db, "SELECT * FROM growth_subscribers");
  return all(db, "SELECT * FROM growth_assets ORDER BY created_at, id").map((row) => {
    const id = str(row.id);
    const matched = subs.filter((sub) => str(sub.utm_content) === id);
    let confirmed = 0;
    let qualified = 0;
    let unknownQualified = 0;
    for (const sub of matched) {
      const state = subscriberStates({
        status: str(sub.status),
        createdAt: str(sub.created_at),
        today: istDate(),
        statsKnown: Number(sub.stats_known) === 1,
        opens: sub.opens == null ? null : Number(sub.opens),
        clicks: sub.clicks == null ? null : Number(sub.clicks),
      });
      if (state.confirmed === "yes") confirmed += 1;
      if (state.qualifiedActive === "yes") qualified += 1;
      if (state.qualifiedActive === "unknown") unknownQualified += 1;
    }
    return {
      id,
      playbook: str(row.playbook),
      name: str(row.name),
      effort: str(row.effort),
      decision: str(row.decision),
      createdAt: str(row.created_at),
      url: assetUrl({ id, playbook: str(row.playbook) }),
      signups: matched.length,
      confirmed,
      qualifiedActive: qualified,
      unknownQualified,
    };
  });
}

export function weeklySubscribers(db: DB): Array<{ week: string; playbook: string; signups: number }> {
  const rows = all(db, "SELECT created_at, utm_campaign, utm_content FROM growth_subscribers");
  const buckets = new Map<string, number>();
  for (const row of rows) {
    const day = str(row.created_at).slice(0, 10);
    if (!day) continue;
    const week = weekStart(day);
    const playbook = str(row.utm_campaign) || "unknown";
    const key = `${week}|${playbook}`;
    buckets.set(key, (buckets.get(key) || 0) + 1);
  }
  return [...buckets.entries()].map(([key, signups]) => {
    const [week, playbook] = key.split("|");
    return { week, playbook, signups };
  }).sort((a, b) => a.week.localeCompare(b.week) || a.playbook.localeCompare(b.playbook));
}

export function latestSnapshot(db: DB): { takenOn: string; source: string; active: number | null; new7: number | null; churned7: number | null; net7: number | null; openRate: number | null; clickRate: number | null; acquisition: Array<{ source: string; count: number }> } | null {
  seedBaseline(db);
  const row = get(db, "SELECT * FROM growth_snapshots ORDER BY taken_on DESC, CASE source WHEN 'live' THEN 0 ELSE 1 END, id DESC LIMIT 1");
  if (!row) return null;
  let acquisition: Array<{ source: string; count: number }> = [];
  try {
    acquisition = JSON.parse(str(row.acquisition_json)) as Array<{ source: string; count: number }>;
  } catch {
    acquisition = [];
  }
  return {
    takenOn: str(row.taken_on),
    source: str(row.source),
    active: row.active_subscribers == null ? null : Number(row.active_subscribers),
    new7: row.new_7d == null ? null : Number(row.new_7d),
    churned7: row.churned_7d == null ? null : Number(row.churned_7d),
    net7: row.net_7d == null ? null : Number(row.net_7d),
    openRate: row.open_rate == null ? null : Number(row.open_rate),
    clickRate: row.click_rate == null ? null : Number(row.click_rate),
    acquisition,
  };
}

export async function refreshSubscribers(db: DB, env: BeehiivEnv, fetchImpl: typeof fetch, today = istDate()): Promise<{ pulled: number }> {
  if (!beehiivConfig(env)) throw new Error("Add your Beehiiv key.");
  const subs = await listSubscriptions(env, fetchImpl);
  const now = new Date().toISOString();
  for (const sub of subs) {
    run(db, `INSERT INTO growth_subscribers (id, email, status, created_at, utm_source, utm_medium, utm_campaign, utm_content, referring_site, opens, clicks, stats_known, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET email = excluded.email, status = excluded.status, created_at = excluded.created_at,
        utm_source = excluded.utm_source, utm_medium = excluded.utm_medium, utm_campaign = excluded.utm_campaign,
        utm_content = excluded.utm_content, referring_site = excluded.referring_site, opens = excluded.opens,
        clicks = excluded.clicks, stats_known = excluded.stats_known, fetched_at = excluded.fetched_at`, [
      sub.id, sub.email, sub.status, sub.createdAt, sub.utmSource, sub.utmMedium, sub.utmCampaign, sub.utmContent, sub.referringSite,
      sub.opens, sub.clicks, sub.statsKnown ? 1 : 0, now,
    ]);
  }
  const active = subs.filter((sub) => sub.status.toLowerCase() === "active").length;
  const recent = subs.filter((sub) => sub.createdAt.slice(0, 10) && daySpan(sub.createdAt.slice(0, 10), today) <= 7 && daySpan(sub.createdAt.slice(0, 10), today) >= 0).length;
  run(db, `INSERT INTO growth_snapshots (taken_on, source, active_subscribers, new_7d, churned_7d, net_7d, open_rate, click_rate, acquisition_json, created_at)
    VALUES (?, 'live', ?, ?, NULL, NULL, NULL, NULL, ?, ?)`, [today, active, recent, "[]", now]);
  return { pulled: subs.length };
}

export function replaceSubscribersForTests(db: DB, subs: BeehiivSubscription[], fetchedAt: string): void {
  for (const sub of subs) {
    run(db, `INSERT INTO growth_subscribers (id, email, status, created_at, utm_source, utm_medium, utm_campaign, utm_content, referring_site, opens, clicks, stats_known, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
      sub.id, sub.email, sub.status, sub.createdAt, sub.utmSource, sub.utmMedium, sub.utmCampaign, sub.utmContent, sub.referringSite,
      sub.opens, sub.clicks, sub.statsKnown ? 1 : 0, fetchedAt,
    ]);
  }
}

function daySpan(fromDay: string, toDay: string): number {
  const start = Date.parse(`${fromDay}T00:00:00Z`);
  const end = Date.parse(`${toDay}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end)) return 0;
  return Math.round((end - start) / 86400000);
}

function weekStart(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  const weekday = date.getUTCDay();
  const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
  date.setUTCDate(date.getUTCDate() + mondayOffset);
  return date.toISOString().slice(0, 10);
}
