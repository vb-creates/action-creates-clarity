import type { DB } from "./db";
import { createPerson, getPersonByHandle, getProfile } from "./db";
import { searchTerms } from "./checkin";
import { getDirection } from "./onboarding";
import { istDate } from "./ist";
import { addDays } from "./text";
import { all, get, getSetting, run, str } from "./sql";
import { assertCanCall, recordCall, xConnected } from "./xguard";
import type { Ai } from "./types";

export type RankInput = {
  handle: string;
  text: string;
  bio: string;
  interests: string[];
  keywords: string[];
  replyCount: number | null;
  likeCount: number | null;
  rejected: boolean;
  engagedInfluence: boolean;
  knownPerson: boolean;
};

export function scoreCandidate(input: RankInput): { score: number; reasons: string[] } {
  if (input.rejected) return { score: 0, reasons: [] };
  let score = 10;
  const reasons: string[] = [];
  const hay = `${input.text} ${input.bio}`.toLowerCase();
  for (const interest of input.interests) {
    if (interest && hay.includes(interest.toLowerCase())) {
      score += 30;
      reasons.push(`They wrote about ${interest}, which you said you're drawn to.`);
    }
  }
  for (const keyword of input.keywords) {
    if (keyword && hay.includes(keyword.toLowerCase())) {
      score += 18;
      reasons.push(`The post mentions ${keyword}.`);
    }
  }
  if (input.engagedInfluence) {
    score += 15;
    reasons.push("They showed up around someone whose work you respect.");
  }
  if (input.knownPerson) {
    score += 12;
    reasons.push("You've already crossed paths.");
  }
  const likes = input.likeCount ?? 0;
  const replies = input.replyCount ?? 0;
  if (input.replyCount != null && (replies < 8 || (likes >= 20 && replies <= likes / 4))) {
    score += 16;
    reasons.push("There is still room to reply.");
  }
  return { score, reasons: reasons.slice(0, 2) };
}

export type ProfileBrief = {
  handle: string;
  name: string;
  bio: string;
  avatarUrl: string;
  recentPosts: string[];
  linkNotes: string;
  about: string;
  fetchedAt: string;
};

const DAY = 24 * 60 * 60 * 1000;

export async function researchProfile(
  db: DB,
  handle: string,
  options: {
    now?: Date;
    token?: string;
    ai?: Ai;
    fetchImpl?: typeof fetch;
    force?: boolean;
  } = {},
): Promise<ProfileBrief> {
  const now = options.now ?? new Date();
  const cached = readCache(db, handle);
  if (cached && !options.force && now.getTime() - new Date(cached.fetchedAt).getTime() < DAY) return cached;
  const token = options.token || "";
  if (!token) {
    return cached || blank(handle, now);
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  chargeRead(db, now);
  const user = await xUser(fetchImpl, token, handle);
  let recent: string[] = [];
  if (user.id) {
    chargeRead(db, now);
    recent = await xRecent(fetchImpl, token, user.id);
  }
  const linkNotes = await linkSummary(user.bio, user.url, fetchImpl);
  const about = options.ai?.configured
    ? await aboutWithAi(options.ai, user, recent, linkNotes)
    : plainAbout(user.bio, recent);
  const brief: ProfileBrief = {
    handle,
    name: user.name || handle,
    bio: user.bio,
    avatarUrl: user.avatarUrl,
    recentPosts: recent,
    linkNotes,
    about,
    fetchedAt: now.toISOString(),
  };
  writeCache(db, brief);
  return brief;
}

export function readsToday(db: DB, now = new Date()): number {
  return Number(get(db, "SELECT reads FROM read_days WHERE day = ?", [istDate(now)])?.reads || 0);
}

export function rejectedHandles(db: DB): string[] {
  return all(db, "SELECT author_handle FROM conversations WHERE verdict = 'not_my_kind'").map((row) => str(row.author_handle));
}

export type DiscoverCard = {
  id: number;
  name: string;
  handle: string;
  avatarUrl: string;
  text: string;
  url: string;
  externalId: string;
  postedAt: string;
  replyCount: number | null;
  repostCount: number | null;
  likeCount: number | null;
  viewCount: number | null;
  about: string;
  why: string;
  suggested: string;
  sample: boolean;
  awaiting: boolean;
};

export function nextDiscover(db: DB): DiscoverCard | null {
  const row = get(
    db,
    `SELECT * FROM conversations
     WHERE status = 'new' AND verdict = ''
     ORDER BY score DESC, discovered_at DESC LIMIT 1`,
  );
  return row ? cardFrom(row) : null;
}

export function discoverProgress(db: DB, now = new Date()): { looked: number; replied: number } {
  const day = istDate(now);
  const looked = Number(
    get(
      db,
      `SELECT COUNT(*) AS n FROM conversations
       WHERE substr(discovered_at, 1, 10) <= ? AND (verdict != '' OR status = 'replied' OR intent_opened_at IS NOT NULL)`,
      [day],
    )?.n || 0,
  );
  const replied = Number(
    get(db, "SELECT COUNT(*) AS n FROM conversations WHERE status = 'replied' AND substr(replied_at, 1, 10) = ?", [day])?.n || 0,
  );
  return { looked, replied };
}

export function skipDiscover(db: DB, id: number, verdict: "" | "skip" | "not_my_kind"): void {
  run(db, "UPDATE conversations SET verdict = ? WHERE id = ?", [verdict === "skip" ? "skip" : verdict, id]);
}

export function saveDiscoverPerson(db: DB, id: number, now = new Date()) {
  const row = get(db, "SELECT author_name, author_handle FROM conversations WHERE id = ?", [id]);
  if (!row) throw new Error("That conversation is gone.");
  const handle = str(row.author_handle);
  const existing = getPersonByHandle(db, handle);
  const person = existing || createPerson(db, { name: str(row.author_name) || handle, handle }, now);
  const full = get(db, "SELECT about, external_id FROM conversations WHERE id = ?", [id]);
  run(db, "UPDATE people SET about = ?, latest_post_id = ?, next_follow_up = COALESCE(next_follow_up, ?), updated_at = ? WHERE id = ?", [
    str(full?.about),
    str(full?.external_id),
    istDate(now),
    now.toISOString(),
    person.id,
  ]);
  run(db, "UPDATE conversations SET verdict = 'saved' WHERE id = ?", [id]);
  return person;
}

export function absorbPeople(db: DB, now = new Date()): void {
  const today = istDate(now);
  const rows = all(
    db,
    `SELECT author_name, author_handle, about, external_id FROM conversations
     WHERE verdict = 'saved' OR status = 'replied' OR sample = 1`,
  );
  for (const row of rows) rememberPerson(db, str(row.author_handle), str(row.author_name), str(row.about), str(row.external_id), today, now);
  const inbox = all(db, "SELECT author_name, author_handle, about, external_id FROM inbox");
  for (const row of inbox) rememberPerson(db, str(row.author_handle), str(row.author_name), str(row.about), str(row.external_id), today, now);
}

function rememberPerson(db: DB, handle: string, name: string, about: string, postId: string, today: string, now: Date): void {
  if (!handle) return;
  const existing = getPersonByHandle(db, handle);
  const person = existing || createPerson(db, { name: name || handle, handle }, now);
  run(
    db,
    `UPDATE people SET
      about = CASE WHEN ? != '' THEN ? ELSE about END,
      latest_post_id = CASE WHEN ? != '' THEN ? ELSE latest_post_id END,
      next_follow_up = COALESCE(next_follow_up, ?),
      updated_at = ?
     WHERE id = ?`,
    [about, about, postId, postId, today, now.toISOString(), person.id],
  );
}

export function snoozePerson(db: DB, id: number, now = new Date()): void {
  const next = addDays(istDate(now), 7);
  run(db, "UPDATE people SET next_follow_up = ?, updated_at = ? WHERE id = ?", [next, now.toISOString(), id]);
}

export function sortDue<T extends { nextFollowUp: string | null }>(people: T[], today: string): T[] {
  return [...people].sort((a, b) => {
    const aToday = a.nextFollowUp === today ? 0 : 1;
    const bToday = b.nextFollowUp === today ? 0 : 1;
    if (aToday !== bToday) return aToday - bToday;
    return (b.nextFollowUp || "").localeCompare(a.nextFollowUp || "");
  });
}

export function hasXAccess(env: { ACC_X_BEARER_TOKEN?: string } | NodeJS.ProcessEnv = process.env, db?: DB): boolean {
  return Boolean(env.ACC_X_BEARER_TOKEN?.trim() || (db && xConnected(db)));
}

export function seedSampleFeed(db: DB, now = new Date()): void {
  if (get(db, "SELECT id FROM conversations WHERE sample = 1")) return;
  const stamp = now.toISOString();
  const people = [
    {
      id: "1859057114184032701",
      name: "Leila Shah",
      handle: "leilashah",
      text: "Shipped the billing page, then spent the afternoon answering three people who were stuck on the same step. The post did nothing. The replies did.",
      about: "Leila builds a small invoicing tool in public and writes about the unglamorous parts of shipping. Her last posts are about support load and pricing pages.",
      why: "She is writing about build in public, which you said you're drawn to. There is still room to reply.",
      reply: "The part about the post doing nothing and the replies doing the work is the whole thing. Which of those three people was already describing the billing mess before you answered?",
      replies: 4,
      likes: 36,
      views: 2100,
    },
    {
      id: "1859057114184032702",
      name: "Omar Adel",
      handle: "omaradel",
      text: "I keep a build log because I forget why I cut a feature. Today's note: removed team seats. One user. That's the product.",
      about: "Omar is a solo founder keeping a public build log for a one-person app. Recent posts are short notes about what he cut.",
      why: "A build log is the neighbourhood you picked. He is specific about a decision, not a slogan.",
      reply: "Removing team seats and writing down why is the useful part. Did the one user ask for seats, or was that you guessing ahead?",
      replies: 2,
      likes: 18,
      views: 980,
    },
  ];
  for (const person of people) {
    run(
      db,
      `INSERT INTO conversations (
        source, external_id, author_name, author_handle, text, url, why, score, status, discovered_at,
        avatar_url, posted_at, about, suggested_reply, reply_count, like_count, view_count, sample
      ) VALUES ('manual', ?, ?, ?, ?, ?, ?, 80, 'new', ?, '', ?, ?, ?, ?, ?, ?, 1)`,
      [
        person.id,
        person.name,
        person.handle,
        person.text,
        `https://x.com/${person.handle}/status/${person.id}`,
        person.why,
        stamp,
        "2h",
        person.about,
        person.reply,
        person.replies,
        person.likes,
        person.views,
      ],
    );
  }
  absorbPeople(db, now);
  const leila = getPersonByHandle(db, "leilashah");
  if (leila && !get(db, "SELECT id FROM interactions WHERE person_id = ?", [leila.id])) {
    run(
      db,
      "INSERT INTO interactions (person_id, conversation_id, kind, body, created_at) VALUES (?, NULL, 'reply', ?, ?)",
      [leila.id, "The replies did the work. Which step were they stuck on?", stamp],
    );
  }
  if (!get(db, "SELECT id FROM inbox WHERE sample = 1")) {
    run(
      db,
      `INSERT INTO inbox (
        external_id, author_name, author_handle, text, url, in_reply_to, status, created_at,
        about, why, original_text, suggested_reply, relationship_note, sample
      ) VALUES (?, 'Leila Shah', 'leilashah', ?, ?, '', 'open', ?, ?, ?, ?, ?, '', 1)`,
      [
        "1859057114184032801",
        "This is the part I keep tripping on. I answer the support thread and then have nothing left for the post.",
        "https://x.com/leilashah/status/1859057114184032801",
        stamp,
        "Leila builds a small invoicing tool and has been writing about support load.",
        "She is already in the kind of work you said you want to be around.",
        "Shipped the billing page, then spent the afternoon in replies.",
        "That's the trade. The support thread is the material. The post can wait until you know which step they were stuck on.",
      ],
    );
  }
}

export function sampleBanner(db: DB): boolean {
  return Boolean(get(db, "SELECT id FROM conversations WHERE sample = 1") || get(db, "SELECT id FROM inbox WHERE sample = 1"));
}

async function xUser(fetchImpl: typeof fetch, token: string, handle: string): Promise<{ id: string; name: string; bio: string; avatarUrl: string; url: string }> {
  const response = await fetchImpl(`https://api.twitter.com/2/users/by/username/${handle}?user.fields=description,profile_image_url,url,entities`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(8000),
  });
  const payload = (await response.json().catch(() => null)) as {
    data?: { id?: string; name?: string; description?: string; profile_image_url?: string; url?: string };
  } | null;
  const data = payload?.data;
  return {
    id: data?.id || "",
    name: data?.name || handle,
    bio: data?.description || "",
    avatarUrl: data?.profile_image_url || "",
    url: data?.url || "",
  };
}

async function xRecent(fetchImpl: typeof fetch, token: string, userId: string): Promise<string[]> {
  const response = await fetchImpl(
    `https://api.twitter.com/2/users/${userId}/tweets?max_results=10&exclude=retweets&tweet.fields=text`,
    { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) },
  );
  const payload = (await response.json().catch(() => null)) as { data?: Array<{ text?: string }> } | null;
  return (payload?.data || []).map((tweet) => tweet.text || "").filter(Boolean).slice(0, 20);
}

export async function linkSummary(bio: string, profileUrl: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  const urls = [...bio.matchAll(/https?:\/\/[^\s)]+/g)].map((match) => match[0]);
  if (profileUrl.startsWith("http")) urls.push(profileUrl);
  const notes: string[] = [];
  for (const url of urls.slice(0, 2)) {
    if (!publicHttpUrl(url)) continue;
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(4000), redirect: "follow" });
      const html = await response.text();
      const text = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      if (text) notes.push(text.slice(0, 400));
    } catch {
      notes.push("");
    }
  }
  return notes.filter(Boolean).join("\n");
}

export function publicHttpUrl(input: string): boolean {
  try {
    const url = new URL(input);
    if (url.protocol !== "https:" && url.protocol !== "http:") return false;
    const host = url.hostname.toLowerCase();
    if (host === "localhost" || host.endsWith(".local") || host === "0.0.0.0") return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.)/.test(host)) return false;
    return true;
  } catch {
    return false;
  }
}

function plainAbout(bio: string, recent: string[]): string {
  const recentLine = recent[0] ? ` Recently: ${recent[0].slice(0, 160)}` : "";
  return `${bio}${recentLine}`.trim();
}

async function aboutWithAi(
  ai: Ai,
  user: { name: string; bio: string },
  recent: string[],
  linkNotes: string,
): Promise<string> {
  try {
    const content = await ai.complete([
      {
        role: "system",
        content: `TASK: about
Write 2 or 3 sentences on who this person is, using only the bio, recent posts, and link notes. Do not invent a job, metric, or motive.
Return JSON only: {"about":""}`,
      },
      { role: "user", content: JSON.stringify({ name: user.name, bio: user.bio, recent: recent.slice(0, 8), linkNotes: linkNotes.slice(0, 800) }) },
    ]);
    const start = content.indexOf("{");
    const parsed = JSON.parse(content.slice(start)) as { about?: string };
    return String(parsed.about || "").trim() || plainAbout(user.bio, recent);
  } catch {
    return plainAbout(user.bio, recent);
  }
}

function readCache(db: DB, handle: string): ProfileBrief | null {
  const row = get(db, "SELECT * FROM profile_cache WHERE handle = ?", [handle]);
  if (!row) return null;
  return {
    handle,
    name: str(row.name),
    bio: str(row.bio),
    avatarUrl: str(row.avatar_url),
    recentPosts: str(row.recent_posts).split("\n").filter(Boolean),
    linkNotes: str(row.link_notes),
    about: str(row.about),
    fetchedAt: str(row.fetched_at),
  };
}

function writeCache(db: DB, brief: ProfileBrief): void {
  run(
    db,
    `INSERT INTO profile_cache (handle, name, bio, avatar_url, recent_posts, link_notes, about, fetched_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(handle) DO UPDATE SET
       name = excluded.name, bio = excluded.bio, avatar_url = excluded.avatar_url,
       recent_posts = excluded.recent_posts, link_notes = excluded.link_notes,
       about = excluded.about, fetched_at = excluded.fetched_at`,
    [brief.handle, brief.name, brief.bio, brief.avatarUrl, brief.recentPosts.join("\n"), brief.linkNotes, brief.about, brief.fetchedAt],
  );
}

function blank(handle: string, now: Date): ProfileBrief {
  return { handle, name: handle, bio: "", avatarUrl: "", recentPosts: [], linkNotes: "", about: "", fetchedAt: now.toISOString() };
}

function chargeRead(db: DB, now: Date): void {
  assertCanCall(db, "read", now);
  recordCall(db, "read", now);
  bumpReads(db, now);
}

function bumpReads(db: DB, now: Date): void {
  const day = istDate(now);
  run(
    db,
    `INSERT INTO read_days (day, reads) VALUES (?, 1)
     ON CONFLICT(day) DO UPDATE SET reads = reads + 1`,
    [day],
  );
}

export function rankContext(db: DB): { interests: string[]; keywords: string[]; rejected: string[] } {
  const direction = getDirection(db);
  const profile = getProfile(db);
  return {
    interests: [...direction.interests, ...searchTerms(db)],
    keywords: profile.keywords,
    rejected: rejectedHandles(db),
  };
}

export function inboxOpen(db: DB): InboxCard | null {
  const row = get(db, "SELECT * FROM inbox WHERE status = 'open' ORDER BY created_at DESC LIMIT 1");
  return row ? inboxCard(row) : null;
}

export type InboxCard = {
  id: number;
  name: string;
  handle: string;
  text: string;
  url: string;
  externalId: string;
  about: string;
  why: string;
  original: string;
  suggested: string;
  relationship: string;
  sample: boolean;
};

function inboxCard(row: Record<string, unknown>): InboxCard {
  return {
    id: Number(row.id),
    name: str(row.author_name),
    handle: str(row.author_handle),
    text: str(row.text),
    url: str(row.url),
    externalId: str(row.external_id),
    about: str(row.about),
    why: str(row.why),
    original: str(row.original_text),
    suggested: str(row.suggested_reply),
    relationship: str(row.relationship_note),
    sample: Number(row.sample || 0) === 1,
  };
}

function cardFrom(row: Record<string, unknown>): DiscoverCard {
  return {
    id: Number(row.id),
    name: str(row.author_name),
    handle: str(row.author_handle),
    avatarUrl: str(row.avatar_url),
    text: str(row.text),
    url: str(row.url),
    externalId: str(row.external_id),
    postedAt: str(row.posted_at),
    replyCount: row.reply_count == null || row.reply_count === "" ? null : Number(row.reply_count),
    repostCount: row.repost_count == null || row.repost_count === "" ? null : Number(row.repost_count),
    likeCount: row.like_count == null || row.like_count === "" ? null : Number(row.like_count),
    viewCount: row.view_count == null || row.view_count === "" ? null : Number(row.view_count),
    about: str(row.about),
    why: str(row.why),
    suggested: str(row.suggested_reply),
    sample: Number(row.sample || 0) === 1,
    awaiting: Boolean(str(row.intent_opened_at)) && str(row.status) !== "replied",
  };
}

export function bearerOrUser(db: DB, env: { ACC_X_BEARER_TOKEN?: string } | NodeJS.ProcessEnv = process.env): string {
  return env.ACC_X_BEARER_TOKEN?.trim() || getSetting(db, "x_access_token");
}
