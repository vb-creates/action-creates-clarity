const {test}=require('node:test');
const assert=require('node:assert/strict');
const {mount,afterSuccessfulSave,textPlayback}=require('../src/static/today-marketing.js');

function harness({voice=false,failStart=false,failVoice=false}={}){
  const nodes=new Map(),calls=[],players=[],mounted=[];
  const cards=Array.from({length:3},()=>({classList:{toggle(name,on){this.active=on;}},setAttribute(){},removeAttribute(){}}));
  function node(selector){
    if(!nodes.has(selector))nodes.set(selector,{hidden:selector==='[data-briefing]',checked:false,textContent:'',innerHTML:'',
      events:{},addEventListener(event,fn){this.events[event]=fn;}});
    return nodes.get(selector);
  }
  const view={owner:'synthetic',objective:null,completed:[],corrections:[],limitations:['External activity is unverified.'],
    priorities:Array.from({length:3},(_,i)=>({id:'task-'+i,text:'Exact synthetic task '+i,reason:'Saved context '+i,source:'experience'}))};
  const host={isConnected:true,innerHTML:'',querySelector:node,querySelectorAll:s=>s==='[data-priority]'?cards:[]};
  globalThis.ACCNativeBrainDump={isPending:()=>false,isDirty:()=>false,mount:options=>mounted.push(options)};
  mount({host,navigate(){},async request(path,options){calls.push({path,options});if(failStart)throw new Error('Paused: use Continue writing');return {context:view,conversation:{id:'synthetic'}};},
    speechFactory(callbacks){if(failVoice)throw new Error('Browser voice failed');return {stop(){callbacks.onActive(-1);},play(parts){players.push(parts);callbacks.onActive(1);}};}});
  node('[data-voice]').checked=voice;
  return {host,node,calls,players,mounted,cards,view,click:()=>node('[data-speak]').events.click()};
}

test('TODAY starts with Speak to me and no preloaded checklist or API request',()=>{
  const h=harness();
  assert.match(h.host.innerHTML,/primary-button" data-speak/);
  assert.match(h.host.innerHTML,/data-briefing hidden/);
  assert.equal(h.node('[data-priorities]').innerHTML,'');
  assert.equal(h.calls.length,0);
  assert.equal(h.players.length,0);
  assert.equal(h.mounted.length,0);
});

test('user activation reveals the three written priorities and existing composer; voice is optional',async()=>{
  const h=harness();await h.click();
  assert.equal(h.calls.length,1);
  assert.equal(h.calls[0].path,'/api/today/marketing/start');
  assert.equal(h.node('[data-briefing]').hidden,false);
  assert.equal((h.node('[data-priorities]').innerHTML.match(/Mark as done/g)||[]).length,3);
  assert.equal(h.players.length,0);
  assert.match(h.node('[data-speech]').textContent,/Written briefing ready/);
  assert.equal(h.mounted[0].conversation.id,'synthetic');
});

test('opted-in replaceable speech adapter gets same priority wording and activates its section',async()=>{
  const h=harness({voice:true});await h.click();
  assert.equal(h.players.length,1);
  assert.equal(h.players[0][2].text,`2. ${h.view.priorities[1].text}. ${h.view.priorities[1].reason}`);
  assert.equal(h.cards[1].classList.active,true);
  assert.equal(h.cards[0].classList.active,false);
});

test('speech adapter failure leaves briefing and conversation working',async()=>{
  const h=harness({voice:true,failVoice:true});await h.click();
  assert.equal(h.node('[data-briefing]').hidden,false);
  assert.equal(h.mounted.length,1);
  assert.match(h.node('[data-speech]').textContent,/Browser speech failed/);
});

test('refused paused start keeps briefing hidden and does not mount or speak',async()=>{
  const h=harness({voice:true,failStart:true});await h.click();
  assert.equal(h.node('[data-briefing]').hidden,true);
  assert.equal(h.mounted.length,0);
  assert.equal(h.players.length,0);
  assert.match(h.node('[data-notice]').textContent,/Continue writing/);
});

test('successful save with failed refresh returns original receipt once and does not resend',async()=>{
  const result={conversation:{id:'saved',turns:[{id:'durable-user-turn'}]}};
  let saves=0,refreshes=0,notices=0;
  const request=afterSuccessfulSave(async()=>{saves++;return result;},async()=>{refreshes++;throw new Error('offline');},()=>{notices++;});
  assert.equal(await request('/turns',{method:'POST'}),result);
  assert.equal(saves,1);assert.equal(refreshes,1);assert.equal(notices,1);
});

test('even a broken refresh notice cannot convert a successful save into a failure',async()=>{
  const result={saved:true};
  const request=afterSuccessfulSave(async()=>result,async()=>{throw new Error('offline');},()=>{throw new Error('detached UI');});
  assert.equal(await request('/turns',{method:'POST'}),result);
});

test('failed mutation stays failed with no refresh, retry or success notice',async()=>{
  let saves=0,refreshes=0,notices=0;
  const request=afterSuccessfulSave(async()=>{saves++;throw new Error('save refused');},async()=>{refreshes++;},()=>{notices++;});
  await assert.rejects(request('/turns',{method:'POST'}),/save refused/);
  assert.equal(saves,1);assert.equal(refreshes,0);assert.equal(notices,0);
});

test('text adapter clears speech highlighting without accessing browser speech',()=>{
  const active=[],notices=[];
  const adapter=textPlayback({onActive:i=>active.push(i),onNotice:n=>notices.push(n)});
  adapter.play([{text:'Written synthetic task',priority:0}]);adapter.stop();
  assert.deepEqual(active,[-1,-1]);assert.match(notices[0],/Written briefing ready/);
});
