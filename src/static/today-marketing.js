"use strict";
(function(root){
  const escape=v=>String(v??"").replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  let busy=false, playback=null;
  function createPlayback({synth,Utterance,onActive,onNotice}){
    let epoch=0,timer=null;
    function stop(){epoch++;root.clearTimeout(timer);synth?.cancel();onActive(-1);onNotice('Speech stopped. You can read, replay or continue the conversation.');}
    function play(parts){
      stop();
      const voice=synth?.getVoices().find(v=>v.localService);
      if(!voice||!Utterance){onNotice('A local spoken voice is unavailable. Read the briefing or use the conversation below.');return;}
      const run=epoch;
      function next(i){
        if(run!==epoch)return;
        if(i===parts.length){onActive(-1);onNotice('Your turn. Type below or start the microphone.');return;}
        const utterance=new Utterance(parts[i].text);utterance.voice=voice;utterance.rate=0.96;
        utterance.onstart=()=>{root.clearTimeout(timer);if(run===epoch)onActive(parts[i].priority);};
        utterance.onend=()=>next(i+1);
        utterance.onerror=()=>{if(run===epoch){stop();onNotice('Speech stopped. Your written briefing and text conversation remain available.');}};
        timer=root.setTimeout(()=>{if(run===epoch){stop();onNotice('Speech did not start on this device. Read the briefing or try Replay briefing.');}},5000);
        try{synth.speak(utterance);}catch{utterance.onerror();}
      }
      onNotice('Reading your briefing…');next(0);
    }
    return {play,stop};
  }
  function textPlayback({onActive,onNotice}){
    return {stop(){onActive(-1);},play(){onActive(-1);onNotice('Written briefing ready. Browser voice is an optional prototype; you can continue by text.');}};
  }
  function browserSpeechPrototype(callbacks){return createPlayback({...callbacks,synth:root.speechSynthesis,Utterance:root.SpeechSynthesisUtterance});}
  function afterSuccessfulSave(request,refresh,onFailure){
    return async(path,options)=>{
      const result=await request(path,options);
      if(options?.method&&options.method!=='GET'){
        try{await refresh();}catch(error){try{onFailure(error);}catch{/* A saved mutation stays successful even if its notice cannot render. */}}
      }
      return result;
    };
  }
  function mount({host,request,navigate,speechFactory=browserSpeechPrototype}){
    host.innerHTML='<section class="marketing-brief"><button class="primary-button" data-speak>Speak to me</button><p>Start your contextual daily conversation and written briefing.</p><label><input type="checkbox" data-voice> Try provisional local browser speech (optional)</label><p>Final voice technology is undecided. Text always works. Use the existing microphone control in the conversation only when you choose; browser recognition may process audio through its provider.</p><p data-speech role="status"></p><div data-briefing hidden><h2>There are three things worth focusing on today</h2><button class="secondary-button" data-stop>Stop speaking</button> <button class="secondary-button" data-replay>Replay briefing</button> <button class="secondary-button" data-refresh>Refresh briefing</button><p data-goal></p><ol data-priorities></ol><details><summary>Your recorded completions and corrections</summary><div data-completed></div><div data-corrections></div></details></div><p data-notice role="status"></p></section><section data-conversation></section>';
    const q=s=>host.querySelector(s);let view=null,opened=null;
    const callbacks={
      onNotice:text=>{if(host.isConnected)q('[data-speech]').textContent=text;},
      onActive:index=>{host.querySelectorAll('[data-priority]').forEach((card,i)=>{card.classList.toggle('marketing-speaking',i===index);if(i===index)card.setAttribute('aria-current','step');else card.removeAttribute('aria-current');});}};
    playback=textPlayback(callbacks);
    function play(){
      playback.stop();
      try{playback=q('[data-voice]').checked?speechFactory(callbacks):textPlayback(callbacks);playback.play(parts());}
      catch{playback=textPlayback(callbacks);playback.play(parts());callbacks.onNotice('Browser speech failed. Your written briefing and text conversation remain available.');}
    }
    function parts(){return [{text:'Let’s take this one step at a time. There are three things I think we should focus on today.',priority:-1},
      ...view.priorities.map((p,i)=>({text:`${i+1}. ${p.text}. ${p.reason}`,priority:i})),
      {text:view.completed.length?'You marked this done: '+view.completed[0].task+'. What did you learn?':view.objective?'Which one should we talk through first?':'What would you like your marketing to achieve over 60 or 90 days?',priority:-1}];}
    function render(){
      q('[data-goal]').textContent=view.objective?`${view.objective.days}-day objective: ${view.objective.text}`:'Your 60/90-day objective is not confirmed here. Tell me naturally: “My 60-day marketing goal is …”';
      const heading=p=>p.source==='missing-marketing-objective'?'Confirm your objective':p.source.startsWith('reviewed:')?'Apply reviewed business direction':p.source.startsWith('draft:')?'Review saved writing':p.source.startsWith('approved-task:')?'Continue your accepted task':p.source.startsWith('objective:')?'Develop a lived example':p.source.startsWith('turn:')?'Explore your thought':p.source.startsWith('followup:')?'Reflect on completed work':({experience:'Start from experience',reader:'Choose a reader problem',discussion:'Bring a real discussion',outcome:'Record what happened'}[p.source]||'Choose your next step');
      q('[data-priorities]').innerHTML=view.priorities.map((p,i)=>`<li data-priority><h3>${i+1}. ${heading(p)}</h3><ul><li>${escape(p.text)}</li><li>${escape(p.reason)}</li></ul><button class="secondary-button" data-done="${escape(p.id)}">Mark as done</button></li>`).join('');
      q('[data-completed]').innerHTML=view.completed.map(c=>`<p>${escape(c.task)}<br><small>You confirmed · ${escape(c.confirmed_at)} · ${escape(c.receipt_id)}</small></p>`).join('')||'<p>No completions recorded.</p>';
      q('[data-completed]').innerHTML+=view.completed.map(c=>`<label>Correction reason for ${escape(c.task)}<input data-reason="${escape(c.receipt_id)}" maxlength="500"></label><button class="secondary-button" data-undo="${escape(c.receipt_id)}">Undo completion</button>`).join('');
      q('[data-corrections]').innerHTML=(view.corrections||[]).map(c=>`<p>Completion corrected: ${escape(c.task)}<br>${escape(c.correction_reason)} · ${escape(c.corrected_at)} · original receipt retained</p>`).join('');
      q('[data-notice]').textContent=view.limitations.join(' ');
      q('[data-speak]').disabled=false;
      host.querySelectorAll('[data-done]').forEach(button=>button.addEventListener('click',async()=>{
        if(busy||root.ACCNativeBrainDump?.isPending())return;busy=true;playback.stop();button.disabled=true;
        const task=view.priorities.find(p=>p.id===button.dataset.done);
        try{view=await request('/api/today/marketing/complete',{method:'POST',body:JSON.stringify({task_id:task.id,task:task.text,confirmed:true,context_sha256:view.context_sha256})});if(host.isConnected)render();}
        catch(error){if(host.isConnected)q('[data-notice]').textContent=error.message+' Nothing is assumed complete; reload to inspect saved receipts before retrying.';}
        finally{busy=false;if(button.isConnected)button.disabled=false;}
      }));
      host.querySelectorAll('[data-undo]').forEach(button=>button.addEventListener('click',async()=>{
        if(busy||root.ACCNativeBrainDump?.isPending())return;
        const receipt=view.completed.find(c=>c.receipt_id===button.dataset.undo);
        const reason=[...host.querySelectorAll('[data-reason]')].find(input=>input.dataset.reason===receipt.receipt_id).value.trim();
        if(!reason){q('[data-notice]').textContent='Please give a correction reason. The original receipt will be preserved.';return;}
        busy=true;button.disabled=true;playback.stop();
        try{view=await request('/api/today/marketing/undo',{method:'POST',body:JSON.stringify({receipt_id:receipt.receipt_id,revision:receipt.revision,reason,confirmed:true})});if(host.isConnected)render();}
        catch(error){if(host.isConnected)q('[data-notice]').textContent=error.message;}
        finally{busy=false;if(button.isConnected)button.disabled=false;}
      }));
    }
    async function refresh(){const fresh=await request('/api/today/marketing');if(host.isConnected){view=fresh;render();}}
    q('[data-speak]').disabled=false;
    q('[data-speak]').addEventListener('click',async()=>{
      if(busy||root.ACCNativeBrainDump?.isPending()||root.ACCNativeBrainDump?.isDirty())return;busy=true;
      try{
        opened=await request('/api/today/marketing/start',{method:'POST',body:JSON.stringify({start:true})});
        if(!host.isConnected)return;
        view=opened.context;q('[data-briefing]').hidden=false;render();play();
        root.ACCNativeBrainDump.mount({host:q('[data-conversation]'),conversation:opened.conversation,ownerScope:view.owner,
          request:afterSuccessfulSave(request,async()=>{playback.stop();await refresh();},()=>{
            if(host.isConnected){q('[data-notice]').textContent='Your conversation action succeeded. The briefing could not refresh; use Refresh briefing. Do not resend the saved message.';host.querySelectorAll('[data-done],[data-undo]').forEach(b=>{b.disabled=true;});}
          }),
          navigate,isCurrent:()=>host.isConnected,nativeAI:root.ACCMarketingNativeAI||null});
      }catch(error){if(host.isConnected)q('[data-notice]').textContent=error.message;}
      finally{busy=false;}
    });
    q('[data-stop]').addEventListener('click',()=>playback.stop());
    q('[data-replay]').addEventListener('click',()=>{if(view)play();});
    q('[data-voice]').addEventListener('change',()=>playback.stop());
    q('[data-refresh]').addEventListener('click',()=>{if(!busy&&!root.ACCNativeBrainDump?.isPending()){playback.stop();refresh().catch(error=>{if(host.isConnected)q('[data-notice]').textContent=error.message;});}});
  }
  const api={mount,createPlayback,textPlayback,afterSuccessfulSave,isPending:()=>busy,stop:()=>playback?.stop()};
  root.addEventListener?.('beforeunload',event=>{if(busy){event.preventDefault();event.returnValue='';}});
  root.addEventListener?.('pagehide',()=>playback?.stop());
  root.ACCTodayMarketing=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
