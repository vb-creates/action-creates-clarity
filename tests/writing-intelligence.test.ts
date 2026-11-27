import test from "node:test";
import assert from "node:assert/strict";
import { tempDb } from "./helpers";
import { saveJournal } from "../lib/content";
import { scopeEvidence,selectScope,type Editorial } from "../lib/editorial-scope";
import { selectStudyDraft,generateStudyDraft } from "../lib/study-writer";
import { normalizePreferences } from "../lib/write-controls";
import { acceptStudyFeed } from "../lib/study-feed";
import { checkV3,type SentV3 } from "../lib/study-v3-result";
import { founderPassages,packV3 } from "../lib/study-v3";
import { parseWriteSample } from "../lib/feed-issues";
import { acceptWriteSample,cachedSample,resendEditorial } from "../lib/write-sample";
import { validDesign } from "../lib/card-design";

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
