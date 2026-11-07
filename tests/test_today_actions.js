"use strict";
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const core=require('../src/static/brain-dump.js'),native=require('../src/static/native-brain-dump.js');
// Reuse only the disposable DOM/storage helpers, without repeating accepted tests.
const source=fs.readFileSync(require.resolve('./test_native_runtime.js'),'utf8');
const helpers=source.slice(source.indexOf('function node('),source.indexOf('test("native renderer'));
const setup=vm.runInNewContext('let serial=0; const decode=s=>s.replace(/&#(\\d+);/g,(_,n)=>String.fromCharCode(+n));\n'+helpers+'\nsetup;', {native,core,structuredClone});
const proposal={turn_id:'assistant-one',action:'Interview one customer.',reason:'Learn <before> selling.',sources:[{quote:'My goal is <growth>.'}],status:'unsaved',revision:0,proposal_sha256:'hash'};
function view(){return {id:'one',title:'Goal',date:'2026-11-01',purpose:'daily_brain_dump',status:'active',brain_dump:{version:2},turns:[],discoveries:[],business_actions:{current:null,proposal}};}
test('recommendation requires click; edited approval is exact, single and survives reopening',async()=>{
  let release;const posts=[];let saved=view();
  const f=setup({view:saved,post:async(url,data)=>{posts.push({url,data});await new Promise(r=>release=r);saved=structuredClone(saved);saved.business_actions={proposal:{...proposal,status:'accepted'},current:{wording:data.wording,revision:1,reviewed_at:'2026-11-01',source_record:{thread_id:'one'}}};},read:async()=>saved});
  assert.equal(posts.length,0);assert.match(f.h.html,/not approved/);assert.match(f.h.html,/&#60;before&#62;/);
  f.q('today-action-wording').value='Interview two customers.';f.q('today-action-wording').fire('input',{target:f.q('today-action-wording')});
  const first=f.q('today-action-approve').fire('click');await new Promise(setImmediate);
  await f.q('today-action-approve').fire('click');assert.equal(posts.length,1);assert.equal(f.q('today-action-wording').disabled,true);
  assert.equal(posts[0].data.wording,'Interview two customers.');release();await first;
  const reopened=setup({view:saved});assert.match(reopened.h.html,/Your approved next action/);assert.match(reopened.h.html,/Interview two customers/);assert.equal(reopened.q('today-action-approve'),null);
});
test('dismiss does not request approval or call inference',async()=>{
  let saved=view(),posted;
  const f=setup({view:saved,post:async(url,data)=>{posted={url,data};saved={...saved,business_actions:{current:null,proposal:{...proposal,status:'rejected'}}};},read:async()=>saved});
  await f.q('today-action-dismiss').fire('click');assert.equal(posted.data.action,'dismiss');assert.match(posted.url,/business-actions\/assistant-one\/review$/);assert.doesNotMatch(f.h.html,/Your approved next action/);
});
