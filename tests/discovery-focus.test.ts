import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { deriveDiscoveryFocus, discoveryFocus, recordDiscoveryJudgment } from "../lib/discovery-focus";
import { findMoreBatch, requestDailyMyPosts, type PoolPerson } from "../lib/network5";
import { discoverSnapshot } from "../lib/people-workspace/store";
import { setSetting } from "../lib/sql";
import { applyFeedIssues } from "../lib/feed-issues";
import { rebuildTaste } from "../lib/taste";
import { assessConversation, searchPlan } from "../scripts/network5/discovery-focus.mjs";
import { loadConfig, readBundle, run, scoreAuthors } from "../scripts/network5/build-feed.mjs";
import { tempDb } from "./helpers";

const now = new Date("2026-12-06T09:00:00+05:30");
const posted = "2026-12-05T08:00:00.000Z";
const reasoning = "I used to think identity made commitments stick. What surprised me was that attachment to outcomes made it harder to admit when the plan was failing.";
const pitch = "I am building in public and writing a newsletter about my SaaS. Shipped a new vibe coding dashboard today. Subscribe to my product updates.";
const grievance = "@ExampleVendor Everyone is watching and asking questions about the missing delivery. Customer support remains silent. How long will they ignore our complaints and our trust?";
const horseRace = "A candidate's character should be as important as a manifesto. How did they handle public funds? Ask these questions before they occupy public office and break our trust.";
const reaction = "A television host has now defended the company boss twice. Is there some kind of unusually close friendship between them that the public needs to know about?";
const creativity = "Can creativity survive the use of generative AI? Many judge the AI label rather than examining the creative process and the choices the maker actually made.";
const interaction = "I get called a good conversationalist because I keep asking questions and listening. People often remember the space they had to talk more than the things I said.";

test("conversation fit looks for a concrete contribution in the post itself", () => {
  assert.equal(assessConversation(pitch), null);
  assert.equal(assessConversation("I like philosophy, psychology, learning, creativity, neuroscience, economics and entrepreneurship. Those topics are all things I enjoy."), null);
  assert.equal(assessConversation(reasoning)?.topic.id, "identity");
  assert.equal(assessConversation("How does generative AI change human judgment when we delegate the parts of a problem we used to struggle through ourselves?")?.topic.id, "technology");
  assert.equal(assessConversation("In my economics course, I learned that incentives can work against a policy because people respond to what is rewarded, rather than what the policy intended.")?.topic.id, "economics");
});

test("topic words and rhetorical questions cannot turn a complaint or news reaction into intellectual fit", () => {
  for (const text of [grievance, horseRace, reaction]) assert.equal(assessConversation(text), null);
  assert.ok(assessConversation(creativity));
  assert.ok(assessConversation(interaction));
  assert.ok(assessConversation("Election rules can change incentives because politicians respond to competitive districts differently from safe districts, even when their personal beliefs are the same."));
});

test("recent evidence changes the focus without exposing source material or adding searches", () => {
  const newInterests = [
    { kind: "spaces" as const, body: "Identity, self-worth and attachment to outcomes. A private personal account belongs on this machine.", at: posted },
    { kind: "replies" as const, body: "I kept returning to cognitive bias, psychology and human behavior in long conversations.", at: posted },
    { kind: "notes" as const, body: "Password:\nPrivate creativity and some secret details about friendship.", at: posted },
  ];
  const profile = deriveDiscoveryFocus(newInterests, now);
  assert.ok(profile.ids.slice(0, 2).includes("identity"));
  assert.ok(profile.ids.slice(0, 2).includes("behavior"));
  assert.equal(profile.counted.notes, undefined);
  assert.equal(profile.counted.spaces, 1);
  assert.doesNotMatch(JSON.stringify(profile), /private personal account|secret details/i);
  assert.equal(searchPlan(profile.ids).length, 9);
  assert.deepEqual(searchPlan(["wrong", "identity", "identity"]), searchPlan());
  assert.equal(new Set(searchPlan(profile.ids).map(row => row.raw)).size, 9);
  assert.ok(searchPlan(profile.ids).every(row => row.args.max_results === 25 && row.args.start_time === "{{start_time}}"));
});

test("approved local Notion changes refresh focus and exclude revoked pages and private transport", () => {
  const db = tempDb();
  const pages = [
    { id: "11110000-1111-4111-8111-111111111111", title: "Space about identity", body: "X Space transcript. Identity, self-worth, and how attachment to outcomes affects a person." },
    { id: "22220000-2222-4222-8222-222222222222", title: "ACC brief 22220000-2222-4222-8222-222222222222", body: "Financial independence, wealth, autonomy, financial freedom." },
    { id: "33330000-3333-4333-8333-333333333333", title: "Outside scope", body: "Human behavior, cognitive bias, psychology, and motivation." },
  ];
  for (const page of pages) db.prepare("INSERT INTO knowledge_pages(notion_id,title,body,synced_at) VALUES(?,?,?,?)").run(page.id,page.title,page.body,posted);
  setSetting(db, "notion_sync_graph_v1", JSON.stringify(Object.fromEntries(pages.map(page =>
    [page.id, { id: page.id, title: page.title, root: page.id, role: "external knowledge", children: [], edited: posted }]))));
  setSetting(db, "notion_allowlist", pages[0].id + "\n" + pages[1].id);
  const approved = discoveryFocus(db, now);
  assert.deepEqual(approved.counted, { spaces: 1 });
  assert.ok(approved.weights.identity > approved.weights.behavior);
  assert.equal(approved.weights.independence, 0);
  setSetting(db, "notion_allowlist", pages[2].id);
  assert.equal(discoveryFocus(db, now).counted.spaces, undefined);
  assert.ok(discoveryFocus(db, now).weights.behavior > approved.weights.behavior);
  db.close();
});

function candidate(id: string, text: string, followers: number): PoolPerson {
  const username = "Example" + id;
  return { user_id: id, username, name: username, bio: "", reasons: [], followers, pillar: "yourself",
    score: followers, recent_post: { id, text, created_at: posted, url: `https://x.com/${username}/status/${id}` },
    matched_terms: [], last_active: posted };
}

test("confirmed founder feedback boosts good examples without falsifying replies or penalizing whole topics and authors", () => {
  const db = tempDb();
  const approved = candidate("210", creativity, 40);
  const rejected = candidate("211", grievance, 40);
  const baseline = rebuildTaste(db, now);
  assert.equal(recordDiscoveryJudgment(db, approved, "interesting", "Examines creative choices.", now), true);
  assert.equal(recordDiscoveryJudgment(db, approved, "interesting", "Already recorded", now), false);
  assert.equal(recordDiscoveryJudgment(db, rejected, "off_topic", "Vendor complaint.", now), true);
  const taste = rebuildTaste(db, now);
  assert.equal(taste.replied, baseline.replied);
  assert.equal(taste.skipped, baseline.skipped);
  assert.deepEqual(taste.token_weights, baseline.token_weights);
  assert.deepEqual(taste.excluded_handles, baseline.excluded_handles);
  assert.ok(taste.skipped_post_ids.includes("211"));
  const profile = discoveryFocus(db, now, []);
  assert.equal(profile.counted.feedback, 1);
  assert.equal(profile.counted.skips, undefined);
  db.close();
});

test("same-search author evidence ignores repeated hits and additional parts of the same thread", () => {
  const post = (id: string, text: string, thread = id, author = "7") => (
    {id,text,conversation_id:thread,author_id:author,created_at:posted}
  );
  const users = [{id:"7",username:"WideReader"},{id:"8",username:"OnePost"}];
  const bundles = [
    readBundle({data:[post("220",creativity),post("217",interaction,"220"),post("219",creativity),post("218",interaction),post("228",creativity,"228","8")],includes:{users}}),
    readBundle({data:[post("220",creativity),post("218",interaction)],includes:{users}}),
  ];
  const results = scoreAuthors(bundles, {...loadConfig(),discovery_mode:"conversation-v1"}, now.toISOString());
  const wide = results.find(row=>row.username==="WideReader")!;
  const single = results.find(row=>row.username==="OnePost")!;
  assert.equal(wide.author_examples?.length, 1);
  assert.equal(wide.author_examples?.[0].id, "218");
  assert.equal(single.author_examples, undefined);
  assert.ok(wide.score > single.score);
});

test("ACC uses optional qualitative reviews only when their quote belongs to the selected author", () => {
  const db = tempDb();
  const good = candidate("230", creativity, 9);
  const lowOverlap = candidate("231", "Some tools remove the decisions the painter was looking forward to making, and that is the part I find worth talking about.", 9);
  const bad = candidate("232", interaction, 9);
  const pool = { generated_at:now.toISOString(), date:"2026-12-06", discovery_mode:"conversation-v1" as const, pool:[good, lowOverlap, bad] };
  const verdict = (person: PoolPerson, verdict: "recommend" | "skip", id: string, quote: string) => ({
    handle:person.username,options:verdict==="recommend"?["Which decisions should a tool leave to the user?"]:[],
    discovery_review:{version:1 as const,verdict,observation:"Looks at the choices practitioners want to keep.",evidence:[{post_id:id,quote}]},
  });
  const read = (quote: string, id = "231") => discoverSnapshot(db,pool,now,[],{by_post_id:{
    "231":verdict(lowOverlap,"recommend",id,quote),
    "232":verdict(bad,"skip","232","People often remember the space"),
  }});
  assert.deepEqual(read("remove the decisions the painter").map(row=>row.tweetId), ["231","230"]);
  assert.deepEqual(read("the AI label rather than","230").map(row=>row.tweetId), ["230"]);
  assert.deepEqual(read("the exact quote was fabricated").map(row=>row.tweetId), ["230"]);
  db.close();
});

test("same cached posts are filtered and ranked without using follower count or creating queue entries", () => {
  const db = tempDb();
  const low = candidate("101", reasoning, 15), high = candidate("102", reasoning, 1_500_000);
  const blocked = candidate("103", reasoning, 50);
  db.prepare(`INSERT INTO taste_signals(signal,handle,author_id,post_id,reason,at) VALUES('skip',?,?,?,'Never show this person',?)`)
    .run(blocked.username, blocked.user_id, blocked.recent_post.id, posted);
  const found = discoverSnapshot(db, { generated_at: now.toISOString(), date: "2026-12-06", discovery_mode: "conversation-v1",
    pool: [candidate("104", pitch, 50_000), blocked, low, high] }, now, []);
  assert.deepEqual(found.map(row => row.tweetId), ["101", "102"]);
  assert.equal(found[0].score, found[1].score);
  assert.equal(found[0].id, 3);
  assert.match(found[0].reasons.join(" "), /Identity and attachment/);
  assert.equal(db.prepare("SELECT count(*) AS n FROM people_flow").get()?.n, 0);
  db.close();
});

test("a discovery-only refresh prevents cached picks and suggestions from returning without filtering reply sync", () => {
  const db = tempDb();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-people-refresh-"));
  const refresh = "2026-12-06T02:00:00.000Z";
  setSetting(db, "people_discovery_refresh_at", refresh);
  setSetting(db, "people_discovery_archived_posts", "101");
  const pool = [candidate("101", reasoning, 10), candidate("102", reasoning, 20)];
  assert.equal(discoverSnapshot(db, { generated_at: posted, date: "2026-12-05", pool }, now, []).length, 0);
  assert.equal(discoverSnapshot(db, { generated_at: now.toISOString(), date: "2026-12-06", pool }, now, []).length, 0);
  const modern = { generated_at: now.toISOString(), date: "2026-12-06", discovery_mode: "conversation-v1" as const, pool };
  assert.deepEqual(discoverSnapshot(db, modern, now, []).map(row => row.tweetId), ["102"]);
  const result = applyFeedIssues([
    { title: "acc-feed/network5_pool.json", body: JSON.stringify(modern) },
    { title: "acc-feed/suggested_replies.json", body: JSON.stringify({ generated_at: now.toISOString(), by_post_id: {
      "101": { options: ["Archived suggestion"] }, "102": { options: ["New suggestion"] },
    } }) },
    { number: 24, title: "acc-feed/vb_replies_sync.json", body: JSON.stringify({ generated_at: posted, vb_replies: [{ reply_id: "30", reply_created_at: posted }] }) },
  ], root, db);
  assert.equal(result.applied.length, 3);
  const file = (name: string) => JSON.parse(fs.readFileSync(path.join(root, "data", name), "utf8"));
  assert.deepEqual(Object.keys(file("suggested_replies.json").by_post_id), ["102"]);
  assert.deepEqual(file("import/feed/network5_pool.json").pool.map((row: PoolPerson) => row.recent_post.id), ["102"]);
  assert.equal(file("import/feed/vb_replies_sync.json").vb_replies.length, 1);
  assert.ok(rebuildTaste(db, now).skipped_post_ids.includes("101"));
  db.close();
});

test("the routine keeps the same feed shape and only the opted-in network batch sends catalog IDs", async () => {
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), "acc-focus-"));
  const out = path.join(raw, "out");
  fs.writeFileSync(path.join(raw, "search-yourself-conversation-identity.json"), JSON.stringify({
    data: [{ id: "101", text: reasoning, author_id: "100", created_at: posted },
      { id: "102", text: pitch, author_id: "200", created_at: posted }],
    includes: { users: [{ id: "100", username: "Reader", description: "Teacher" },
      { id: "200", username: "Pitcher", description: "Builder", public_metrics: { followers_count: 100000 } }] },
  }));
  const delivery = run({ kind: "network5", raw, out, now: now.toISOString() });
  assert.ok("pool" in delivery && "discovery_mode" in delivery);
  assert.equal(delivery.discovery_mode, "conversation-v1");
  assert.deepEqual(delivery.pool.map(row => row.recent_post.id), ["101"]);
  const db = tempDb();
  setSetting(db, "discovery_hold", "0");
  const env = { ACC_ROUTINE_WEBHOOK_URL: "https://fixture.invalid", ACC_ROUTINE_WEBHOOK_KEY: "test-fixture", ACC_DISCOVERY_FOCUS_V1: "1" };
  const requests: Array<Record<string, unknown>> = [];
  const mocked: typeof fetch = async (_input, init) => {
    requests.push(JSON.parse(String(init?.body)));
    return Response.json({});
  };
  assert.equal((await findMoreBatch(db, env, mocked)).sent, true);
  assert.equal(requests[0].kind, "network_batch");
  const focus = requests[0].discovery_focus as { version: number; ids: string[] };
  assert.equal(focus.version, 1);
  assert.equal(focus.ids.length, 9);
  assert.deepEqual(Object.keys(focus).sort(), ["ids", "version"]);
  assert.ok(Buffer.byteLength(JSON.stringify(requests[0])) < 256);
  assert.equal((await requestDailyMyPosts(db, env, mocked, now)).sent, true);
  assert.deepEqual(requests[1], { kind: "my_posts" });
  db.close();
});
