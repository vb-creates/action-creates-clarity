import assert from "node:assert/strict";
import test from "node:test";
import { saveProfile } from "../lib/db";
import { addManualPost, pullFromX, rankPosts, searchRecentPosts } from "../lib/discover";
import { buildSearchQuery } from "../lib/text";
import type { Ai } from "../lib/types";
import { manualAi, profileInput, tempDb } from "./helpers";

test("search query quotes phrases and drops duplicates", () => {
  assert.equal(buildSearchQuery(["solo founder", "ads", "solo founder", ""]), '("solo founder" OR ads) -is:retweet');
});

test("keyword ranking puts a niche post first", async () => {
  const ranked = await rankPosts(
    [
      { externalId: "1", authorName: "A", authorHandle: "a", text: "Photos from the hike", url: "https://x.com/a/status/1" },
      {
        externalId: "2",
        authorName: "B",
        authorHandle: "b",
        text: "How are solo founders finding customers for a productized service?",
        url: "https://x.com/b/status/2",
      },
    ],
    ["solo founder", "finding customers", "productized service"],
    { whoHelp: "founders", problem: "no customers" },
    manualAi,
  );
  assert.equal(ranked[0].externalId, "2");
  assert.match(ranked[0].why, /solo founder/);
});

test("recent search maps fixtures and prefers long-post text", async () => {
  let authorization = "";
  const posts = await searchRecentPosts({
    token: "token",
    query: "(customers) -is:retweet",
    fetchImpl: async (url, init) => {
      const endpoint = new URL(String(url));
      assert.equal(endpoint.hostname, "api.twitter.com");
      assert.equal(endpoint.pathname, "/2/tweets/search/recent");
      assert.match(endpoint.searchParams.get("query") || "", /-is:retweet/);
      authorization = String((init?.headers as Record<string, string>).Authorization);
      return new Response(JSON.stringify({
        data: [
          { id: "10", author_id: "1", text: "short", note_tweet: { text: "How do solo founders find customers? Long version." } },
          { id: "11", author_id: "2", text: "Photos from the hike" },
        ],
        includes: {
          users: [
            { id: "1", name: "Ada Founder", username: "AdaFounder" },
            { id: "2", name: "Hiker", username: "hiker" },
          ],
        },
      }), { status: 200 });
    },
  });
  assert.equal(authorization, "Bearer token");
  assert.equal(posts[0].authorHandle, "adafounder");
  assert.equal(posts[0].url, "https://x.com/adafounder/status/10");
  assert.match(posts[0].text, /Long version/);
  assert.equal(posts.length, 2);
});

test("X pull needs a token and does not fetch without one", async () => {
  const db = tempDb();
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    throw new Error("should not fetch");
  };
  try {
    saveProfile(db, profileInput);
    await assert.rejects(() => pullFromX(db, manualAi, { ACC_X_BEARER_TOKEN: "" }, fetchImpl), /paste a post/);
    assert.equal(calls, 0);
  } finally {
    db.close();
  }
});

test("X pull saves posts once and falls back when ranking fails", async () => {
  const db = tempDb();
  const ai: Ai = {
    configured: true,
    model: "mock",
    async complete() {
      throw new Error("ranker down");
    },
  };
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    calls += 1;
    return new Response(JSON.stringify({
      data: [{ id: "10", author_id: "1", text: "solo founder finding customers" }],
      includes: { users: [{ id: "1", name: "Ada", username: "ada" }] },
    }), { status: 200 });
  };
  try {
    saveProfile(db, profileInput);
    const first = await pullFromX(db, ai, { ACC_X_BEARER_TOKEN: "token" }, fetchImpl);
    const second = await pullFromX(db, ai, { ACC_X_BEARER_TOKEN: "token" }, fetchImpl);
    assert.equal(first.added, 1);
    assert.match(first.conversations[0].why, /Mentions/);
    assert.equal(second.added, 0);
    assert.equal(calls, 2);
  } finally {
    db.close();
  }
});

test("manual paste rejects a duplicate URL", async () => {
  const db = tempDb();
  try {
    saveProfile(db, profileInput);
    const input = {
      url: "https://x.com/adafounder/status/55",
      text: "Still finding customers.",
      name: "Ada",
      handle: "",
    };
    await addManualPost(db, manualAi, input);
    await assert.rejects(() => addManualPost(db, manualAi, input), /already in Discover/);
  } finally {
    db.close();
  }
});
