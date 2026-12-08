import test from "node:test";
import assert from "node:assert/strict";
import fixtures from "./fixtures/study-v4-parity.json";
import { checkV3, contextFromBrief, dropSupplementary } from "../lib/study-v3-result";
import { readNotionWrite, WRITE_PARENT } from "../lib/notion-write";
import { masterStudyContract, PATTERN_FIRST_STUDY_CONTRACT } from "../lib/study-master-contract";

const pageId="00000000-0000-4000-8000-000000000413";

test("the shared V4 fixture pack targets the unchanged approved contract",()=>{
  assert.equal(fixtures.brief.writer_contract.sha256,masterStudyContract("acc.study.writer.v4").sha256);
});

test("V4.1 requires an evidenced pattern unless the founder changes the format",()=>{
  const contract=masterStudyContract(PATTERN_FIRST_STUDY_CONTRACT);
  assert.equal(contract.sha256,"10ff5f258fe0d71452b18821758afcb036d6a462356e399fc6ece858915e3e07");
  assert.match(contract.instructions,/Preserve the creator's central idea and intellectual direction/u);
  const brief={...fixtures.brief,writer_contract:contract};
  const sent=contextFromBrief(brief);
  const result=structuredClone(fixtures.response);
  assert.match(checkV3(result,sent),/^moves must identify/u);
  // Choosing a new subject does not itself change the selected format.
  assert.ok(sent.controls);
  const subject={id:"subject:42",text:"A founder-selected topic."};
  const withSubject={...result,sources:[subject.id],source_fit:[{id:subject.id,why:"The founder chose this subject."}]};
  assert.match(checkV3(withSubject,{...sent,controls:{...sent.controls,subject}}),/^moves must identify/u);
  const differentFormat={...sent,controls:{...sent.controls,source_format:"long_post" as const}};
  assert.equal(checkV3(result,differentFormat),"");
  const withMoves={...result,moves:[{n:1,job:"Lead with the decision",device:"Direct statement",
    creator_line:"Keep the decision above the meeting transcript.",draft_line:"Record the decision in the first line."}],editorial:{
      ...result.editorial,pattern:{...result.editorial.pattern,applications:[{n:1,reason:"Leading with the decision lets the reader evaluate the notes."}]}
    }};
  assert.match(checkV3(withMoves,sent),/^editorial\.pattern\.override/u);
  const {override: _override, ...pattern}=withMoves.editorial.pattern;
  assert.equal(checkV3({...withMoves,editorial:{...withMoves.editorial,pattern}},sent),"");
  assert.equal(checkV3(result,contextFromBrief(fixtures.brief)),"");
});

for (const entry of fixtures.cases) test("V4 shared parity · "+entry.id,async()=>{
  const packet=structuredClone({brief:fixtures.brief,response:fixtures.response});
  function target(path:string) {
    const parts=path.split(".");
    let current:Record<string,unknown>=packet;
    for (const part of parts.slice(0,-1)) current=current[part] as Record<string,unknown>;
    return {current,key:parts.at(-1)!};
  }
  for (const [path,value] of entry.set as [string,unknown][]) {
    const {current,key}=target(path);
    current[key]=structuredClone(value);
  }
  for (const path of entry.remove) {
    const {current,key}=target(path);
    delete current[key];
  }

  const send:typeof fetch=async(input)=>{
    const url=new URL(String(input));
    if (url.pathname==="/v1/pages/"+pageId) return Response.json({id:pageId,archived:false,public_url:null,parent:{page_id:WRITE_PARENT}});
    assert.equal(url.pathname,"/v1/blocks/"+pageId+"/children");
    return Response.json({has_more:false,next_cursor:null,results:[
      {type:"code",code:{language:"json",rich_text:[{plain_text:JSON.stringify(packet.response)}]}},
      {type:"paragraph",paragraph:{rich_text:[{plain_text:"ACC COMPLETE "+packet.brief.request_id}]}},
    ]});
  };
  let issue;
  try { issue=await readNotionWrite({ACC_NOTION_TOKEN:"fixture"},send,packet.brief.request_id,pageId); }
  catch (error) {
    assert.equal(entry.expected,"invalid");
    assert.match(String(error),/invalid JSON, version or request ID/u);
    return;
  }
  assert.ok(issue?.rawV3);
  const sent=contextFromBrief(packet.brief);
  dropSupplementary(issue.rawV3,sent);
  const note=checkV3(issue.rawV3,sent);
  const error=issue.rawV3.error as {detail?:unknown}|undefined;
  const outcome=!note ? "success" : issue.rawV3.status==="rejected" && note===error?.detail ? "valid-rejection" : "invalid";
  assert.equal(outcome,entry.expected,note);
});
