"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm");
const owners=require("../src/static/storage-owners.js");
function project(){return {id:"project-one",name:"A saved project",description:"Actual saved direction",status:"active",updated_at:"2026-10-28",conversation:{id:"thread-one",title:"Saved discussion",turns:[
  {id:"older",sequence:1,speaker:"user",input_method:"text",text:"An older direction.",created_at:"2026-10-29"},
  {id:"correction",sequence:3,speaker:"user",input_method:"text",text:"My correction: investigate the smaller problem first.",created_at:"2026-10-28"},
  {id:"suggestion",sequence:4,speaker:"assistant",input_method:"system",text:"An assistant proposal, not an approved plan.",created_at:"2026-10-28"}
]}};}
test("resumption shows exact latest user correction by saved ordering, with source identity",()=>{
  const html=owners.buildContinuityHtml(project());
  assert.match(html,/My correction: investigate the smaller problem first/);assert.match(html,/message correction/);
  assert.doesNotMatch(html,/An older direction/);assert.match(html,/conversation thread-one/);assert.match(html,/Saved project status: active/);
});
test("assistant suggestions remain separate and never become an approved checkpoint",()=>{
  const html=owners.buildContinuityHtml(project());assert.match(html,/assistant suggestion · not user approval/);
  assert.match(html,/does not expose an approved-checkpoint contract/);assert.match(html,/separately authorized BUILD write contract/);
  assert.doesNotMatch(html,/<form|<textarea|<button/);
});
test("missing context and untrusted text do not invent progress or executable HTML",()=>{
  const p=project();p.name='<img src=x onerror=bad()>';p.conversation=null;
  const html=owners.buildContinuityHtml(p);assert.match(html,/No user-authored project discussion/);assert.doesNotMatch(html,/<img/);
  assert.match(html,/&lt;img/);assert.doesNotMatch(html,/Latest recorded user words/);
});
test("actual project renderer uses existing GETs and read-only payload only",async()=>{
  const app=fs.readFileSync(require.resolve('../src/static/app.js'),'utf8');
  const code=app.slice(app.indexOf('async function renderBuildProject('),app.indexOf('async function route('));
  const calls=[],main={innerHTML:'',insertAdjacentHTML(_position,s){this.innerHTML+=s;}};
  const render=vm.runInNewContext(code+'\nrenderBuildProject;', {main,state:{nativeCapabilities:{owner_routing:true}},e:String,window:{ACCStorageOwners:owners},
    api:async(path,options)=>{calls.push({path,options});return path.endsWith('/project-one')?project():[];}});
  await render('project-one');assert.equal(calls.length,2);assert.ok(calls.every(c=>c.options===undefined));
  assert.match(main.innerHTML,/Read the saved project conversation/);assert.match(main.innerHTML,/My correction/);
});
