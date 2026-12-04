import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { setAiForTests } from "@/lib/ai";
import { openDatabase, type DB } from "@/lib/db";
import * as discover from "@/lib/discover";
import * as store from "@/lib/store";
import { DEFAULT_DISCOVERY, DEFAULT_PROFILE, type Profile } from "@/lib/types";
import { searchRecent, setXSearchForTests, xSearchStatus, type FoundPost } from "@/lib/xsearch";

const NOW = new Date("2026-11-30T12:00:00Z");
const realFetch = globalThis.fetch;
const realToken = process.env.X_BEARER_TOKEN;

const profile: Profile = { ...DEFAULT_PROFILE, handle: "me", topics: ["SaaS pricing", "onboarding"] };

function memory(): DB {
  return openDatabase(":memory:");
}

function hoursAgo(hours: number): string {
  return new Date(NOW.getTime() - hours * 3_600_000).toISOString();
}

function found(overrides: Partial<FoundPost> = {}): FoundPost {
  const tweetId = overrides.tweetId ?? "100";
  const handle = overrides.handle ?? "ada";
  return {
    tweetId,
    url: `https://x.com/${handle}/status/${tweetId}`,
    text: "How we changed our SaaS pricing page and doubled trials",
    handle,
    name: "Ada",
    xUserId: "42",
    avatarUrl: "",
    followers: 4200,
    likes: 40,
    replies: 12,
    reposts: 3,
    postedAt: hoursAgo(1),
    ...overrides,
  };
}

afterEach(() => {
  setXSearchForTests(null);
  setAiForTests(null);
  globalThis.fetch = realFetch;
  if (realToken === undefined) delete process.env.X_BEARER_TOKEN;
  else process.env.X_BEARER_TOKEN = realToken;
});

// ---- query ----

test("buildQuery quotes multi-word topics and excluded phrases, and adds the filters", () => {
  assert.equal(
    discover.buildQuery("SaaS pricing", { ...DEFAULT_DISCOVERY, exclude: ["giveaway"] }),
    '"SaaS pricing" lang:en -is:retweet -is:reply -giveaway',
  );
  assert.equal(
    discover.buildQuery(" onboarding ", { ...DEFAULT_DISCOVERY, exclude: ["follow back"], lang: "" }),
    'onboarding -is:retweet -is:reply -"follow back"',
  );
  assert.equal(discover.buildQuery('"cold email"', { ...DEFAULT_DISCOVERY, exclude: [] }), '"cold email" lang:en -is:retweet -is:reply');
});

// ---- scoring ----

test("scoreCandidate filters out authors outside the range, few likes, excluded words and the user", () => {
  const settings = DEFAULT_DISCOVERY;
  assert.equal(discover.scoreCandidate(found({ followers: 50 }), profile, settings, NOW), null);
  assert.equal(discover.scoreCandidate(found({ followers: 900_000 }), profile, settings, NOW), null);
  assert.equal(discover.scoreCandidate(found({ likes: 1 }), profile, settings, NOW), null);
  assert.equal(discover.scoreCandidate(found({ text: "Huge GIVEAWAY today" }), profile, settings, NOW), null);
  assert.equal(discover.scoreCandidate(found({ handle: "Me" }), { ...profile, handle: "@me" }, settings, NOW), null);
  assert.notEqual(discover.scoreCandidate(found(), profile, settings, NOW), null);
});

test("scoreCandidate ranks a fresh post above a stale one and a mid-size author above a huge one", () => {
  const score = (post: FoundPost) => discover.scoreCandidate(post, profile, DEFAULT_DISCOVERY, NOW)!.score;

  const fresh = score(found({ postedAt: hoursAgo(2) }));
  const dayOld = score(found({ postedAt: hoursAgo(30) }));
  const stale = score(found({ postedAt: hoursAgo(60) }));
  assert.ok(fresh > dayOld && dayOld > stale, `${fresh} > ${dayOld} > ${stale}`);

  const sweetSpot = score(found({ followers: 4200, likes: 80 }));
  const huge = score(found({ followers: 48_000, likes: 80 }));
  assert.ok(sweetSpot > huge, `${sweetSpot} > ${huge}`);

  const someReplies = score(found({ replies: 12 }));
  const buried = score(found({ replies: 400 }));
  assert.ok(someReplies > buried);

  for (const value of [fresh, dayOld, stale, sweetSpot, huge, buried]) assert.ok(value >= 0 && value <= 100);
});

test("scoreCandidate gives at most three short reasons, strongest first", () => {
  const best = discover.scoreCandidate(found({ postedAt: hoursAgo(2) }), profile, DEFAULT_DISCOVERY, NOW)!;
  assert.deepEqual(best.reasons, ["Posted 2 h ago", "4.2k followers", "12 replies so far"]);
  assert.ok(best.score >= 85, `score ${best.score}`);

  const older = discover.scoreCandidate(
    found({ postedAt: hoursAgo(60), followers: 30_000, replies: 0, text: "Nothing on topic" }),
    profile,
    DEFAULT_DISCOVERY,
    NOW,
  )!;
  assert.ok(older.reasons.length <= 3);
  assert.ok(!older.reasons.some((reason) => reason.startsWith("Posted")), "a post over 48 h old earns no freshness reason");
  assert.ok(!older.reasons.some((reason) => reason.startsWith("About")), "no topic reason without a match");
});

// ---- scan ----

test("scan searches each topic, skips known posts, people in ACC and the user, and stores the rest", async () => {
  const db = memory();
  store.saveProfile(profile, db);
  store.upsertPerson({ handle: "Known" }, db);
  const queries: string[] = [];

  setXSearchForTests(async (query, max) => {
    queries.push(query);
    assert.equal(max, 25);
    if (query.startsWith('"SaaS pricing"')) {
      return [
        found({ tweetId: "1", handle: "fresh", postedAt: hoursAgo(1) }),
        found({ tweetId: "2", handle: "older", postedAt: hoursAgo(20) }),
        found({ tweetId: "3", handle: "known" }),
        found({ tweetId: "4", handle: "ME" }),
      ];
    }
    return [found({ tweetId: "1", handle: "fresh" }), found({ tweetId: "5", handle: "tiny", followers: 10 })];
  });

  assert.equal(xSearchStatus().on, true);
  assert.deepEqual(await discover.scan(db), { added: 2, seen: 6, skipped: 4 });
  assert.equal(queries.length, 2);
  assert.ok(queries[1].startsWith("onboarding lang:en"));

  const stored = discover.listCandidates("new", db);
  assert.deepEqual(stored.map((c) => c.tweetId), ["1", "2"], "highest score first");
  assert.equal(stored[0].topic, "SaaS pricing");
  assert.equal(stored[0].status, "new");
  assert.ok(stored[0].reasons.length > 0);

  assert.deepEqual(await discover.scan(db), { added: 0, seen: 6, skipped: 6 }, "a second scan adds nothing new");
});

test("scan skips posts the user already saved as a target", async () => {
  const db = memory();
  store.saveProfile({ topics: ["onboarding"] }, db);
  const person = store.upsertPerson({ handle: "saved" }, db);
  store.addTarget(person.id, { url: "https://x.com/saved/status/9", tweetId: "9", text: "t" }, db);
  setXSearchForTests(async () => [found({ tweetId: "9", handle: "someone" })]);
  assert.deepEqual(await discover.scan(db), { added: 0, seen: 1, skipped: 1 });
});

test("scan does nothing without topics, and searchRecent fails quietly", async () => {
  const db = memory();
  setXSearchForTests(async () => {
    throw new Error("boom");
  });
  assert.deepEqual(await discover.scan(db), { added: 0, seen: 0, skipped: 0 });
  assert.deepEqual(await searchRecent("x", 10), []);
});

// ---- X API parsing (fetch stubbed, no network) ----

test("searchRecent sends the bearer token and reads posts with their authors", async () => {
  process.env.X_BEARER_TOKEN = "test-token";
  let asked = "";
  let auth = "";
  globalThis.fetch = async (input, init) => {
    asked = String(input);
    auth = new Headers(init?.headers).get("authorization") ?? "";
    return new Response(
      JSON.stringify({
        data: [
          {
            id: "77",
            text: "Pricing &amp; packaging",
            author_id: "9",
            created_at: "2026-11-30T10:00:00.000Z",
            public_metrics: { like_count: 5, reply_count: 2, retweet_count: 1 },
          },
          { id: "78", text: "No author in includes", author_id: "404" },
        ],
        includes: {
          users: [{ id: "9", name: "Grace", username: "grace", profile_image_url: "https://img/g.jpg", public_metrics: { followers_count: 1500 } }],
        },
      }),
      { status: 200 },
    );
  };

  const posts = await searchRecent("pricing", 25);
  assert.equal(auth, "Bearer test-token");
  const url = new URL(asked);
  assert.equal(url.origin + url.pathname, "https://api.x.com/2/tweets/search/recent");
  assert.equal(url.searchParams.get("max_results"), "25");
  assert.equal(url.searchParams.get("expansions"), "author_id");
  assert.deepEqual(posts, [
    {
      tweetId: "77",
      url: "https://x.com/grace/status/77",
      text: "Pricing & packaging",
      handle: "grace",
      name: "Grace",
      xUserId: "9",
      avatarUrl: "https://img/g.jpg",
      followers: 1500,
      likes: 5,
      replies: 2,
      reposts: 1,
      postedAt: "2026-11-30T10:00:00.000Z",
    },
  ]);

  globalThis.fetch = async () => new Response("{}", { status: 429 });
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await searchRecent("pricing", 25), []);
  } finally {
    console.error = quiet;
  }
});

// ---- bulk paste ----

/** Answers the syndication lookup for known ids; everything else fails. */
function stubPosts(posts: Record<string, string>): void {
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    const id = url.searchParams.get("id") ?? "";
    const handle = posts[id];
    if (!url.hostname.includes("syndication") || !handle) return new Response("{}", { status: 404 });
    return new Response(
      JSON.stringify({ id_str: id, text: `Post ${id}`, user: { screen_name: handle, name: handle.toUpperCase(), id_str: "7" } }),
      { status: 200 },
    );
  };
}

test("importLinks reads links in any separator, stores them at 50, and returns failures", async () => {
  const db = memory();
  stubPosts({ "1111": "ann", "2222": "bob", "3333": "cy" });
  const pasted = [
    "Look at these: https://x.com/ann/status/1111, x.com/bob/status/2222?s=20",
    "https://twitter.com/cy/status/3333 https://x.com/ann/status/1111",
    "fox.com/no/status/5 and https://x.com/dead/status/4444",
  ].join("\n");

  assert.deepEqual(discover.findPostLinks(pasted).length, 4);
  const result = await discover.importLinks(pasted, db);
  assert.equal(result.added, 3);
  assert.deepEqual(result.failed, ["https://x.com/dead/status/4444"]);
  assert.deepEqual(result.blocked, []);

  const stored = discover.listCandidates("new", db);
  assert.equal(stored.length, 3);
  for (const candidate of stored) {
    assert.equal(candidate.score, 50);
    assert.deepEqual(candidate.reasons, ["Added by you"]);
    assert.equal(candidate.topic, "");
  }
  const ann = stored.find((c) => c.handle === "ann")!;
  assert.equal(ann.url, "https://x.com/ann/status/1111");
  assert.equal(ann.text, "Post 1111");

  assert.deepEqual(await discover.importLinks(pasted, db), {
    added: 0,
    failed: ["https://x.com/dead/status/4444"],
    blocked: [],
  });
  assert.deepEqual(await discover.importLinks("no links here", db), { added: 0, failed: [], blocked: [] });
});

// ---- accept, dismiss, counts ----

test("acceptCandidate adds the person and the post, writes drafts when AI is on, and marks it accepted", async () => {
  const db = memory();
  setXSearchForTests(async () => [found({ tweetId: "1", handle: "ada" })]);
  store.saveProfile({ topics: ["SaaS pricing"] }, db);
  await discover.scan(db);
  const [candidate] = discover.listCandidates("new", db);
  setAiForTests(async () => ["Draft one", "Draft two", "Draft three"]);

  const personId = await discover.acceptCandidate(candidate.id, db);
  assert.ok(personId !== null, "an author who is not blocked is accepted");
  const person = store.getPerson(personId, undefined, db)!;
  assert.equal(person.handle, "ada");
  assert.equal(person.name, "Ada");
  assert.equal(person.xUserId, "42");
  assert.equal(person.openTarget?.tweetId, "1");
  assert.equal(person.openTarget?.draft, "Draft one");
  assert.equal(person.state.next, "reply");
  assert.equal(discover.getCandidate(candidate.id, db)?.status, "accepted");
  assert.equal(discover.countCandidates("new", db), 0);
  assert.equal(discover.countCandidates("accepted", db), 1);

  assert.equal(await discover.acceptCandidate(candidate.id, db), personId, "accepting twice keeps one person");
  await assert.rejects(discover.acceptCandidate(999, db));
});

test("dismiss, restore, clearDismissed and counts", async () => {
  const db = memory();
  stubPosts({ "1": "a", "2": "b", "3": "c" });
  await discover.importLinks("x.com/a/status/1 x.com/b/status/2 x.com/c/status/3", db);
  const [first, second] = discover.listCandidates("new", db);

  discover.dismissCandidate(first.id, db);
  discover.dismissCandidate(second.id, db);
  assert.equal(discover.countCandidates("new", db), 1);
  assert.equal(discover.countCandidates("dismissed", db), 2);

  discover.restoreCandidate(second.id, db);
  assert.equal(discover.countCandidates("new", db), 2);

  discover.clearDismissed(db);
  assert.equal(discover.countCandidates("dismissed", db), 0);
  assert.equal(discover.getCandidate(first.id, db), null);
  assert.equal(discover.countCandidates("new", db), 2);
});

test("discovery settings merge over the defaults and keep saved numbers when a field is not a count", () => {
  const db = memory();
  assert.deepEqual(discover.getDiscoverySettings(db), DEFAULT_DISCOVERY);
  discover.saveDiscoverySettings({ minFollowers: 500, exclude: [" Airdrop ", "airdrop", ""] }, db);
  const saved = discover.saveDiscoverySettings({ maxFollowers: Number.NaN, lang: " DE " }, db);
  assert.deepEqual(saved, { ...DEFAULT_DISCOVERY, minFollowers: 500, exclude: ["airdrop"], lang: "de" });
  assert.deepEqual(discover.getDiscoverySettings(db), saved);
});
