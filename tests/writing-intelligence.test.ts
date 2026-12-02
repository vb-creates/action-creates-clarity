import test from "node:test";
import { createHash } from "node:crypto";
import { VOICE_PAGE_ID, WRITING_PAGE_ID } from "../lib/seed";
import { saveAllowlist } from "../lib/knowledge";
import { WRITE_PARENT } from "../lib/notion-write";
import { loadPrivateOutline, pendingSample, readSampleLive, releaseWriteSlot, retryStudyStatus } from "../lib/write-sample";
import assert from "node:assert/strict";
import { tempDb } from "./helpers";
import { LEARNING_BRIEF_BYTES, writingLearning, learningError } from "../lib/writing-learning";
import { studyTerms } from "../lib/study-outline";
import { reviewWriting, linkWritingSend } from "../lib/writing-events";
import { saveStudyDraft } from "../lib/study";
import { recordSent, applyMyPosts } from "../lib/content";
import { saveSample } from "../lib/write-sample";
import { addIdea, saveJournal } from "../lib/content";
import { scopeEvidence,selectScope,type Editorial } from "../lib/editorial-scope";
import { approveEarlierStudyDraft,MISSING_LEARNING_SCOPE,studyWriteNote,selectStudyDraft,generateStudyDraft } from "../lib/study-writer";
import { normalizePreferences } from "../lib/write-controls";
import { acceptStudyFeed } from "../lib/study-feed";
import { checkV3,type SentV3 } from "../lib/study-v3-result";
import { founderPassages,packV3 } from "../lib/study-v3";
import { parseWriteSample } from "../lib/feed-issues";
import { acceptWriteSample,cachedSample,resendEditorial } from "../lib/write-sample";
import { validDesign } from "../lib/card-design";
import { editorVersion } from "../lib/write-editor";
import { requestWriteSample } from "../lib/write-sample";

const rev="00419828-8eed-485b-b576-8a1fd8d1e012";
const link="https://x.com/thedankoe/status/700";
const row={id:"700",link,handle:"thedankoe",format:"thread",text_state:"full",text:"Ask a reader.",missing:[],
  created_at:"2026-11-20T12:00:00Z",thread_complete:true,thread_posts:["Ask a reader.","Listen carefully.","Explain the next step."].map((text,i)=>({text,link:link.slice(0,-3)+(700+i)}))};
const env={STUDY_WRITE_V:"3",STUDY_WRITE_CONTROLS:"1",STUDY_WRITE_EDITORIAL:"1",ACC_ROUTINE_WEBHOOK_URL:"http://127.0.0.1",ACC_ROUTINE_WEBHOOK_KEY:"fixture"};
const pattern={opening:"Direct question",sentence_form:"Commands",sequence:["Ask","Listen"],closing:"An implication",essential:["Order"],flexible:[]};
const review=Object.fromEntries(["intent","pattern","intellectual_value","synthesis","originality","voice","evidence","presentation","instructions"].map(k=>[k,"pass"]));
const sequence:Editorial={v:1,scope:"sequence",evidence_rev:rev,members:["700","702"]};
function delivery(marker:Editorial,format="short_post",sample="Ask a reader.") {
  return {request_id:rev,generated_at:row.created_at,v:3,status:"ok",controls_version:1,draft_format:format,
    pattern:"Commands",sample,sources:["journal:1"],refs:[],moves:[],dropped:[],claims:[],
    context:{theme:"",topic:"",theme_source:"none",notion_failed:[]},
    insight:{insight:"Listen before deciding.",why_it_matters:"Choose a useful question.",different:"A reader's next decision.",by:["journal:1"],steps:["Ask","Listen"],payoff:"An informed decision."},
    editorial:{...marker,pattern,review}};
}
const sent:SentV3={format:"short_post",founder:["journal:1"],notion:[],creator:"thedankoe",post_id:"700",controls:{version:1,source:"journal",editorial:sequence}};
test("Study revisions, requested subsets, uncertainty and late delivery retain exact identity",async()=>{
  const db=tempDb();
  db.prepare("INSERT INTO study_requests(id,state) VALUES(?,'requested')").run(rev);
  const feed={schema_version:2,request_id:rev,generated_at:"2026-11-20T12:01:00.000Z",
    creator_results:["thedankoe","Tim_Denning","AlexFinn"].map(handle=>({handle,status:"ok"})),rows:[row]};
  assert.ok(acceptStudyFeed(db,feed));
  saveJournal(db,"A reader may have another question.");
  const prefs=normalizePreferences({source:"journal",format:"short_post",editorial:sequence});
  const id=selectStudyDraft(db,env,link,prefs);
  assert.equal(selectStudyDraft(db,env,link,prefs),id);
  assert.notEqual(selectStudyDraft(db,env,link,{...prefs,editorial:{...sequence,members:["701","702"]}}),id);
  assert.notEqual(selectStudyDraft(db,env,link,{...prefs,editorial:{v:1,scope:"root",evidence_rev:rev}}),id);
  assert.notEqual(selectStudyDraft(db,{...env,STUDY_WRITE_EDITORIAL:"0"},link,prefs),id);
  assert.throws(()=>selectStudyDraft(db,env,link,{...prefs,editorial:{...sequence,members:["702","700"]}}));
  const wires:string[]=[];
  const send:typeof fetch=async(_,init)=>{wires.push(String(init?.body));return new Response(null,{status:503});};
  await generateStudyDraft(db,env,send,id);
  const first=JSON.parse(wires[0]);
  assert.deepEqual(first.controls.editorial,sequence);
  assert.ok(await resendEditorial(db,env,send,first.request_id));assert.deepEqual(wires,[wires[0],wires[0]]);
  db.prepare("UPDATE study_drafts SET body='My saved edit',revision=1 WHERE id=?").run(id);
  const result={...delivery(sequence),request_id:first.request_id};
  assert.ok(acceptWriteSample(db,parseWriteSample(JSON.stringify(result))).matched);
  assert.equal(cachedSample(db,"study-outline:"+id)?.requestId,first.request_id);
  assert.equal(db.prepare("SELECT body FROM study_drafts WHERE id=?").get(id)?.body,"My saved edit");
  assert.equal(acceptWriteSample(db,parseWriteSample(JSON.stringify(result))).matched,false);
});
test("suggestions respect scoped evidence, full text and substantive or promotional replies",()=>{
  assert.equal(selectScope(scopeEvidence(row,rev,false)).marker.scope,"sequence");
  const promo={...row,thread_posts:[row.thread_posts[0],{...row.thread_posts[1],text:"Subscribe to the newsletter."}]};
  assert.equal(selectScope(scopeEvidence(promo,rev,false)).format,"short_post");
  promo.thread_posts[1].text="Evidence for the argument: https://example.org/study";
  assert.equal(selectScope(scopeEvidence(promo,rev,false)).marker.scope,"sequence");
  assert.equal(selectScope(scopeEvidence({...row,format:"video",thread_posts:undefined},rev,false)).marker.scope,"accompanying_text");
  assert.throws(()=>selectScope(scopeEvidence({...row,format:"article",thread_posts:undefined,text:"x".repeat(280)},rev,false)));
});
test("editorial reply validates exact sequence, dimensions, insight, and rejects unresolved material failures",()=>{
  const ok=delivery(sequence);
  assert.equal(checkV3(ok,sent),"");
  for(const editorial of [undefined,{...ok.editorial,members:undefined},{...ok.editorial,members:["702","700"]},
    {...ok.editorial,evidence_rev:"wrong"},{...ok.editorial,pattern:{...pattern,rhythm:"extra"}},
    {...ok.editorial,review:{...review,voice:"revised"}},{...ok.editorial,review:{...review,evidence:{outcome:"limited",reason:"Unsupported motive."}}}])
    assert.ok(checkV3({...ok,editorial},sent));
  assert.ok(checkV3({...ok,insight:{...ok.insight,steps:["One"]}},sent));
  assert.equal(checkV3({...ok,editorial:{...ok.editorial,review:{...review,voice:{outcome:"revised",reason:"Removed boilerplate."}}}},sent),"");
});
function notionWritingFixture() {
  const db=tempDb();
  db.prepare("INSERT INTO study_requests(id,state) VALUES(?,'requested')").run(rev);
  assert.ok(acceptStudyFeed(db,{schema_version:2,request_id:rev,generated_at:"2026-11-20T12:01:00.000Z",
    creator_results:["thedankoe","Tim_Denning","AlexFinn"].map(handle=>({handle,status:"ok"})),rows:[row]}));
  const body="Listen 📚 to one reader.\n".repeat(3600)+"The last sentence.";
  saveJournal(db,body,undefined,new Date("2024-01-20T12:00:00Z"));
  addIdea(db,"EXCLUDED IDEA","you");
  const settings={...env,ACC_NOTION_TOKEN:"mock-notion",STUDY_WRITE_NOTION:"1"};
  const id=selectStudyDraft(db,settings,link,normalizePreferences({source:"journal",format:"short_post",editorial:sequence}));
  const briefId="65555555-aaaa-bbbb-cccc-111111111111", resultId="65555555-aaaa-bbbb-cccc-222222222222";
  const mock={brief:"",wires:[] as string[],result:"",complete:"",reads:0,created:0,published:false,markdown:"",http:202,loseAck:false};
  function page(id:string) {
    return Response.json({id,public_url:mock.published?"https://example.org/published":null,archived:false,parent:{page_id:WRITE_PARENT}});
  }
  const send:typeof fetch=async(url,init)=>{
    if (String(url)===env.ACC_ROUTINE_WEBHOOK_URL) {mock.wires.push(String(init?.body));if(mock.loseAck) throw new Error("Lost acknowledgement");return new Response(null,{status:mock.http});}
    assert.equal(new URL(String(url)).origin,"https://api.notion.com");
    assert.equal(new Headers(init?.headers).get("Authorization"),"Bearer mock-notion");
    const path=new URL(String(url)).pathname;
    if (path.endsWith("/pages/"+WRITE_PARENT)) return page(WRITE_PARENT);
    if (path.endsWith("/pages")) return page(++mock.created%2===1 ? briefId : resultId);
    if (path.endsWith("/"+briefId+"/children")) {
      const blocks=JSON.parse(String(init?.body)).children;
      for (const block of blocks) for (const span of block.code.rich_text) {
        assert.ok(span.text.content.length<=1800); mock.brief+=span.text.content;
      }
      return Response.json({});
    }
    if (path.endsWith("/pages/"+resultId)) return page(resultId);
    assert.ok(path.endsWith("/"+resultId+"/children")); mock.reads++;
    if (mock.markdown) return Response.json({results:[{type:"paragraph",paragraph:{rich_text:[
      {plain_text:mock.markdown.slice(0,17)},{plain_text:mock.markdown.slice(17)}]}}],has_more:false,next_cursor:null});
    const last=String(url).includes("start_cursor");
    const code={type:"code",code:{language:"json",rich_text:[{plain_text:mock.result}]}};
    const marker={type:"paragraph",paragraph:{rich_text:[{plain_text:"ACC COMPLETE "+mock.complete}]}};
    return Response.json({results:last?[marker]:mock.result?[code]:[],next_cursor:!last && mock.complete?"next":null,has_more:!last && !!mock.complete});
  };
  return {db,body,settings,id,briefId,resultId,mock,send};
}

test("missing scope recovers the exact original issue delivery into a separate private learning outline",async()=>{
  const {db,settings,mock,send}=notionWritingFixture();
  const learning={...settings,STUDY_WRITE_LEARNING:"1",GITHUB_TOKEN:"fixture"};
  const original={schema_version:2,request_id:rev,generated_at:"2026-11-20T12:01:00.000Z",
    creator_results:["thedankoe","Tim_Denning","AlexFinn"].map(handle=>({handle,status:"ok"})),rows:[row]};
  db.prepare("UPDATE study_sources SET raw=json_remove(raw,'$.acc_scope') WHERE link=?").run(link);
  const id=selectStudyDraft(db,learning,link,normalizePreferences({source:"journal",format:"long_post"}));
  assert.ok(saveStudyDraft(db,id,0,"Keep the original correction."));
  const example=()=>db.prepare("SELECT example FROM study_examples WHERE link=?").get(link)?.example;
  const before=example();
  const calls:string[]=[];
  const fetchMock:typeof fetch=async(url,init)=>{
    if (new URL(String(url)).hostname!=="api.github.com") return send(url,init);
    calls.push(String(url));
    if (String(url).endsWith("/graphql")) return Response.json({data:{repository:{issue:{userContentEdits:{
      nodes:[{deletedAt:null,diff:"-"+JSON.stringify(original)}],pageInfo:{hasNextPage:false,endCursor:null}}}}}});
    if (calls.length===1) return Response.json([],{headers:{link:'<next>; rel="next"'}});
    return Response.json([{title:"acc-feed/outliers.json",number:8,body:JSON.stringify({...original,request_id:"unrelated"})}]);
  };
  const target=await generateStudyDraft(db,learning,fetchMock,id);
  assert.ok(target && target!==id);
  assert.equal(calls.length,3);
  const brief=JSON.parse(mock.brief);
  assert.equal(brief.controls.editorial.evidence_rev,rev);
  assert.equal(brief.format,"long_post");assert.equal(brief.controls.source,"journal");
  assert.equal(brief.writing_learning.v,1);assert.equal(mock.wires.length,1);
  assert.equal(JSON.parse(mock.wires[0]).transport,"notion_write_v1");
  assert.equal(db.prepare("SELECT body FROM study_drafts WHERE id=?").get(id)?.body,"Keep the original correction.");
  assert.equal(before,example());
  await generateStudyDraft(db,learning,fetchMock,id);
  assert.equal(mock.wires.length,1);
});

test("each creator and output format requires an explicit per-generation decision when the original scope is unavailable",async()=>{
  const creators=["thedankoe","Tim_Denning","AlexFinn"];
  const formats=["short_post","long_post","thread","article","video_script","image_post"] as const;
  for(const [i,format] of formats.entries()) {
    const db=tempDb(),handle=creators[i%3],postLink="https://x.com/"+handle+"/status/700";
    const learning={...env,STUDY_WRITE_NOTION:"1",STUDY_WRITE_LEARNING:"1",GITHUB_TOKEN:"fixture"};
    const original={schema_version:2,request_id:rev,generated_at:"2026-11-20T12:01:00.000Z",creator_results:creators.map(handle=>({handle,status:"ok"})),
      rows:[{id:"700",link:postLink,handle,format:"short_post",text_state:"full",text:"Ask a reader.",missing:[],created_at:row.created_at}]};
    db.prepare("INSERT INTO study_requests(id,state) VALUES(?,'requested')").run(rev);
    assert.ok(acceptStudyFeed(db,original));
    db.prepare("UPDATE study_sources SET raw=json_remove(raw,'$.acc_scope')").run();
    const id=selectStudyDraft(db,learning,postLink,normalizePreferences({source:"journal",format}));
    saveJournal(db,"Ask the reader a question and listen.");
    const wires:string[]=[];
    const mock:typeof fetch=async(url,init)=>{
      if(String(url)===env.ACC_ROUTINE_WEBHOOK_URL) {wires.push(String(init?.body));return new Response(null,{status:202});}
      assert.equal(new URL(String(url)).hostname,"api.github.com");
      return Response.json([{title:"acc-feed/outliers.json",body:JSON.stringify({...original,generated_at:"2026-11-21T00:00:00.000Z"})}]);
    };
    await approveEarlierStudyDraft(db,learning,mock,id,"");
    assert.equal(wires.length,0);
    await generateStudyDraft(db,learning,mock,id);
    assert.equal(studyWriteNote(db,id),MISSING_LEARNING_SCOPE);
    await generateStudyDraft(db,learning,mock,id,true);
    assert.equal(pendingSample(db),null);assert.deepEqual(wires,[]);
    assert.equal(db.prepare("SELECT json_extract(raw,'$.acc_scope') scope FROM study_sources").get()?.scope,null);
    await approveEarlierStudyDraft(db,learning,mock,id,"stale-browser-sample");
    assert.equal(wires.length,0);
    await approveEarlierStudyDraft(db,learning,mock,id,"");
    assert.equal(wires.length,1);assert.equal(JSON.parse(wires[0]).format,format);
    await approveEarlierStudyDraft(db,learning,mock,id,"");
    assert.equal(wires.length,1);
    const request=JSON.parse(wires[0]).request_id;
    releaseWriteSlot(db,request,"fixture released");
    await generateStudyDraft(db,learning,mock,id,true);
    assert.equal(studyWriteNote(db,id),MISSING_LEARNING_SCOPE);
    assert.equal(wires.length,1);
  }
});

test("disabled private transport and resending an earlier editorial wire cannot bypass learning",async()=>{
  const {db,id,mock,send,settings}=notionWritingFixture();
  const old={...settings,STUDY_WRITE_NOTION:"0"};
  await generateStudyDraft(db,{...old,STUDY_WRITE_LEARNING:"1"},send,id);
  assert.equal(mock.wires.length,0);assert.match(studyWriteNote(db,id),/private Notion transport/);
  await generateStudyDraft(db,old,send,id,true);
  const uuid=JSON.parse(mock.wires[0]).request_id;
  assert.ok(await resendEditorial(db,{...settings,STUDY_WRITE_LEARNING:"1"},send,uuid));
  assert.equal(mock.wires.length,1);assert.equal(pendingSample(db)?.requestId,uuid);
});
test("saved corrections, decisions and independently verified X outcomes shape a later private brief",async()=>{
  const {db,settings,id,send,mock}=notionWritingFixture();
  await generateStudyDraft(db,settings,send,id);
  const uuid=JSON.parse(mock.wires[0]).request_id,scope="study-outline:"+id;
  const first="Ask a reader.\nExplain the solution.\nStop there.";
  mock.complete=uuid; mock.result=JSON.stringify({...delivery(sequence,"short_post",first),request_id:uuid});
  assert.equal((await readSampleLive(db,settings,send)).phase,"ready");
  const deeper=first.replace("Explain the solution.","Find the assumption behind their question.");
  const saved=deeper.replace("Stop there.","Ask what would change their mind.");
  assert.ok(saveStudyDraft(db,id,0,deeper,uuid)); assert.ok(saveStudyDraft(db,id,1,saved,uuid));
  assert.equal(saveStudyDraft(db,id,0,"Stale",uuid),false);
  assert.ok(saveStudyDraft(db,id,2,saved,uuid));
  assert.deepEqual(db.prepare("SELECT draft,final_text FROM voice_edits WHERE kind='writing_save' ORDER BY id").all().map(r=>[r.draft,r.final_text]),[[first,deeper],[deeper,saved]]);
  assert.throws(()=>reviewWriting(db,"study-outline:999",uuid,"approved"));
  reviewWriting(db,scope,uuid,"approved"); reviewWriting(db,scope,uuid,"approved");
  const approved=writingLearning(db,{mode:"all",allowed:new Set(["journal:1"]),query:"reader",format:"article"});
  assert.ok(approved.brief.editorial.some(e=>e.signal==="approved" && e.sample===first));
  reviewWriting(db,scope,uuid,"rejected","The middle prescribes a solution too early.");
  const eventCount=()=>db.prepare("SELECT count(*) AS n FROM writing_events").get()?.n;
  assert.equal(eventCount(),4);
  linkWritingSend(db,scope,3,uuid,recordSent(db,saved));
  const selection={mode:"all",query:"reader assumption",format:"article",allowed:new Set(["journal:1","post:901"])};
  assert.equal(writingLearning(db,selection).brief.audience.length,0);
  applyMyPosts(db,{posts:[{id:"901",text:saved,text_state:"full",created_at:new Date().toISOString(),likes:0,replies:12}]});
  const knowledge=writingLearning(db,selection);
  assert.deepEqual(knowledge.brief.audience,[{post_id:"post:901",metrics:{likes:0,replies:12}}]);
  assert.equal(knowledge.brief.arguments.find(a=>a.state==="published")?.associated_request,uuid);
  assert.equal(knowledge.brief.arguments.find(a=>a.state==="explored")?.decision,"rejected");
  assert.ok(knowledge.brief.editorial.some(e=>e.after?.includes("assumption")));
  assert.ok(!knowledge.brief.editorial.some(e=>e.signal==="approved"));
  const restricted=writingLearning(db,{...selection,mode:"idea",allowed:new Set(["idea:1"])});
  assert.ok(!JSON.stringify(restricted.brief).includes("assumption"));
  assert.equal(restricted.brief.arguments.length,0);
  const revoked=writingLearning(db,{...selection,allowed:new Set<string>()});
  assert.ok(!JSON.stringify(revoked.brief).includes("prescribes"));
  // The next real entry point is a different outline and output format. All I/O is mocked.
  mock.brief="";mock.result="";mock.complete="";
  const next=selectStudyDraft(db,settings,link,normalizePreferences({source:"auto",format:"long_post",editorial:sequence}));
  await generateStudyDraft(db,{...settings,STUDY_WRITE_LEARNING:"1"},send,next);
  const pointer=JSON.parse(mock.wires[1]),brief=JSON.parse(mock.brief);
  assert.equal(pointer.brief_sha256,createHash("sha256").update(mock.brief).digest("hex"));
  assert.ok(!mock.wires[1].includes("assumption"));
  const byId=(a:{id:string},b:{id:string})=>a.id.localeCompare(b.id);
  const allowed=new Set<string>([...brief.founder_sources.map((s:{id:string})=>s.id),...brief.notion_sources.map((s:{id:string})=>s.id),...(brief.controls.posts||[])]);
  const expected=writingLearning(db,{mode:brief.controls.source,allowed,format:brief.format,budgetBytes:LEARNING_BRIEF_BYTES,
    query:[brief.topic,brief.controls.subject?.text,brief.controls.instructions,brief.project_context,[...studyTerms(brief.creator_text)].join(" ")].filter(Boolean).join(" "),
    focus:[brief.controls.idea,brief.controls.journal,brief.controls.notion].filter((item:string)=>Boolean(item))});
  assert.deepEqual({...brief.writing_learning,editorial:[...brief.writing_learning.editorial].sort(byId),arguments:[...brief.writing_learning.arguments].sort(byId)},
    {...expected.brief,editorial:[...expected.brief.editorial].sort(byId),arguments:[...expected.brief.arguments].sort(byId)});
  assert.doesNotMatch(brief.instructions,/learning_review|Never invent/);
  const receipt=JSON.parse(String(db.prepare("SELECT sent FROM study_write_v3 WHERE request_id=?").get(pointer.request_id)?.sent)).learning;
  const sample="Start with the assumption.\n\nAsk which observation would change your answer.";
  const applied={v:1,editorial_id:receipt.editorial[0],argument_id:receipt.arguments[0],application:"Replaced prescription with a test.",new_perspective:"Identify evidence that could disprove the first answer.",draft_quote:"Start with the assumption."};
  const result={...delivery(sequence,"long_post",sample),request_id:pointer.request_id,learning_review:applied};
  assert.ok(learningError({...result,learning_review:undefined},receipt));
  assert.ok(learningError({...result,learning_review:{...applied,editorial_id:"review:wrong"}},receipt));
  assert.ok(learningError({...result,learning_review:{...applied,application:4}},receipt));
  assert.ok(learningError({...result,learning_review:{...applied,draft_quote:"Fabricated quote."}},receipt));
  assert.ok(learningError({...result,sample:saved},receipt));
  mock.complete=pointer.request_id; mock.result=JSON.stringify(result);
  assert.equal((await readSampleLive(db,settings,send)).phase,"ready");
  assert.equal(cachedSample(db,"study-outline:"+next)?.sample,sample);
  assert.equal(mock.wires.length,2);
});

test("identical generated versions keep independent decisions and untouched versions remain neutral",()=>{
  const db=tempDb(),key="study-outline:42";
  for (const id of ["old","new"]) {
    saveSample(db,key,"Hook","Same original",[],false,id);
    db.prepare("INSERT INTO study_write_v3(request_id,sent,response) VALUES(?,?,?)").run(id,'{"format":"article"}','{"sources":["journal:1"]}');
  }
  reviewWriting(db,key,"old","rejected");reviewWriting(db,key,"old","rejected");
  const knowledge=writingLearning(db,{mode:"all",query:"Same original",format:"short_post",allowed:new Set(["journal:1"])});
  assert.equal(knowledge.brief.editorial.length,1);
  assert.ok(knowledge.brief.arguments.some(a=>a.id==="draft:new" && a.decision==="no recorded decision" && a.usage==="no recorded use"));
  assert.ok(knowledge.brief.arguments.some(a=>a.id==="draft:old" && a.decision==="rejected"));
});
test("private Study generation carries full scoped evidence, recovers a completed C10 draft after rollback and protects edits",async()=>{
  const {db,body,settings,id,briefId,resultId,mock,send}=notionWritingFixture();
  await generateStudyDraft(db,settings,send,id);
  await generateStudyDraft(db,settings,send,id);
  assert.equal(mock.wires.length,1);
  const pointer=JSON.parse(mock.wires[0]);
  assert.deepEqual(Object.keys(pointer).sort(),["brief_bytes","brief_page_id","brief_sha256","kind","request_id","result_page_id","transport"].sort());
  assert.ok(Buffer.byteLength(mock.wires[0])<2048);
  assert.equal(pointer.brief_page_id,briefId);assert.equal(pointer.result_page_id,resultId);
  assert.equal(pointer.brief_sha256,createHash("sha256").update(mock.brief).digest("hex"));
  assert.equal(pointer.brief_bytes,Buffer.byteLength(mock.brief));
  const brief=JSON.parse(mock.brief);
  assert.deepEqual(Object.keys(brief).sort(),["kind","v","request_id","transport","again","post_id","theme","topic","voice","controls",
    "media_basis","creator","format","structure","observations","missing_evidence","instructions","founder_sources","notion_sources",
    "creator_text","creator_link","sequence","posts","founder_voice","method_reference"].sort());
  assert.equal(brief.theme,"");
  assert.match(brief.structure,/No verified breakdown/);
  assert.match(brief.instructions,/Format: short_post/);
  assert.match(brief.instructions,/Length: one short post/);
  assert.doesNotMatch(brief.instructions,/only when it strengthens that argument|Never invent/);
  assert.match(brief.founder_voice,/experienced builder/);
  assert.deepEqual([pointer.transport,pointer.kind,brief.transport,brief.kind,brief.v,brief.creator_link,brief.format],
    ["notion_write_v1","write_sample","notion_write_v1","write_sample",3,link,"short_post"]);
  assert.equal(brief.request_id,pointer.request_id);
  assert.deepEqual(brief.controls.editorial,sequence);
  assert.deepEqual(brief.sequence.map((post:{link:string})=>post.link),[link,row.thread_posts[2].link]);
  assert.equal(brief.creator_text,"Ask a reader.\n\nExplain the next step.");
  assert.ok(brief.founder_sources.some((s:{text:string})=>body.startsWith(s.text) && Buffer.byteLength(s.text)<=5_000 && s.text.length<body.length));
  assert.ok(!mock.brief.includes("EXCLUDED IDEA"));
  const uuid=pointer.request_id;
  const result={...delivery(sequence),request_id:uuid};
  const rollback={...settings,STUDY_WRITE_NOTION:"0"};
  assert.equal(acceptWriteSample(db,parseWriteSample(JSON.stringify(result))).matched,false);
  mock.result=JSON.stringify(result);
  assert.match((await readSampleLive(db,rollback,send)).phase,/^(sent|writing)$/);
  mock.complete=uuid;
  db.prepare("UPDATE study_drafts SET body='Saved manual edit',revision=1 WHERE id=?").run(id);
  const live=await readSampleLive(db,rollback,send);
  assert.equal(live.phase,"ready");assert.equal(live.sample,result.sample);assert.match(live.sources,/Journal #1/);
  assert.equal(cachedSample(db,"study-outline:"+id)?.requestId,uuid);
  assert.equal(db.prepare("SELECT body FROM study_drafts WHERE id=?").get(id)?.body,"Saved manual edit");
  await generateStudyDraft(db,settings,send,id);
  assert.equal(mock.wires.length,1);
});

test("enabling private transport while a legacy job is active preserves the existing request",async()=>{
  const {db,settings,id,send,mock}=notionWritingFixture();
  await generateStudyDraft(db,{...settings,STUDY_WRITE_NOTION:"0"},send,id);
  const legacy=JSON.parse(mock.wires[0]);
  assert.equal(legacy.transport,undefined);
  db.prepare("UPDATE content_sample_requests SET created_at='2020-01-01T00:00:00Z'").run();
  const other=selectStudyDraft(db,settings,link,normalizePreferences({source:"auto",format:"article",editorial:sequence}));
  await generateStudyDraft(db,settings,send,other,true);
  assert.equal(pendingSample(db)?.requestId,legacy.request_id);
  assert.equal(mock.created,0);
  assert.equal(mock.wires.length,1);
});

test("Markdown writer output must contain only complete JSON fences and the matching final paragraph",async()=>{
  const {db,settings,send,id,mock}=notionWritingFixture();
  await generateStudyDraft(db,settings,send,id);
  const uuid=JSON.parse(mock.wires[0]).request_id;
  const sample="Use the literal ```json token.\nThen ask a question.";
  const result={...delivery(sequence,"short_post",sample),request_id:uuid};
  const fence="`".repeat(4);
  const json=JSON.stringify(result,null,2);
  const body=[fence+"json",json,fence].join("\n");
  mock.markdown=body;
  assert.match((await readSampleLive(db,settings,send)).phase,/^(sent|writing)$/);
  mock.markdown=body+"\n\nACC COMPLETE "+rev;
  assert.match((await readSampleLive(db,settings,send)).note,/different request/);
  mock.markdown="Unrelated prose\n"+body+"\n\nACC COMPLETE "+uuid;
  assert.match((await readSampleLive(db,settings,send)).note,/JSON fences/);
  mock.markdown=body+"\n\nACC COMPLETE "+uuid;
  const state=await readSampleLive(db,settings,send);
  assert.equal(state.phase,"ready");
  assert.equal(state.sample,sample);
  assert.equal(mock.wires.length,1);
});

test("private transport rejects through fenced Markdown even when the webhook loses its acknowledgement",async()=>{
  for (const lost of [false,true]) {
    const {db,settings,send,id,mock}=notionWritingFixture();
    mock.http=403;
    mock.loseAck=lost;
    await Promise.all([generateStudyDraft(db,settings,send,id),generateStudyDraft(db,settings,send,id,true)]);
    assert.equal(mock.wires.length,1);
    const requestId=JSON.parse(mock.wires[0]).request_id;
    assert.equal(pendingSample(db)?.requestId,requestId);
    db.prepare("UPDATE content_sample_requests SET created_at='2020-01-01T00:00:00Z'").run();
    assert.equal((await readSampleLive(db,settings,send)).phase,"slow");
    assert.equal(await retryStudyStatus(db,settings,send,requestId),"pending");
    await Promise.all([resendEditorial(db,settings,send,requestId), generateStudyDraft(db,settings,send,id,true)]);
    const other=selectStudyDraft(db,settings,link,normalizePreferences({source:"auto",format:"article",editorial:sequence}));
    await generateStudyDraft(db,settings,send,other);
    assert.equal(pendingSample(db)?.requestId,requestId);
    assert.equal(mock.wires.length,1);
    assert.equal(mock.created,2);
    const detail="Brief integrity check failed. Check the source page.";
    const rejection={v:3,request_id:requestId,generated_at:row.created_at,status:"rejected",error:{code:"transport_error",detail}};
    const json=JSON.stringify(rejection,null,2);
    const split=json.indexOf('"generated_at"');
    const fence="`".repeat(3);
    mock.markdown=[fence+"json",json.slice(0,split),fence,"",fence+"json",json.slice(split),fence,"","ACC COMPLETE "+requestId].join("\r\n");
    await generateStudyDraft(db,settings,send,id,true);
    assert.equal(mock.wires.length,1);
    if (lost) {
      assert.equal(await retryStudyStatus(db,settings,send,requestId),"rejected");
      assert.ok(String(db.prepare("SELECT note FROM study_writes WHERE draft_id=?").get(id)?.note).includes(detail));
    } else {
      const state=await readSampleLive(db,settings,send);
      assert.equal(state.phase,"failed");
      assert.ok(state.note.includes(detail));
    }
    assert.equal(cachedSample(db,"study-outline:"+id),null);
    assert.equal(pendingSample(db),null);
  }
});

test("combined private briefs separate craft from evidence and exclude unsynced knowledge",async()=>{
  const {db,body,settings,mock,send}=notionWritingFixture();
  const unsynced="60000000-1111-2222-3333-444444444444";
  const evidence="61000000-1111-2222-3333-444444444444";
  saveAllowlist(db,[VOICE_PAGE_ID,WRITING_PAGE_ID,evidence,unsynced].join("\n"));
  const voice="1. Voice-learning evidence and boundaries\nSpoken-raw long form: short paragraphs and real inner thought.";
  const methods="1. Methods\nFramework selection [A]: Select one method or none.\nStep 3 — Choose plain form when supported.";
  const passage="Compare two decisions made from the same evidence.";
  const insert=db.prepare(`INSERT INTO knowledge_pages(notion_id,title,url,kind,body,synced_at) VALUES(?,?,?,'note',?,?)
    ON CONFLICT(notion_id) DO UPDATE SET body=excluded.body,synced_at=excluded.synced_at`);
  insert.run(VOICE_PAGE_ID,"Founder writing voice","https://www.notion.so/"+VOICE_PAGE_ID,voice,row.created_at);
  insert.run(WRITING_PAGE_ID,"Dan Koe Writing Intelligence","https://www.notion.so/"+WRITING_PAGE_ID,methods,row.created_at);
  insert.run(evidence,"Evidence","https://www.notion.so/"+evidence,passage,row.created_at);
  insert.run(unsynced,"Unsynced","https://www.notion.so/"+unsynced,"UNSYNCED KNOWLEDGE",null);
  const id=selectStudyDraft(db,settings,link,normalizePreferences({source:"auto",format:"short_post",editorial:sequence}));
  await generateStudyDraft(db,settings,send,id);
  const brief=JSON.parse(mock.brief);
  assert.deepEqual(brief.notion_sources.map((s:{id:string})=>s.id),["notion:"+evidence]);
  assert.ok(!JSON.stringify(brief).includes("UNSYNCED KNOWLEDGE"));
  assert.match(brief.method_reference.voice_long_form,/actual|real inner thought/);
  assert.match(brief.method_reference.writing_methods,/Select one method or none/);
  assert.ok(brief.founder_sources.some((s:{text:string})=>s.text.startsWith("Listen")));
  assert.ok(brief.founder_sources.some((s:{text:string})=>s.text==="EXCLUDED IDEA"));
  assert.equal(mock.wires.length,1);
});

test("a late private result is recovered before one new request for a different outline",async()=>{
  const {db,id,settings,mock,send}=notionWritingFixture();
  await generateStudyDraft(db,settings,send,id);
  const requestId=JSON.parse(mock.wires[0]).request_id;
  db.prepare("UPDATE content_sample_requests SET created_at='2020-01-01T00:00:00Z'").run();
  assert.equal((await readSampleLive(db,settings,send)).phase,"slow");
  const good={...delivery(sequence),request_id:requestId,
    moves:[{n:1,job:"Clarify",device:"Direct command",creator_line:"Ask a reader.",draft_line:"Ask a reader."}]};
  const sent=JSON.parse(String(db.prepare("SELECT sent FROM study_write_v3 WHERE request_id=?").get(requestId)?.sent));
  assert.equal(checkV3(good,sent),"");
  assert.match(checkV3({...good,moves:[{...good.moves[0],creator_line:"Listen carefully."}]},sent),/missing from the selected example/);
  mock.result=JSON.stringify(good); mock.complete=requestId;
  const next=selectStudyDraft(db,settings,link,normalizePreferences({source:"auto",format:"article",editorial:sequence}));
  await generateStudyDraft(db,settings,send,next);
  assert.equal(cachedSample(db,"study-outline:"+id)?.requestId,requestId);
  assert.equal(cachedSample(db,"study-outline:"+next),null);
  assert.equal(mock.wires.length,2);
  assert.equal(pendingSample(db)?.requestId,JSON.parse(mock.wires[1]).request_id);
  assert.equal(pendingSample(db)?.cacheKey,"study-outline:"+next);
  await generateStudyDraft(db,settings,send,next,true);
  assert.equal(mock.wires.length,2);
});

test("an arriving or reopened sample replaces only an unedited or pre-generation empty editor",()=>{
  const empty={text:"",requestId:""};
  const previous={text:"Original sample",requestId:"previous"};
  const delivered={text:"Completed draft",requestId:"current"};
  const saved={text:"Saved draft",requestId:"previous"};
  const unsaved={text:"My unfinished edit",requestId:"previous"};
  const deliberateClear={text:"",requestId:"previous"};
  assert.deepEqual(editorVersion(empty,empty,null),empty);
  assert.deepEqual(editorVersion(empty,empty,delivered),delivered);
  assert.deepEqual(editorVersion(empty,null,delivered),delivered);
  assert.deepEqual(editorVersion(empty,null,previous),previous);
  assert.deepEqual(editorVersion(empty,unsaved,delivered),unsaved);
  assert.deepEqual(editorVersion(empty,deliberateClear,delivered),deliberateClear);
  assert.deepEqual(editorVersion(saved,null,null),saved);
  assert.deepEqual(editorVersion(saved,unsaved,null),unsaved);
});

test("a stale New sample submission cannot charge again after its replacement completed",async()=>{
  const {db,id,settings,mock,send}=notionWritingFixture();
  await generateStudyDraft(db,settings,send,id);
  const first=JSON.parse(mock.wires[0]).request_id;
  mock.result=JSON.stringify({...delivery(sequence),request_id:first});
  mock.complete=first;
  assert.equal((await readSampleLive(db,settings,send)).phase,"ready");
  await generateStudyDraft(db,settings,send,id,true,first);
  const second=JSON.parse(mock.wires[1]).request_id;
  const newResult=delivery(sequence,"short_post","Ask which decision this changes.");
  mock.result=JSON.stringify({...newResult,request_id:second,insight:{...newResult.insight,insight:"Set a decision threshold."}});
  mock.complete=second;
  assert.equal((await readSampleLive(db,settings,send)).phase,"ready");
  const replay=await requestWriteSample(db,settings,send,{
    pattern:"Commands",example:link,journal_today:false,journal_id:0,contextKey:"study-outline:"+id,
    replaceRequestId:first,study:{id,brief:{format:"short_post",creator:"thedankoe",structure:"Commands",observations:"",
      example_evidence:row.text,missing_evidence:"",founder_sources:[],notion_sources:[],instructions:""}},
  },true);
  assert.equal(replay.requestId,second);
  assert.equal(pendingSample(db),null);
  assert.equal(mock.wires.length,2);
  assert.equal(cachedSample(db,"study-outline:"+id)?.requestId,second);
});

test("private writes reject public destinations and cannot consume a mismatched or invalid private response",async()=>{
  const {db,id,settings,mock,send}=notionWritingFixture();
  mock.published=true;
  await generateStudyDraft(db,settings,send,id);
  assert.equal(mock.created,0);assert.equal(mock.wires.length,0);assert.equal(pendingSample(db),null);
  mock.published=false;
  await generateStudyDraft(db,settings,send,id,true);
  const uuid=JSON.parse(mock.wires[0]).request_id;
  mock.complete=uuid;
  mock.result=JSON.stringify(delivery(sequence));
  assert.match((await readSampleLive(db,settings,send)).note,/request ID/);
  assert.equal(pendingSample(db)?.requestId,uuid);
  mock.result=JSON.stringify({...delivery(sequence),request_id:uuid,sources:["idea:1"]});
  assert.ok(releaseWriteSlot(db,uuid,"Released for fixture"));
  await loadPrivateOutline(db,settings,send,id);
  assert.match(String(db.prepare("SELECT note FROM study_writes WHERE draft_id=?").get(id)?.note),/incompatible/);
  assert.equal(cachedSample(db,"study-outline:"+id),null);
  assert.equal(mock.wires.length,1);
});

const sizes={v:1,layout:"inline_editorial",ratio:"4:5",font:"sans",body_px:40,lead_weight:700,body_weight:400,lead_scale:1,align:"justify",bg:"#000000",fg:"#ffffff",padding_pct:9,line_height:1.3,para_em:0,basis:"fallback"};
test("all six deliverables pass their original validators with a negotiated review; design is strictly bounded",()=>{
  const samples={short_post:"Notice the obstacle.\nName the obstacle.\nTest the obstacle.\n\nThe experiment gives the reader a decision.",long_post:"A meaningful distinction.\n\nA general conclusion follows.",
    thread:"1. A question\n\n2. A consequence",article:"## Title options\nOne\nTwo\n## Central argument\nA choice\n## Article body\n### Why\nReasons\n## Cover concept\nDiagram",
    video_script:"## Hook\nQuestion\n## Spoken script\nAnswer\n## Shot list\nProposed shot\n## Suggested visuals\nA diagram\n## Accompanying post\nCaption",
    image_post:""};
  for(const [format,sample] of Object.entries(samples)) {
    const request={...sent,format};
    const result=delivery(sequence,format,sample);
    if (format!=="image_post") {assert.equal(checkV3(result,request),"");continue;}
    const image={...result,sample:undefined,output_format:format,image_kind:"text_card",caption:"A question.",card_headline:"Ask first.",card_body:"Listen for a question.",design:sizes};
    const card={...request,controls:{...sent.controls!,output:"text_card" as const}};
    assert.equal(checkV3(image,card),"");
    assert.equal(checkV3({...image,design:{...sizes,layout:"stacked"}},card),"");
    assert.ok(checkV3({...image,style:{}},card));assert.ok(checkV3({...image,card_body:" ASK FIRST. More"},card));
    for(const design of [{...sizes,font:"url(x)"},{...sizes,body_px:89},{...sizes,body_weight:400.1},{...sizes,extra:true},{...sizes,fg:"#fff"}]) {
      assert.equal(validDesign(design),false);assert.ok(checkV3({...image,design},card));
    }
  }
});
test("historical evidence stays eligible, near duplicates and irrelevant today drop out, pins survive packing",()=>{
  const db=tempDb(),day="2026-11-26";
  const write=(s:string,d:string)=>saveJournal(db,s,undefined,new Date(d+"T10:00:00Z"));
  const a=write("Reader interviews expose the obstacle.","2024-03-10");
  write("Reader interviews expose the obstacle!","2024-04-12");
  write("A walk in the garden.",day);
  const chosen=founderPassages(db,"reader interviews obstacle",0,"all",0,day);
  assert.equal(chosen.length,1);assert.notEqual(chosen[0].source.d,day);
  const now=write("A reader asked which interviews to run.",day);
  const both=founderPassages(db,"reader interviews obstacle",0,"all",0,day);
  assert.equal(both[0].source.id,"journal:"+now);assert.equal(both.length,2);
  assert.equal(founderPassages(db,"reader interviews",0,"notion",0,day).length,0);
  const pin={id:"journal:"+a,t:"Keep this exact 👋 passage."};
  const input={format:"short_post",creator:"thedankoe",post_id:"700",notion:[],theme:"",topic:"",voice:"",
    controls:{version:1 as const,source:"all" as const,journal:pin.id,instructions:"Keep both ideas.",editorial:sequence},
    founder:[{id:"journal:100",t:"optional ".repeat(800)},pin]};
  const packed=packV3(input,rev,false);
  assert.ok(packed);assert.ok(Buffer.byteLength(packed.serialized)<=2048);assert.ok(packed.body.founder.some(f=>f.t===pin.t));
  assert.equal(packV3({...input,founder:[{...pin,t:"🌅".repeat(800)}]},rev,false),null);
});
