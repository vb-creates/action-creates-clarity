"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  acceptCandidate,
  clearDismissed,
  dismissCandidate,
  findPostLinks,
  importLinks,
  listCandidates,
  restoreCandidate,
  saveDiscoverySettings,
  scan,
} from "@/lib/discover";
import { xSearchStatus } from "@/lib/xsearch";

// Failed links go back into the paste box through the URL, so keep that URL short.
const MAX_RETRY_LINKS = 20;

function field(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function idField(formData: FormData): number {
  return Number(field(formData, "id"));
}

function refresh(): void {
  revalidatePath("/", "layout");
}

function discoverUrl(params: Record<string, string | number>): string {
  const query = new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)]));
  const text = query.toString();
  return text ? `/discover?${text}` : "/discover";
}

/** The candidate to show once this one leaves the list: the next one, else the one before. */
function neighbourOf(id: number): number | null {
  const ids = listCandidates("new").map((candidate) => candidate.id);
  const index = ids.indexOf(id);
  if (index === -1) return ids[0] ?? null;
  return ids[index + 1] ?? ids[index - 1] ?? null;
}

export async function scanNow(): Promise<void> {
  if (!xSearchStatus().on) redirect("/discover");
  const result = await scan();
  refresh();
  redirect(discoverUrl({ scanned: result.seen, added: result.added, skipped: result.skipped }));
}

export async function importPasted(formData: FormData): Promise<void> {
  const text = field(formData, "links");
  const found = findPostLinks(text).length;
  if (found === 0) redirect(discoverUrl({ bulk: 1, found: 0 }));

  const result = await importLinks(text);
  refresh();
  const params: Record<string, string | number> = {
    imported: result.added,
    already: found - result.added - result.failed.length - result.blocked.length,
  };
  if (result.blocked.length > 0) params.blockedLinks = result.blocked.length;
  if (result.failed.length > 0) {
    params.bulk = 1;
    params.failed = result.failed.length;
    params.retry = result.failed.slice(0, MAX_RETRY_LINKS).join("\n");
  }
  redirect(discoverUrl(params));
}

export async function acceptFound(formData: FormData): Promise<void> {
  const id = idField(formData);
  const next = neighbourOf(id);
  const personId = await acceptCandidate(id);
  refresh();
  const outcome: Record<string, number> = personId === null ? { blocked: 1 } : { accepted: personId };
  redirect(discoverUrl(next === null ? outcome : { c: next, ...outcome }));
}

export async function dismissFound(formData: FormData): Promise<void> {
  const id = idField(formData);
  const next = neighbourOf(id);
  dismissCandidate(id);
  refresh();
  redirect(discoverUrl(next === null ? {} : { c: next }));
}

export async function restoreFound(formData: FormData): Promise<void> {
  restoreCandidate(idField(formData));
  refresh();
}

export async function clearDismissedFound(): Promise<void> {
  clearDismissed();
  refresh();
}

function numberField(formData: FormData, name: string): number {
  const value = field(formData, name);
  return value === "" ? Number.NaN : Number(value);
}

export async function saveDiscovery(formData: FormData): Promise<void> {
  saveDiscoverySettings({
    minFollowers: numberField(formData, "minFollowers"),
    maxFollowers: numberField(formData, "maxFollowers"),
    minLikes: numberField(formData, "minLikes"),
    exclude: field(formData, "exclude").split(/[,\n]/),
    lang: field(formData, "lang"),
  });
  refresh();
}
