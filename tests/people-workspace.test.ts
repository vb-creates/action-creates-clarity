import { refreshPeopleResults } from "../lib/people-workspace/sync";
import { cachedDiscoveryPool } from "../lib/people-workspace/store";
import { optionsFor, readSuggestions } from "../lib/suggested-replies";
import { getSetting } from "../lib/sql";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyPeopleCommand, flowRevision, requestPeopleDiscovery } from "../lib/people-workspace/actions";
import { istDate } from "../lib/ist";
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { openDatabase } from "../lib/db";
import { setSetting } from "../lib/sql";
import { peopleSnapshot, queuedPeople, discoverSnapshot } from "../lib/people-workspace/store";
import { localSearch } from "../lib/people-workspace/search";
import { Insights } from "../components/people-workspace/insights";
import type { PoolFile } from "../lib/network5";
const now=new Date("2026-11-30T09:00:00Z");
function fixture(){
 const db=openDatabase(":memory:");
 for(let i=1;i<=6;i++)db.prepare("INSERT INTO people(id,name,handle,profile_url,created_at,updated_at) VALUES (?,?,?,?,?,?)").run(i,"Fixture "+i,"fixture"+i,"https://x.com/fixture"+i,"2026-11-20","2026-11-20");
 for(const [id,queue] of [[1,"to_reply"],[2,"dormant"],[3,"to_reply"],[4,"waiting"]] as const) db.prepare("INSERT INTO people_flow(person_id,queue,post_id,post_text,post_url,last_reply_at,post_created_at,entered_on) VALUES (?,?,?,?,?,?,?,?)").run(id,queue,String(100+id),"A saved post","https://x.com/fixture"+id+"/status/"+(100+id),"2026-11-25","2026-11-25","2026-11-25");
 db.prepare("INSERT INTO taste_signals(signal,handle,reason,at,blocked) VALUES ('skip','fixture3','Never show this person','2026',1)").run();
 db.prepare("INSERT INTO content_journal(day,body,created_at,updated_at) VALUES ('2026-11-30','Knowledge fixture needle','2026','2026')").run();
 db.prepare("INSERT INTO people_history(person_id,action,text,at) VALUES (1,'i_replied','Exact saved reply','2026-11-30T10:00:00+05:30')").run();
 db.prepare("INSERT INTO cadence_exchanges(person_id,exchange_date,side,kind,note) VALUES (1,'2026-11-30','vb','reply','Exact saved reply')").run();
 db.prepare("INSERT INTO cadence(person_id,status,stage) VALUES (6,\'subscribed\',\'conversation\')").run();
 db.prepare("INSERT INTO people_flow(person_id,queue,post_id,post_text,post_url,post_created_at,entered_on) VALUES (6,\'to_reply\',\'106\',\'Stored post\',\'https://x.com/fixture6/status/106\',\'2026-11-29\',\'2026-11-29\')").run();
 return db;
}
test("read-only projection preserves IDs and excludes historical, dormant, blocked and waiting people from queue",()=>{
 const db=fixture();
 const before=JSON.stringify(db.prepare("SELECT * FROM people_flow").all());
 db.exec("PRAGMA query_only=ON");
 const people=peopleSnapshot(db);
 assert.deepEqual(queuedPeople(people).map(p=>p.id),[1]);
 assert.equal(people.find(p=>p.id===6)?.state.stage,"won");
 assert.equal(people.find(p=>p.id===5)?.state.stage,"historical");
 assert.equal(people.find(p=>p.id===3)?.state.stage,"opted_out");
 assert.equal(people.find(p=>p.id===4)?.state.stage,"engaging");
 assert.equal(JSON.stringify(db.prepare("SELECT * FROM people_flow").all()),before);
 assert.throws(()=>db.prepare("DELETE FROM people").run(),/readonly/i);
 const result=localSearch(db,"knowledge fixture");
 assert.equal(result[0].hint,"Journal");
 assert.match(result[0].href,/entry=/);
 assert.deepEqual(localSearch(db,"' OR 1=1 --"),[]);
 db.close();
});
test("Insights distinguishes explicit confirmations, imported history and provider records",()=>{
 const db=fixture();db.exec("PRAGMA query_only=ON");
 const html=renderToStaticMarkup(createElement(Insights,{db}));
 assert.match(html,/Explicit confirmations in ACC/);
 assert.match(html,/Imported exchanges/);
 assert.match(html,/attribution unavailable/);
 assert.match(html,/Not recorded/);
 assert.equal(peopleSnapshot(db)[0].events.length,2);
 db.close();
});
test("Discover is a read-only filtered projection of cached PR36 feeds",()=>{
 const db=fixture();setSetting(db,"people_reset_at","2026-11-29T00:00:00Z");
 const pool:PoolFile={date:"2026-11-30",generated_at:"2026-11-30T08:00:00Z",pool:Array.from({length:44},(_,i)=>({
  user_id:String(i+40),username:"fresh"+i,name:"Cached fixture",followers:7,score:80,reasons:["Useful"],
  bio:"",matched_terms:[],last_active:"2026-11-29T08:00:00Z",pillar:i<14?"yourself":i<28?"audience":"business",
  recent_post:{id:String(8000+i),url:"https://x.com/fresh"+i+"/status/"+(8000+i),text:"Complete cached post",created_at:"2026-11-29T08:00:00Z"}
 }))};
 const first=pool.pool[0];pool.pool.push({...first});
 pool.pool.push({...first,username:"fixture1"},{...first,username:"fixture3"});
 db.exec("PRAGMA query_only=ON");
 const rows=discoverSnapshot(db,pool,now);
 assert.equal(rows.length,30);assert.equal(new Set(rows.map(p=>p.handle)).size,30);
 for(const pillar of ["yourself","audience","business"])assert.equal(rows.filter(p=>p.topic===pillar).length,10);
 assert.ok(rows.every(p=>p.likes===null));
 assert.deepEqual(discoverSnapshot(db,{...pool,generated_at:"2026-11-28T08:00:00Z"},now),[]);
 assert.deepEqual(discoverSnapshot(db,{...pool,generated_at:"2026-12-01T08:00:00Z"},now),[]);
 assert.deepEqual(discoverSnapshot(db,pool,new Date("2026-12-06T09:00:00Z")),[]);
 db.close();
});

test("unified People actions reuse queue transitions and refuse replay or stale targets", () => {
 const db = fixture();
 const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-people-actions-"));
 const options = { now, outbox: path.join(root, "outbox.jsonl") };
 const flow = db.prepare("SELECT * FROM people_flow WHERE person_id=1");
 const current = () => ({
   personId: 1, postId: "101", revision: flowRevision(flow.get()!),
 });
 try {
   const reply = { action: "reply" as const, ...current(), text: "A real reply I already sent." };
   assert.equal(applyPeopleCommand(db, { ...reply, postId: "999" }, options).ok, false);
   assert.equal(applyPeopleCommand(db, { ...reply, text: "  " }, options).ok, false);
   assert.equal(applyPeopleCommand(db, reply, options).ok, true);
   assert.equal(flow.get()?.queue, "waiting");
   assert.equal(applyPeopleCommand(db, reply, options).ok, false);
   const incoming = { action: "they_replied" as const, ...current() };
   assert.equal(applyPeopleCommand(db, incoming, options).ok, true);
   assert.equal(flow.get()?.queue, "keep");
   assert.equal(applyPeopleCommand(db, incoming, options).ok, false);
   db.prepare("UPDATE people_flow SET queue='dm_review' WHERE person_id=1").run();
   const dm = { action: "dm_started" as const, ...current() };
   assert.equal(applyPeopleCommand(db, dm, options).ok, true);
   assert.equal(flow.get()?.queue, "in_conversation");
   assert.equal(applyPeopleCommand(db, dm, options).ok, false);
   assert.equal(fs.readFileSync(options.outbox, "utf8").trim().split("\n").length, 3);
 } finally {
   db.close();
 }
});

test("cached discovery accepts once, respects pause and retains post skips and safety blocks", () => {
 const db = fixture();
 const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-people-discovery-"));
 const post = (id: string, handle: string, author = id) => ({
   user_id: author, username: handle, name: "Discovery fixture", followers: 12, score: 79,
   bio: "", reasons: [], pillar: "business", last_active: "", matched_terms: [],
   recent_post: { id, url: "https://x.com/" + handle + "/status/" + id, text: "A complete cached post", created_at: "2026-11-29T08:00:00Z" },
 });
 const original = post("500", "approved");
 const skip = post("501", "skipone");
 const block = post("502", "blockedone");
 const pool = { date: istDate(now), generated_at: "2026-11-30T08:00:00Z", pool: [original, skip, block] };
 const options = { now, pool, outbox: path.join(root, "outbox.jsonl") };
 const fields = { batch: pool.generated_at };
 try {
   assert.equal(applyPeopleCommand(db, { action: "accept", postId: "500", ...fields }, options).ok, false);
   setSetting(db, "discovery_hold", "0");
   assert.equal(applyPeopleCommand(db, { action: "accept", postId: "500", batch: "stale" }, options).ok, false);
   assert.equal(applyPeopleCommand(db, { action: "accept", postId: "500", ...fields }, options).ok, true);
   assert.equal(applyPeopleCommand(db, { action: "accept", postId: "500", ...fields }, options).ok, false);
   assert.equal(applyPeopleCommand(db, { action: "dismiss", postId: "501", reason: "Off-topic", ...fields }, options).ok, true);
   assert.equal(applyPeopleCommand(db, { action: "dismiss", postId: "502", reason: "Never show this person", ...fields }, options).ok, true);
   const updated = { ...pool, pool: [skip, post("503", "skipone", "501"), post("504", "renamedblocked", "502")] };
   assert.deepEqual(discoverSnapshot(db, updated, now).map(item => item.tweetId), ["503"]);
   assert.equal(db.prepare("SELECT count(*) n FROM people_flow WHERE post_id='500'").get()?.n, 1);
 } finally {
   db.close();
 }
});

test("an explicit discovery request is held, deduplicated and reports HTTP failure without retrying", async () => {
 const db = fixture();
 const env = { ACC_ROUTINE_WEBHOOK_URL: "https://example.test/hook", ACC_ROUTINE_WEBHOOK_KEY: "fixture" };
 let calls = 0;
 const denied: typeof fetch = async () => { calls++; return new Response(null, { status: 503 }); };
 try {
   assert.equal((await requestPeopleDiscovery(db, env, denied, "2026-11-30")).ok, false);
   assert.equal(calls, 0);
   setSetting(db, "discovery_hold", "0");
   const response = await requestPeopleDiscovery(db, env, denied, "2026-11-30");
   assert.match(response.message, /rejected/);
   assert.match((await requestPeopleDiscovery(db, env, denied, "2026-11-30")).message, /already requested/);
   assert.equal(calls, 1);
   const delivered: typeof fetch = async (_url, options) => {
     calls++;
     assert.equal(JSON.parse(String(options?.body)).kind, "network_batch");
     return new Response("ok");
   };
   const results = await Promise.all([requestPeopleDiscovery(db, env, delivered, "2026-12-01"), requestPeopleDiscovery(db, env, delivered, "2026-12-01")]);
   assert.equal(results.filter(result => result.ok).length, 1);
   assert.equal(calls, 2);
 } finally {
   db.close();
 }
});

test("unified refresh joins split discovery deliveries and imports replies, DMs and follow-ups without dispatch", async () => {
 const db = fixture();
 const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-people-results-"));
 const repo = path.join(root, "data", "sync-repo"), feedDir = path.join(repo, "feed");
 const stamp = "2026-11-30T08:20:00Z";
 const postId = "7001";
 const issue = (name: string, body: object) => ({ title: "acc-feed/" + name + ".json", body: JSON.stringify(body) });
 const pool = issue("network5_pool", { generated_at: stamp, date: "2026-11-30", pool: [{
   user_id: "99", username: "delivered", name: "Delivered example", pillar: "business", score: 80, reasons: [],
   recent_post: { id: postId, url: "https://x.com/delivered/status/" + postId, text: "Delivered post.", created_at: "2026-11-30T08:00:00Z" },
 }] });
 let showSuggestions = false, pulls = 0;
 let replyStamp = stamp, replyId = "7002";
 const fetchImpl: typeof fetch = async (input, init) => {
   const url = new URL(String(input));
   assert.equal(url.hostname, "api.github.com");
   assert.equal(init?.method || "GET", "GET");
   if (url.searchParams.has("page")) {
     return Response.json(showSuggestions ? [issue("suggested_replies", {
       generated_at: stamp, date: "2026-11-30", by_post_id: { [postId]: { options: ["Suggestion for delivered post"] } },
     })] : []);
   }
   return Response.json([pool, issue("vb_replies_sync", {
     generated_at: replyStamp, replies_to_vb: [{ post_id: replyId, author: { username: "fixture4" }, text: "Incoming reply " + replyId, created_at: replyStamp },
       { post_id: "7099", author: { username: "fixture3" }, text: "Blocked reply", created_at: replyStamp }],
   }), issue("my_posts", { generated_at: stamp, posts: [] })], { headers: { link: '<https://api.github.com/page/2>; rel="next"' } });
 };
 const runner = {
   ensure() {},
   pullRebase() {
     pulls++;
     fs.mkdirSync(feedDir, { recursive: true });
     fs.writeFileSync(path.join(feedDir, "x_chat_dms.json"), JSON.stringify({ conversations: [{
       conversation_id: "mock-DM", participant: { id: "5", username: "fixture5", name: "DM contact" },
       last_message_at: replyStamp,
       messages: [{ id: replyId === "7002" ? "dm1" : "dm2", sender: "them", text: replyId === "7002" ? "Incoming DM" : "New DM after initial import", created_at: replyStamp }],
     }] }));
   },
   commitEvents() { assert.fail("A feed check must not commit events"); },
   push() { assert.fail("A feed check must not push"); },
 };
 const options = { root, now, runner, fetchImpl, env: { NODE_ENV: "test" as const, GITHUB_TOKEN: "fixture", ACC_ROUTINE_WEBHOOK_URL: "https://example.test/paid" }, outbox: path.join(root, "outbox.jsonl") };
 try {
   setSetting(db, "feed_awaiting", "1");
   setSetting(db, "network_batch_at", "2026-11-30T08:15:00Z");
   setSetting(db, "discovery_hold", "0");
   db.prepare("UPDATE people_flow SET queue='waiting', tries=2, post_created_at='2026-11-29' WHERE person_id=2").run();
   db.prepare("UPDATE people_flow SET tries=2 WHERE person_id=4").run();
   const first = await refreshPeopleResults(db, options);
   assert.match(first.message, /suggestions are still missing/);
   assert.equal(getSetting(db, "feed_awaiting"), "1");
   assert.deepEqual(discoverSnapshot(db, cachedDiscoveryPool(root), now).map(row => row.tweetId), [postId]);
   const records = () => peopleSnapshot(db);
   assert.equal(records().find(row => row.id === 2)?.state.stage, "dormant");
   assert.equal(records().find(row => row.id === 4)?.state.stage, "talking");
   assert.ok(records().find(row => row.id === 4)?.events.some(event => event.text === "Incoming reply 7002"));
   assert.ok(records().find(row => row.id === 5)?.events.some(event => event.text.includes("Incoming DM")));
   assert.equal(db.prepare("SELECT count(*) n FROM people_history WHERE person_id=3").get()?.n, 0);
   showSuggestions = true;
   const second = await refreshPeopleResults(db, options);
   assert.match(second.message, /reply suggestions are ready/);
   assert.equal(getSetting(db, "feed_awaiting"), "0");
   const candidate = cachedDiscoveryPool(root)!;
   const accepted = applyPeopleCommand(db, { action: "accept", postId, batch: stamp }, { now, pool: candidate });
   assert.equal(accepted.ok, true);
   assert.equal(records().find(row => row.id === accepted.personId)?.openTarget?.tweetId, postId);
   assert.deepEqual(optionsFor(postId, readSuggestions(repo, root)), ["Suggestion for delivered post"]);
   assert.equal(db.prepare("SELECT count(*) n FROM people_history WHERE person_id=4").get()?.n, 1);
   replyStamp = "2026-11-30T08:40:00Z";
   replyId = "7003";
   await refreshPeopleResults(db, options);
   assert.equal(records().find(row => row.id === 4)?.state.stage, "dm_sent");
   assert.equal(db.prepare("SELECT count(*) n FROM people_history WHERE person_id=4").get()?.n, 2);
   assert.equal(db.prepare("SELECT count(*) n FROM x_chats").get()?.n, 1);
   const history = records().find(row => row.id === 5)?.events;
   assert.equal(history?.filter(event => event.text.includes("Incoming DM")).length, 1);
   assert.equal(history?.filter(event => event.text.includes("New DM after initial import")).length, 1);
   assert.equal(pulls, 3);
   assert.equal(fs.existsSync(path.join(root, "data", "import", "feed", "my_posts.json")), false);
 } finally { db.close(); }
});
