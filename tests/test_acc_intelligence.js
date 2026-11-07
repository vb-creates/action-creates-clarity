const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),crypto=require('node:crypto');
const selector=require('../tools/founder_onboarding/static/method-selector.js');
const catalog=require('../tools/founder_onboarding/knowledge/catalog-2026-11-05.json');
const scenarios=require('./fixtures/knowledge_scenarios.json');
const input=s=>({...s,owner:'synthetic-'+s.id,selected_owner:'synthetic-'+s.id,authorized:true});
const privateBrand=/Dan Koe|\bDK-\d{3}\b|\bM\d{2,3}\b/;
for(const scenario of scenarios)test('actual corpus selection: '+scenario.id,()=>{
  const result=selector.select(input(scenario));assert.equal(result.trace.candidates[0]?.method_id||null,scenario.expected);
  assert.equal(result.public.status,scenario.expected?'proposal':'insufficient');assert.doesNotMatch(JSON.stringify(result.public),privateBrand);
  if(scenario.expected){assert.equal(result.trace.candidates[0].review_status,'research_pending');assert.match(result.public.review_notice,/not yet founder-approved/);assert.ok(result.trace.candidates[0].source_ids.length);}
  if(scenario.unfinished)assert.match(result.public.action,/does not replace/);
  if(scenario.id==='writer')assert.match(result.public.action,/own words/);
});
test('all 81 records and 102 actual cards are discoverable with valid references and hashes',()=>{
  assert.deepEqual(catalog.sources.map(s=>s.id),Array.from({length:81},(_,i)=>'DK-'+String(i+1).padStart(3,'0')));
  assert.deepEqual(catalog.methods.map(m=>m.id),Array.from({length:102},(_,i)=>'M'+String(i+1).padStart(2,'0')));
  for(const m of catalog.methods){assert.ok(m.card_excerpt.length>100);assert.equal(crypto.createHash('sha256').update(m.card_excerpt).digest('hex'),m.card_sha256);assert.ok(m.source_ids.every(id=>catalog.sources.some(s=>s.id===id)));assert.equal(m.production_eligible,false);}
  assert.ok(selector.search('strategic position tactics').some(v=>v.method.id==='M102'));
});
test('unresolved sources remain non-actionable; no caption completeness invented',()=>{
  for(const id of ['DK-075','DK-077','DK-081']){const s=catalog.sources.find(s=>s.id===id);assert.equal(s.evidence.basis,'unresolved_intake');assert.equal(s.evidence.usable_for_preview,false);assert.match(s.attribution,/unverified/);}
  assert.equal(catalog.sources.find(s=>s.id==='DK-024').evidence.video,'not_full_verified');
  assert.equal(catalog.sources.find(s=>s.id==='DK-080').evidence.basis,'research_reports_author_text');
});
test('pending cards cannot become authoritative production policy',()=>{
  const result=selector.select(input(scenarios[2]),{mode:'production'});assert.equal(result.public.status,'insufficient');assert.equal(result.trace.candidates.length,0);assert.ok(result.trace.excluded.every(m=>m.reason==='founder_approval_missing'));
});
test('source and relationship prerequisites cannot be inferred from a goal',()=>{
  const result=selector.select(input({...scenarios[2],evidence:{}}));assert.equal(result.public.status,'insufficient');
  const writing=selector.select(input({...scenarios[1],evidence:{}}));assert.equal(writing.public.status,'insufficient');
});
test('private inputs never mutate the shared catalog or another owner result',()=>{
  const before=JSON.stringify(selector.catalog);const a=selector.select(input(scenarios[0]));const b=selector.select(input(scenarios[2]));assert.notEqual(a.trace.owner,b.trace.owner);assert.equal(JSON.stringify(selector.catalog),before);assert.ok(Object.isFrozen(selector.catalog.methods[0]));
  assert.throws(()=>selector.select({...input(scenarios[0]),selected_owner:'someone-else'}),/same-owner/);
});
test('missing and unverified evidence fail closed even if a cached eligibility flag is wrong',()=>{
  const copy=JSON.parse(JSON.stringify(selector.catalog));copy.sources.forEach(s=>{s.evidence.usable_for_preview=false;});
  const sandbox={ACCResearchCatalog:copy};vm.runInNewContext(fs.readFileSync(require.resolve('../tools/founder_onboarding/static/method-selector.js'),'utf8'),sandbox);
  assert.equal(sandbox.ACCMethodSelector.select(input(scenarios[2])).public.status,'insufficient');
});
test('TODAY evidence path uses current authorized context and preserves its original tasks',()=>{
  const ui=require('../tools/founder_onboarding/static/compact-context.js');
  const view={owner:'synthetic-live',priorities:[{id:'original-task',text:'Review the existing draft'}],journey:{goals:['Write useful authentic posts'],activities:[],date:'2026-11-05'}};
  const before=JSON.stringify(view);const result=ui.recommend(view,scenarios[1].question);assert.equal(result.public.status,'proposal');assert.equal(JSON.stringify(view),before);
  const node={html:'',querySelector(){return null;},insertAdjacentHTML(where,html){this.html=html;}};
  const host={querySelector:()=>node};ui.applyKnowledge(host,view,scenarios[1].question);assert.match(node.html,/Why this possible approach/);assert.doesNotMatch(node.html,privateBrand);assert.ok(host.accIntelligence.candidates[0].method_id);
});
test('TODAY refuses a stale owner view after the selected owner changes',()=>{
  const ui=require('../tools/founder_onboarding/static/compact-context.js');
  const previous=globalThis.ACCStorageOwners;globalThis.ACCStorageOwners={current:()=>null};
  try{assert.throws(()=>ui.recommend({owner:'previous-owner',journey:{goals:[],activities:[]}},'Help me write'),/same-owner/);}
  finally{if(previous)globalThis.ACCStorageOwners=previous;else delete globalThis.ACCStorageOwners;}
});
