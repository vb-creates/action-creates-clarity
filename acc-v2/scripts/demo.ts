// Loads a demo built from real data already in this repo: VB's X relationship history
// (data/import/reply_guy_people.json) and saved X searches (tests/fixtures/network5).
// Every person and post is real; nothing is invented.
// Run from acc-v2: npm run demo   (replaces everything in the database)

import fs from "node:fs";
import path from "node:path";
import { getDb } from "../lib/db";
import { scan } from "../lib/discover";
import { fetchPost } from "../lib/xpost";
import { setXSearchForTests, type FoundPost } from "../lib/xsearch";
import * as store from "../lib/store";
import type { EventKind } from "../lib/types";

const REPO = path.join(process.cwd(), "..");
const PEOPLE_FILE = path.join(REPO, "data", "import", "reply_guy_people.json");
const SEARCH_DIR = path.join(REPO, "tests", "fixtures", "network5", "2026-11-22");
const PEOPLE_LIMIT = 24;

interface Exchange {
  date: string;
  side: "vb" | "them";
  type: string;
  link: string;
  note: string;
}

interface RawPerson {
  handle: string;
  display_name: string;
  x_user_id: string;
  notes: string;
  exchanges: Exchange[];
}

interface SearchFile {
  data?: { id: string; text: string; author_id: string; created_at: string; public_metrics: Record<string, number> }[];
  includes?: { users?: { id: string; name: string; username: string; profile_image_url?: string; public_metrics?: { followers_count?: number } }[] };
}

/** Which saved search answers which profile topic. */
const TOPIC_FILES: Record<string, string[]> = {
  "newsletter growth": ["newsletter-growth", "my-newsletter"],
  beehiiv: ["beehiiv", "convertkit"],
  "lead magnet": ["lead-magnet"],
  "email list": ["email-list", "grow-list"],
  "welcome email": ["welcome-email"],
};

const EVENT_FOR: Record<string, EventKind> = {
  reply_by_vb: "i_replied",
  dm_by_vb: "dm_sent",
  they_replied_to_vb: "they_replied",
  they_replied: "they_replied",
  they_commented_on_vb: "they_replied",
};

const HOUR = 3_600_000;

/** Some dates are ranges like "2026-11-08/2026-11-10"; use the end of the range. */
function parseTime(date: string): number {
  return new Date(date.split("/").at(-1) ?? date).getTime();
}

/**
 * The saved data is a few weeks old. Replay it as if it ended `gapHours` ago,
 * keeping the real order and spacing, so the demo reads like a live account.
 */
function shiftTo(latest: number, gapHours: number): (time: number) => string {
  const offset = Date.now() - gapHours * HOUR - latest;
  return (time) => new Date(time + offset).toISOString();
}

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, "utf8")) as T;
}

/** Runs `work` over `items`, `limit` at a time. */
async function pool<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      results[index] = await work(items[index]);
    }
  }
  await Promise.all(Array.from({ length: limit }, worker));
  return results;
}

function toFoundPosts(file: SearchFile): FoundPost[] {
  const users = new Map((file.includes?.users ?? []).map((user) => [user.id, user]));
  return (file.data ?? []).flatMap((post) => {
    const user = users.get(post.author_id);
    if (!user) return [];
    return [
      {
        tweetId: post.id,
        url: `https://x.com/${user.username}/status/${post.id}`,
        text: post.text,
        handle: user.username,
        name: user.name,
        xUserId: user.id,
        avatarUrl: user.profile_image_url ?? "",
        followers: user.public_metrics?.followers_count ?? 0,
        likes: post.public_metrics.like_count ?? 0,
        replies: post.public_metrics.reply_count ?? 0,
        reposts: post.public_metrics.retweet_count ?? 0,
        postedAt: post.created_at,
      },
    ];
  });
}

function setUpProfile() {
  store.saveProfile({
    name: "Vaibhav",
    handle: "VaibhavCreates",
    goalKind: "newsletter",
    goalLink: "",
    offer: "I write about building systems and growing a newsletter in public.",
    topics: Object.keys(TOPIC_FILES),
    minutes: 30,
    voiceNotes: "Plain openers. Concrete building detail. No 'isn't X, it's Y' flips.",
    onboarded: true,
  });
}

async function loadPerson(raw: RawPerson, vbTexts: Map<string, string>, shift: (time: number) => string) {
  const theirLinks = raw.exchanges.filter((e) => e.side === "them" && e.link).map((e) => e.link);
  const theirPost = theirLinks.length ? await fetchPost(theirLinks[theirLinks.length - 1]) : null;
  const person = store.upsertPerson({
    handle: raw.handle,
    name: theirPost?.name || raw.display_name,
    xUserId: theirPost?.xUserId || raw.x_user_id,
    avatarUrl: theirPost?.avatarUrl ?? "",
    note: raw.notes,
  });

  for (const exchange of raw.exchanges) {
    const kind = EVENT_FOR[exchange.type];
    if (!kind) continue;
    const text = exchange.side === "vb" ? (vbTexts.get(exchange.link) ?? exchange.note) : exchange.note;
    store.addEvent(person.id, kind, { text, url: exchange.link ?? "", at: shift(parseTime(exchange.date)) });
  }

  backdateAdded(person.id, shift(parseTime(raw.exchanges[0].date)));

  const lastWasThem = raw.exchanges.at(-1)?.side === "them";
  if (theirPost && lastWasThem) {
    store.addTarget(person.id, { url: theirPost.url, tweetId: theirPost.tweetId, text: theirPost.text });
  }
  return person.handle;
}

/** The person was added when the first exchange happened, not when the demo loaded. */
function backdateAdded(personId: number, at: string) {
  const db = getDb();
  db.prepare("UPDATE events SET at = ? WHERE person_id = ? AND kind = 'added'").run(at, personId);
  db.prepare("UPDATE people SET created_at = ? WHERE id = ?").run(at, personId);
}

async function main() {
  store.resetAll();
  setUpProfile();

  const people = readJson<{ people: RawPerson[] }>(PEOPLE_FILE)
    .people.filter((person) => person.exchanges?.length)
    .sort((a, b) => b.exchanges.length - a.exchanges.length)
    .slice(0, PEOPLE_LIMIT);

  const vbLinks = people.flatMap((person) => person.exchanges.filter((e) => e.side === "vb" && e.link).map((e) => e.link));
  console.log(`Reading ${vbLinks.length} of VB's replies from X...`);
  const fetched = await pool(vbLinks, 4, (link) => fetchPost(link));
  const vbTexts = new Map<string, string>();
  fetched.forEach((post, index) => {
    if (post?.text) vbTexts.set(vbLinks[index], post.text);
  });
  for (const text of vbTexts.values()) store.addVoiceSample(text, "sent_reply");
  console.log(`Read ${vbTexts.size} replies.`);

  const latest = Math.max(...people.flatMap((person) => person.exchanges.map((e) => parseTime(e.date))));
  const shift = shiftTo(latest, 20);
  console.log(`Loading ${people.length} people...`);
  const loaded = await pool(people, 3, (person) => loadPerson(person, vbTexts, shift));
  console.log(`Loaded: ${loaded.join(", ")}`);

  const searches = Object.fromEntries(
    Object.values(TOPIC_FILES)
      .flat()
      .map((file) => [file, toFoundPosts(readJson<SearchFile>(path.join(SEARCH_DIR, `search-${file}.json`)))]),
  );
  const newestPost = Math.max(...Object.values(searches).flat().map((post) => Date.parse(post.postedAt)));
  const shiftPost = shiftTo(newestPost, 1);
  setXSearchForTests(async (query) => {
    const topic = Object.keys(TOPIC_FILES).find((name) => query.toLowerCase().includes(name));
    const files = topic ? TOPIC_FILES[topic] : [];
    return files.flatMap((file) => searches[file].map((post) => ({ ...post, postedAt: shiftPost(Date.parse(post.postedAt)) })));
  });
  const found = await scan();
  setXSearchForTests(null);
  console.log(`Discover: ${found.added} posts added, ${found.skipped} filtered out of ${found.seen}.`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
