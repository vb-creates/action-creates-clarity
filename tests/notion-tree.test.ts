import assert from "node:assert/strict";
import test from "node:test";
import { tempDb } from "./helpers";
import { checkKnowledgeForTask, listKnowledge, refreshNotionNotes, retrieve, saveAllowlist, syncAllowlist } from "../lib/knowledge";
import { knowledgeIndex, knowledgePageCount } from "../lib/notion-tree";
import { getSetting } from "../lib/sql";
import { CALENDAR_DATABASE_ID, VOICE_PAGE_ID } from "../lib/seed";
import { WRITE_PARENT } from "../lib/notion-write";
import { applyOutliers, saveJournal } from "../lib/content";
import { useStudyExample } from "../lib/study-writer";
import { acceptWriteSample, cachedSample } from "../lib/write-sample";

test("knowledge task waits for a shared refresh and the new workspace page is searchable without any writer call",async()=>{
  const db=tempDb();
  const root="70000000-1234-1234-1234-000000000001";
  const discovered="70000000-1234-1234-1234-000000000002";
  const env={ACC_NOTION_TOKEN:"fixture"};
  let searches=0;
  let resume:()=>void=()=>{};
  const clock=new Date();
  const stopped=new Promise<void>(resolve=>{resume=resolve;});
  const page=(id:string,title:string)=>({id,object:"page",parent:{type:"workspace",workspace:true},last_edited_time:clock.toISOString(),title:[{plain_text:title}]});
  saveAllowlist(db,root+"\n*");
  const local:typeof fetch=async(input,init)=>{
    const url=new URL(String(input));
    assert.equal(url.origin,"https://api.notion.com");
    if (url.pathname==="/v1/search") {
      searches++;
      await stopped;
      return Response.json({results:[page(root,"Book notes"),page(discovered,"New arpeggio notebook")]});
    }
    assert.equal(init?.method,"GET");
    assert.match(url.pathname,/\/blocks\/.+\/children$/);
    return Response.json({results:[{type:"paragraph",paragraph:{rich_text:[{plain_text:url.pathname.includes(discovered) ? "Arpeggio practice improves rhythmic control." : "This page does not discuss that topic."}]}}]});
  };
  const background=refreshNotionNotes(db,env,local);
  const task=checkKnowledgeForTask(db,env,local,5);
  assert.match(await task,/updating.*Nothing was sent/);
  assert.equal(searches,1);
  resume();
  assert.equal((await background).reason,"ok");
  assert.equal(await checkKnowledgeForTask(db,env,local),"");
  assert.equal(searches,1);
  assert.equal(retrieve(db,"arpeggio")[0]?.notionId,discovered);
  saveAllowlist(db,root);
  assert.equal(retrieve(db,"arpeggio").some(hit=>hit.notionId===discovered),false);
  db.close();
});

test("a rotating body check finds a nested edit with an unchanged page timestamp and skips an inaccessible root",async()=>{
  const db=tempDb();
  const root="71000000-1234-1234-1234-000000000001";
  const leaf="71000000-1234-1234-1234-000000000002";
  const gone="71000000-1234-1234-1234-000000000003";
  const toggle="71000000-1234-1234-1234-000000000004";
  saveAllowlist(db,root+"\n"+gone);
  let body="Old observation", lost=false, leafReads=0;
  const local:typeof fetch=async input=>{
    const path=new URL(String(input)).pathname;
    if (lost && path.endsWith("/"+gone)) return new Response(null,{status:404});
    if (path.includes("/pages/")) return Response.json({id:path.split("/").at(-1),last_edited_time:"2026-01-01T00:00:00Z"});
    if (path.includes(root)) return Response.json({results:[{id:leaf,type:"child_page"}]});
    if (path.includes(leaf)) {leafReads++;return Response.json({results:[{id:toggle,type:"toggle",has_children:true}]});}
    return Response.json({results:[{type:"paragraph",paragraph:{rich_text:[{plain_text:body}]}}]});
  };
  const sync=(iso:string)=>syncAllowlist(db,{ACC_NOTION_TOKEN:"fixture"},local,new Date(iso));
  await sync("2026-12-01T00:00:00Z");
  body="Updated arpeggio insight";
  await sync("2026-12-01T00:15:00Z");
  assert.equal(leafReads,1);
  lost=true;
  await sync("2026-12-02T01:00:00Z");
  assert.equal(leafReads,2);
  assert.equal(retrieve(db,"arpeggio")[0]?.notionId,leaf);
  assert.equal(knowledgeIndex(db).eligible(gone),false);
  assert.ok(db.prepare("SELECT 1 FROM knowledge_pages WHERE notion_id=?").get(gone));
  assert.equal(getSetting(db,"notion_notes_status"),"partial");
  db.close();
});

test("approved knowledge traversal paginates, rechecks children, and publishes only complete snapshots", async () => {
  const db = tempDb();
  const root = VOICE_PAGE_ID;
  const uuid = (n: number) => "10000000-1234-1234-1234-" + String(n).padStart(12, "0");
  const child = uuid(2), database = uuid(3), entry = uuid(4), toggle = uuid(5), newChild=uuid(7);
  const sourceUrl = (id: string) => "https://www.notion.so/" + id.replaceAll("-", "");
  saveAllowlist(db, root);
  let revision = 1, fail = false, removed = false, added = false;
  const reads: string[] = [];
  const rich = (text: string) => [{ plain_text: text }];
  const page = (id: string, title: string) => ({
    id, url: sourceUrl(id), last_edited_time: String(id === child ? revision : 1),
    properties: { Name: { title: rich(title) } }
  });
  const paragraph = (text: string) => ({ type: "paragraph", paragraph: { rich_text: rich(text) } });
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input)), path = url.pathname.slice(3);
    reads.push(path);
    if (path === "/pages/" + root) return Response.json(page(root, "Voice"));
    if (path === "/pages/" + child) return Response.json(page(child, "Revision notes"));
    if (path === "/pages/" + newChild) return Response.json(page(newChild,"New transcript"));
    if (path === "/databases/" + database) return Response.json({ title: rich("Evidence log"), url: sourceUrl(database), data_sources: [{ id: uuid(6), name: "Entries" }] });
    if (path === "/data_sources/" + uuid(6) + "/query") {
      if (fail) return new Response("", { status: 503 });
      assert.equal(init?.method, "POST");
      const cursor = JSON.parse(String(init.body)).start_cursor;
      return Response.json(cursor ? { results: [], has_more: false } : {
        results: removed ? [] : [{
          ...page(entry, "Interview"),
          properties: { ...page(entry, "Interview").properties, "Evidence type": { select: { name: "Documented founder experience" } } }
        }],
        has_more: true, next_cursor: "second"
      });
    }
    let rows: unknown[];
    if (path === "/blocks/" + root + "/children") {
      if (!url.searchParams.has("start_cursor")) return Response.json({ results: [{ type: "toggle", id: toggle, has_children: true }], has_more: true, next_cursor: "next" });
      rows = [{ type: "child_database", id: database }];
    } else if (path === "/blocks/" + toggle + "/children") rows = [paragraph("Revision guidance"), { type: "child_page", id: child }, ...(added ? [{type:"child_page",id:newChild}] : [])];
    else if (path === "/blocks/" + child + "/children") rows = [paragraph("Revision technique " + revision)];
    else if (path === "/blocks/" + newChild + "/children") rows = [paragraph("An approved descendant added without an edit timestamp change.")];
    else if (path === "/blocks/" + entry + "/children") rows = [paragraph("I recorded a revision interview.")];
    else throw Error("Unexpected fixture endpoint " + path);
    return Response.json({ results: rows });
  };
  const sync = () => syncAllowlist(db, { ACC_NOTION_TOKEN: "fixture" }, fetchImpl);
  assert.equal(await sync(), 3);
  assert.equal(knowledgePageCount(db), 3);
  const index = knowledgeIndex(db);
  assert.equal(index.graph[entry].parent, database);
  assert.equal(index.graph[database].parent, root);
  assert.equal(index.graph[child].url, sourceUrl(child));
  assert.equal(index.graph[child].role, "writing guidance");
  assert.equal(index.graph[entry].role, "documented founder experience");
  reads.length = 0;
  added = true;
  await sync();
  assert(knowledgeIndex(db).eligible(newChild));
  assert(reads.includes("/blocks/"+root+"/children"));
  assert(!reads.includes("/blocks/"+child+"/children"));
  const lastSuccess = getSetting(db, "notion_last_success");
  revision++; fail = true;
  await assert.rejects(sync(), /503/);
  assert.equal(getSetting(db, "notion_last_success"), lastSuccess);
  assert.equal(listKnowledge(db).find(p => p.notionId === child)?.body, "Revision technique 1");
  fail = false;
  await sync();
  assert.equal(listKnowledge(db).find(p => p.notionId === child)?.body, "Revision technique 2");
  const link = "https://x.com/thedankoe/status/849294";
  applyOutliers(db, [{ handle: "thedankoe", link, text: "Revision technique", format: "short post" }]);
  saveJournal(db, "I keep revision notes.");
  let requestId = "";
  const draft = await useStudyExample(db, { ACC_ROUTINE_WEBHOOK_URL: "https://fixture.invalid", ACC_ROUTINE_WEBHOOK_KEY: "fixture" }, async (_, init) => {
    const body = JSON.parse(String(init?.body));
    requestId = body.request_id;
    const selected = body.study_draft.notion_sources.find((s: { id: string }) => s.id === "notion:" + child);
    assert.equal(selected.role, "writing guidance");
    assert.equal(selected.url, sourceUrl(child));
    return new Response(null, { status: 202 });
  }, link);
  assert.ok(acceptWriteSample(db, { generated_at: "", request_id: requestId, pattern: "fixture", draft_format: "short_post", sample: "Revision takes practice.", sources: ["notion:" + child] }).matched);
  assert.deepEqual(cachedSample(db, "study-outline:" + draft)?.sources, ["Notion · Voice / Revision notes"]);
  const secondLink = link + "1";
  applyOutliers(db, [{ handle: "thedankoe", link: secondLink, text: "Revision technique", format: "short post" }]);
  const second = await useStudyExample(db, { ACC_ROUTINE_WEBHOOK_URL: "https://fixture.invalid", ACC_ROUTINE_WEBHOOK_KEY: "fixture" }, async (_, init) => {
    requestId = JSON.parse(String(init?.body)).request_id;
    return new Response(null, { status: 202 });
  }, secondLink);
  assert.equal(acceptWriteSample(db, {
    generated_at: "", request_id: requestId, pattern: "fixture", draft_format: "short_post",
    sample: "I grew my audience through revision.", sources: ["notion:" + child]
  }).matched, false);
  assert.equal(cachedSample(db, "study-outline:" + second), null);
  removed = true;
  await sync();
  assert(!knowledgeIndex(db).eligible(entry));
  saveAllowlist(db, uuid(9));
  assert(!knowledgeIndex(db).eligible(child));
});

test("workspace knowledge paginates search and preserves nested structure while excluding operational material", async () => {
  const db=tempDb();
  const id=(n:number)=>"30000000-2222-4333-8444-"+String(n).padStart(12,"0");
  const root=id(1), child=id(2), database=id(3), source=id(4), entry=id(5), transport=id(6),
    archived=id(7), calendarSource=id(8), orphan=id(9), inaccessible=id(10), nested=id(11), toggle=id(12), operational=id(13);
  const parent=(type:string,value?:string)=>({type,[type]:value || true});
  const credentialRoot=id(14), credentialChild=id(15);
  const page=(id:string,title:string,where=parent("workspace"))=>({
    id,object:"page",parent:where,last_edited_time:"2026-01-01",
    properties:{title:{type:"title",title:[{plain_text:title}]}},
  });
  const rootPage=page(root,"Reading");
  const childPage=page(child,"Philosophy",parent("page_id",root));
  const entryPage=page(entry,"Case study",parent("data_source_id",source));
  const nestedPage=page(nested,"Psychology",parent("block_id",toggle));
  saveAllowlist(db, "*\n"+root);
  assert.throws(()=>saveAllowlist(db,Array.from({length:41},(_,i)=>id(100+i)).join("\n")),/40 Notion allowlist lines/);
  const calls:string[]=[];
  let attempts=0;
  const fetchImpl:typeof fetch=async (url,init)=>{
    const parsed=new URL(String(url)), path=parsed.pathname.slice(3);
    calls.push(path);
    const response=(results:unknown[])=>Response.json({results,has_more:false});
    if(path==="/search") {
      if (attempts++<5) return new Response(null,{status:429,headers:{"Retry-After":"0"}});
      assert.equal(init?.method,"POST");
      return JSON.parse(String(init?.body)).start_cursor ? response([
        {id:source,object:"data_source",parent:parent("database_id",database)},
        {id:calendarSource,object:"data_source",parent:parent("database_id",CALENDAR_DATABASE_ID)},
        page(orphan,"A directly shared page",parent("page_id",inaccessible)), entryPage, nestedPage,
        page(operational,"ACC brief 54444444-5555-4666-8777-888888888888"),
      ]) : Response.json({results:[
        rootPage,childPage,page(WRITE_PARENT,"Private transport"),
        page(transport,"Old result",parent("page_id",WRITE_PARENT)),{...page(archived,"Archived notes"),archived:true},
        page(credentialRoot,"API keys"),page(credentialChild,"Reference notes",parent("page_id",credentialRoot)),
      ],has_more:true,next_cursor:"next"});
    }
    if(path==="/pages/"+inaccessible) return new Response(null,{status:404});
    for(const item of [rootPage,childPage,nestedPage]) if(path==="/pages/"+item.id) return Response.json(item);
    if(path==="/blocks/"+toggle) return Response.json({id:toggle,object:"block",parent:parent("page_id",root)});
    if(path==="/databases/"+database) return Response.json({id:database,object:"database",parent:parent("page_id",root),data_sources:[{id:source}],title:[{plain_text:"Reading log"}]});
    if(path==="/data_sources/"+source+"/query") return response([entryPage]);
    if(path==="/blocks/"+root+"/children") return response([
      {type:"child_page",id:child},{type:"child_database",id:database},{type:"toggle",id:toggle,has_children:true},
    ]);
    if(path==="/blocks/"+toggle+"/children") return response([{type:"child_page",id:nested}]);
    if([child,entry,nested,orphan].some(id=>path==="/blocks/"+id+"/children"))
      return response([{type:"paragraph",paragraph:{rich_text:[{plain_text:"A distinct, authorized source."}]}}]);
    throw Error("Unexpected fixture request "+path);
  };
  const sync=()=>syncAllowlist(db,{ACC_NOTION_TOKEN:"fixture"},fetchImpl);
  assert.equal(await sync(),5);
  const index=knowledgeIndex(db);
  assert.deepEqual([...index.roots].sort(),[root,orphan].sort());
  for(const page of [root,child,entry,nested,orphan]) assert.ok(index.eligible(page));
  for(const page of [database,WRITE_PARENT,transport,CALENDAR_DATABASE_ID,archived,operational,credentialRoot,credentialChild]) assert.ok(!index.eligible(page));
  assert.equal(index.graph[nested].root,root);
  assert.equal(index.graph[entry].parent,database);
  assert.equal(calls.filter(path=>path==="/search").length,7);
  calls.length=0;
  assert.equal(await sync(),5);
  assert.ok(calls.includes("/blocks/"+root+"/children"));
  assert.ok(![child,entry,nested].some(id=>calls.includes("/blocks/"+id+"/children")));
  saveAllowlist(db,root);
  assert.ok(!knowledgeIndex(db).eligible(orphan));
  calls.length=0;
  assert.equal(await sync(),4);
  assert.ok(!calls.includes("/search"));
});
