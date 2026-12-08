import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { saveStudyDraft, STUDY_CREATORS } from "../lib/study";
import { acceptStudyFeed } from "../lib/study-feed";
import { saveAllowlist } from "../lib/knowledge";
import { applyMyPosts, saveJournal } from "../lib/content";
import { acceptWriteSample, ACC_WRITER_CONTRACT, cachedSample, pendingSample, saveSample } from "../lib/write-sample";
import { writingLearning } from "../lib/writing-learning";
import { recordWritingSave, reviewWriting } from "../lib/writing-events";
import { parseWriteSample } from "../lib/feed-issues";
import { WRITE_PARENT } from "../lib/notion-write";
import { CONTENT_MAP_PAGE_ID, STRATEGY_PAGE_ID, VOICE_PAGE_ID, WRITING_PAGE_ID } from "../lib/seed";
import { generateStudyDraft, openWinnerVariation, selectStudyDraft, studyWriteNote } from "../lib/study-writer";
import { saveWinnerVisualReview } from "../lib/winner-visual";
import { loadPreferences, normalizePreferences } from "../lib/write-controls";
import { checkV3, contextFromBrief } from "../lib/study-v3-result";
import { MASTER_STUDY_CONTRACT, masterStudyContract } from "../lib/study-master-contract";
import { selectMasterStudyKnowledge, studyPassages } from "../lib/study-master-retrieval";
import { tempDb } from "./helpers";
import { founderVoiceComparison } from "../lib/founder-voice";
import { buildMethodReference, VOICE_REFERENCE_BYTES } from "../lib/article-reading";
import { loadMasterStudyGuidance } from "../lib/study-master-guidance";
import { confirmedFounderExcerpt, FOUNDER_EXPERIENCE_SETTING } from "../lib/founder-experience";
import { articlePassages } from "../lib/article-jobs";
import { setSetting } from "../lib/sql";

const voiceCase = (date: string, format: string, name: string) => [
  `## ${date} — ${name}`, `Format: ${format}`, "### ACC sample (not published)", "```", `Original ${name}.`, "```",
  "### Assistant revision (not published)", "```", `Assistant ${name}.`, "```",
  "### Founder-published wording", "```", `Founder’s complete ${name}.`, "```",
  "### Editorial observations", `Keep the concrete ${name} observation.`,
].join("\n");

test("Study and articles select intact founder comparisons with format priority",()=>{
  const article=voiceCase("2026-12-01","article","meeting article");
  const post=voiceCase("2026-12-02","short post","meeting post");
  const newest=voiceCase("2026-12-03","short post","remote post");
  const body=[article,post,newest,"## 2026-12-04 — Incomplete", "### Founder-published wording", "```", "Unpaired text", "```"].join("\n\n");
  const {db}=setup();
  db.prepare("UPDATE knowledge_pages SET body=? WHERE notion_id=?").run(body,VOICE_PAGE_ID);
  const study=loadMasterStudyGuidance(db,"short_post","meeting").founder_voice?.text;
  assert.match(study||"",/Original meeting post\.[\s\S]*Assistant meeting post\.[\s\S]*Founder’s complete meeting post\.[\s\S]*concrete meeting post observation/u);
  assert.doesNotMatch(study||"",/remote post|Unpaired text|meeting article/u);
  const fromArticle=buildMethodReference([{notionId:VOICE_PAGE_ID,title:"Fixture voice",kind:"voice",body}],undefined,undefined,"remote post").reference.voice_long_form;
  assert.match(fromArticle,/Founder’s complete meeting article\./u);
  assert.doesNotMatch(fromArticle,/remote post/u);
  const expanded = article.replace("Assistant meeting article.","Assistant filler. ".repeat(110));
  const bounded=buildMethodReference([{notionId:VOICE_PAGE_ID,title:"Fixture voice",kind:"voice",body:expanded}],undefined,undefined,"meeting").reference.voice_long_form;
  assert.match(bounded,/Original meeting article\.[\s\S]*Founder’s complete meeting article\./u);
  assert.doesNotMatch(bounded,/Assistant filler/u);
  assert.ok(Buffer.byteLength(bounded)<=VOICE_REFERENCE_BYTES);
  const fallback=founderVoiceComparison(post,"thread","meeting");
  assert.match(fallback,/different format[\s\S]*Original meeting post\.[\s\S]*Founder’s complete meeting post\./u);
  assert.equal(founderVoiceComparison(post,"short_post","meeting",50),"");
  assert.equal(founderVoiceComparison(post+"\nCredentials:\nSynthetic secret.","short_post"),"");
  db.close();
});

test("whole documents offer several passages and rejected sources never reach embeddings", async()=>{
  const original="### Mechanism\nThe quiet room removes cues.\n\n"+("Inventory ledger for studio equipment. ".repeat(80))+
    "\n\n### Consequence\nThe reader can follow a chain of reasoning uninterrupted.";
  const rows=[
    {id:"notion:allowed",url:"https://www.notion.so/allowed",body:original,label:"Notes",role:"external knowledge"},
    {id:"notion:guide",body:"Private guide for delivery.",craft:true},
    {id:"notion:screened",body:"Credentials:\nFixture value."},
    {id:"notion:archive",url:"https://www.notion.so/archive",body:"Quiet room.",label:"Archive"},
  ];
  assert.ok(studyPassages(rows[0]).length>3);
  const result=await selectMasterStudyKnowledge(rows,"","Distraction scatters cognitive effort.",undefined,async(texts,queries)=>{
    assert.ok(texts.some(text=>text.includes("removes cues")));
    assert.ok(texts.some(text=>text.includes("reasoning uninterrupted")));
    assert.ok(!texts.some(text=>/guide|Fixture value|Archive/u.test(text)));
    assert.deepEqual(queries,["Distraction scatters cognitive effort."]);
    return texts.map(text=>/removes cues|reasoning uninterrupted/u.test(text)?0.82:0.2);
  });
  assert.ok(result && !("tooLarge" in result));
  assert.deepEqual(result.selection.sent,["notion:allowed"]);
  assert.match(result.included[0].text,/Mechanism[\s\S]*removes cues[\s\S]*Separate excerpt[\s\S]*reasoning uninterrupted/u);
  assert.equal(result.included[0].role,"external knowledge");
  assert.deepEqual(result.selection.excluded.screened,["notion:screened"]);
  assert.deepEqual(result.selection.excluded.writing_guidance,["notion:guide"]);
});

test("exact terms recover IDs, semantic can abstain, and a large pin is never clipped silently",async()=>{
  const candidates=[{id:"journal:3",label:"Test",body:"Procedure XZ-456 records the maintenance steps."}];
  const weak=async()=>[0.25];
  const found=await selectMasterStudyKnowledge(candidates,"XZ-456","",undefined,weak,2400,"semantic");
  assert.ok(found && !("tooLarge" in found));
  assert.equal(found.selection.reasons?.["journal:3"].via,"exact");
  assert.equal(await selectMasterStudyKnowledge(candidates,"Monetary psychology","",undefined,weak,2400,"semantic"),null);
  assert.deepEqual(await selectMasterStudyKnowledge([{...candidates[0],pinned:true}],"Topic","",undefined,weak,15),{tooLarge:true});
});

test("an unpinned document cannot take most of the Study evidence budget",async()=>{
  const theme="What makes someone keep useful skills after a project ends?";
  const large={id:"notion:large",body:Array.from({length:7},(_,i)=>(`View ${i} offers different research about keeping useful skills after a project ends. `).repeat(10)).join("\n\n")};
  const other={id:"notion:other",body:"A different perspective explains what former teammates can carry to the next collaboration."};
  const result=await selectMasterStudyKnowledge([large,other],theme,"",undefined,async texts=>texts.map(text=>text===other.body ? 0.74 : 0.86));
  assert.ok(result && !("tooLarge" in result));
  assert.ok(Buffer.byteLength(result.included.find(item=>item.id===large.id)!.text)<=2600);
  assert.ok(result.included.some(item=>item.id===other.id));
});

test("timestamped conversations retain nearby turns and send one continuous window",async()=>{
  const body=Array.from({length:12},(_,i)=>`[00:${String(Math.floor(i/6)).padStart(2,"0")}:${String(i%6*10).padStart(2,"0")}] Conversation turn ${i} about a topic.`).join("\n\n");
  const source={id:"notion:transcript",body,role:"external knowledge"};
  const windows=studyPassages(source);
  assert.ok(windows.length>1 && windows.every(row=>row.timed && row.text.split("\n").length>=3));
  assert.match(windows[0].text,/turn 0[\s\S]*turn 6/u);
  assert.doesNotMatch(windows[0].text,/turn 11/u);
  const packed=await selectMasterStudyKnowledge([source],"conversation topic","",undefined,async texts=>texts.map((_text,i)=>i ? 0.7 : 0.8));
  assert.ok(packed && !("tooLarge" in packed));
  assert.equal(packed.included[0].text,windows[0].text);
  assert.equal(packed.included[0].role,"external knowledge");
});

test("search covers distinct relevant sources before expanding and verifies founder evidence by excerpt",async()=>{
  const id="84444444-abcd-abcd-abcd-000000000001";
  const section="I kept polishing the workshop handout for six weeks. Then I taught one group and saw which example readers needed.";
  const surrounding="Unconfirmed detail about the workshop handout and which example readers needed.";
  const body=section+"\n\n"+surrounding;
  const db=tempDb();
  saveAllowlist(db,id);
  db.prepare("INSERT INTO knowledge_pages(notion_id,title,kind,body,synced_at) VALUES(?,?,'note',?,'2026-01-01')").run(id,"Workshop notes",body);
  const approval={offset:0,length:section.length,sha256:createHash("sha256").update(section).digest("hex")};
  setSetting(db,FOUNDER_EXPERIENCE_SETTING,JSON.stringify({[id]:approval}));
  const founderExcerpt=confirmedFounderExcerpt(db,id,body);
  assert.equal(founderExcerpt,section);
  assert.equal(confirmedFounderExcerpt(db,id,body.replace("six weeks","two days")),undefined);
  const note={id:"notion:"+id,body,role:"external knowledge",founderExcerpt};
  const research={id:"notion:research",body:["Classroom preparation can help students. ".repeat(10),"The same literature praises rehearsal. ".repeat(11)].join("\n\n")};
  const neutral={id:"notion:irrelevant",body:"Telescope repair and the history of lenses."};
  const query="Planning can feel productive when it replaces the first chance to learn from the people you expect to help.";
  const result=await selectMasterStudyKnowledge([research,note,neutral],"","Trap label:\n\n"+query,undefined,async(texts,queries)=>{
    assert.deepEqual(queries,[query]);
    return texts.map(text=>text===section ? 0.76 : text.includes("Unconfirmed") ? 0.75 : text.includes("Telescope") ? 0.4 : 0.8);
  },720);
  assert.ok(result && !("tooLarge" in result));
  assert.equal(result.selection.topic,"Trap label:");
  const selected=result.included.find(entry=>entry.id===note.id);
  assert.equal(selected?.role,"documented founder experience");
  assert.equal(selected?.text,section);
  assert.ok(!result.selection.sent.includes(neutral.id));
  const article=articlePassages(db,0,"workshop handout readers",5,1800);
  assert.equal(article.find(entry=>entry.id===note.id)?.text,section);
  assert.equal(article.find(entry=>entry.id===note.id)?.role,"documented founder experience");
  db.close();
});

const rev="00419828-8eed-485b-b576-8a1fd8d1e012";
const link="https://x.com/thedankoe/status/7654321";
const wireEnv={STUDY_WRITE_V:"3",STUDY_WRITE_CONTROLS:"1",STUDY_WRITE_EDITORIAL:"1",STUDY_WRITE_NOTION:"1",
  STUDY_WRITE_MASTER_CONTENT:"1",STUDY_WRITE_ACC_CONTRACT:"1",ACC_ROUTINE_WEBHOOK_URL:"https://example.invalid/no-network",
  ACC_ROUTINE_WEBHOOK_KEY:"fixture",ACC_NOTION_TOKEN:"mock-notion"};
function setup() {
  const db=tempDb();
  const ids=[STRATEGY_PAGE_ID,CONTENT_MAP_PAGE_ID,VOICE_PAGE_ID,WRITING_PAGE_ID];
  saveAllowlist(db,ids.join("\n"));
  const put=db.prepare("INSERT INTO knowledge_pages(notion_id,title,kind,body,synced_at) VALUES(?,?,'note',?,'2026-01-01')");
  for (const [index,id] of ids.entries()) put.run(id,"Synthetic document "+index,"Editorial references for the test "+index+".");
  db.prepare("INSERT INTO study_requests(id,state) VALUES(?,'requested')").run(rev);
  assert.ok(acceptStudyFeed(db,{schema_version:2,request_id:rev,generated_at:"2026-12-01T00:00:00.000Z",
    creator_results:STUDY_CREATORS.map(handle=>({handle,status:"ok"})),
    rows:[{id:"7654321",link,handle:"thedankoe",format:"short_post",text_state:"full",text:"Why does the reader leave?",missing:[],
      created_at:"2026-12-01T00:00:00.000Z",longpost_rule:2}]
  }));
  const capture={brief:"",dispatch:0,pages:0,pointer:{request_id:"",brief_bytes:0,brief_sha256:""}};
  const page=(id:string)=>Response.json({id,public_url:null,archived:false,parent:{page_id:WRITE_PARENT}});
  const send: typeof fetch=async(url,init)=>{
    if (String(url)===wireEnv.ACC_ROUTINE_WEBHOOK_URL) {
      capture.dispatch++;
      capture.pointer=JSON.parse(String(init?.body));
      return new Response(null,{status:202});
    }
    const address=new URL(String(url));
    assert.equal(address.origin,"https://api.notion.com");
    if (address.pathname.endsWith("/pages/"+WRITE_PARENT)) return page(WRITE_PARENT);
    if (address.pathname.endsWith("/pages")) return page(++capture.pages===1?"65555555-aaaa-bbbb-cccc-111111111111":"65555555-aaaa-bbbb-cccc-222222222222");
    assert.equal(init?.method,"PATCH");
    for(const block of JSON.parse(String(init?.body)).children)
      for(const span of block.code.rich_text) capture.brief+=span.text.content;
    return Response.json({});
  };
  return {db,send,capture};
}
test("a winner opens free and sends its complete original as evidence using the existing Master contract",async()=>{
  const {db,send,capture}=setup();
  const text="Working with short pauses changes how I notice mistakes.";
  applyMyPosts(db,{posts:[{id:"19123",text,text_state:"full",created_at:"2026-12-01T00:00:00Z"},
    {id:"19124",text,text_state:"unknown",created_at:"2026-12-01T00:00:00Z"}]});
  assert.equal(openWinnerVariation(db,wireEnv,"19124").id,undefined);
  const {id}=openWinnerVariation(db,wireEnv,"19123");
  assert.ok(id);
  assert.equal(openWinnerVariation(db,wireEnv,"19123").id,id);
  assert.equal(capture.dispatch,0);
  await generateStudyDraft(db,wireEnv,send,id);
  assert.equal(capture.dispatch,1,studyWriteNote(db,id));
  const brief=JSON.parse(capture.brief);
  assert.equal(brief.writer_contract.id,MASTER_STUDY_CONTRACT);
  assert.equal(brief.writer_contract.sha256,masterStudyContract().sha256);
  assert.equal(brief.controls.subject.text,text);
  assert.equal(brief.creator_link,link);
  assert.deepEqual(brief.posts.find((post:{id:string})=>post.id==="post:19123"),{id:"post:19123",text});
  assert.match(brief.instructions,/supplies craft only/u);
  assert.ok(brief.guidance.founder_voice);
  const duplicateBody=completed(brief,text+" Try it this week.");
  Object.assign(duplicateBody.learning_review,{
    argument_id:brief.writing_learning.arguments[0].id,new_perspective:"Try a short interruption at a fixed point.",draft_quote:text,
  });
  const duplicate=parseWriteSample(JSON.stringify(duplicateBody));
  assert.ok(duplicate);
  assert.equal(acceptWriteSample(db,duplicate,false,true).matched,false);
  assert.match(studyWriteNote(db,id),/repeated your published post/u);
  assert.equal(cachedSample(db,"study-outline:"+id),null);
  db.close();
});

test("visual winner opportunities open separate image drafts without generating or replacing an edited variation",()=>{
  const {db,capture}=setup();
  applyMyPosts(db,{posts:[{id:"19125",text:"A fictional illustrated guide.",text_state:"full",created_at:"2026-12-01T00:00:00Z",
    images:["https://pbs.twimg.com/media/VisualFixture"]}]});
  saveWinnerVisualReview(db,"19125","Illustrated skill guide","A simple drawing illustrates each practice.");
  const first=openWinnerVariation(db,wireEnv,"19125","yourself").id!;
  const second=openWinnerVariation(db,wireEnv,"19125","business").id!;
  assert.ok(first && second && first!==second);
  assert.equal(loadPreferences(db,first).format,"image_post");
  assert.equal(loadPreferences(db,second).winnerPostId,"19125");
  db.prepare("UPDATE study_drafts SET body=? WHERE id=?").run("Original saved edit.",first);
  assert.equal(openWinnerVariation(db,wireEnv,"19125","yourself").id,first);
  assert.equal(db.prepare("SELECT body FROM study_drafts WHERE id=?").get(first)?.body,"Original saved edit.");
  assert.equal(capture.dispatch,0);
  db.close();
});

const formation=[
  ["short_post","One small change gives the reader room to think."],
  ["long_post","The simple change explained by this example gives the reader room to think. ".repeat(24).trim()],
  ["thread","1. A neutral test consideration.\n\n2. A further implication."],
  ["article","## Title options\nNoise and attention\nTerms of attention\n\n## Central argument\nWork needs room.\n\n## Article body\nAn opening paragraph.\n\n### Noise and attention\nA developed argument.\n\nA concluding paragraph.\n\n## Cover concept\nOne notebook."],
  ["video_script","## Hook\nWhere did the thought go?\n\n## Spoken script\nA coherent explanation.\n\n## Shot list\nA desk.\n\n## Suggested visuals\nA single notebook.\n\n## Accompanying post\nThe next thought takes time."],
  ["image_post",""],
] as const;
const decision=(reason="The argument uses the founder seed and the reasoning closes together.")=>({outcome:"pass",reason});
const review=Object.fromEntries(["intent","pattern","intellectual_value","synthesis","originality","voice","evidence","presentation","instructions","stopped","responds"].map(key=>[key,decision()]));
function completed(brief:ReturnType<typeof JSON.parse>,sample:string) {
  const id=brief.controls.subject.id;
  const sameFormat=!brief.controls.source_format || brief.controls.source_format===brief.format;
  const moves=sameFormat ? [{n:1,job:"Focus the reader’s attention",device:"Direct opener",creator_line:"Why does the reader leave?",draft_line:sample.split(".")[0]+"."}] : [];
  return {
    v:3,status:"ok",controls_version:1,request_id:brief.request_id,generated_at:"2026-12-01T00:00:00.000Z",
    draft_format:brief.format,output_format:brief.format,pattern:"Guide",sample:brief.format==="image_post" ? undefined : sample,sources:[id],
    refs:[{id:"x:7654321",label:"Creator example",url:link,use:"structure"}],claims:[],moves,dropped:[],
    context:{theme:"",topic:brief.topic,theme_source:brief.theme_source,notion_failed:[]},
    insight:{insight:"One finding.",why_it_matters:"It changes the next step.",different:"It advances the idea.",by:[id],steps:["Explain."],payoff:"A next step."},
    creator_idea:{idea:"Reader attention.",why_it_works:"It starts with curiosity.",technique:"A short opening question.",own_angle:"A distinct friction point."},
    source_fit:[{id,why:"The chosen idea addresses a friction point."}],
    learning_review:{v:1,editorial_id:null,argument_id:null},
    editorial:{...brief.controls.editorial,pattern:{opening:"A statement",sentence_form:"Direct",sequence:["Explain"],essential:["Clarity"],
      flexible:[],closing:"Implication",applications:moves.map(({n})=>({n,reason:"The direct opener focuses the reader on the main point."})),
      ...(!sameFormat ? {override:"This output needs a different structure from the source short post."} : {})},review},
    ...(brief.format==="image_post" ? {image_kind:"text_card",caption:"A test caption.",card_headline:"The key idea",card_body:"A clear visual explanation."}:{})
  };
}
for (const [format,sample] of formation) {
  test("Master contract assembles and validates "+format,async()=>{
    const {db,send,capture}=setup();
    saveJournal(db,"This unrelated Journal material must not be in own mode.");
    const id=selectStudyDraft(db,wireEnv,link,normalizePreferences({source:"own",subject:"Why taking notes creates space for reasoning",format}));
    if (format==="image_post") {
      // selectStudyDraft uses the existing text-card selection path.
      assert.equal(db.prepare("SELECT material_key FROM study_drafts WHERE id=?").get(id)?.material_key?.toString().includes("text-card"),true);
    }
    await generateStudyDraft(db,wireEnv,send,id);
    assert.equal(capture.dispatch,1,studyWriteNote(db,id));
    const brief=JSON.parse(capture.brief);
    assert.equal(brief.writer_contract.id,MASTER_STUDY_CONTRACT);
    assert.equal(brief.writer_contract.sha256,masterStudyContract().sha256);
    assert.deepEqual(Object.keys(brief.guidance),["brand_strategy","content_strategy","founder_voice","writing_system","unavailable"]);
    assert.equal(brief.method_reference,undefined);
    assert.equal(brief.founder_voice,undefined);
    assert.equal(brief.project_context,undefined);
    assert.deepEqual(brief.founder_sources,[]);
    assert.equal(brief.knowledge_selection.excluded,undefined);
    assert.doesNotMatch(brief.instructions,/100 words|140/u);
    assert.equal(capture.pointer.brief_bytes,Buffer.byteLength(capture.brief));
    assert.equal(capture.pointer.brief_sha256,createHash("sha256").update(capture.brief).digest("hex"));
    const sent=contextFromBrief(brief);
    assert.equal(checkV3(completed(brief,sample),sent),"");
    if (format==="long_post") assert.match(checkV3(completed(brief,sample),{...sent,writer_contract:ACC_WRITER_CONTRACT}),/sample:/);
    if (format==="short_post") {
      const result=completed(brief,sample);
      const singlePoint="The notes you write after a meeting should help someone make the next decision. Record the trade-off you chose and the evidence that made it worth choosing. A list of everything said in the room takes longer to read and leaves a new reader guessing which facts mattered when the decision was made.";
      assert.ok(singlePoint.length>280);
      assert.equal(checkV3(completed(brief,singlePoint),sent),"");
      assert.match(brief.instructions,/concise standalone post with one main point/u);
      assert.match(checkV3({...result,learning_review:undefined},sent),/matching writing-learning review/u);
      assert.match(checkV3({...result,claims:[{type:"fact",text:"A fact",by:["x:7654321"]}]},sent),/craft references/u);
      assert.match(checkV3({...result,editorial:{...result.editorial,pattern:{...result.editorial.pattern,sequence:"Explain"}}},sent),/editorial.pattern.sequence/u);
      assert.equal(checkV3({v:3,status:"rejected",generated_at:result.generated_at,error:{code:"no_fitting_source",detail:"What distinction should this draft explain?"}},sent),
        "What distinction should this draft explain?");
    }
    await generateStudyDraft(db,wireEnv,send,id,true);
    assert.equal(capture.dispatch,1);
    assert.equal(cachedSample(db,"study-outline:"+id),null);
    if (format==="short_post") {
      assert.ok(saveStudyDraft(db,id,0,"Existing editor text.",brief.request_id));
      const issue=parseWriteSample(JSON.stringify(completed(brief,sample)));
      assert.ok(issue);
      assert.equal(acceptWriteSample(db,issue,false,true).matched,true);
      assert.equal(cachedSample(db,"study-outline:"+id)?.sample,sample);
      assert.equal(db.prepare("SELECT body FROM study_drafts WHERE id=?").get(id)?.body,"Existing editor text.");
    }
    db.close();
  });
}

test("missing guidance and unavailable local search never dispatch",async()=>{
  const {db,send,capture}=setup();
  const id=selectStudyDraft(db,wireEnv,link,normalizePreferences({source:"own",subject:"A supplied perspective"}));
  db.prepare("DELETE FROM knowledge_pages WHERE notion_id=?").run(STRATEGY_PAGE_ID);
  await generateStudyDraft(db,wireEnv,send,id);
  assert.match(studyWriteNote(db,id),/missing approved guidance for brand strategy/u);
  assert.equal(pendingSample(db),null);
  assert.equal(capture.dispatch,0);
  saveJournal(db,"A different source that needs local search.");
  const all=selectStudyDraft(db,wireEnv,link,normalizePreferences({source:"all"}));
  await generateStudyDraft(db,wireEnv,send,all);
  assert.match(studyWriteNote(db,all),/Local knowledge search is unavailable/u);
  assert.equal(capture.dispatch,0);
  db.close();
});

test("V4 delivers only relevant founder reasons and real edits within their source permissions",()=>{
  const db=tempDb();
  const scope="study-outline:1";
  const authorised="notion:11111111-2222-4333-8444-555555555555";
  function prior(id:string,postId:string,sources:string[],topic:string) {
    // Use differing cache keys so each event has its own accepted original.
    const key=scope+id;
    const original="An example of a draft about "+topic+".";
    saveSample(db,key,"Pattern",original,[],false,id);
    db.prepare("INSERT INTO study_write_v3(request_id,sent,response) VALUES(?,?,?)").run(id,
      JSON.stringify({post_id:postId,format:"short_post"}),JSON.stringify({sources,context:{topic}}));
    return key;
  }
  reviewWriting(db,prior("status","123",[authorised],"attention cues"),"status","rejected");
  reviewWriting(db,prior("reason","456",[authorised],"attention cues"),"reason","rejected","Explain the cues competing for attention before giving advice.");
  const portable="Prefer natural progression and simple language.";
  const generalReason="Preserve the comparison between fixed income and short-term bond risk. ".repeat(11)+portable;
  reviewWriting(db,prior("general","789",[authorised],"fixed income"),"general","rejected",generalReason,"Give one concrete bond example before making a recommendation.",true);
  const revised=prior("revision","123",[authorised],"attention cues");
  recordWritingSave(db,revised,1,"revision","","Removing a cue can give a reader time to think.",true);
  reviewWriting(db,prior("unrelated","456",[authorised],"fixed income"),"unrelated","rejected","Explain the bond coupon.");
  reviewWriting(db,prior("false-match","456",[authorised],"choosing a bond"),"false-match","rejected",
    "Describe attention cues exclusively in financial terms.","Present attention cues as a checklist for bondholders.");
  reviewWriting(db,prior("unapproved","123",["notion:removed"],"attention cues"),"unapproved","rejected","Outside the permitted scope.", "", true);

  const select={mode:"all",allowed:new Set<string>(),query:"explaining attention cues",format:"short_post",budgetBytes:8000};
  const actionableEditorial={allowed:new Set([authorised]),query:select.query,example:{postId:"123",instructions:""}};
  const modern=writingLearning(db,{...select,actionableEditorial});
  const reasons=modern.brief.editorial.flatMap(row=>row.reason ? [row.reason] : []);
  assert.deepEqual(reasons,["Explain the cues competing for attention before giving advice.",portable]);
  const generalReview=modern.brief.editorial.find(row=>row.reason===portable);
  assert.equal(generalReview?.feedback_scope,"general");
  assert.ok(!modern.brief.editorial.some(row=>row.id==="edit:"+generalReview?.id.split(":")[1]));
  assert.ok(modern.brief.editorial.filter(row=>row.id.startsWith("edit:")).every(row=>!Object.hasOwn(row,"feedback_scope")));
  const changes=modern.brief.editorial.flatMap(row=>row.after ? [row.after] : []);
  assert.equal(changes.length,1);
  assert.ok(changes.some(text=>text.includes("reader time to think")));
  const onTopic=writingLearning(db,{...select,query:"fixed income",actionableEditorial:{...actionableEditorial,query:"fixed income",example:{postId:"789",instructions:""}}});
  const review=onTopic.brief.editorial.find(row=>row.reason===generalReason);
  assert.equal(review?.feedback_scope,"topic");
  const onTopicEdit=onTopic.brief.editorial.find(row=>row.id==="edit:"+review?.id.split(":")[1]);
  assert.ok(onTopicEdit?.before && onTopicEdit.after?.includes("concrete bond example"));
  assert.ok(!Object.hasOwn(onTopicEdit,"feedback_scope"));
  assert.ok(modern.brief.editorial.every(row=>Boolean(row.reason || row.before!==undefined && row.after!==undefined)));
  assert.deepEqual(modern.receipt.editorial,modern.brief.editorial.map(row=>row.id));
  assert.deepEqual(writingLearning(db,{...select,mode:"journal",actionableEditorial}).brief.editorial,[]);
  assert.ok(writingLearning(db,select).brief.editorial.some(row=>row.signal==="rejected"&&!row.reason));
  assert.equal(db.prepare("SELECT count(*) AS n FROM writing_events").get()?.n,7);
  db.close();
});
