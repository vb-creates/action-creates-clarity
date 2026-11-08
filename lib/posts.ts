import type { DB } from "./db";
import { getLog, rememberEdit, searchTerms, voiceBlock } from "./checkin";
import { istDate } from "./ist";
import { getDirection } from "./onboarding";
import { CALENDAR_DATABASE_ID, SLOT_PURPOSE, SLOTS } from "./seed";
import { all, get, run, str } from "./sql";
import { clip, parseModelJson, parseXPostUrl } from "./text";
import { retrieve } from "./knowledge";
import { notionToken } from "./xguard";
import type { Ai } from "./types";

export type PostSlot = {
  id: number;
  day: string;
  slot: string;
  label: string;
  notionPageId: string;
  idea: string;
  draft: string;
  finalText: string;
  status: string;
  publishedUrl: string;
  impressions: number | null;
  likes: number | null;
  replies: number | null;
  reposts: number | null;
  purpose: string;
};

export function ensureSlots(db: DB, now = new Date()): PostSlot[] {
  const day = istDate(now);
  for (const slot of SLOTS) {
    const existing = get(db, "SELECT id FROM post_slots WHERE day = ? AND slot = ?", [day, slot.id]);
    if (!existing) {
      run(db, "INSERT INTO post_slots (day, slot, idea, draft, final_text, status) VALUES (?, ?, '', '', '', 'empty')", [
        day,
        slot.id,
      ]);
    }
  }
  return listSlots(db, day);
}

export function listSlots(db: DB, day = istDate()): PostSlot[] {
  return all(db, "SELECT * FROM post_slots WHERE day = ? ORDER BY slot", [day]).map(slotFrom);
}

export function readySlots(db: DB, day = istDate()): PostSlot[] {
  return listSlots(db, day).filter((slot) => slot.status !== "dismissed" && (slot.draft || slot.finalText));
}

export function performanceHints(db: DB): string {
  const rows = all(
    db,
    `SELECT draft, final_text, replies, impressions, likes FROM post_slots
     WHERE replies IS NOT NULL OR impressions IS NOT NULL
     ORDER BY COALESCE(replies, 0) DESC, COALESCE(impressions, 0) DESC LIMIT 3`,
  );
  if (!rows.length) return "No post results stored yet. Do not invent reach.";
  return rows
    .map((row) => {
      const text = clip(str(row.final_text) || str(row.draft), 180);
      return `A post you logged at ${str(row.replies) || "0"} replies and ${str(row.impressions) || "unknown"} impressions: ${text}`;
    })
    .join("\n");
}

export async function draftSlots(db: DB, ai: Ai, now = new Date(), force = false): Promise<PostSlot[]> {
  const day = istDate(now);
  ensureSlots(db, now);
  const log = getLog(db, day);
  const open = listSlots(db, day).filter((slot) => {
    if (slot.status === "published" || slot.status === "opened") return false;
    if (force) return true;
    if (slot.status === "dismissed") return false;
    return !slot.finalText || slot.finalText === slot.draft;
  });
  if (!open.length) return listSlots(db, day);
  const drafts = ai.configured ? await draftsFromAi(db, ai, log, open) : open.map((slot, index) => localDraft(db, log, slot, index));
  for (const slot of open) {
    const next = drafts.find((item) => item.slot === slot.slot);
    if (!next) continue;
    run(db, "UPDATE post_slots SET idea = ?, draft = ?, final_text = ?, status = 'drafted' WHERE id = ?", [
      next.idea,
      next.text,
      next.text,
      slot.id,
    ]);
  }
  return listSlots(db, day);
}

function localDraft(
  db: DB,
  log: ReturnType<typeof getLog>,
  slot: PostSlot,
  index: number,
): { slot: string; idea: string; text: string } {
  const direction = getDirection(db);
  const source = log?.learned || log?.transcript || log?.plans || direction.pastPosts || "";
  const topic = log?.topics[index] || direction.interests[index] || direction.interests[0] || "";
  const idea = SLOT_PURPOSE[slot.slot] || "From today";
  const text = source
    ? topic
      ? `${source}\n\nStill working on ${topic}.`
      : source
    : "Write this from something you actually did today.";
  return { slot: slot.slot, idea, text };
}

async function draftsFromAi(
  db: DB,
  ai: Ai,
  log: ReturnType<typeof getLog>,
  slots: PostSlot[],
): Promise<Array<{ slot: string; idea: string; text: string }>> {
  const sources = retrieve(db, `${log?.transcript || ""} ${(log?.topics || []).join(" ")}`, 3);
  try {
    const content = await ai.complete([
      {
        role: "system",
        content: `TASK: posts
Write one X post per slot. Use only the check-in, the voice block, the knowledge excerpts, and the performance notes. If a detail is not in those sources, leave it out.
${voiceBlock(db)}
No offers and no funnels. Do not pitch.
Return JSON only: {"posts":[{"slot":"07:30","idea":"","text":""}]}`,
      },
      {
        role: "user",
        content: JSON.stringify({
          slots: slots.map((slot) => slot.slot),
          checkIn: log,
          performance: performanceHints(db),
          sources: sources.map((source) => ({ title: source.title, excerpt: source.excerpt })),
        }),
      },
    ]);
    const parsed = parseModelJson(content) as { posts?: Array<{ slot?: string; idea?: string; text?: string }> };
    const posts = Array.isArray(parsed.posts) ? parsed.posts : [];
    return slots.map((slot, index) => {
      const match = posts.find((post) => post.slot === slot.slot) || posts[index];
      const text = String(match?.text || "").trim();
      return {
        slot: slot.slot,
        idea: String(match?.idea || "").trim() || "From today's check-in",
        text: text || localDraft(db, log, slot, index).text,
      };
    });
  } catch {
    return slots.map((slot, index) => localDraft(db, log, slot, index));
  }
}

export function saveSlotText(db: DB, id: number, draft: string, finalText: string, now = new Date()): PostSlot {
  const slot = mustSlot(db, id);
  const final = finalText.trim();
  if (!final) throw new Error("Write the post before opening X.");
  if (final.length > 2000) throw new Error("Keep the post under 2000 characters.");
  run(db, "UPDATE post_slots SET final_text = ?, draft = COALESCE(NULLIF(draft, ''), ?) WHERE id = ?", [
    final,
    draft.trim() || final,
    id,
  ]);
  rememberEdit(db, "post", id, draft || slot.draft, final, now);
  return mustSlot(db, id);
}

export function dismissSlot(db: DB, id: number): void {
  run(db, "UPDATE post_slots SET status = 'dismissed' WHERE id = ?", [id]);
}

export function confirmPosted(db: DB, id: number, now = new Date()): PostSlot {
  const slot = mustSlot(db, id);
  const final = (slot.finalText || slot.draft).trim();
  if (!final) throw new Error("Nothing to mark as posted.");
  rememberEdit(db, "post", id, slot.draft || final, final, now);
  run(db, "UPDATE post_slots SET status = 'published', final_text = ? WHERE id = ?", [final, id]);
  return mustSlot(db, id);
}

export function keepDraft(db: DB, id: number): void {
  run(db, "UPDATE post_slots SET status = 'drafted' WHERE id = ? AND status = 'opened'", [id]);
}

export function markSlotOpened(db: DB, id: number, now = new Date()): PostSlot {
  run(db, "UPDATE post_slots SET status = 'opened', opened_at = ? WHERE id = ? AND status != 'published'", [
    now.toISOString(),
    id,
  ]);
  return mustSlot(db, id);
}

export function publishSlot(
  db: DB,
  id: number,
  url: string,
  metrics: { impressions?: string; likes?: string; replies?: string; reposts?: string },
  now = new Date(),
): PostSlot {
  const parsed = parseXPostUrl(url);
  const numbers = {
    impressions: metric(metrics.impressions),
    likes: metric(metrics.likes),
    replies: metric(metrics.replies),
    reposts: metric(metrics.reposts),
  };
  run(
    db,
    `UPDATE post_slots
     SET status = 'published', published_url = ?, impressions = ?, likes = ?, replies = ?, reposts = ?, metrics_at = ?
     WHERE id = ?`,
    [parsed.url, numbers.impressions, numbers.likes, numbers.replies, numbers.reposts, now.toISOString(), id],
  );
  return mustSlot(db, id);
}

function metric(value: string | undefined): number | null {
  const trimmed = (value || "").trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0) throw new Error("Results are whole numbers.");
  return parsed;
}

export async function syncSlotsToNotion(
  db: DB,
  env: { ACC_NOTION_TOKEN?: string } | NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
  now = new Date(),
): Promise<{ synced: number }> {
  const token = notionToken(env);
  if (!token) return { synced: 0 };
  const day = istDate(now);
  const slots = listSlots(db, day);
  let synced = 0;
  for (const slot of slots) {
    if (!slot.finalText && !slot.draft) continue;
    const notionSlot = SLOTS.find((item) => item.id === slot.slot);
    if (!notionSlot) continue;
    const pageId = await upsertCalendarPage(token, fetchImpl, {
      pageId: slot.notionPageId,
      day,
      slotName: notionSlot.notion,
      time: slot.label,
      text: slot.finalText || slot.draft,
      publishedUrl: slot.publishedUrl,
      status: slot.status === "published" ? "Published" : "Draft",
    });
    if (pageId && pageId !== slot.notionPageId) {
      run(db, "UPDATE post_slots SET notion_page_id = ? WHERE id = ?", [pageId, slot.id]);
    }
    synced += 1;
  }
  return { synced };
}

async function upsertCalendarPage(
  token: string,
  fetchImpl: typeof fetch,
  input: { pageId: string; day: string; slotName: string; time: string; text: string; publishedUrl: string; status: string },
): Promise<string> {
  const properties = {
    Name: { title: [{ text: { content: `${input.day} ${input.slotName}` } }] },
    Slot: { select: { name: input.slotName } },
    Date: { date: { start: input.day } },
    "Time IST": { rich_text: [{ text: { content: input.time } }] },
    Status: { status: { name: input.status } },
    Notes: { rich_text: [{ text: { content: input.text.slice(0, 1900) } }] },
    ...(input.publishedUrl ? { Link: { url: input.publishedUrl } } : {}),
  };
  if (input.pageId) {
    await notion(token, fetchImpl, `/pages/${input.pageId}`, { method: "PATCH", body: JSON.stringify({ properties }) });
    return input.pageId;
  }
  const created = await notion(token, fetchImpl, "/pages", {
    method: "POST",
    body: JSON.stringify({ parent: { database_id: CALENDAR_DATABASE_ID }, properties }),
  });
  return String((created as { id?: string }).id || "");
}

export async function pullCalendar(
  db: DB,
  env: { ACC_NOTION_TOKEN?: string } | NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
  now = new Date(),
): Promise<number> {
  const token = notionToken(env);
  if (!token) return 0;
  const day = istDate(now);
  ensureSlots(db, now);
  const payload = await notion(token, fetchImpl, `/databases/${CALENDAR_DATABASE_ID}/query`, {
    method: "POST",
    body: JSON.stringify({
      filter: { property: "Date", date: { equals: day } },
    }),
  });
  const results = ((payload as { results?: Array<Record<string, unknown>> }).results || []);
  let linked = 0;
  for (const page of results) {
    const props = (page.properties || {}) as Record<string, { select?: { name?: string } }>;
    const slotName = props.Slot?.select?.name || "";
    const local = SLOTS.find((item) => item.notion === slotName);
    if (!local) continue;
    run(db, "UPDATE post_slots SET notion_page_id = ? WHERE day = ? AND slot = ?", [String(page.id || ""), day, local.id]);
    linked += 1;
  }
  return linked;
}

async function notion(token: string, fetchImpl: typeof fetch, path: string, init: RequestInit): Promise<unknown> {
  const response = await fetchImpl(`https://api.notion.com/v1${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Notion-Version": "2022-06-28",
      "Content-Type": "application/json",
    },
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload && typeof payload === "object" && "message" in payload ? String(payload.message) : response.statusText;
    throw new Error(`Notion calendar failed: ${message}`);
  }
  return payload;
}

function mustSlot(db: DB, id: number): PostSlot {
  const row = get(db, "SELECT * FROM post_slots WHERE id = ?", [id]);
  if (!row) throw new Error("Post slot not found.");
  return slotFrom(row);
}

function slotFrom(row: Record<string, unknown>): PostSlot {
  const slot = str(row.slot);
  return {
    id: Number(row.id),
    day: str(row.day),
    slot,
    label: SLOTS.find((item) => item.id === slot)?.label || slot,
    notionPageId: str(row.notion_page_id),
    idea: str(row.idea),
    draft: str(row.draft),
    finalText: str(row.final_text),
    status: str(row.status),
    publishedUrl: str(row.published_url),
    purpose: SLOT_PURPOSE[slot] || "Build log",
    impressions: row.impressions == null || row.impressions === "" ? null : Number(row.impressions),
    likes: row.likes == null || row.likes === "" ? null : Number(row.likes),
    replies: row.replies == null || row.replies === "" ? null : Number(row.replies),
    reposts: row.reposts == null || row.reposts === "" ? null : Number(row.reposts),
  };
}

export function topicsLine(db: DB, now = new Date()): string {
  return searchTerms(db, now).join(", ");
}
