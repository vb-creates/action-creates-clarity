// Reads and cleans the setup forms. Shared by the onboarding and settings actions.

import { BUDGETS, DEFAULT_PROFILE, GOALS, type GoalKind, type Minutes, type Profile } from "@/lib/types";

const MAX_TOPICS = 5;

function field(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === "string" ? value.trim() : "";
}

/** "@sam", "x.com/sam" and "https://twitter.com/sam?s=20" all become "sam". */
export function cleanHandleInput(input: string): string {
  return input
    .trim()
    .replace(/^(https?:\/\/)?((www|mobile)\.)?(x|twitter)\.com\//i, "")
    .replace(/^@+/, "")
    .replace(/[/?#\s].*$/, "");
}

/** Comma separated topics: trimmed, no empties, no repeats, five at most. */
export function cleanTopics(input: string): string[] {
  const topics: string[] = [];
  const seen = new Set<string>();
  for (const raw of input.split(/[,\n]/)) {
    const topic = raw.trim();
    const key = topic.toLowerCase();
    if (!topic || seen.has(key)) continue;
    seen.add(key);
    topics.push(topic);
  }
  return topics.slice(0, MAX_TOPICS);
}

/** Adds https:// when the link has no scheme. Empty stays empty. */
export function cleanLink(input: string): string {
  const link = input.trim();
  if (!link) return "";
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(link) ? link : `https://${link}`;
}

/** Splits pasted posts on blank lines. */
export function splitPosts(input: string): string[] {
  return input
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((post) => post.trim())
    .filter(Boolean);
}

export function readIdentity(formData: FormData): Pick<Profile, "name" | "handle"> {
  return { name: field(formData, "name"), handle: cleanHandleInput(field(formData, "handle")) };
}

export function readGoal(formData: FormData): Pick<Profile, "goalKind" | "goalLink" | "offer"> {
  const kind = field(formData, "goalKind");
  return {
    goalKind: Object.hasOwn(GOALS, kind) ? (kind as GoalKind) : DEFAULT_PROFILE.goalKind,
    goalLink: cleanLink(field(formData, "goalLink")),
    offer: field(formData, "offer"),
  };
}

export function readTopics(formData: FormData): Pick<Profile, "topics"> {
  return { topics: cleanTopics(field(formData, "topics")) };
}

export function readMinutes(formData: FormData): Pick<Profile, "minutes"> {
  const minutes = field(formData, "minutes");
  return {
    minutes: Object.hasOwn(BUDGETS, minutes) ? (Number(minutes) as Minutes) : DEFAULT_PROFILE.minutes,
  };
}

export function readVoiceNotes(formData: FormData): Pick<Profile, "voiceNotes"> {
  return { voiceNotes: field(formData, "voiceNotes") };
}

/** The pasted posts from the `posts` textarea, one entry per block. */
export function readPosts(formData: FormData): string[] {
  return splitPosts(field(formData, "posts"));
}

export function readText(formData: FormData, key: string): string {
  return field(formData, key);
}
