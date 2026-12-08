import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { buildComments, loadConfig, readBundle, run, scoreAuthors } from "../scripts/network5/build-feed.mjs";
import { findMoreBatch, finishComment, maybeDailyWebhook, pickFive, refreshComments, requestDailyMyPosts, requestMyPosts, todaysFive, type CommentItem } from "../lib/network5";
import { myPostSyncStatus } from "../lib/my-post-sync";
import { runMyPostSyncCheck } from "../lib/my-post-sync-worker";
import { setSetting } from "../lib/sql";
import { tempDb } from "./helpers";

const root = path.join("tests", "fixtures", "network5");
const now = "2026-11-22T10:00:00+05:30";

test("published-post sync works with discovery paused, reports rejection, and prevents a duplicate dispatch",async()=>{
  const db=tempDb();
  setSetting(db,"discovery_hold","1");
  const env={ACC_ROUTINE_WEBHOOK_URL:"https://example.invalid/hook",ACC_ROUTINE_WEBHOOK_KEY:"fixture"};
  const requests:unknown[]=[];
  const send:typeof fetch=async(_url,init)=>{
    requests.push(JSON.parse(String(init?.body)));
    return new Response(null,{status:requests.length===1 ? 403 : 202});
  };
  assert.equal((await maybeDailyWebhook(db,env,send)).sent,false);
  assert.equal((await requestMyPosts(db,env,send)).sent,false);
  assert.equal(myPostSyncStatus(db).phase,"failed");
  assert.equal((await requestMyPosts(db,env,send)).sent,true);
  assert.equal(myPostSyncStatus(db).phase,"waiting");
  assert.equal((await requestMyPosts(db,env,send)).sent,false);
  assert.deepEqual(requests,[{kind:"my_posts"},{kind:"my_posts"}]);
  assert.equal(myPostSyncStatus(db,new Date(Date.now()+6*60000)).phase,"slow");
  db.close();
});

test("automatic post sync runs while discovery is paused and imports the late result on a later check",async()=>{
  const db=tempDb();
  setSetting(db,"discovery_hold","1");
  const out=fs.mkdtempSync(path.join(os.tmpdir(),"acc-daily-posts-"));
  const env={ACC_ROUTINE_WEBHOOK_URL:"https://example.invalid/hook",ACC_ROUTINE_WEBHOOK_KEY:"fixture",GITHUB_TOKEN:"fixture"};
  const posted:unknown[]=[];
  let delivery:unknown[]=[];
  const send:typeof fetch=async(url,init)=>{
    if (String(url)===env.ACC_ROUTINE_WEBHOOK_URL) {
      posted.push(JSON.parse(String(init?.body)));
      return new Response(null,{status:202});
    }
    return Response.json(delivery);
  };
  const tick=(iso:string)=>runMyPostSyncCheck(db,env,{fetchImpl:send,root:out,now:new Date(iso)});
  await tick("2026-12-06T03:00:00Z");
  await tick("2026-12-06T03:10:00Z");
  assert.deepEqual(posted,[{kind:"my_posts"}]);
  delivery=[{title:"acc-feed/my_posts.json",body:JSON.stringify({generated_at:"2026-12-06T03:12:00Z",posts:[
    {id:"91901",text:"Synthetic published original",created_at:"2026-12-05T03:00:00Z",text_state:"full",views:150,likes:10,replies:5,reposts:1,bookmarks:2}
  ]})}];
  await tick("2026-12-06T03:20:00Z");
  assert.equal(myPostSyncStatus(db,new Date("2026-12-06T03:20:00Z")).phase,"imported");
  assert.equal(db.prepare("SELECT views FROM content_posts WHERE id='91901'").get()?.views,150);
  await tick("2026-12-06T18:31:00Z");
  assert.deepEqual(posted,[{kind:"my_posts"},{kind:"my_posts"}]);
  db.close();
});

test("the daily People batch and automatic own-post sync share one post request in either order",async()=>{
  const env={ACC_ROUTINE_WEBHOOK_URL:"https://example.invalid/hook",ACC_ROUTINE_WEBHOOK_KEY:"fixture"};
  for (const standaloneFirst of [true,false]) {
    const db=tempDb();
    setSetting(db,"discovery_hold","0");
    const posted:Record<string,unknown>[]=[];
    const send:typeof fetch=async(_url,init)=>{
      posted.push(JSON.parse(String(init?.body)));
      return new Response(null,{status:202});
    };
    if (standaloneFirst) await requestDailyMyPosts(db,env,send);
    await maybeDailyWebhook(db,env,send);
    if (!standaloneFirst) await requestDailyMyPosts(db,env,send);
    assert.equal(posted.filter(row=>row.kind==="my_posts" || row.my_posts===true).length,1);
    const people=posted.find(row=>row.kind==="network_batch");
    assert.equal(people?.replies,true);
    assert.equal(people?.my_posts,!standaloneFirst);
    db.close();
  }
});

test("real search fixtures stay out of the pool, and an on-topic account in the band is scored from the numbers", () => {
  const config = loadConfig();
  const raw = fs.mkdtempSync(path.join(os.tmpdir(), "acc-n5-"));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "acc-n5-out-"));
  for (const name of ["search-sample.json", "search-sample-2.json"]) fs.copyFileSync(path.join(root, name), path.join(raw, name));
  const result = run({ kind: "network5", raw, out, now, config: undefined });
  assert.ok("pool" in result);
  assert.equal(result.pool.some((person) => ["VaibhavCreates", "thedankoe", "AlexFinn"].includes(person.username)), false);
  for (const person of result.pool) {
    assert.ok(person.pillar);
    assert.ok(person.topic_id);
    assert.ok(person.why_match);
  }
  assert.equal(fs.existsSync(path.join(out, "candidates_for_pass2.json")), false);
  const onTopic = scoreAuthors([readBundle({
    data: [{ id: "100", text: "I wrote about my newsletter and the email list behind it.", author_id: "7", created_at: "2026-11-21T10:00:00.000Z", public_metrics: { like_count: 20, reply_count: 4, retweet_count: 1, quote_count: 0, impression_count: 2000 } }],
    includes: { users: [{ id: "7", username: "ada", name: "Ada", description: "Solopreneur. I write a newsletter.", public_metrics: { followers_count: 18400 } }] },
  })], config, now);
  assert.equal(onTopic.length, 1);
  assert.equal(onTopic[0].followers, 18400);
  assert.equal(onTopic[0].pillar, "audience");
  assert.match(onTopic[0].why_match, /conversation|reader|peer/i);
  const excluded = scoreAuthors([readBundle({
    data: [{ id: "101", text: "My newsletter is the whole business.", author_id: "8", created_at: "2026-11-21T10:00:00.000Z", public_metrics: { like_count: 1, reply_count: 0, retweet_count: 0, quote_count: 0, impression_count: 10 } }],
    includes: { users: [{ id: "8", username: "thedankoe", name: "Dan", description: "Writer", public_metrics: { followers_count: 50000 } }] },
  })], config, now);
  assert.equal(excluded.length, 0);
  const brand = scoreAuthors([readBundle({
    data: [{ id: "102", text: "Grow your newsletter with our app.", author_id: "9", created_at: "2026-11-21T10:00:00.000Z", public_metrics: { like_count: 1, reply_count: 0, retweet_count: 0, quote_count: 0, impression_count: 10 } }],
    includes: { users: [{ id: "9", username: "brandco", name: "Brand", description: "We help brands ship an app.", public_metrics: { followers_count: 20000 } }] },
  })], config, now);
  assert.equal(brand.length, 0);
});

test("comments keep Mick's real reply and drop VB's own post", () => {
  const config = loadConfig();
  const comments = buildComments(readBundle(JSON.parse(fs.readFileSync(path.join(root, "vb-posts-48h.json"), "utf8"))), readBundle(JSON.parse(fs.readFileSync(path.join(root, "replies-to-vb-sample.json"), "utf8"))), config, "2026-11-11T13:00:00.000Z");
  assert.deepEqual(comments.map((item) => item.author.username), ["MickDeBoer"]);
  assert.equal(comments[0].id, "2120150561370640673");
  assert.match(comments[0].url, /in_reply_to|status\/2120150561370640673/);
  assert.equal(comments[0].on_post.id, "2120140908951912921");
  const aside = buildComments(readBundle(JSON.parse(fs.readFileSync(path.join(root, "vb-posts-48h.json"), "utf8"))), readBundle({
    data: [{ id: "55", text: "talking to someone else", author_id: "3", created_at: "2026-11-11T12:00:00.000Z", conversation_id: "2120140908951912921", in_reply_to_user_id: "999", public_metrics: {} }],
    includes: { users: [{ id: "3", username: "other", name: "Other", public_metrics: { followers_count: 10 } }] },
  }), config, "2026-11-11T13:00:00.000Z");
  assert.equal(aside.length, 0);
  const withoutVbFile = buildComments({ posts: [], users: new Map() }, readBundle({
    data: [{
      id: "2124400000000000001",
      text: "",
      author_id: "103235782",
      created_at: "2026-11-22T04:00:00.000Z",
      conversation_id: "2124336762365587829",
      in_reply_to_user_id: "1841650704361881600",
      referenced_tweets: [{ type: "replied_to", id: "2124336762365587829" }],
      public_metrics: {},
    }],
    includes: { users: [{ id: "103235782", username: "chitguppi", name: "Rajeev Chitguppi", public_metrics: { followers_count: 1000 } }] },
  }), config, "2026-11-22T10:00:00.000Z");
  assert.equal(withoutVbFile.length, 1);
  assert.equal(withoutVbFile[0].author.username, "chitguppi");
  assert.equal(withoutVbFile[0].on_post.id, "2124336762365587829");
});

test("the daily five stay fixed, skips carry, and the webhook fires once", async () => {
  const db = tempDb();
  const outbox = path.join(os.tmpdir(), `acc-n5-${Date.now()}.jsonl`);
  const pool = {
    generated_at: "2026-11-22T10:00:00+05:30",
    date: "2026-11-22",
    pool: [1, 2, 3, 4, 5, 6].map((n) => ({
      user_id: String(n), username: `person${n}`, name: `Person ${n}`, followers: 10000, bio: "", score: 100 - n, reasons: ["Posted about newsletters today"],
      recent_post: { id: String(1000 + n), url: `https://x.com/person${n}/status/${1000 + n}`, text: "newsletter", created_at: "2026-11-22T01:00:00Z" },
      matched_terms: ["newsletter"], last_active: "2026-11-22T01:00:00Z",
    })),
  };
  const first = pickFive({ today: "2026-11-22", pool: pool.pool, known: new Set(["person6"]), history: [{ username: "person4", action: "n5_skip", day: "2026-11-21" }, { username: "person5", action: "n5_engaged", day: "2026-11-21" }] });
  assert.equal(first[0].username, "person4");
  assert.equal(first.some((person) => person.username === "person5" || person.username === "person6"), false);
  assert.deepEqual(first.map((person) => person.username), ["person4", "person1", "person2", "person3"]);
  const saved = todaysFive(db, pool, "2026-11-22", outbox);
  const again = todaysFive(db, { ...pool, pool: pool.pool.slice().reverse() }, "2026-11-22", outbox);
  assert.deepEqual(again.people.map((person) => person.username), saved.people.map((person) => person.username));
  const calls: string[] = [];
  const fetchImpl: typeof fetch = async (_url, init) => {
    const headers = init?.headers as Record<string, string>;
    calls.push(`${headers?.Authorization || ""} ${init?.body || ""}`);
    return new Response("ok");
  };
  const env = { ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook", ACC_ROUTINE_WEBHOOK_KEY: "secret-key", ACC_ROUTINE_WEBHOOK_HEADER: "Authorization" };
  setSetting(db, "discovery_hold", "0");
  const sent = await maybeDailyWebhook(db, env, fetchImpl, "2026-11-23");
  const repeat = await maybeDailyWebhook(db, env, fetchImpl, "2026-11-23");
  assert.equal(sent.sent, true);
  assert.equal(repeat.sent, false);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /Bearer secret-key/);
  assert.match(calls[0], /"kind":"network_batch"/);
  assert.match(calls[0], /"replies":true/);
  assert.equal(JSON.stringify(sent).includes("secret-key"), false);
  setSetting(db, "network_batch_inflight", "1");
  const blocked = await findMoreBatch(db, env, fetchImpl);
  assert.equal(blocked.sent, false);
  assert.equal(calls.length, 1);
  setSetting(db, "network_batch_inflight", "0");
  const more = await findMoreBatch(db, env, fetchImpl);
  assert.equal(more.sent, true);
  assert.match(calls[1], /"kind":"network_batch"/);
  assert.equal(calls[1].includes("replies"), false);
  assert.equal(calls[1].includes("since_id"), false);
  const missing = await maybeDailyWebhook(tempDb(), {}, fetchImpl, "2026-11-23");
  assert.equal(missing.sent, false);
  assert.match(missing.note, /ACC_ROUTINE_WEBHOOK_URL/);
  assert.equal((await refreshComments(db, env, fetchImpl, new Date("2026-11-22T10:00:00Z"))).sent, true);
  assert.match(calls.at(-1) || "", /"kind":"comments"/);
  assert.equal((await refreshComments(db, env, fetchImpl, new Date("2026-11-22T10:05:00Z"))).sent, true);
});

test("fixture searches still drop blocked and excluded accounts", () => {
  const config = loadConfig();
  const dir = path.join(root, "2026-11-22");
  const bundles = fs.readdirSync(dir).filter((name) => name.endsWith(".json")).map((name) => readBundle(JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"))));
  const names = scoreAuthors(bundles, config, "2026-11-22T07:21:08.575Z").map((person) => person.username.toLowerCase());
  for (const handle of ["dark_zatanna", "conniegreen", "thedankoe", "alexfinn"]) assert.equal(names.includes(handle), false, handle);
  for (const person of scoreAuthors(bundles, config, "2026-11-22T07:21:08.575Z")) {
    assert.ok(person.pillar);
    assert.ok(person.why_match);
    assert.match(person.profile_url, /^https:\/\/x\.com\//);
  }
});

test("Mark done stores the comment, logs networking, and drops it from the count", () => {
  const db = tempDb();
  const outbox = path.join(os.tmpdir(), `acc-comment-${Date.now()}.jsonl`);
  const when = new Date("2026-11-22T10:00:00+05:30");
  const comments: CommentItem[] = [
    { id: "8801", url: "https://x.com/nia/status/8801", text: "Synthetic test comment.", created_at: "2026-11-22T06:00:00+05:30", author: { username: "nia", name: "Nia", followers: 10 }, on_post: { id: "8800", url: "https://x.com/VaibhavCreates/status/8800", text: "Synthetic test post." } },
    { id: "8802", url: "https://x.com/bea/status/8802", text: "Synthetic test comment two.", created_at: "2026-11-22T07:00:00+05:30", author: { username: "bea", name: "Bea", followers: 12 }, on_post: { id: "8800", url: "https://x.com/VaibhavCreates/status/8800", text: "Synthetic test post." } },
  ];
  const left = finishComment(db, "8801", comments, outbox, when);
  assert.equal(left, 1);
  const row = db.prepare("SELECT comment_id FROM comment_done").get() as { comment_id: string };
  assert.equal(row.comment_id, "8801");
  const event = JSON.parse(fs.readFileSync(outbox, "utf8").trim()) as { action: string; playbook: string; source_post_id: string };
  assert.equal(event.action, "comment_done");
  assert.equal(event.playbook, "networking");
  assert.equal(event.source_post_id, "8801");
  assert.equal(finishComment(db, "8801", comments, outbox, when), 1);
});
