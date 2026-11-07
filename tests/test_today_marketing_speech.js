const {test}=require('node:test');const assert=require('node:assert/strict');
const {createPlayback}=require('../src/static/today-marketing.js');
test('speech highlights actual utterance sections, stops, and ignores stale callbacks',()=>{
  const queued=[],active=[],notices=[];
  const synth={cancel(){},getVoices(){return [{localService:true}];},speak(u){queued.push(u);}};
  function Utterance(text){this.text=text;}
  const player=createPlayback({synth,Utterance,onActive:i=>active.push(i),onNotice:n=>notices.push(n)});
  assert.equal(queued.length,0);
  player.play([{text:'Opening',priority:-1},{text:'First priority',priority:0},{text:'Second priority',priority:1}]);
  queued[0].onstart();queued[0].onend();queued[1].onstart();assert.equal(active.at(-1),0);
  queued[1].onend();queued[2].onstart();assert.equal(active.at(-1),1);
  player.stop();queued[2].onend();assert.equal(active.at(-1),-1);assert.equal(queued.length,3);
});
test('no local voice falls back to written briefing without a remote voice',()=>{
  let spoken=false,notice='';
  createPlayback({synth:{cancel(){},getVoices(){return [{localService:false}];},speak(){spoken=true;}},Utterance:function(){},onActive(){},onNotice:n=>notice=n}).play([{text:'hello',priority:0}]);
  assert.equal(spoken,false);assert.match(notice,/unavailable/);
});
