const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const mapping=require('../tools/founder_onboarding/knowledge/approved-applications-2026-11-07.json');
const script=fs.readFileSync(require.resolve('../tools/founder_onboarding/static/writing-system.js'),'utf8');
function element(){
  const nodes=new Map(),events={};
  return {dataset:{},isConnected:true,value:'',checked:false,children:[],innerHTML:'',textContent:'',
    querySelector(key){if(!nodes.has(key))nodes.set(key,element());return nodes.get(key);},
    querySelectorAll(){return [];},prepend(node){this.children.unshift(node);},
    addEventListener(key,fn){events[key]=fn;},fire(key){return events[key]?.();}};
}
function fixture(){
  let owner='founder-test',busy=false;
  const root={ACCStorageOwners:{current:()=>owner},crypto:require('node:crypto').webcrypto,
    document:{createElement:element}};
  vm.runInNewContext(script,{window:root});
  const state={available:true,owner,conversation_id:'thread',date:'2026-11-07',weekday:'Saturday',
    calendar:mapping.calendar,current_slot:mapping.calendar.days.Saturday[0],choice:null,
    selection_sha256:'old-choice',csrf:'synthetic-csrf'};
  const calls=[],host=element();host.querySelector=()=>null;
  const view={id:'thread',turns:[]};
  const request=async(path,options)=>{calls.push({path,options});
    if(!options)return state;
    const data=JSON.parse(options.body);
    return {...state,choice:{topic:data.own_topic},selection_sha256:'new-choice'};};
  return {root,state,calls,host,view,request,isBusy:()=>busy,setBusy:value=>busy=value,setOwner:value=>owner=value};
}
test('stable seven-day calendar renders optional slots and separate newsletter without generated content',()=>{
  const f=fixture(),html=f.root.ACCWritingSystem.calendarHtml(f.state);
  assert.equal((html.match(/<li>/g)||[]).length,49);
  assert.equal((html.match(/<li>[^<]*only with genuine material/g)||[]).length,14);
  assert.match(html,/Separate Sunday newsletter/);assert.match(html,/Tuesday, Thursday and Saturday/);
  assert.match(html,/Informed perspective/);assert.doesNotMatch(html,/beginner/);
});
test('only genuine saved model topic options are exposed',()=>{
  const f=fixture(),a={speaker:'assistant',model:'synthetic-fixture-not-ai',response_diagnostic:{send_report:{outcome:'response_saved'},writing_workflow:{step:'topics'}}};
  assert.equal(f.root.ACCWritingSystem.topics({turns:[a]}),undefined);
  a.model='gpt-6.1-sol';assert.equal(f.root.ACCWritingSystem.topics({turns:[a]}),a);
});
test('own topic uses explicit existing conversation consent; never sends a model request',async()=>{
  const f=fixture();await f.root.ACCWritingSystem.attach(f);
  const panel=f.host.children[0],controls=panel.querySelector('[data-writing-controls]');
  controls.querySelector('[data-writing-own]').value='My real observation';controls.querySelector('[data-writing-slot]').value='6';
  await controls.querySelector('[data-writing-choose-own]').fire('click');assert.equal(f.calls.length,1);
  controls.querySelector('[data-writing-confirm]').checked=true;
  await controls.querySelector('[data-writing-choose-own]').fire('click');
  assert.equal(f.calls.length,2);assert.equal(f.calls[1].path,'/api/founder-writing/choose');
  const body=JSON.parse(f.calls[1].options.body);
  assert.equal(body.conversation_id,'thread');assert.equal(body.csrf,'synthetic-csrf');
  assert.equal(body.confirmed,true);assert.equal(body.optional_material_confirmed,true);
  assert.equal(body.assistant_turn_id,null);assert.equal(body.slot_id,'6');
  assert.match(panel.querySelector('[data-writing-state]').textContent,/No AI request or publication/);
  assert.equal(controls.querySelector('[data-writing-confirm]').checked,false);
});
test('owner switch and busy state block topic writes; edited text resets confirmation',async()=>{
  const f=fixture();await f.root.ACCWritingSystem.attach(f);
  const c=f.host.children[0].querySelector('[data-writing-controls]');
  c.querySelector('[data-writing-own]').value='<script>source text</script>';c.querySelector('[data-writing-confirm]').checked=true;
  c.querySelector('[data-writing-own]').fire('input');assert.equal(c.querySelector('[data-writing-confirm]').checked,false);
  c.querySelector('[data-writing-confirm]').checked=true;f.setBusy(true);
  await c.querySelector('[data-writing-choose-own]').fire('click');assert.equal(f.calls.length,1);
  f.setBusy(false);f.setOwner('other');await c.querySelector('[data-writing-choose-own]').fire('click');assert.equal(f.calls.length,1);
});
