import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { ACC_WRITER_CONTRACT, requestWriteSample, saveSample } from "../lib/write-sample";
import { checkV3, contextFromBrief, excerptKey, postLengthIssue, type SentV3 } from "../lib/study-v3-result";
import { STUDY_WRITER_V31 } from "../lib/study-knowledge-selection";
import { buildMethodReference } from "../lib/article-reading";
import { containsSecret } from "../lib/credential-screen";
import { saveAllowlist, syncAllowlist } from "../lib/knowledge";
import { VOICE_RULES, WRITING_PAGE_ID } from "../lib/seed";
import { contextualPassage, ideaPassage, studyTerms } from "../lib/study-outline";
import { generalFeedbackDefault, reviewReasonLength, REVIEW_REASON_MAX } from "../lib/writing-feedback";
import { reviewWriting } from "../lib/writing-events";
import { learningReviewIssue, recentWritingSubjects, V3_LEARNING_BRIEF_BYTES, writingLearning } from "../lib/writing-learning";
import { countCredentialRows } from "../scripts/scrub-secrets";
import { editorialBenchmarks } from "./fixtures/editorial-benchmarks";
import { tempDb } from "./helpers";

const note="11111111-2222-4333-8444-555555555555";
const source="notion:"+note;
const notionUrl="https://www.notion.so/"+note;
const exampleText="A slow move makes room for a second thought.";
const founderText="Checking the soil changes what needs water next.";
const stamp="2026-12-02T00:00:00Z";
const contract={id:"acc.study.writer.v3"};
const syntheticCredential=["sk","fixture_"+"z".repeat(30)].join("-");

test("the canonical writer contract matches the pinned V3.3 bytes",()=>{
  const {id,sha256,instructions}=ACC_WRITER_CONTRACT;
  assert.equal(id,"acc.study.writer.v3.3");
  assert.equal(Buffer.byteLength(instructions),9838);
  assert.equal(sha256,"899bc2fe648e84f4627d411b9cd693106d50703c6396bbac63ad4fbdd0c8b56f");
  assert.match(instructions,/creator_idea[\s\S]*why_it_works[\s\S]*no_fitting_source/);
  assert.doesNotMatch(instructions,/Never reuse the creator’s topic|use its topic within its pillar/);
  assert.equal(createHash("sha256").update(instructions,"utf8").digest("hex"),sha256);
  assert.match(instructions,/one argument and ends the moment that argument lands/);
  assert.match(instructions,/plain direct takeaway is allowed/);
  assert.doesNotMatch(instructions,/lectures framed as/);
  assert.match(instructions,/not all signs of interest are equal\.\n\nsomeone who likes your post/);
  assert.match(instructions,/It is not a template\. Do not copy its topic, its ladder structure, or its wording/);
  assert.match(instructions,/editorial\.review dimension[\s\S]*stopped/);
  assert.match(VOICE_RULES,/One-line fragments are a feature, not a mistake/);
  assert.match(VOICE_RULES,/23 are 20 words or fewer, 59 are 21–50, 26 are 51–100/);
  assert.doesNotMatch(VOICE_RULES,/fuller paragraphs/);
  assert.match(VOICE_RULES,/Personal detail is optional/);
  const pages=[{notionId:WRITING_PAGE_ID,title:"Writing methods",kind:"writing",body:"1. Method\nA short post can develop an idea without a story."}];
  const focus={query:"short post",format:"short_post",budget:1000};
  const study=buildMethodReference(pages,undefined,{...focus,ideaLed:true}).reference;
  const existing=buildMethodReference(pages,undefined,focus).reference;
  assert.equal(study.writing_methods,"Optional structures. None requires a personal story; for an idea-led post, Pyramid Principle or BPAS fit best.\n"+existing.writing_methods);
});

test("the idea window skips metadata while a targeted passage still matches its query",()=>{
  const pattern=editorialBenchmarks.find(row=>row.id==="page-head")!;
  const body=pattern.weak+"\n\n"+pattern.preferred+"\n\n"+("A timetable lists only 10:45 for $14. | ".repeat(40));
  const found=ideaPassage(body,[]);
  assert.equal(found.text,pattern.preferred);
  assert.equal(found.cut,true);
  assert.ok(Buffer.byteLength(found.text)<=850);
  assert.match(contextualPassage(body,studyTerms("timetable")).text,/timetable/);
  const other="A notebook records what the reader expected before the experiment, so the result can still surprise them. The next page identifies the one choice worth changing before the trial begins.";
  assert.equal(ideaPassage(pattern.preferred+"\n"+other,[studyTerms(pattern.preferred)]).text,other);
  assert.ok(Buffer.byteLength(ideaPassage("🌱".repeat(500),[]).text)<=850);
});

test("secret patterns are screened, sync quarantines body text, and scrub counts leave SQLite untouched",async()=>{
  const samples=[
    syntheticCredential, ["sk","ant-"+"z".repeat(25)].join("-"),
    "ghp_"+"z".repeat(40), "gho_"+"z".repeat(40), "github_pat_"+"z".repeat(40),
    "xoxb-"+"z".repeat(30), "AKIA"+"Z".repeat(16), "-----BEGIN TEST PRIVATE KEY-----",
    "Bearer "+"s".repeat(30), "## API keys", "**Passwords:**", "## Credentials", "Secrets",
  ];
  assert.ok(samples.every(containsSecret));
  assert.equal(containsSecret("A gardening book mentions secrets to healthy soil."),false);
  const db=tempDb();
  saveAllowlist(db,note);
  const fetchImpl:typeof fetch=async (input,init)=>{
    assert.equal(init?.method,"GET");
    return String(input).includes("/children") ? Response.json({results:[{
      type:"paragraph",paragraph:{rich_text:[{plain_text:"Fixture value "+syntheticCredential}]},
    }],has_more:false}) :
      Response.json({id:note,url:notionUrl,properties:{title:{title:[{plain_text:"Gardening"}]}}});
  };
  assert.equal(await syncAllowlist(db,{ACC_NOTION_TOKEN:"fixture"},fetchImpl),1);
  assert.equal(db.prepare("SELECT body FROM knowledge_pages WHERE notion_id=?").get(note)?.body,"[REDACTED-CREDENTIAL]");
  db.prepare("INSERT INTO content_journal(day,body,created_at,updated_at) VALUES(?,?,?,?)").run("2026-12-02",syntheticCredential,stamp,stamp);
  const changed=db.prepare("SELECT total_changes() AS n").get()?.n;
  assert.deepEqual(countCredentialRows(db),{content_journal:1});
  assert.equal(db.prepare("SELECT total_changes() AS n").get()?.n,changed);
  db.close();
});

function output(type:string="interpretation",by=[source]) {
  return {v:3,status:"ok",controls_version:1,generated_at:stamp,draft_format:"short_post",pattern:"Reasoning",sample:founderText,
    sources:[source],refs:[{id:source,label:"Gardening note",url:notionUrl,use:"insight"}],moves:[],
    claims:[{type,text:"Reading this note suggests checking the soil first.",by}],dropped:[],
    context:{theme:"",topic:"",theme_source:"none",notion_failed:[]}};
}
function context(role="external knowledge",version:unknown=contract) {
  return contextFromBrief({format:"short_post",post_id:"1",creator:"thedankoe",creator_text:exampleText,founder_voice:"fixture",
    controls:{version:1,source:"all",posts:["post:123"]},notion_sources:[{id:source,role,text:founderText}],writer_contract:version,
    recent_subjects:[{id:"draft:fixture",kind:"draft",subject:"Spacing between plants"},{id:"post:987",kind:"post",subject:"Tracking soil moisture"}]});
}

test("a grounded Notion-only interpretation passes only with V3 and a matching insight ref",()=>{
  const result=output();
  assert.equal(checkV3(result,context()),"");
  assert.equal(checkV3(result,context("documented founder experience")),"");
  assert.ok(checkV3(result,context("writing guidance")));
  assert.ok(checkV3(result,context("external knowledge",{id:"acc.study.writer.v2"})));
  assert.ok(checkV3({...result,refs:[{...result.refs[0],use:"background"}]},context()));
  for (const role of ["external knowledge","documented founder experience"]) {
    assert.ok(checkV3({...result,sources:["post:123"],refs:[
      ...result.refs,{id:"post:123",label:"Post",url:"https://x.com/VaibhavCreates/status/123",use:"background"},
    ]},context(role)));
  }
  for (const type of ["belief","story","decision"]) assert.ok(checkV3(output(type),context()));
  assert.equal(checkV3(output("framing"),context()),"");
});

test("history-only subjects cannot become evidence, even through a valid post URL",()=>{
  assert.ok(checkV3({...output(),sources:["draft:fixture"]},context()));
  assert.ok(checkV3({...output(),sources:["post:987"]},context()));
  const ref={id:"post:987",label:"History only",use:"claim",url:"https://x.com/VaibhavCreates/status/987"};
  assert.match(checkV3({...output(),refs:[...output().refs,ref]},context()),/history only/);
  assert.ok(checkV3(output("framing",["post:987"]),context()));
});

test("recent subjects are bounded, marked, deduplicated and use the stored insight when present",()=>{
  const db=tempDb();
  const posts=db.prepare("INSERT INTO content_posts(id,text,created_at,text_state) VALUES(?,?,?,'full')");
  for(let i=0;i<10;i++) {
    const id=String(800+i);
    const time=new Date(Date.parse(stamp)+i*1000);
    posts.run(id,"A long subject "+"🪴".repeat(300)+"\nA second line.",time.toISOString());
    saveSample(db,"recent:"+id,"Observation","First line.\nSecond line.",[],false,"fixture-"+id,time);
  }
  db.prepare("INSERT INTO study_write_v3(request_id,sent,response) VALUES(?,'{}',?)").run("fixture-809",JSON.stringify({insight:{insight:"A more specific stored insight."}}));
  const subjects=recentWritingSubjects(db,new Set());
  assert.equal(subjects.length,16);
  assert.equal(new Set(subjects.map(row=>row.id)).size,16);
  assert.equal(subjects[0].subject,"A more specific stored insight.");
  for (const row of subjects) {
    assert.deepEqual(Object.keys(row),["id","kind","subject"]);
    assert.ok(row.subject && Array.from(row.subject).length<=240);
    if (row.kind==="post") assert.ok(/^post:\d+$/.test(row.id) && row.subject.endsWith("[…]"));
    else assert.ok(row.id.startsWith("draft:"));
  }
  assert.equal(recentWritingSubjects(db,new Set(["post:809"])).some(row=>row.id==="post:809"),false);
  db.close();
});

test("reviews refuse 1001 code points and V3 keeps complete reasons when budgeting",()=>{
  const db=tempDb();
  const reason="🪴".repeat(997)+"end";
  assert.equal(reviewReasonLength(reason),REVIEW_REASON_MAX);
  assert.equal(reviewReasonLength(reason+"x"),1001);
  assert.ok(generalFeedbackDefault("all") && generalFeedbackDefault("auto") && !generalFeedbackDefault("notion"));
  for(let i=1;i<=6;i++) {
    const id="draft-"+i, key="study-outline:"+i;
    saveSample(db,key,"Observation",founderText,[],false,id);
    db.prepare("INSERT INTO study_write_v3(request_id,sent,response) VALUES(?,'{}',?)").run(id,JSON.stringify({sources:[source]}));
    assert.throws(()=>reviewWriting(db,key,id,"rejected",reason+"x"),/1,000/);
    reviewWriting(db,key,id,"rejected",reason,"",true);
  }
  assert.equal(db.prepare("SELECT count(*) AS n FROM writing_events").get()?.n,6);
  const selection={mode:"all",format:"short_post",query:"",allowed:new Set([source]),budgetBytes:V3_LEARNING_BRIEF_BYTES,explicitScope:true};
  const learning=writingLearning(db,{...selection,fullReasons:true}).brief;
  assert.ok(learning.editorial.length>0 && learning.editorial.length<6);
  assert.ok(learning.editorial.every(row=>row.reason===reason && row.feedback_scope==="general"));
  assert.ok(Buffer.byteLength(JSON.stringify(learning))<=V3_LEARNING_BRIEF_BYTES);
  assert.ok(writingLearning(db,selection).brief.editorial.every(row=>row.reason?.endsWith("[…]") && Array.from(row.reason).length===320));
  db.close();
});

test("editorial benchmarks enumerate the patterns without implying a deterministic quality judgment",()=>{
  assert.equal(editorialBenchmarks.length,10);
  assert.equal(new Set(editorialBenchmarks.map(row=>row.id)).size,10);
  const invented=editorialBenchmarks.find(item=>item.id==="invented-quote")!;
  const bogus={n:1,job:"Open",device:"Claim",draft_line:founderText,creator_line:excerptKey(invented.weak).slice(0,80)};
  assert.match(checkV3({...output(),moves:[bogus]},context()),/quoted creator line/);
  const learning={editorial:["review:1"],arguments:[],hashes:[]};
  assert.match(learningReviewIssue({...output(),learning_review:{v:1,editorial_id:"review:1",argument_id:null,
    application:"Avoid invented quotations.",draft_quote:"Unwritten change."}},learning),/exact line/);

  // Optional, local owner examples never become assertion details or logs.
  const folder=path.resolve("benchmarks","private");
  if (fs.existsSync(folder)) {
    const synthetic=JSON.stringify(editorialBenchmarks);
    function check(value: unknown) {
      if (typeof value==="string" && value.trim().length>=24)
        assert.ok(!synthetic.includes(value.trim()),"Private benchmark text is present in a synthetic fixture.");
      else if (value && typeof value==="object") Object.values(value).forEach(check);
    }
    for (const entry of fs.readdirSync(folder,{withFileTypes:true})) if (entry.isFile() && entry.name.endsWith(".json")) {
      try {check(JSON.parse(fs.readFileSync(path.join(folder,entry.name),"utf8")));}
      catch {assert.fail("The private benchmark isolation check failed.");}
    }
  }
});

const reviewDimensions=["intent","pattern","intellectual_value","synthesis","originality","voice","evidence","presentation","instructions"];
const stopReason="The draft stops on the last line because the argument has landed.";
function counted(n:number, token="w") {
  const sentences:string[]=[];
  let left=n;
  while (left>0) {
    const take=Math.min(8,left);
    sentences.push(Array.from({length:take},(_,i)=>token+i).join(" ")+".");
    left-=take;
  }
  return sentences.join(" ");
}
function postDelivery(sample:string, contract:string|undefined, format="short_post", steps=["State the point","Stop"]) {
  const strict=contract===STUDY_WRITER_V31 || contract==="acc.study.writer.v3.2";
  const review=strict
    ? {...Object.fromEntries(reviewDimensions.map(key=>[key,{outcome:"pass",reason:"The draft uses the supplied journal note and then stops."}])),
      ...(contract==="acc.study.writer.v3.2" ? {stopped:{outcome:"pass",reason:stopReason}} : {})}
    : Object.fromEntries(reviewDimensions.map(key=>[key,"pass"]));
  const pattern=strict ? {opening:"Plain",sentence_form:"Fragments",sequence:["State"],closing:"Land",essential:["One point"],flexible:[],
    override:"No creator move was borrowed.",applications:[]} : undefined;
  return {v:3,status:"ok",controls_version:1,generated_at:stamp,draft_format:format,pattern:"Plain",sample,
    sources:["journal:1"],refs:[],moves:[],claims:[{text:"A synthetic belief.",type:"belief",by:["journal:1"]}],
    dropped:[],context:{theme:"",topic:"Queue",theme_source:"none",notion_failed:[]},
    insight:{insight:"One point.",why_it_matters:"It decides the next step.",different:"It does not add a second topic.",by:["journal:1"],steps,payoff:"Stop."},
    editorial:{v:1,scope:"root",evidence_rev:"rev",...(pattern ? {pattern} : {}),review}};
}
function postSent(contract:string|undefined, format="short_post", creator="alpha beta"): SentV3 {
  return {format,founder:["journal:1"],notion:[],creator:"samplecreator",post_id:"700",
    controls:{version:1,source:"journal",editorial:{v:1,scope:"root",evidence_rev:"rev"}},
    ...(contract ? {writer_contract:{id:contract}} : {}),creatorEvidence:[creator]};
}

test("v2, v3 and v3.1 keep their validation while v3.2 enforces the stop",()=>{
  const longDraft=counted(150);
  const sentence=(n:number)=>Array.from({length:n},(_,i)=>"s"+i).join(" ")+".";
  assert.equal(postLengthIssue(sentence(32),["alpha"]),"");
  assert.match(postLengthIssue(sentence(33),["alpha"]),/sample: a sentence is 33 words/);
  assert.equal(postLengthIssue(counted(100),["alpha ".repeat(58)]),"");
  assert.match(postLengthIssue(counted(101),["alpha ".repeat(58)]),/exceeds the 100-word ceiling/);
  assert.equal(postLengthIssue(counted(120),["alpha ".repeat(120)]),"");
  assert.match(postLengthIssue(counted(121),["alpha ".repeat(120)]),/exceeds the 120-word ceiling/);
  assert.equal(postLengthIssue(counted(140),["alpha ".repeat(200)]),"");
  assert.match(postLengthIssue(counted(141),["alpha ".repeat(200)]),/exceeds the 140-word ceiling/);

  for (const id of [undefined,"acc.study.writer.v2","acc.study.writer.v3",STUDY_WRITER_V31]) {
    assert.equal(checkV3(postDelivery(longDraft,id),postSent(id)),"",id || "none");
  }
  assert.equal(checkV3(postDelivery("A short point.\n\nThe queue is the limit.",STUDY_WRITER_V31,"long_post"),postSent(STUDY_WRITER_V31,"long_post")),"");
  assert.equal(checkV3(postDelivery("A short point about the queue.",STUDY_WRITER_V31,"long_post"),postSent(STUDY_WRITER_V31,"long_post")),"incompatible writer response");
  assert.equal(checkV3(postDelivery("A short point.",STUDY_WRITER_V31,"short_post",["Only one beat"]),postSent(STUDY_WRITER_V31)),"incompatible writer response");
  const v31WithStop=postDelivery("A short point.",STUDY_WRITER_V31);
  (v31WithStop.editorial.review as Record<string,unknown>).stopped={outcome:"pass",reason:stopReason};
  assert.match(checkV3(v31WithStop,postSent(STUDY_WRITER_V31)),/editorial\.review must contain the negotiated review dimensions/);

  const v32="acc.study.writer.v3.2";
  const creator=Array.from({length:58},()=>"alpha").join(" ");
  assert.equal(checkV3(postDelivery(counted(80),v32),postSent(v32,"short_post",creator)),"");
  assert.match(checkV3(postDelivery(counted(101),v32),postSent(v32,"short_post",creator)),/sample: 101 words exceeds the 100-word ceiling/);
  assert.match(checkV3(postDelivery(sentence(37),v32),postSent(v32,"short_post",creator)),/sample: a sentence is 37 words/);
  assert.equal(checkV3(postDelivery("A short point about the queue.",v32,"long_post",["Only one beat"]),postSent(v32,"long_post",creator)),"");
  assert.match(checkV3(postDelivery("A short point.",v32,"short_post",[]),postSent(v32)),/insight\.steps must list 1 to 6 beats/);
  const bare=postDelivery("A short point.",v32);
  (bare.editorial.review as Record<string,{outcome:string;reason:string}>).stopped={outcome:"pass",reason:"pass"};
  assert.match(checkV3(bare,postSent(v32)),/editorial\.review\.stopped\.reason must say where the draft stopped/);
  const article=["## Title options","First title","Second title","","## Central argument","One argument.","","## Article body","### Section",counted(180),"","## Cover concept","A tray of seedlings."].join("\n");
  assert.equal(checkV3(postDelivery(article,v32,"article"),postSent(v32,"article",creator)),"");
});

test("the outbound credential guard fails closed even with explicit writer instructions",async()=>{
  const db=tempDb();
  const result=await requestWriteSample(db,{ACC_ROUTINE_WEBHOOK_URL:"https://fixture.invalid",ACC_ROUTINE_WEBHOOK_KEY:"mock"},()=>{
    assert.fail("A request was sent with protected input.");
  }, {pattern:"Question",example:"https://x.com/thedankoe/status/1",journal_today:false,journal_id:0,flow:"Credential "+syntheticCredential});
  assert.equal(result.sent,false);
  assert.match(String(db.prepare("SELECT value FROM settings WHERE key='write_sample_note'").get()?.value),/blocked potential credential/);
  assert.equal(db.prepare("SELECT count(*) AS n FROM content_sample_requests").get()?.n,0);
  db.close();
});
