import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { applyFeedIssues, compactFeedBody, pullAccFeed } from "../lib/feed-issues";
import { myPostSyncStatus } from "../lib/my-post-sync";
import { getSetting, setSetting } from "../lib/sql";
import { tempDb } from "./helpers";

test("My winners merges distinct posts from every matching issue without rolling back newer metrics",async()=>{
  const db=tempDb();
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"acc-my-post-issues-"));
  setSetting(db,"my_posts_requested_at","2026-12-06T08:00:00Z");
  const item=(id:string,views:number)=>({id,views,text:"Synthetic published post "+id,text_state:"full",created_at:"2026-12-05T00:00:00Z"});
  const issue=(generated_at:string,posts:unknown[])=>({title:"acc-feed/my_posts.json",body:JSON.stringify({generated_at,posts})});
  const latest=issue("2026-12-06T08:10:00Z",[item("451",200)]);
  const older=issue("2026-12-06T07:10:00Z",[item("451",100),item("452",50)]);
  const calls:string[]=[];
  const fetchImpl:typeof fetch=async(url)=>{
    calls.push(String(url));
    return calls.length%2 ? Response.json([latest],{headers:{link:'<https://api.github.com/example?page=2>; rel="next"'}}) : Response.json([older]);
  };
  for(let i=0;i<2;i++) {
    const result=await pullAccFeed({db,root,fetchImpl,credential:()=>"fixture",env:{},includeMyPostsPages:true});
    assert.equal(result.error,"");
  }
  assert.match(calls[1],/&page=2$/);
  assert.deepEqual(db.prepare("SELECT id,views FROM content_posts WHERE id IN ('451','452') ORDER BY id").all().map(row=>[row.id,row.views]),[["451",200],["452",50]]);
  assert.equal(db.prepare("SELECT count(*) n FROM published_post_metrics").get()?.n,3);
  assert.equal(getSetting(db,"content_metrics_at"),"2026-12-06T08:10:00Z");
  assert.equal(myPostSyncStatus(db).phase,"imported");
  assert.match(applyFeedIssues([issue("2026-12-06T08:20:00Z",[{...item("453",400),text:""}])],root,db).error,/invalid/u);
  assert.equal(getSetting(db,"content_metrics_at"),"2026-12-06T08:10:00Z");
  db.close();
});

test("reply sync skips the same-title legacy issue and follows pagination to issue 24", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-reply-issues-"));
  const title = "acc-feed/vb_replies_sync.json";
  const legacy = { number:7, title, body:JSON.stringify({generated_at:"2026-12-08T09:10:00Z",vb_replies:[{reply_id:"701"}]}) };
  const current = { number:24, title, body:JSON.stringify({generated_at:"2026-12-08T09:05:00Z",vb_replies:[{reply_id:"2401"}]}) };
  const cache = path.join(root,"data","import","feed","vb_replies_sync.json");
  const calls:string[] = [];
  const fetchImpl:typeof fetch = async input => {
    calls.push(String(input));
    return calls.length === 1 ? Response.json([legacy],{headers:{link:'<https://api.github.com/example?page=2>; rel="next"'}}) : Response.json([current]);
  };
  const result = await pullAccFeed({root,fetchImpl,env:{},credential:()=>"fixture",onlyIssues:[title]});
  assert.deepEqual(result.applied,[title]);
  assert.equal(calls.length,2);
  assert.match(calls[1],/&page=2$/);
  assert.deepEqual(JSON.parse(fs.readFileSync(cache,"utf8")),JSON.parse(current.body));
  assert.deepEqual(applyFeedIssues([legacy],root).applied,[]);
  assert.deepEqual(JSON.parse(fs.readFileSync(cache,"utf8")),JSON.parse(current.body));
});

test("issue bodies apply when newer, skip when stale, and a missing token fetches nothing", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "acc-feed-"));
  const suggestions = path.join(root, "data", "suggested_replies.json");
  fs.mkdirSync(path.dirname(suggestions), { recursive: true });
  fs.writeFileSync(suggestions, JSON.stringify({
    generated_at: "2026-11-22T08:00:00+05:30",
    date: "2026-11-22",
    by_post_id: { "1": { handle: "ada", options: ["Keep this"] } },
  }));
  const stale = applyFeedIssues([{
    title: "acc-feed/suggested_replies.json",
    body: JSON.stringify({ generated_at: "2026-11-22T07:00:00+05:30", date: "2026-11-22", by_post_id: { "2": { handle: "bea", options: ["Too old"] } } }),
  }], root);
  assert.deepEqual(stale.applied, []);
  assert.equal(JSON.parse(fs.readFileSync(suggestions, "utf8")).by_post_id["2"], undefined);
  const fresh = applyFeedIssues([{
    title: "acc-feed/suggested_replies.json",
    body: JSON.stringify({ generated_at: "2026-11-22T09:00:00+05:30", date: "2026-11-22", by_post_id: { "2": { handle: "bea", options: ["Add this"] } } }),
  }, {
    title: "acc-feed/network5_pool.json",
    body: JSON.stringify({ generated_at: "2026-11-22T09:00:00+05:30", date: "2026-11-22", pool: [] }),
  }], root);
  assert.deepEqual(fresh.applied, ["acc-feed/suggested_replies.json", "acc-feed/network5_pool.json"]);
  const merged = JSON.parse(fs.readFileSync(suggestions, "utf8"));
  assert.equal(merged.by_post_id["1"].options[0], "Keep this");
  assert.equal(merged.by_post_id["2"].options[0], "Add this");
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "data", "import", "feed", "network5_pool.json"), "utf8")).date, "2026-11-22");
  let called = 0;
  const missing = await pullAccFeed({
    env: {},
    root,
    credential: () => "",
    fetchImpl: async () => {
      called += 1;
      return new Response("[]");
    },
  });
  assert.equal(missing.error, "GitHub token is not set. Nothing was fetched.");
  assert.equal(called, 0);
  const huge = compactFeedBody("acc-feed/vb_replies_sync.json", {
    generated_at: "2026-11-22T09:00:00+05:30",
    vb_replies: Array.from({ length: 800 }, (_, index) => ({ reply_id: String(index), reply_created_at: `2026-11-22T${String(index).padStart(4, "0")}`, reply_text: "x".repeat(200) })),
  });
  assert.ok(huge.length <= 60000);
  assert.equal(JSON.parse(huge).vb_replies[0].reply_created_at > "2026-11-22T0000", true);
});
