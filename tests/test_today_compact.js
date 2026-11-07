const {test}=require('node:test');const assert=require('node:assert/strict');
const {project,render}=require('../tools/founder_onboarding/static/compact-context.js');
function view(){return {objective:{days:60},journey:{name:'Synthetic',date:'2026-11-04',start_date:'2026-11-04',day:1,week:1,recorded_sessions:0,
  plan:{days:60,pace:'Modest',targets:{business_minutes:45}},activities:[],notes:[],goals:[],interests:[],inspirations:[],business_sessions_confirmed:0,context_revisions:1}};}
test('first session makes no returning-history or analytics claim',()=>{
  const p=project(view());assert.equal(p.first,true);assert.equal(p.date,null);assert.match(p.greeting,/welcome\./);assert.doesNotMatch(p.greeting,/back|left off/);assert.match(p.attention.observation,/unknown/);assert.match(p.attention.explanation,/not enough evidence/);
});
test('last recorded date is shown instead of inventing yesterday; IST notes retain their date',()=>{
  const v=view();v.journey.activities=[{text:'A real saved commitment',planned_for:'2026-11-02',state:'unconfirmed'}];
  v.journey.notes=[{kind:'decision',text:'A recorded choice',at:'2026-11-01T23:30:00+00:00'}];
  const p=project(v);assert.equal(p.previous,'2026-11-03');assert.equal(p.date,'2026-11-02');assert.equal(p.notes.length,1);assert.match(p.attention.observation,/does not establish/);assert.equal(p.first,false);
});
test('manual activity counts are kept distinct from unknown external outcomes',()=>{
  const v=view();v.journey.activities=[{category:'content',text:'Draft one idea',planned_for:'2026-11-04',state:'user_confirmed',confirmed_at:'2026-11-04T03:00:00Z'}];
  const nodes=new Map();const host={querySelector:s=>{if(!nodes.has(s))nodes.set(s,{});return nodes.get(s);}};
  render(host,v);const html=nodes.get('[data-journey-body]').innerHTML;
  assert.match(html,/1 activities confirmed/);assert.match(html,/published posts unknown/);assert.match(html,/reciprocal relationships unknown/);assert.match(html,/customer demand and revenue unknown/);assert.match(html,/Starting point unknown/);assert.equal(nodes.get('[data-focus-subtitle]').textContent,'1 of 1 confirmed');
});
test('a conversational duration correction is explained, not silently overwritten',()=>{
  const v=view();v.journey.conversation_objective_differs=true;v.objective.days=90;
  const p=project(v);assert.match(p.attention.observation,/90 days/);assert.match(p.attention.observation,/60/);assert.match(p.attention.explanation,/may not/);
});
test('saved user text remains text inside progress and evidence',()=>{
  const v=view();v.journey.goals=['<script>not executable</script>'];v.journey.notes=[{kind:'note',text:'<img src=x onerror=bad>',at:'2026-11-04T03:00:00Z'}];
  const nodes=new Map();render({querySelector:s=>{if(!nodes.has(s))nodes.set(s,{});return nodes.get(s);}},v);
  const html=[...nodes.values()].map(n=>n.innerHTML||'').join('');assert.doesNotMatch(html,/<script>|<img /);assert.match(html,/&lt;script&gt;/);assert.equal(project(v).first,false);
});
