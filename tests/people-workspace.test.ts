import { refreshPeopleResults, settleDiscoveryDelivery } from "../lib/people-workspace/sync";
import { cachedDiscoveryPool } from "../lib/people-workspace/store";
import { optionsFor, readSuggestions } from "../lib/suggested-replies";
import { getSetting } from "../lib/sql";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { applyPeopleCommand, flowRevision, replyRevision, requestPeopleDiscovery } from "../lib/people-workspace/actions";
import { rememberPublicReplies } from "../lib/people-workspace/queue";
import { applyVbSync, type VbSyncFile } from "../lib/vb-sync";
import { peopleReplyStatus, readPeopleReplyResult, requestPeopleReply } from "../lib/people-workspace/reply-writer";
import { WRITE_PARENT } from "../lib/notion-write";
import { ingestChats } from "../lib/x-chat";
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
import { XPost } from "../components/people-workspace/x-post";
import type { PoolFile } from "../lib/network5";
const now=new Date("2026-11-30T09:00:00Z");
function fixture(){
 const db=openDatabase(":memory:");
 for(let i=1;i<=6;i++)db.prepare("INSERT INTO people(id,name,handle,profile_url,created_at,updated_at) VALUES (?,?,?,?,?,?)").run(i,"Fixture "+i,"fixture"+i,"https://x.com/fixture"+i,"2026-11-20","2026-11-20");
 for(const [id,queue] of [[1,"to_reply"],[2,"dormant"],[3,"to_reply"],[4,"waiting"]] as const) db.prepare("INSERT INTO people_flow(person_id,queue,post_id,post_text,post_url,last_reply_at,post_created_at,entered_on) VALUES (?,?,?,?,?,?,?,?)").run(id,queue,String(100+id),"A saved post","https://x.com/fixture"+id+"/status/"+(100+id),"2026-11-25","2026-11-25","2026-11-25");
 db.prepare("UPDATE people_flow SET post_created_at='2026-11-30T08:00:00Z' WHERE person_id=1").run();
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
 const people=peopleSnapshot(db,now);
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

test("the queue preserves a completed public exchange and selects the latest actionable reply by exact ID", () => {
 const db = fixture();
 const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-queue-test-"));
 try {
   db.prepare("UPDATE people_flow SET queue='keep', last_reply_at='2026-11-29T00:45:50Z', last_reply_text='Sent earlier' WHERE person_id=1").run();
   const flow = () => db.prepare("SELECT * FROM people_flow WHERE person_id=1").get()!;
   const saved = JSON.stringify(flow());
   const feed: VbSyncFile = {
     generated_at: "2026-12-07T06:00:00Z",
     vb_replies: [{reply_id:"301", in_reply_to_post_id:"101", reply_text:"Sent earlier", reply_url:"https://x.com/VaibhavCreates/status/301",
       reply_created_at:"2026-11-29T00:45:50Z", author:{username:"fixture1"}}],
     replies_to_vb: [
       {post_id:"401", in_reply_to_post_id:"301", text:"Earlier response", url:"https://x.com/fixture1/status/401", created_at:"2026-11-29T01:10:00Z", author:{username:"fixture1"}},
     ],
   };
   const clock = new Date("2026-12-07T07:00:00Z");
   rememberPublicReplies(db, feed);
   rememberPublicReplies(db, feed);
   const person = () => peopleSnapshot(db, clock, { sync: null, pool: null })[0];
   assert.equal(person().state.stage, "talking");
   assert.equal(person().openTarget, null);
   assert.ok(person().events.some(event => event.url.endsWith("/401")));
   assert.ok(person().events.some(event => event.url.endsWith("/301")));
   assert.equal(db.prepare("SELECT count(*) n FROM people_public_replies").get()?.n, 2);
   rememberPublicReplies(db, { generated_at: feed.generated_at, replies_to_vb: [
     {post_id:"402", in_reply_to_post_id:"301", text:"A new unanswered reply", url:"https://x.com/fixture1/status/402", created_at:feed.generated_at, author:{username:"fixture1"}},
     {post_id:"403", in_reply_to_post_id:"999", text:"An unrelated response", url:"https://x.com/fixture1/status/403", created_at:"2026-12-07T06:30:00Z", author:{username:"fixture1"}},
   ]});
   const current = person();
   assert.equal(current.queueKind, "incoming");
   assert.equal(current.openTarget?.tweetId, "402");
   assert.deepEqual(current.replyContext?.map(post => post.id), ["101","301"]);
   const reply = {action:"reply" as const, personId:1, postId:"402", revision:replyRevision(current, flow()), text:"My actual response"};
   const options = {now:clock, outbox:path.join(root,"outbox.jsonl")};
   assert.equal(applyPeopleCommand(db,{...reply, postId:"101"}, options).ok, false);
   assert.equal(applyPeopleCommand(db,reply,options).ok,true);
   assert.equal(applyPeopleCommand(db,reply,options).ok,false);
   assert.equal(person().openTarget,null);
   assert.deepEqual(person().recentThread?.map(post => post.id), ["101","301","402"]);
   assert.equal(JSON.stringify(flow()), saved);
   assert.match(fs.readFileSync(options.outbox, "utf8"), /"source_post_id":"402"/);
 } finally { db.close(); }
});

test("People post cards link to the exact post on X instead of an intent composer", () => {
  const html = renderToStaticMarkup(createElement(XPost,{
    url:"https://twitter.com/fixture1/status/402?s=20",id:"402",text:"The full reply.",hotkey:"o",
  }));
  assert.match(html,/href="https:\/\/x\.com\/fixture1\/status\/402"/u);
  assert.match(html,/data-hotkey="o"/u);
  assert.match(html,/The full reply\./u);
  assert.doesNotMatch(html,/intent\/post/u);
  const mismatch = renderToStaticMarkup(createElement(XPost,{
    url:"https://x.com/fixture1/status/402",id:"403",text:"Unverified link.",
  }));
  assert.doesNotMatch(mismatch,/href=/u);
});

test("a fresh discussion from a known person can replace an old task and only confirmed replies close it", () => {
 const db = fixture();
 try {
   db.prepare("UPDATE people_flow SET queue='keep', last_reply_at='2026-11-25', last_reply_text='Old reply' WHERE person_id=1").run();
   const pool: PoolFile = {date:"2026-11-30",generated_at:"2026-11-30T08:45:00Z",pool:[{
     user_id:"77",username:"fixture1",name:"Fixture 1",followers:7,score:80,reasons:[],bio:"",matched_terms:[],last_active:"2026-11-30T08:40:00Z",
     recent_post:{id:"500",url:"https://x.com/fixture1/status/500",text:"I changed my mind about deliberate practice because I noticed that easier tasks stopped helping me learn after a few weeks.",created_at:"2026-11-30T08:40:00Z"},
   }]};
   const person = () => peopleSnapshot(db, now, {pool})[0];
   db.prepare("INSERT INTO reply_log(post_url,author_handle,post_text,reply_text,status,entry_date,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)")
     .run(pool.pool[0].recent_post.url,"fixture1","Original","An unsent draft","drafted","2026-11-30",now.toISOString(),now.toISOString());
   assert.equal(person().openTarget?.tweetId,"500");
   assert.equal(person().queueKind,"fresh");
   db.prepare("UPDATE reply_log SET status='posted'").run();
   assert.equal(person().openTarget,null);
   assert.equal(peopleSnapshot(db,new Date("2026-12-05T09:00:00Z"),{pool})[0].openTarget,null);
 } finally { db.close(); }
});

test("the queue surfaces a fresh incoming DM and drops the action once my reply is synced", () => {
 const db = fixture();
 try {
   const participant = { id:"55", username:"fixture5", name:"Fixture 5", avatar_url:"", followers_count:0 };
   const incoming = { id:"d1", sender:"them" as const, text:"New conversation", created_at:"2026-11-30T07:00:00Z" };
   const sent = { id:"d2", sender:"vb" as const, text:"My response", created_at:"2026-11-30T08:00:00Z" };
   const chat = { conversation_id:"test-chat", participant, unread:false, exchange_count:1 };
   const save = (last: typeof incoming | typeof sent, messages: (typeof incoming | typeof sent)[]) =>
     ingestChats(db,{conversations:[{ ...chat, last_sender:last.sender, last_message_at:last.created_at, messages }]}, "2026-11-30");
   const person = () => peopleSnapshot(db, now)[4];
   save(incoming, [incoming]);
   assert.equal(person().queueKind, "dm");
   assert.equal(person().state.stage, "in_dms");
   save(sent, [sent]);
   assert.equal(person().queueKind, undefined);
   assert.equal(person().events.length, 2);
 } finally { db.close(); }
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

test("I replied in Discover tracks the person once and verified reciprocation opens the exact public thread", () => {
 const db = fixture();
 const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-public-thread-"));
 const outbox = path.join(root, "outbox.jsonl");
 const rootPost = {id:"9001",url:"https://x.com/reader/status/9001",text:"A complete cached post about creative decisions.",created_at:"2026-11-30T07:00:00Z"};
 const pool: PoolFile = {date:"2026-11-30", generated_at:"2026-11-30T08:00:00Z",pool:[{
   user_id:"900", username:"reader", name:"Reader", followers:10, bio:"", pillar:"yourself", score:50,
   reasons:[], matched_terms:[], last_active:rootPost.created_at, recent_post:rootPost,
 }]};
 try {
   const command = {action:"discover_reply" as const,batch:pool.generated_at,postId:rootPost.id,text:"My published reply"};
   const options = {pool,now,outbox};
   assert.equal(applyPeopleCommand(db,{...command,batch:"stale"},options).ok,false);
   const recorded = applyPeopleCommand(db,command,options);
   assert.ok(recorded.ok && recorded.personId);
   assert.equal(applyPeopleCommand(db,command,options).ok,true);
   const author = {id:"900",username:"reader"};
   const inbound = (post_id: string, created_at: string) => ({
     post_id,created_at,author,in_reply_to_post_id:"9002",url:"https://x.com/reader/status/"+post_id,text:"A thoughtful reply "+post_id,
   });
   const file: VbSyncFile = {generated_at:"2026-11-30T09:12:00Z",vb_replies:[{
     reply_id:"9002",reply_created_at:"2026-11-30T08:59:00Z",reply_text:command.text,reply_url:"https://x.com/VaibhavCreates/status/9002",
     in_reply_to_post_id:rootPost.id,original_post:rootPost,author,
   }],replies_to_vb:[inbound("9003","2026-11-30T09:05:00Z"),inbound("9004","2026-11-30T09:10:00Z")]};
   assert.equal(applyVbSync(db,file,outbox).kept,2);
   assert.equal(applyVbSync(db,file,outbox).kept,0);
   const contact = peopleSnapshot(db,new Date("2026-11-30T09:20:00Z"),{pool:null,sync:null,comments:[]}).find(row=>row.id===recorded.personId);
   assert.equal(contact?.state.stage,"talking");
   assert.equal(contact?.openTarget?.tweetId,"9004");
   assert.deepEqual(contact?.replyContext?.map(item=>item.id),["9001","9002"]);
   assert.equal(db.prepare("SELECT count(*) n FROM people_history WHERE person_id=? AND action='i_replied'").get(recorded.personId)?.n,1);
   assert.equal(db.prepare("SELECT queue FROM people_flow WHERE person_id=?").get(recorded.personId)?.queue,"keep");
   assert.deepEqual(discoverSnapshot(db,pool,now),[]);
 } finally { db.close(); }
});

test("the on-demand writer screens the knowledge brief, sends one private pointer, and recovers only the matching result", async () => {
 const db=fixture();
 const root="aaaa0000-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
 const privateSource="bbbb0000-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
 const briefPage="cccc0000-cccc-4ccc-8ccc-cccccccccccc";
 const resultPage="dddd0000-dddd-4ddd-8ddd-dddddddddddd";
 const notion="Creative decisions and curiosity stay visible when a test leaves room to compare two interpretations.";
 db.prepare("INSERT INTO knowledge_pages(notion_id,title,body,synced_at) VALUES(?,?,?,?)").run(root,"Approved learning",notion,now.toISOString());
 db.prepare("INSERT INTO knowledge_pages(notion_id,title,body,synced_at) VALUES(?,?,?,?)").run(privateSource,"Outside scope","Creative decisions and curiosity. Never send this page.",now.toISOString());
 setSetting(db,"notion_allowlist",root);
 setSetting(db,"notion_sync_graph_v1",JSON.stringify({[root]:{id:root,root,title:"Approved learning",role:"external knowledge",children:[],edited:now.toISOString()}}));
 const post={tweetId:"981",handle:"reader",url:"https://x.com/reader/status/981",text:"What keeps creative decisions and curiosity visible?",context:[
   {id:"971",speaker:"You" as const,url:"https://x.com/VaibhavCreates/status/971",text:"We could compare two interpretations."},
 ]};
 const env={ACC_PEOPLE_REPLY_V1:"1",ACC_NOTION_TOKEN:"fixture",ACC_ROUTINE_WEBHOOK_URL:"https://fixture.invalid/receiver",ACC_ROUTINE_WEBHOOK_KEY:"fixture"};
 let writes=0, dispatch=0, request="", publishedPost="wrong", knowledge="", rejectionCode="";
 const pages=[briefPage,resultPage];
 const canned={public_url:null,archived:false,parent:{page_id:WRITE_PARENT}};
 const send: typeof fetch=async (input,init)=>{
   const url=new URL(String(input));
   if(url.origin==="https://fixture.invalid"){
     dispatch++;
     const wire=JSON.parse(String(init?.body));
     assert.equal(wire.purpose,"people_reply");
     assert.equal(wire.post_id,undefined);
     assert.equal(wire.result_page_id,resultPage);
     assert.equal(wire.brief_bytes, Buffer.byteLength(knowledge));
     assert.equal(wire.brief_sha256, createHash("sha256").update(knowledge).digest("hex"));
     assert.ok(String(init?.body).length<1000);
     request=wire.request_id;
     throw Error("Lost acknowledgement");
   }
   assert.equal(url.origin,"https://api.notion.com");
   if(init?.method==="POST") return Response.json({...canned,id:pages.shift()});
   if(init?.method==="PATCH"){
     writes++;
     knowledge+=JSON.parse(String(init.body)).children[0].code.rich_text.map((r:{text:{content:string}})=>r.text.content).join("");
     return Response.json({});
   }
   if(url.pathname.startsWith("/v1/pages/"))return Response.json({...canned,id:url.pathname.split("/").at(-1)});
   const identity={schema_version:1,contract:"acc.people.reply.v1",request_id:request,post_id:publishedPost};
   const finished=rejectionCode ? {...identity,status:"rejected",error:{code:rejectionCode,detail:"Do not display this provider detail."}}
     : {...identity,status:"completed",reply:"Which decisions did you feel mattered most?",source_ids:["notion:"+root]};
   const block=(plain_text:string)=>({type:"paragraph",paragraph:{rich_text:[{plain_text}]}});
   return Response.json({has_more:false,next_cursor:null,results:[block("```json\n"+JSON.stringify(finished)+"\n```\nACC COMPLETE "+request)]});
 };
 try {
   assert.equal((await requestPeopleReply(db,{...env,ACC_PEOPLE_REPLY_V1:"0"},send,post)).phase,"blocked");
   assert.equal((await requestPeopleReply(db,env,send,post,async()=>"Knowledge is still syncing.")).phase,"failed");
   assert.equal(writes,0);
   const results=await Promise.all([requestPeopleReply(db,env,send,post,async()=>""),requestPeopleReply(db,env,send,post,async()=>"")]);
   assert.deepEqual(results.map(row=>row.phase).sort(),["preparing","waiting"]);
   assert.equal(dispatch,1);
   assert.match(peopleReplyStatus(db,post.tweetId).message || "",/Delivery is unconfirmed/u);
   const brief=JSON.parse(knowledge);
   assert.equal(brief.request_id,request);
   assert.deepEqual(brief.target_post,{id:post.tweetId,handle:post.handle,url:post.url,text:post.text});
   assert.equal(brief.conversation[0].id,"971");
   assert.equal(brief.knowledge_excerpts.find((source:{id:string})=>source.id==="notion:"+root)?.text,notion);
   assert.ok(!knowledge.includes("Never send this page"));
   assert.equal((await readPeopleReplyResult(db,env,send,post.tweetId)).phase,"delayed");
   publishedPost=post.tweetId;
   const ready=await readPeopleReplyResult(db,env,send,post.tweetId);
   assert.equal(ready.phase,"ready");
   assert.equal(ready.sources?.[0].id,"notion:"+root);
   assert.equal((await requestPeopleReply(db,env,send,post)).reply,ready.reply);
   assert.equal(dispatch,1);
   rejectionCode="synthetic_rejection";
   publishedPost="982";
   request="ffffffff-ffff-4fff-8fff-ffffffffffff";
   setSetting(db,"people_reply:982",JSON.stringify({requestId:request,postId:"982",page:resultPage,phase:"waiting",started:Date.now()}));
   const refusal=await readPeopleReplyResult(db,env,send,"982");
   assert.equal(refusal.phase,"failed");
   assert.match(refusal.message || "",/Business Buddy rejected/u);
   assert.doesNotMatch(refusal.message || "",/provider detail/u);
   setSetting(db,"people_reply:983",JSON.stringify({requestId:request,postId:"983",page:resultPage,phase:"waiting",started:Date.now()}));
   publishedPost="";
   assert.equal((await readPeopleReplyResult(db,env,send,"983")).phase,"delayed");
   rejectionCode="invalid_brief";
   const badBrief=await readPeopleReplyResult(db,env,send,"983");
   assert.equal(badBrief.phase,"failed");
   assert.match(badBrief.message || "",/before generating a reply/u);
   assert.equal((await readPeopleReplyResult(db,env,send,post.tweetId)).reply,ready.reply);
   assert.equal(dispatch,1);
 } finally { db.close(); }
});

test("reply status distinguishes an accepted webhook from an unconfirmed delivery", () => {
  const db=fixture();
  const started=Date.parse("2026-11-30T08:30:00Z");
  const job={requestId:"44444444-4444-4444-8444-444444444444",postId:"981",started,phase:"waiting"};
  setSetting(db,"people_reply:981",JSON.stringify(job));
  assert.match(peopleReplyStatus(db,job.postId,started+6*60_000).message || "",/no confirmation/u);
  setSetting(db,"people_reply:981",JSON.stringify({...job,dispatch:{phase:"accepted",at:started,httpStatus:202}}));
  assert.match(peopleReplyStatus(db,job.postId,started+60_000).message || "",/accepted this request/u);
  assert.match(peopleReplyStatus(db,job.postId,started+6*60_000).message || "",/accepted this request, but no reply has arrived/u);
  db.close();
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

test("discovery works without generated suggestions while replies, DMs and follow-ups still import", async () => {
 const db = fixture();
 const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-people-results-"));
 const repo = path.join(root, "data", "sync-repo"), feedDir = path.join(repo, "feed");
 const stamp = "2026-11-30T08:20:00Z";
 const postId = "7001";
 const issue = (name: string, body: object) => ({ title: "acc-feed/" + name + ".json", body: JSON.stringify(body) });
 const pool = issue("network5_pool", { generated_at: stamp, date: "2026-11-30", discovery_mode: "conversation-v1", pool: [{
   user_id: "99", username: "delivered", name: "Delivered example", pillar: "business", score: 80, reasons: [],
   recent_post: { id: postId, url: "https://x.com/delivered/status/" + postId,
     text: "I changed my mind about deliberate practice because I noticed that easier tasks stopped helping me learn after a few weeks.", created_at: "2026-11-30T08:00:00Z" },
 }] });
 let pulls = 0, issueChecks = 0;
 let replyStamp = stamp, replyId = "7002";
 const fetchImpl: typeof fetch = async (input, init) => {
   const url = new URL(String(input));
   assert.equal(url.hostname, "api.github.com");
   assert.equal(init?.method || "GET", "GET");
   assert.equal(url.searchParams.has("page"), false, "A cached suggestion is not a required delivery");
   issueChecks++;
   return Response.json([pool, {...issue("vb_replies_sync", {
     generated_at: replyStamp, replies_to_vb: [{ post_id: replyId, author: { username: "fixture4" }, text: "Incoming reply " + replyId, created_at: replyStamp },
       { post_id: "7099", author: { username: "fixture3" }, text: "Blocked reply", created_at: replyStamp }],
   }),number:24}, issue("my_posts", { generated_at: stamp, posts: [] })], { headers: { link: '<https://api.github.com/page/2>; rel="next"' } });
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
   assert.match(first.message, /Discovery results are available/);
   assert.equal(getSetting(db, "feed_awaiting"), "0");
   assert.deepEqual(discoverSnapshot(db, cachedDiscoveryPool(root), now).map(row => row.tweetId), [postId]);
   const records = () => peopleSnapshot(db, now);
   assert.equal(records().find(row => row.id === 2)?.state.stage, "engaging");
   assert.equal(records().find(row => row.id === 2)?.openTarget, null);
   assert.equal(records().find(row => row.id === 4)?.state.stage, "talking");
   assert.ok(records().find(row => row.id === 4)?.events.some(event => event.text === "Incoming reply 7002"));
   assert.ok(records().find(row => row.id === 5)?.events.some(event => event.text.includes("Incoming DM")));
   assert.equal(db.prepare("SELECT count(*) n FROM people_history WHERE person_id=3").get()?.n, 0);
   const candidate = cachedDiscoveryPool(root)!;
   const accepted = applyPeopleCommand(db, { action: "accept", postId, batch: stamp }, { now, pool: candidate });
   assert.equal(accepted.ok, true);
   assert.equal(records().find(row => row.id === accepted.personId)?.openTarget?.tweetId, postId);
   assert.deepEqual(optionsFor(postId, readSuggestions(repo, root)), []);
   assert.equal(db.prepare("SELECT count(*) n FROM people_history WHERE person_id=4").get()?.n, 1);
   replyStamp = "2026-11-30T08:40:00Z";
   replyId = "7003";
   await refreshPeopleResults(db, options);
   assert.equal(records().find(row => row.id === 4)?.state.stage, "talking");
   assert.equal(db.prepare("SELECT count(*) n FROM people_history WHERE person_id=4").get()?.n, 2);
   assert.equal(db.prepare("SELECT count(*) n FROM x_chats").get()?.n, 1);
   const history = records().find(row => row.id === 5)?.events;
   assert.equal(history?.filter(event => event.text.includes("Incoming DM")).length, 1);
   assert.equal(history?.filter(event => event.text.includes("New DM after initial import")).length, 1);
   assert.equal(pulls, 2);
   assert.equal(issueChecks, 2);
   assert.equal(fs.existsSync(path.join(root, "data", "import", "feed", "my_posts.json")), false);
 } finally { db.close(); }
});

test("a current empty discovery batch completes, but a stale or future batch cannot clear the request", () => {
 const db = fixture();
 const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-empty-discovery-"));
 const folder = path.join(root, "data", "import", "feed");
 fs.mkdirSync(folder, { recursive: true });
 const savePool = (stamp: string, mode = "conversation-v1") => fs.writeFileSync(path.join(folder, "network5_pool.json"), JSON.stringify({
   generated_at: stamp, date: "2026-11-30", discovery_mode: mode, pool: [],
 }));
 try {
   setSetting(db, "network_batch_at", "2026-11-30T08:15:00Z");
   setSetting(db, "people_discovery_refresh_at", "2026-11-30T08:10:00Z");
   setSetting(db, "feed_awaiting", "1");
   for (const [stamp, mode] of [["2026-11-30T08:14:00Z"], ["2026-11-30T09:01:00Z"], ["2026-11-30T08:20:00Z", "legacy"]]) {
     savePool(stamp, mode);
     assert.match(settleDiscoveryDelivery(db, ["acc-feed/network5_pool.json"], { root, now }), /No newer/);
     assert.equal(getSetting(db, "feed_awaiting"), "1");
   }
   savePool("2026-11-30T08:20:00Z");
   assert.match(settleDiscoveryDelivery(db, [], { root, now }), /completed.*No recommendations/);
   assert.equal(getSetting(db, "feed_awaiting"), "0");
 } finally {
   db.close();
 }
});
