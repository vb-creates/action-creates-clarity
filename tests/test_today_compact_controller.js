const {test}=require('node:test');const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const original=require('../src/static/today-marketing.js');
const journey=require('../tools/founder_onboarding/static/compact-context.js');
const script=fs.readFileSync(require.resolve('../tools/founder_onboarding/static/compact-today.js'),'utf8');
async function fixture(withSpeech=false){
  const nodes=new Map(),observers=[],buttons=['speak','type','refresh','done','undo','work'].map(name=>({name,disabled:false,hasAttribute:s=>s==='data-'+name}));
  const node=s=>{if(!nodes.has(s))nodes.set(s,{textContent:'',innerHTML:'',value:'',checked:true,addEventListener(){},focus(){},scrollIntoView(){}});return nodes.get(s);};
  const cards=[0,1].map(()=>({active:false,setAttribute(){},removeAttribute(){},classList:{toggle(name,value){this.card.active=value;}}}));cards.forEach(c=>{c.classList.card=c;});
  const host={isConnected:true,querySelector:node,querySelectorAll:s=>s.includes('[data-speak]')?buttons:s==='[data-done],[data-undo]'?buttons.filter(b=>['done','undo'].includes(b.name)):s==='[data-priority]'?cards:[]};
  let pending=false,nativeRequest,failRefresh=false,posts=0;
  const view={owner:'synthetic',briefing:{intro:'A grounded opening',cards:[],closing:'What is on your mind?'},limitations:[],priorities:[],completed:[],corrections:[],journey:{date:'2026-11-04',start_date:'2026-11-04',day:1,week:1,recorded_sessions:0,plan:{days:60,pace:'Modest',targets:{business_minutes:45}},activities:[],notes:[],goals:[],interests:[],inspirations:[],context_revisions:1,business_sessions_confirmed:0}};
  if(withSpeech)view.briefing.cards=[{heading:'First',task_id:'one',lead:'A real first step.',task:'Discuss it.'},{heading:'Second',task_id:'two',lead:'A real second step.',task:'Explore it.'}];
  async function request(path,options){if(options?.method==='POST'){posts++;return path==='/api/today/marketing/start'?{context:view,conversation:{id:'existing-thread'}}:{saved:true};}if(path==='/api/today/marketing'){if(failRefresh)throw new Error('Synthetic refresh failure');return view;}if(path==='/api/brain-dump/threads')return {threads:[{id:'existing-thread'}]};return {id:'existing-thread'};}
  const root={document:{querySelector:()=>({})},ACCFounderJourney:journey,ACCStorageOwners:{current:()=>'synthetic'},ACCTodayMarketing:original,ACCNativeBrainDump:{isPending:()=>pending,isDirty:()=>false,mount:options=>{nativeRequest=options.request;}},MutationObserver:class{constructor(callback){observers.push(callback);}observe(){}disconnect(){}},sessionStorage:{getItem(){return '';},setItem(){},removeItem(){}},addEventListener(){}};
  const spoken=[],synth={cancel(){},getVoices:()=>[{localService:true}],speak:u=>spoken.push(u)};
  vm.runInNewContext(script,{window:root});root.ACCTodayConversation.mount({host,request,navigate(){},speechFactory:withSpeech?callbacks=>original.createPlayback({...callbacks,synth,Utterance:function(text){this.text=text;}}):undefined});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(typeof nativeRequest,'function');
  return {buttons,nodes,cards,spoken,posts:()=>posts,setFailure:v=>{failRefresh=v;},async save(){pending=true;const result=await nativeRequest('/same-existing-conversation/turns',{method:'POST'});pending=false;observers.forEach(callback=>callback());return result;}};
}
test('existing native save finishes and compact controls unlock after native drain',async()=>{
  const f=await fixture();const result=await f.save();assert.equal(result.saved,true);assert.equal(f.posts(),1);assert.ok(f.buttons.every(b=>!b.disabled));
});
test('failed briefing refresh cannot fail a saved turn or unlock stale completion controls',async()=>{
  const f=await fixture();f.setFailure(true);const result=await f.save();assert.equal(result.saved,true);assert.equal(f.posts(),1);
  assert.ok(f.buttons.filter(b=>['done','undo'].includes(b.name)).every(b=>b.disabled));assert.ok(f.buttons.filter(b=>['speak','type','refresh'].includes(b.name)).every(b=>!b.disabled));assert.match(f.nodes.get('[data-notice]').textContent,/conversation was saved/);
});
test('Speak requires activation and actual speech callbacks highlight the corresponding compact task',async()=>{
  const f=await fixture(true);assert.equal(f.spoken.length,0);assert.equal(f.posts(),0);
  await f.nodes.get('[data-speak]').onclick();assert.equal(f.posts(),1);assert.equal(f.nodes.get('[data-panel="focus"]').open,true);
  f.spoken[0].onstart();assert.ok(f.cards.every(c=>!c.active));f.spoken[0].onend();f.spoken[1].onstart();assert.equal(f.cards[0].active,true);
  f.spoken[1].onend();f.spoken[2].onstart();assert.equal(f.cards[0].active,false);assert.equal(f.cards[1].active,true);
  f.nodes.get('[data-stop]').onclick();assert.ok(f.cards.every(c=>!c.active));
});
