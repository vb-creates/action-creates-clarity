// Builds the prompts for every kind of draft and checks what comes back.
// The prompts describe the person and the moment; the hard limits are enforced in code.

import { generateList } from "@/lib/ai";
import { GOALS, type PersonEvent, type Profile, type VoiceSample } from "@/lib/types";

const REPLY_LIMIT = 240;
const POST_LIMIT = 280;
const MAX_SAMPLES = 12;
const MAX_HISTORY = 12;
// A link with a scheme or "www.", a bare domain with a path, or a bare domain on a common ending.
const URL_PATTERN =
  /https?:\/\/|www\.|\b[a-z0-9-]+\.[a-z]{2,}\/\S|\b[a-z0-9-]+\.(?:com|net|org|io|co|ai|app|dev|me|xyz|ly)\b/i;

type DmKind = "dm1" | "dm2" | "ask";
type DraftKind = "reply" | DmKind | "post";

const STARTERS: Record<DraftKind, string[]> = {
  reply: ["What stood out to me was ", "I tried this and found ", "One thing I would add: "],
  dm1: ["Your reply about ", "I kept thinking about what you said on ", "Quick question after our exchange: "],
  dm2: ["One more thought on ", "No rush on this, but ", "Saw this and thought of our chat: "],
  ask: ["Since we talked about ", "This might be useful for you: ", "No pressure at all, but "],
  post: ["Today I learned ", "Something I noticed this week: ", "I used to think "],
};

const HISTORY_LABELS: Partial<Record<PersonEvent["kind"], string>> = {
  i_replied: "You replied in public",
  they_replied: "They replied in public",
  dm_sent: "You sent a DM",
  they_dmed: "They answered in DMs",
  ask_sent: "You made your ask",
  note: "Your private note",
};

export function starters(kind: DraftKind): string[] {
  return STARTERS[kind];
}

export async function draftReplies(input: {
  profile: Profile;
  samples: VoiceSample[];
  post: { text: string; handle: string; name: string };
  history: PersonEvent[];
}): Promise<string[]> {
  const { profile, samples, post, history } = input;
  const options = await generateList({
    system: systemPrompt(profile, samples, replySituation(profile)),
    prompt: joinBlocks(
      `${displayName(post)} posted this on X:\n${quote(post.text)}`,
      historyBlock(history),
      "Draft the public reply.",
    ),
    count: 3,
  });
  return options.filter((option) => option.length <= REPLY_LIMIT && !hasUrl(option));
}

export async function draftDm(input: {
  profile: Profile;
  samples: VoiceSample[];
  person: { handle: string; name: string; note: string };
  history: PersonEvent[];
  kind: DmKind;
}): Promise<string[]> {
  const { profile, samples, person, history, kind } = input;
  const options = await generateList({
    system: systemPrompt(profile, samples, dmSituation(profile, kind)),
    prompt: joinBlocks(
      `The message is for ${displayName(person)}.`,
      person.note.trim() && `What you noted about them: ${person.note.trim()}`,
      historyBlock(history),
      "Draft the message.",
    ),
    count: 2,
  });
  const allowedLink = kind === "ask" ? profile.goalLink.trim() : "";
  return options.filter((option) => !hasUrl(withoutLink(option, allowedLink)));
}

export async function draftPosts(input: {
  profile: Profile;
  samples: VoiceSample[];
  journal: string;
}): Promise<string[]> {
  const { profile, samples, journal } = input;
  const options = await generateList({
    system: systemPrompt(profile, samples, postSituation(profile)),
    prompt: joinBlocks(`Today's journal entry:\n${quote(journal)}`, "Draft the post."),
    count: 3,
  });
  return options.filter((option) => option.length <= POST_LIMIT);
}

function hasUrl(text: string): boolean {
  return URL_PATTERN.test(text);
}

function withoutLink(text: string, link: string): string {
  return link ? text.split(link).join("") : text;
}

function joinBlocks(...blocks: Array<string | false>): string {
  return blocks.filter(Boolean).join("\n\n");
}

function quote(text: string): string {
  return `"""\n${text.trim()}\n"""`;
}

function displayName(person: { handle: string; name: string }): string {
  return person.name.trim() ? `${person.name.trim()} (@${person.handle})` : `@${person.handle}`;
}

function writerName(profile: Profile): string {
  return profile.name.trim() || (profile.handle ? `@${profile.handle}` : "the writer");
}

function newestSamples(samples: VoiceSample[]): VoiceSample[] {
  return [...samples]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id)
    .slice(0, MAX_SAMPLES);
}

function systemPrompt(profile: Profile, samples: VoiceSample[], situation: string): string {
  return joinBlocks(aboutWriter(profile), situation, voiceBlock(profile, samples));
}

function aboutWriter(profile: Profile): string {
  const name = writerName(profile);
  const goal = GOALS[profile.goalKind];
  return joinBlocks(
    `You are drafting for ${name}, who is growing on X through real conversations rather than reach. ` +
      `${name} reads every draft, edits it and sends it by hand, so a draft is only useful when it sounds like something they would type themselves.`,
    profile.offer.trim() && `What ${name} does: ${profile.offer.trim()}`,
    profile.topics.length > 0 &&
      `They post and reply about ${profile.topics.join(", ")}. Stay inside those subjects and do not wander into others.`,
    `What they hope these conversations lead to over time: ${goal.label.toLowerCase()} (the moment it works: "${goal.wonLabel}"). ` +
      "That is background for you. It is not something to mention unless the situation below says so.",
  );
}

function voiceBlock(profile: Profile, samples: VoiceSample[]): string {
  const name = writerName(profile);
  const newest = newestSamples(samples);
  const examples =
    newest.length > 0
      ? `Here is how ${name} actually writes. Match the length, rhythm, punctuation, capitalisation and word choice of these. Borrow the manner, not the content.\n\n` +
        newest.map((sample) => quote(sample.text)).join("\n\n")
      : `There are no samples of ${name}'s writing yet, so write plainly: short sentences and everyday words.`;
  return joinBlocks(
    examples,
    profile.voiceNotes.trim() &&
      `${name}'s own notes on how they want to sound, which come first: ${profile.voiceNotes.trim()}`,
    "It should read like one person talking to another, never like marketing. No hashtags. No emoji unless the samples above use them. " +
      'Generic praise ("Great post!", "Love this") is what everyone else sends and gets ignored, so leave it out and say one specific thing about what the other person actually wrote. ' +
      "Give each option as plain text ready to send, with no numbering, labels or surrounding quotation marks, and make the options differ in angle, not only in wording.",
  );
}

function replySituation(profile: Profile): string {
  const name = writerName(profile);
  return (
    `Right now ${name} is replying in public to someone else's post. The reader is the author of that post, who gets many replies and answers the ones that show the post was really read. ` +
    "A good reply adds something: a concrete experience, a sharper version of one point, a real question, or a polite disagreement. " +
    `It does not pitch, does not mention what ${name} offers and contains no link. Each reply must fit in ${REPLY_LIMIT} characters, and shorter is usually better.`
  );
}

function dmSituation(profile: Profile, kind: DmKind): string {
  const name = writerName(profile);
  if (kind === "dm1") {
    return (
      `${name} and this person have already talked in public replies, and that exchange is in the message below. This is the first private message. ` +
      "Its only job is to carry that conversation on: pick up one thread from the exchange and add to it or ask about it, so answering feels natural. " +
      `No pitch, no offer, no link and no mention of what ${name} sells. Two or three short sentences.`
    );
  }
  if (kind === "dm2") {
    return (
      `${name} sent this person a first DM a few days ago and has not heard back. This is a short, low-pressure follow-up. ` +
      "It adds one small thing worth reading, such as a thought or a question tied to what they talked about, and is easy to leave unanswered without awkwardness. " +
      'No guilt, no "just bumping this", no pitch and no link. One or two sentences.'
    );
  }
  return (
    `${name} and this person have been talking in DMs and the conversation has reached ${name}'s subject. Now ${name} makes the ask, once and honestly: ${GOALS[profile.goalKind].askLabel.toLowerCase()}. ` +
    "Say plainly what it is, tie it to something this person actually said, and make it easy to say no. No hype and no urgency. " +
    askLinkLine(profile)
  );
}

function askLinkLine(profile: Profile): string {
  const link = profile.goalLink.trim();
  return link
    ? `Include this link once, exactly as written, and no other link: ${link}`
    : "There is no link to share, so do not include or invent one.";
}

function postSituation(profile: Profile): string {
  const name = writerName(profile);
  return (
    `Right now ${name} is turning today's journal entry into a post of their own. The readers are people who care about the same subjects and scroll past anything that sounds like advice from nobody in particular. ` +
    "Stay with what actually happened in the entry: one concrete observation, lesson or question, in the first person. Do not add facts or numbers that are not in the entry. " +
    `No link and no call to action. Each post must fit in ${POST_LIMIT} characters.`
  );
}

function historyBlock(history: PersonEvent[]): string | false {
  const lines = history.flatMap((event) => {
    const label = HISTORY_LABELS[event.kind];
    return label && event.text.trim() ? [`${label}: ${event.text.trim()}`] : [];
  });
  return lines.length > 0 && `What has passed between you so far, oldest first:\n${lines.slice(-MAX_HISTORY).join("\n")}`;
}
