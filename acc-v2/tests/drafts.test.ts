import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { aiStatus, generateList, setAiForTests } from "@/lib/ai";
import { draftDm, draftPosts, draftReplies, starters } from "@/lib/drafts";
import { DEFAULT_PROFILE, type PersonEvent, type Profile, type VoiceSample } from "@/lib/types";

type Request = { system: string; prompt: string; count: number };

const KEY_NAMES = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"] as const;
const savedKeys = KEY_NAMES.map((name) => process.env[name]);

const profile: Profile = {
  ...DEFAULT_PROFILE,
  name: "Asha",
  handle: "asha",
  goalKind: "newsletter",
  goalLink: "https://asha.example/letter",
  offer: "I write about pricing for solo consultants.",
  topics: ["pricing", "consulting"],
  voiceNotes: "Lowercase. Never use exclamation marks.",
};

const post = { text: "Raised my rates 30% and lost nobody.", handle: "sam", name: "Sam" };
const person = { handle: "sam", name: "Sam", note: "Runs a design studio." };

function sample(id: number): VoiceSample {
  const createdAt = `2026-11-${String(id).padStart(2, "0")}T10:00:00.000Z`;
  return { id, text: `voice sample number ${id}.`, source: "onboarding", createdAt };
}

function event(id: number, kind: PersonEvent["kind"], text: string): PersonEvent {
  return { id, personId: 1, kind, text, draftText: "", url: "", at: `2026-11-2${id}T09:00:00.000Z` };
}

const history = [
  event(1, "added", ""),
  event(2, "i_replied", "what changed in how you pitched it?"),
  event(3, "they_replied", "Mostly that I stopped apologising for the number."),
];

/** Makes the AI answer with fixed options and records what it was asked. */
function fakeAi(options: string[]): Request[] {
  const requests: Request[] = [];
  setAiForTests(async (request) => {
    requests.push(request);
    return options;
  });
  return requests;
}

beforeEach(() => {
  for (const name of KEY_NAMES) delete process.env[name];
});

afterEach(() => {
  setAiForTests(null);
  KEY_NAMES.forEach((name, index) => {
    if (savedKeys[index] !== undefined) process.env[name] = savedKeys[index];
  });
});

test("every draft is [] and AI reports off when there is no key", async () => {
  assert.equal(aiStatus().on, false);
  assert.equal(aiStatus().model, process.env.ACC_AI_MODEL || "claude-opus-5-5");
  assert.deepEqual(await draftReplies({ profile, samples: [], post, history }), []);
  assert.deepEqual(await draftDm({ profile, samples: [], person, history, kind: "dm1" }), []);
  assert.deepEqual(await draftPosts({ profile, samples: [], journal: "Shipped the pricing page." }), []);
});

test("a fake turns AI on, and generateList trims, drops empties and caps to count", async () => {
  fakeAi(["  one  ", "", "   ", "two", "three", "four"]);
  assert.equal(aiStatus().on, true);
  assert.deepEqual(await generateList({ system: "s", prompt: "p", count: 3 }), ["one", "two", "three"]);
});

test("generateList returns [] when the AI call throws", async (t) => {
  const logged = t.mock.method(console, "error", () => {});
  setAiForTests(async () => {
    throw new Error("boom");
  });
  assert.deepEqual(await generateList({ system: "s", prompt: "p", count: 3 }), []);
  assert.equal(logged.mock.callCount(), 1);
});

test("draftReplies asks for 3 and drops replies that are too long or contain a link", async () => {
  const fits = "a".repeat(240);
  const requests = fakeAi([fits, "b".repeat(241), "more on this at asha.example/letter"]);
  assert.deepEqual(await draftReplies({ profile, samples: [sample(1)], post, history }), [fits]);
  assert.equal(requests[0].count, 3);
  assert.match(requests[0].prompt, /Raised my rates 30% and lost nobody\./);
  assert.match(requests[0].prompt, /@sam/);
});

test("the system prompt describes the user, their goal, notes and newest 12 samples", async () => {
  const requests = fakeAi(["ok"]);
  const samples = Array.from({ length: 14 }, (_, index) => sample(index + 1));
  await draftReplies({ profile, samples, post, history });
  const { system } = requests[0];
  assert.match(system, /Asha/);
  assert.match(system, /I write about pricing for solo consultants\./);
  assert.match(system, /pricing, consulting/);
  assert.match(system, /newsletter subscribers/);
  assert.match(system, /Never use exclamation marks\./);
  assert.match(system, /voice sample number 14\./);
  assert.match(system, /voice sample number 3\./);
  assert.doesNotMatch(system, /voice sample number 2\./);
  assert.doesNotMatch(system, /asha\.example/);
});

test("draftDm asks for 2 and shows the public exchange for a first DM", async () => {
  const requests = fakeAi(["how did clients react to the new number?", "curious what you said instead"]);
  const drafts = await draftDm({ profile, samples: [], person, history, kind: "dm1" });
  assert.equal(drafts.length, 2);
  assert.equal(requests[0].count, 2);
  assert.match(requests[0].prompt, /I stopped apologising for the number/);
  assert.match(requests[0].prompt, /Runs a design studio\./);
  assert.doesNotMatch(requests[0].system, /asha\.example/);
});

test("draftDm drops any first or follow-up DM that contains a link", async () => {
  const clean = "one more thought on the rates thing";
  for (const kind of ["dm1", "dm2"] as const) {
    fakeAi([clean, "here you go https://asha.example/letter", "see www.example.org"]);
    assert.deepEqual(await draftDm({ profile, samples: [], person, history, kind }), [clean]);
  }
});

test("the ask may carry the goal link but no other link", async () => {
  const withGoalLink = "i write a weekly letter on this, if useful: https://asha.example/letter";
  const requests = fakeAi([withGoalLink, "try https://other.example.com instead"]);
  assert.deepEqual(await draftDm({ profile, samples: [], person, history, kind: "ask" }), [withGoalLink]);
  assert.match(requests[0].system, /https:\/\/asha\.example\/letter/);
});

test("draftPosts asks for 3 and drops posts over 280 characters", async () => {
  const fits = "c".repeat(280);
  const requests = fakeAi([fits, "d".repeat(281), "short one"]);
  const drafts = await draftPosts({ profile, samples: [], journal: "Shipped the pricing page." });
  assert.deepEqual(drafts, [fits, "short one"]);
  assert.equal(requests[0].count, 3);
  assert.match(requests[0].prompt, /Shipped the pricing page\./);
});

test("starters gives three openers for every kind", () => {
  for (const kind of ["reply", "dm1", "dm2", "ask", "post"] as const) {
    const openers = starters(kind);
    assert.equal(openers.length, 3);
    for (const opener of openers) assert.ok(opener.endsWith(" "), opener);
  }
});
