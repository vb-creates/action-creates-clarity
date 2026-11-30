import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { fetchPost, parsePostUrl } from "@/lib/xpost";

const realFetch = globalThis.fetch;
const POST_URL = "https://x.com/jack/status/20";

type Reply = { status?: number; body?: unknown } | Error;

/** Replaces fetch with canned replies per host and records the URLs asked for. */
function stubFetch(replies: { syndication: Reply; oembed: Reply }): string[] {
  const calls: string[] = [];
  globalThis.fetch = async (input) => {
    const url = String(input);
    calls.push(url);
    const reply = url.includes("cdn.syndication.twimg.com") ? replies.syndication : replies.oembed;
    if (reply instanceof Error) throw reply;
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200 });
  };
  return calls;
}

const syndicationBody = {
  id_str: "20",
  text: "just setting up my twttr &amp; more https://t.co/abc123",
  entities: { media: [{ url: "https://t.co/abc123" }] },
  user: {
    id_str: "12",
    name: "jack",
    screen_name: "jack",
    profile_image_url_https: "https://pbs.twimg.com/profile_images/1/a_normal.jpg",
  },
};

const oembedBody = {
  author_name: "jack",
  author_url: "https://twitter.com/jack",
  html:
    '<blockquote class="twitter-tweet"><p lang="en" dir="ltr">it&#39;s &quot;just&quot; setting up<br>my twttr &amp; more ' +
    '<a href="https://t.co/abc123">pic.twitter.com/abc123</a></p>&mdash; jack (@jack) ' +
    '<a href="https://twitter.com/jack/status/20">March 21, 2006</a></blockquote>',
};

afterEach(() => {
  globalThis.fetch = realFetch;
});

test("parsePostUrl reads the handle and id from every common link shape", () => {
  const expected = { handle: "jack", tweetId: "20" };
  const links = [
    "https://x.com/jack/status/20",
    "https://twitter.com/jack/status/20",
    "http://www.twitter.com/jack/status/20",
    "https://mobile.twitter.com/jack/status/20",
    "https://mobile.x.com/jack/status/20",
    "x.com/jack/status/20",
    "https://x.com/jack/status/20?s=46&t=abc",
    "https://x.com/jack/status/20/photo/1",
    "https://x.com/jack/status/20/",
    "https://x.com/jack/statuses/20#m",
    "  https://x.com/jack/status/20  ",
  ];
  for (const link of links) assert.deepEqual(parsePostUrl(link), expected, link);
});

test("parsePostUrl keeps the handle as typed", () => {
  assert.deepEqual(parsePostUrl("https://X.com/Some_One/status/1234567890123456789"), {
    handle: "Some_One",
    tweetId: "1234567890123456789",
  });
});

test("parsePostUrl returns null for anything that is not a post link", () => {
  const links = [
    "",
    "hello",
    "https://x.com/jack",
    "https://x.com/jack/status/",
    "https://x.com/jack/status/abc",
    "https://example.com/jack/status/20",
    "https://notx.com/jack/status/20",
    "https://x.com.evil.com/jack/status/20",
  ];
  for (const link of links) assert.equal(parsePostUrl(link), null, link);
});

test("fetchPost reads the post from syndication and drops the trailing media link", async () => {
  const calls = stubFetch({ syndication: { body: syndicationBody }, oembed: new Error("not needed") });
  assert.deepEqual(await fetchPost("https://twitter.com/JACK/status/20?s=20"), {
    tweetId: "20",
    url: POST_URL,
    text: "just setting up my twttr & more",
    handle: "jack",
    name: "jack",
    xUserId: "12",
    avatarUrl: "https://pbs.twimg.com/profile_images/1/a_normal.jpg",
  });
  assert.equal(calls.length, 1);
  const asked = new URL(calls[0]);
  assert.equal(asked.searchParams.get("id"), "20");
  assert.equal(asked.searchParams.get("lang"), "en");
  assert.match(asked.searchParams.get("token") ?? "", /^[a-z1-9]+$/);
});

test("fetchPost keeps a trailing link that is not media", async () => {
  const body = { ...syndicationBody, text: "worth reading https://t.co/link99", entities: {} };
  stubFetch({ syndication: { body }, oembed: new Error("not needed") });
  assert.equal((await fetchPost(POST_URL))?.text, "worth reading https://t.co/link99");
});

test("fetchPost falls back to oEmbed when syndication fails", async () => {
  const calls = stubFetch({ syndication: { status: 404 }, oembed: { body: oembedBody } });
  assert.deepEqual(await fetchPost(POST_URL), {
    tweetId: "20",
    url: POST_URL,
    text: 'it\'s "just" setting up\nmy twttr & more',
    handle: "jack",
    name: "jack",
    xUserId: "",
    avatarUrl: "",
  });
  assert.equal(calls.length, 2);
  const asked = new URL(calls[1]);
  assert.equal(asked.hostname, "publish.twitter.com");
  assert.equal(asked.searchParams.get("url"), POST_URL);
  assert.equal(asked.searchParams.get("omit_script"), "1");
});

test("fetchPost falls back to oEmbed when syndication has no post in it", async () => {
  stubFetch({ syndication: { body: { __typename: "TweetTombstone" } }, oembed: { body: oembedBody } });
  assert.equal((await fetchPost(POST_URL))?.handle, "jack");
});

test("fetchPost returns null when both lookups fail", async () => {
  stubFetch({ syndication: new Error("network down"), oembed: { status: 500 } });
  assert.equal(await fetchPost(POST_URL), null);
});

test("fetchPost returns null without a request when the link is not a post", async () => {
  const calls = stubFetch({ syndication: { body: syndicationBody }, oembed: { body: oembedBody } });
  assert.equal(await fetchPost("https://x.com/jack"), null);
  assert.equal(calls.length, 0);
});
