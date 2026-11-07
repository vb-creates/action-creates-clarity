/* Disposable preview only. Actual ACC controller/routes; deterministic speech
   signals replace device audio. No models, microphone permission or private data. */
(async function(){
  const catalog=await (await fetch('/api/storage-owners')).json();
  const status=document.createElement('p');status.id='fixture-status';status.setAttribute('role','status');
  const main=document.querySelector('main');main.innerHTML='<section id="fixture-host"></section>';main.after(status);
  let mutations=0,reads=0;const mode=location.pathname;
  async function request(path,options={}){
    if(options.method==='POST')mutations++;
    if(path==='/api/today/marketing'&&mode.endsWith('/refresh-failure')){
      reads++;status.textContent=`Synthetic fixture: ${mutations} mutations, ${reads} failed refreshes`;
      throw new Error('Synthetic briefing refresh failure');
    }
    status.textContent=`Synthetic fixture: ${mutations} mutations, ${reads} failed refreshes`;
    const response=await fetch(path,{...options,headers:{'Content-Type':'application/json','X-ACC-Storage-Owner':'sample-native','X-ACC-Ownership-Manifest':catalog.manifest_sha256}});
    const data=await response.json();if(!response.ok)throw new Error(data.error);return data;
  }
  await import('/today-marketing.js');await import('/today-conversation.js');
  const synth={getVoices:()=>[{localService:true}],cancel(){this.current=null;},speak(utterance){this.current=utterance;}};
  const controls=document.createElement('div');controls.id='fixture-controls';
  controls.innerHTML='<button id="fixture-start">Fixture speech start signal</button><button id="fixture-next">Fixture speech end / next</button><button id="fixture-error">Fixture speech error</button>';
  status.after(controls);
  function signal(action){const utterance=synth.current;if(!utterance)return;action(utterance);}
  controls.querySelector('#fixture-start').onclick=()=>signal(u=>u.onstart());
  controls.querySelector('#fixture-next').onclick=()=>signal(u=>{u.onend();synth.current?.onstart();});
  controls.querySelector('#fixture-error').onclick=()=>signal(u=>u.onerror());
  const host=document.querySelector('#fixture-host');
  if(mode.endsWith('/legacy'))ACCTodayMarketing.mount({host,request,navigate(){}});
  else ACCTodayConversation.mount({host,request,navigate(){},speechFactory:callbacks=>{
    if(mode.endsWith('/speech-failure'))throw new Error('Synthetic device speech failure');
    return ACCTodayMarketing.createPlayback({...callbacks,synth,Utterance:function(text){this.text=text;}});
  }});
})();
