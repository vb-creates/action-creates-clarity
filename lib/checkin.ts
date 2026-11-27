import type { DB } from "./db";
import { getProfile } from "./db";
import { dayOffset, istDate, offsetPhrase, shiftDay } from "./ist";
import { DEFAULT_ALLOWLIST, SEED_PAGES, SLOTS, VOICE_RULES, VOICE_SAMPLES } from "./seed";
import { all, get, getSetting, run, setSetting, str } from "./sql";
import { parseModelJson } from "./text";
import type { Ai } from "./types";

export type DailyLog = {
  day: string;
  transcript: string;
  greeting: string;
  plans: string;
  decisions: string;
  wins: string;
  misses: string;
  topics: string[];
  interests: string[];
  learned: string;
  acknowledgement: string;
};

export type FocusItem = {
  id: number;
  kind: string;
  label: string;
  href: string;
  done: boolean;
};

export function ensureSeed(db: DB): void {
  if (!getSetting(db, "notion_allowlist")) setSetting(db, "notion_allowlist", DEFAULT_ALLOWLIST);
  for (const page of SEED_PAGES) {
    const existing = get(db, "SELECT id FROM knowledge_pages WHERE notion_id = ?", [page.notionId]);
    if (existing) continue;
    run(
      db,
      `INSERT INTO knowledge_pages (notion_id, title, url, kind, body, synced_at)
       VALUES (?, ?, ?, ?, ?, NULL)`,
      [page.notionId, page.title, page.url, page.kind, page.body],
    );
  }
}

export function recordVisit(db: DB, now = new Date()): { day: string; daysOpened: number; journeyDay: number } {
  ensureSeed(db);
  const day = istDate(now);
  const existing = get(db, "SELECT day FROM visits WHERE day = ?", [day]);
  if (!existing) run(db, "INSERT INTO visits (day, opened_at) VALUES (?, ?)", [day, now.toISOString()]);
  const days = all(db, "SELECT day FROM visits ORDER BY day ASC").map((row) => str(row.day));
  const first = days[0] || day;
  return { day, daysOpened: days.length, journeyDay: dayOffset(first, day) + 1 };
}

export function visitSummary(db: DB, now = new Date()): { day: string; daysOpened: number; journeyDay: number } {
  const info = recordVisit(db, now);
  return info;
}

export function getLog(db: DB, day: string): DailyLog | null {
  const row = get(db, "SELECT * FROM daily_logs WHERE day = ?", [day]);
  return row ? logFrom(row) : null;
}

export function listLogs(db: DB): DailyLog[] {
  return all(db, "SELECT * FROM daily_logs ORDER BY day ASC").map(logFrom);
}

export function buildGreeting(db: DB, now = new Date()): string {
  const today = istDate(now);
  const days = all(db, "SELECT day FROM visits ORDER BY day ASC").map((row) => str(row.day));
  const first = days[0] || today;
  const journeyDay = dayOffset(first, today) + 1;
  const direction = directionBits(db);
  const head = direction.duration
    ? `Day ${journeyDay} of ${direction.duration}${direction.pace ? `, ${direction.pace}` : ""}.`
    : `Day ${journeyDay}.`;
  const lines = [direction.name ? `${direction.name}. ${head}` : head];
  const yesterday = getLog(db, shiftDay(today, -1));
  if (yesterday?.plans) lines.push(`Yesterday you planned: ${yesterday.plans}`);
  const done = doneYesterday(db, shiftDay(today, -1));
  if (done.length) lines.push(`You got through: ${done.join("; ")}.`);
  if (yesterday?.misses) lines.push(yesterday.misses);
  for (const log of listLogs(db).filter((item) => item.decisions && item.day < today).slice(-2)) {
    lines.push(`${offsetPhrase(dayOffset(log.day, today))} we decided ${log.decisions}`);
  }
  lines.push("What's on your mind today, and what did you learn?");
  return lines.join("\n\n");
}

function directionBits(db: DB): { name: string; duration: number | null; pace: string; interests: string[] } {
  const row = get(db, "SELECT name, duration, pace, interests FROM direction WHERE id = 1");
  if (!row) return { name: "", duration: null, pace: "", interests: [] };
  return {
    name: str(row.name),
    duration: row.duration == null || row.duration === "" ? null : Number(row.duration),
    pace: str(row.pace),
    interests: str(row.interests).split("\n").filter(Boolean),
  };
}

function doneYesterday(db: DB, day: string): string[] {
  const done: string[] = [];
  const posts = all(
    db,
    "SELECT slot, status FROM post_slots WHERE day = ? AND status IN ('opened', 'published') ORDER BY slot",
    [day],
  );
  for (const post of posts) done.push(`${str(post.slot)} post ${str(post.status)}`);
  const replies = all(
    db,
    "SELECT author_handle FROM conversations WHERE status = 'replied' AND replied_at IS NOT NULL AND substr(replied_at, 1, 10) = ?",
    [day],
  );
  for (const reply of replies) done.push(`replied to @${str(reply.author_handle)}`);
  return done;
}

export async function saveCheckIn(
  db: DB,
  transcript: string,
  ai: Ai,
  now = new Date(),
): Promise<{ acknowledgement: string; log: DailyLog }> {
  const text = transcript.trim();
  if (!text) throw new Error("Say or type what's on your mind first.");
  if (text.length > 8000) throw new Error("That check-in is too long to store.");
  const today = istDate(now);
  const profile = getProfile(db);
  const extracted = ai.configured ? await extractWithAi(ai, text) : extractByHand(text, profile.keywords);
  const acknowledgement = extracted.acknowledgement;
  const stamp = now.toISOString();
  const greeting = buildGreeting(db, now);
  run(
    db,
    `INSERT INTO daily_logs (
      day, transcript, greeting, plans, decisions, wins, misses, topics, interests, learned, acknowledgement, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(day) DO UPDATE SET
      transcript = excluded.transcript,
      plans = excluded.plans,
      decisions = excluded.decisions,
      wins = excluded.wins,
      misses = excluded.misses,
      topics = excluded.topics,
      interests = excluded.interests,
      learned = excluded.learned,
      acknowledgement = excluded.acknowledgement,
      updated_at = excluded.updated_at`,
    [
      today,
      text,
      greeting,
      extracted.plans,
      extracted.decisions,
      extracted.wins,
      extracted.misses,
      extracted.topics.join("\n"),
      extracted.interests.join("\n"),
      extracted.learned,
      acknowledgement,
      stamp,
      stamp,
    ],
  );
  return { acknowledgement, log: getLog(db, today)! };
}

export function searchTerms(db: DB, now = new Date()): string[] {
  const log = getLog(db, istDate(now));
  const interests = directionBits(db).interests;
  return [...(log?.topics || []), ...(log?.interests || []), ...interests].slice(0, 6);
}

export function voiceBlock(db: DB): string {
  const edits = all(db, "SELECT draft, final_text FROM voice_edits WHERE kind <> 'writing_save' ORDER BY id DESC LIMIT 8");
  const notes = refineNotes(edits.map((row) => ({ draft: str(row.draft), final: str(row.final_text) })));
  const past = str(get(db, "SELECT past_posts FROM direction WHERE id = 1")?.past_posts);
  const influences = str(get(db, "SELECT influences FROM direction WHERE id = 1")?.influences);
  const taste = influences
    ? `People whose work he respects, for taste only, not to copy: ${influences.split("\n").filter(Boolean).join(", ")}.`
    : "";
  return [VOICE_RULES, VOICE_SAMPLES, past ? `Past posts he wrote:\n${past.slice(0, 1500)}` : "", taste, notes]
    .filter(Boolean)
    .join("\n\n");
}

export function refineNotes(edits: Array<{ draft: string; final: string }>): string {
  if (!edits.length) return "";
  let longer = 0;
  let removedFlip = 0;
  let addedQuestion = 0;
  for (const edit of edits) {
    if (edit.final.length > edit.draft.length + 40) longer += 1;
    if (hasFlip(edit.draft) && !hasFlip(edit.final)) removedFlip += 1;
    if (/anyone else\?/i.test(edit.final) && !/anyone else\?/i.test(edit.draft)) addedQuestion += 1;
  }
  const notes: string[] = [];
  if (longer) notes.push(`In ${longer} edit${longer === 1 ? "" : "s"} he lengthened the draft into fuller lines.`);
  if (removedFlip) notes.push(`He removed a contrast flip ${removedFlip} time${removedFlip === 1 ? "" : "s"}. Do not put one back.`);
  if (addedQuestion) notes.push(`He added "Anyone else?" ${addedQuestion} time${addedQuestion === 1 ? "" : "s"}. Use that close sometimes, not on every post.`);
  return notes.length ? `What his edits have shown:\n${notes.join("\n")}` : "";
}

function hasFlip(text: string): boolean {
  return /isn['’]t [^.]{0,80}, it['’]s/i.test(text) || /not [^.]{0,40}\. [A-Z]/i.test(text);
}

export function markReplyOpened(db: DB, conversationId: number, now = new Date()): void {
  run(db, "UPDATE conversations SET intent_opened_at = ? WHERE id = ?", [now.toISOString(), conversationId]);
}

export function rememberEdit(db: DB, kind: string, sourceId: number | null, draft: string, finalText: string, now = new Date()): void {
  const cleanDraft = draft.trim();
  const cleanFinal = finalText.trim();
  if (!cleanFinal) return;
  run(
    db,
    "INSERT INTO voice_edits (kind, source_id, draft, final_text, created_at) VALUES (?, ?, ?, ?, ?)",
    [kind, sourceId, cleanDraft || cleanFinal, cleanFinal, now.toISOString()],
  );
}

type Extracted = {
  plans: string;
  decisions: string;
  wins: string;
  misses: string;
  topics: string[];
  interests: string[];
  learned: string;
  acknowledgement: string;
};

function extractByHand(transcript: string, keywords: string[]): Extracted {
  const buckets: Record<"plans" | "decisions" | "wins" | "misses" | "learned", string[]> = {
    plans: [],
    decisions: [],
    wins: [],
    misses: [],
    learned: [],
  };
  const interests: string[] = [];
  for (const line of transcript.split(/\n+/)) {
    const match = line.match(/^\s*(plan|decide|decision|win|miss|learned|learn)\s*:\s*(.+)$/i);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const value = match[2].trim();
    if (key === "plan") buckets.plans.push(value);
    else if (key === "decide" || key === "decision") buckets.decisions.push(value);
    else if (key === "win") buckets.wins.push(value);
    else if (key === "miss") buckets.misses.push(value);
    else buckets.learned.push(value);
  }
  const interestMatch = transcript.match(/interested in ([^.!\n]+)/i);
  if (interestMatch) interests.push(interestMatch[1].trim());
  const topics = keywords.filter((keyword) => transcript.toLowerCase().includes(keyword.toLowerCase()));
  const learned = buckets.learned.join(" ") || transcript;
  return {
    plans: buckets.plans.join(" "),
    decisions: buckets.decisions.join(" "),
    wins: buckets.wins.join(" "),
    misses: buckets.misses.join(" "),
    topics,
    interests,
    learned,
    acknowledgement: `Saved for today. I'll use this for the five posts and who to talk to.${topics.length ? ` Topics I heard: ${topics.join(", ")}.` : ""}`,
  };
}

async function extractWithAi(ai: Ai, transcript: string): Promise<Extracted> {
  try {
    const content = await ai.complete([
      {
        role: "system",
        content: `TASK: check-in
Extract only what the user actually said. Do not add plans, wins, people, or facts that are not in the transcript.
Return JSON only: {"plans":"","decisions":"","wins":"","misses":"","topics":[],"interests":[],"learned":"","acknowledgement":""}
acknowledgement is 1 or 2 plain sentences in second person, using his words. No contrast flip. No slogan.`,
      },
      { role: "user", content: transcript },
    ]);
    const parsed = parseModelJson(content) as Partial<Extracted> & { topics?: unknown; interests?: unknown };
    const topics = Array.isArray(parsed.topics) ? parsed.topics.map((item) => String(item).trim()).filter(Boolean).slice(0, 8) : [];
    const interests = Array.isArray(parsed.interests) ? parsed.interests.map((item) => String(item).trim()).filter(Boolean).slice(0, 8) : [];
    return {
      plans: String(parsed.plans || ""),
      decisions: String(parsed.decisions || ""),
      wins: String(parsed.wins || ""),
      misses: String(parsed.misses || ""),
      topics,
      interests,
      learned: String(parsed.learned || transcript),
      acknowledgement: String(parsed.acknowledgement || "Saved for today."),
    };
  } catch {
    return extractByHand(transcript, []);
  }
}

export function rebuildFocus(db: DB, now = new Date()): FocusItem[] {
  const day = istDate(now);
  const wanted: Array<{ kind: string; label: string; href: string; ref: string; done: boolean }> = [];
  for (const slot of all(db, "SELECT * FROM post_slots WHERE day = ? ORDER BY slot", [day])) {
    const id = str(slot.slot);
    const meta = SLOTS.find((item) => item.id === id);
    const status = str(slot.status);
    if (!str(slot.draft) && !str(slot.final_text) && status === "empty") continue;
    wanted.push({
      kind: "post",
      label: `Post the ${meta?.label || id} draft`,
      href: `/content?tab=journal#slot-${id.replace(":", "")}`,
      ref: `post:${id}`,
      done: status === "opened" || status === "published",
    });
  }
  for (const convo of all(
    db,
    "SELECT id, author_handle, status, intent_opened_at FROM conversations WHERE status = 'new' ORDER BY score DESC LIMIT 3",
  )) {
    wanted.push({
      kind: "reply",
      label: `Reply to @${str(convo.author_handle)}`,
      href: `/discover/${str(convo.id)}`,
      ref: `reply:${str(convo.id)}`,
      done: Boolean(str(convo.intent_opened_at)),
    });
  }
  for (const item of all(
    db,
    "SELECT id, author_handle, status FROM inbox WHERE status = 'open' ORDER BY created_at DESC LIMIT 3",
  )) {
    wanted.push({
      kind: "inbox",
      label: `Answer @${str(item.author_handle)}`,
      href: `/replies/${str(item.id)}`,
      ref: `inbox:${str(item.id)}`,
      done: false,
    });
  }
  for (const person of all(
    db,
    `SELECT id, name, handle, warm, next_follow_up FROM people
     WHERE next_follow_up IS NOT NULL AND next_follow_up <= ?
     ORDER BY next_follow_up ASC LIMIT 4`,
    [day],
  )) {
    const warm = Number(person.warm || 0) === 1;
    wanted.push({
      kind: "follow",
      label: warm ? `Follow up with ${str(person.name)}. They've been warm.` : `Follow up with ${str(person.name)}`,
      href: "/people",
      ref: `person:${str(person.id)}`,
      done: followedUpToday(db, Number(person.id), day),
    });
  }
  const refs = new Set(wanted.map((item) => item.ref));
  for (const old of all(db, "SELECT ref_key FROM focus_items WHERE day = ?", [day])) {
    if (!refs.has(str(old.ref_key))) run(db, "DELETE FROM focus_items WHERE day = ? AND ref_key = ?", [day, str(old.ref_key)]);
  }
  for (const item of wanted) {
    run(
      db,
      `INSERT INTO focus_items (day, kind, label, href, ref_key, done) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(day, ref_key) DO UPDATE SET label = excluded.label, href = excluded.href, done = excluded.done`,
      [day, item.kind, item.label, item.href, item.ref, item.done ? 1 : 0],
    );
  }
  return all(db, "SELECT * FROM focus_items WHERE day = ? ORDER BY done ASC, id ASC", [day]).map((row) => ({
    id: Number(row.id),
    kind: str(row.kind),
    label: str(row.label),
    href: str(row.href),
    done: Number(row.done || 0) === 1,
  }));
}

function followedUpToday(db: DB, personId: number, day: string): boolean {
  const row = get(
    db,
    "SELECT id FROM interactions WHERE person_id = ? AND kind IN ('dm', 'inbound', 'note') AND substr(created_at, 1, 10) = ?",
    [personId, day],
  );
  return Boolean(row);
}

export type Journey = {
  daysOpened: number;
  journeyDay: number;
  followers: string;
  impressions: string;
  repliesReceived: string;
  relationships: string;
};

export function journeyLines(db: DB, now = new Date()): string[] {
  const today = istDate(now);
  const weekAgo = shiftDay(today, -7);
  const twoWeeks = shiftDay(today, -14);
  const lines: string[] = [];
  const followers = realChange(snapshot(db, today, "followers"), snapshot(db, weekAgo, "followers"), "followers");
  const impressions = realChange(sumImpressions(db, weekAgo, today), sumImpressions(db, twoWeeks, weekAgo), "impressions");
  const replies = realChange(countInbox(db, weekAgo, today), countInbox(db, twoWeeks, weekAgo), "replies and mentions saved");
  if (followers) lines.push(followers);
  if (impressions) lines.push(impressions);
  if (replies) lines.push(replies);
  const warmNow = Number(get(db, "SELECT COUNT(*) AS n FROM people WHERE warm = 1")?.n || 0);
  const warmWeek = Number(
    get(db, "SELECT COUNT(*) AS n FROM people WHERE warm = 1 AND substr(updated_at, 1, 10) >= ?", [weekAgo])?.n || 0,
  );
  if (warmNow) lines.push(`${warmNow} warm, ${warmWeek} touched this week.`);
  return lines;
}

export function journey(db: DB, now = new Date()): Journey {
  const today = istDate(now);
  const visit = recordVisit(db, now);
  const weekAgo = shiftDay(today, -7);
  const twoWeeks = shiftDay(today, -14);
  const followersNow = snapshot(db, today, "followers");
  const followersThen = snapshot(db, weekAgo, "followers");
  const impressionsNow = sumImpressions(db, weekAgo, today);
  const impressionsPrev = sumImpressions(db, twoWeeks, weekAgo);
  const repliesNow = countInbox(db, weekAgo, today);
  const repliesPrev = countInbox(db, twoWeeks, weekAgo);
  const warmNow = Number(get(db, "SELECT COUNT(*) AS n FROM people WHERE warm = 1")?.n || 0);
  const warmWeek = Number(
    get(db, "SELECT COUNT(*) AS n FROM people WHERE warm = 1 AND substr(updated_at, 1, 10) >= ?", [weekAgo])?.n || 0,
  );
  return {
    daysOpened: visit.daysOpened,
    journeyDay: visit.journeyDay,
    followers: deltaLabel(followersNow, followersThen, "followers"),
    impressions: deltaLabel(impressionsNow, impressionsPrev, "impressions"),
    repliesReceived: deltaLabel(repliesNow, repliesPrev, "replies and mentions saved"),
    relationships: warmNow
      ? `${warmNow} warm ${warmNow === 1 ? "relationship" : "relationships"}, ${warmWeek} touched this week.`
      : "No warm relationships yet. Someone becomes warm when they reply more than once, DM, or ask about the build.",
  };
}

function snapshot(db: DB, day: string, column: "followers" | "impressions" | "replies_received"): number | null {
  const row = get(
    db,
    `SELECT ${column} AS n FROM stat_snapshots WHERE day <= ? AND ${column} IS NOT NULL ORDER BY day DESC LIMIT 1`,
    [day],
  );
  if (!row || row.n == null) return null;
  return Number(row.n);
}

function sumImpressions(db: DB, start: string, end: string): number | null {
  const row = get(
    db,
    "SELECT SUM(impressions) AS n FROM post_slots WHERE impressions IS NOT NULL AND day > ? AND day <= ?",
    [start, end],
  );
  if (!row || row.n == null) return null;
  return Number(row.n);
}

function countInbox(db: DB, start: string, end: string): number {
  return Number(
    get(db, "SELECT COUNT(*) AS n FROM inbox WHERE substr(created_at, 1, 10) > ? AND substr(created_at, 1, 10) <= ?", [
      start,
      end,
    ])?.n || 0,
  );
}

function realChange(current: number | null, previous: number | null, noun: string): string | null {
  if (current == null && previous == null) return null;
  if ((current ?? 0) === 0 && (previous ?? 0) === 0) return null;
  if (current == null || previous == null) return `${current ?? previous} ${noun} on the latest reading.`;
  const diff = current - previous;
  const sign = diff > 0 ? "+" : "";
  return `${sign}${diff} ${noun} versus the week before (${previous} → ${current}).`;
}

function deltaLabel(current: number | null, previous: number | null, noun: string): string {
  if (current == null && previous == null) return `No ${noun} recorded yet.`;
  if ((current ?? 0) === 0 && (previous ?? 0) === 0) return `No ${noun} yet.`;
  if (current == null || previous == null) return `${current ?? previous} ${noun} on the latest reading. Need another week before a change shows.`;
  const diff = current - previous;
  const sign = diff > 0 ? "+" : "";
  return `${sign}${diff} ${noun} versus the week before (${previous} → ${current}).`;
}

export function yesterdayReport(db: DB, now = new Date()): { planned: string[]; done: string[] } {
  const day = shiftDay(istDate(now), -1);
  const log = getLog(db, day);
  const planned = [log?.plans, log?.decisions].map((item) => item?.trim() || "").filter(Boolean);
  return { planned, done: doneYesterday(db, day) };
}

export function attention(db: DB, now = new Date()): Array<{ label: string; href: string }> {
  const today = istDate(now);
  const items: Array<{ label: string; href: string }> = [];
  const usage = get(db, "SELECT cents FROM x_usage WHERE month = ?", [istDate(now).slice(0, 7)]);
  const cap = Number(getSetting(db, "x_spend_cap_cents") || 500);
  if (Number(usage?.cents || 0) >= cap) items.push({ label: "X spend cap is used up for this month.", href: "/settings" });
  for (const person of all(
    db,
    "SELECT id, name, next_follow_up FROM people WHERE next_follow_up IS NOT NULL AND next_follow_up < ? ORDER BY next_follow_up LIMIT 4",
    [today],
  )) {
    items.push({ label: `Follow-up overdue: ${str(person.name)}`, href: `/people/${str(person.id)}` });
  }
  const openInbox = Number(get(db, "SELECT COUNT(*) AS n FROM inbox WHERE status = 'open'")?.n || 0);
  if (openInbox) items.push({ label: `${openInbox} repl${openInbox === 1 ? "y" : "ies"} on your posts still open.`, href: "/replies" });
  const stale = Number(
    get(db, "SELECT COUNT(*) AS n FROM conversations WHERE status = 'new' AND substr(discovered_at, 1, 10) < ?", [today])?.n || 0,
  );
  if (stale) items.push({ label: `${stale} discover conversation${stale === 1 ? "" : "s"} from before today.`, href: "/discover" });
  const yesterday = getLog(db, shiftDay(today, -1));
  if (yesterday?.misses) items.push({ label: `Yesterday's miss: ${yesterday.misses}`, href: "/" });
  return items;
}

function logFrom(row: Record<string, unknown>): DailyLog {
  return {
    day: str(row.day),
    transcript: str(row.transcript),
    greeting: str(row.greeting),
    plans: str(row.plans),
    decisions: str(row.decisions),
    wins: str(row.wins),
    misses: str(row.misses),
    topics: str(row.topics).split("\n").filter(Boolean),
    interests: str(row.interests).split("\n").filter(Boolean),
    learned: str(row.learned),
    acknowledgement: str(row.acknowledgement),
  };
}
