export const VOICE_PAGE_ID = "4108dd86-df1b-819a-997a-dd5df78a3c67";
export const STRATEGY_PAGE_ID = "4118dd86-df1b-81f3-b12e-eacde5edf563";
export const WRITING_PAGE_ID = "4108dd86-df1b-81a9-afaa-d3a0046f36c4";
export const CONTENT_MAP_PAGE_ID = "4168dd86-df1b-8184-bc4e-f71e6dec8412";
export const CALENDAR_DATABASE_ID = "e79feee0-55c8-48f8-8d1d-368e079bda9b";

export const VOICE_RULES = `Hard rules from VB, not hypotheses:
- Never use an "isn't X, it's Y" contrast flip, or "Not X. Y."
- No slogan closers. "Same conversation. Very different question." is the kind of line he rejected as AI-driven.
- Open plain and literal. "Sell before you build." and "Feedback from someone doesn't sound the same after you've actually built the thing." are the shape. Not slang, not a hook.
- Personal detail is optional. Use a documented detail from his own building work only when it makes the argument clearer or truer; a post may have none. Do not invent a story, a metric, a customer, or a feeling he did not record.
- One-line fragments are a feature, not a mistake. Use blank-line stanzas, with one idea per beat. Most of his posts are under 100 words. Of 117 real posts, 23 are 20 words or fewer, 59 are 21–50, 26 are 51–100, and only six non-article posts are longer than 100. Keep his informal grammar when he has used it ("sometime", "advice people", "every feedback"). Do not tidy it.
- Sometimes, not always, close with an open question like "Anyone else?"
- No offers, no funnels, no sprints, no done-for-you pitch. Do not sound junior or like basic startup advice.
- He is an experienced builder. Uncertainty is a trade-off he is testing, not a novice confession.`;

export const VOICE_SAMPLES = `Latest published wording he confirmed, 7:06 PM, 6 Nov 2026:
Sell before you build.

Great marketing advice.. I’ve known this for quite sometime.
Even advice people on it.

But not really following it myself.

And there's a cost to not doing what you know.. of course.

In the case of building a product: The more you build, the more invested you become in wanting the idea to work. To an extent so bad that you're not just testing market demand but also defending weeks/months of your own decisions.

Selling early gives us (you) the chance to adapt. Early.

Do it.

Published rewrite, 7:22 AM IST, 8 Nov 2026, after he rejected an "isn't X, it's Y" draft:
Feedback from someone doesn't sound the same after you've actually built the thing.

Someone says "I don't get it" and my first move is to explain it better.. rewrite the offer a bit, make small changes in the features, etc.

Very rarely do I pause and "listen" to what they're actually saying. Months of my own decisions sitting behind every feedback. Hard to hear it clean.

Still working on this one.

Anyone else?`;

export const STRATEGY_SEED = `Firm constraints from Strategy Brain (7 Nov 2026):
Build cool things in public. No sprints, no hand-delivered offers, no done-for-you services.
ACC is a context-aware partner. VB's positioning: it takes you from no idea to your first income online, by posting the right things and reaching the right people. Money comes from the user's own offer. Do not promise income.
VB dogfoods ACC. He is not a beginner, and the public story should not turn him into one.
Judge progress by repeat use, people actually benefiting, and audience or portfolio growth. Not service sales.
Do not pitch ACC on every post. Exact text stays VB-approved and is published by him.`;

export const WRITING_SEED = `From Dan Koe Writing Intelligence, the part that changes a draft:
Start from real material VB supplied: a check-in, a build detail, a conversation. Do not manufacture a story to fill a template.
A short post carries one useful point. Do not impersonate Dan Koe.
The full page, including the transcript library, can be synced later. This seed is only the constraint.`;

export type SeedPage = {
  notionId: string;
  title: string;
  url: string;
  kind: string;
  body: string;
};

export const SEED_PAGES: SeedPage[] = [
  {
    notionId: VOICE_PAGE_ID,
    title: "ACC — Founder X Writing Voice",
    url: "https://app.notion.com/p/4108dd86df1b819a997add5df78a3c67",
    kind: "voice",
    body: `${VOICE_RULES}\n\n${VOICE_SAMPLES}`,
  },
  {
    notionId: STRATEGY_PAGE_ID,
    title: "Strategy Brain",
    url: "https://app.notion.com/p/4118dd86df1b81f3b12eeacde5edf563",
    kind: "strategy",
    body: STRATEGY_SEED,
  },
];

export const DEFAULT_ALLOWLIST = [
  VOICE_PAGE_ID,
  STRATEGY_PAGE_ID,
  WRITING_PAGE_ID,
  CALENDAR_DATABASE_ID,
].join("\n");

export const SLOTS = [
  { id: "07:30", notion: "S1", label: "7:30–8:30 IST" },
  { id: "10:30", notion: "S2", label: "10:30 IST" },
  { id: "13:00", notion: "S3", label: "13:00 IST" },
  { id: "17:00", notion: "S4", label: "17:00 IST" },
  { id: "19:00", notion: "S5", label: "19:00 IST" },
] as const;

export type SlotId = (typeof SLOTS)[number]["id"];

export const SLOT_PURPOSE: Record<string, string> = {
  "07:30": "Build log",
  "10:30": "Starts conversations",
  "13:00": "Sparks debate",
  "17:00": "Tried and tested",
  "19:00": "Build log",
};

export const ACC_METHOD = `ACC method:
Find a conversation that is already happening. Reply with one useful observation from work you actually did. Remember the person.
A post starts from something you did, decided, or learned. One point. No offer and no funnel.
Do not invent a result, a follower count, or a customer.
Pace is a preference, not a quota. A direction, not a diagnosis.
ACC never posts, replies, or sends a DM. The person clicks Post.`;
