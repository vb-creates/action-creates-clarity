"use strict";
(function(root){
  const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  let busy=false, playback=null;
  function mount({host,request,navigate,nativeAI=null,speechFactory}){
    if(!root.document.querySelector('[data-today-conversation-style]')){
      const link=root.document.createElement('link');link.rel='stylesheet';link.href='/today-conversation.css';
      link.dataset.todayConversationStyle='';root.document.head.append(link);
    }
    host.innerHTML=`<div class="today-conversation">
      <header class="today-welcome"><span class="today-kicker">A little space to think. A useful next step.</span>
        <h1>What are we working on today?</h1><p>Tell me what’s on your mind. We’ll find the next useful step together.</p>
        <div class="today-invitation"><button class="primary-button" data-speak>Speak to me <span aria-hidden="true">↗</span></button>
          <button class="text-button" data-type>Type to me <span aria-hidden="true">→</span></button></div>
        <p class="today-input-hint">Listen to a briefing, or open the conversation to type or use its microphone.</p>
      </header>
      <p data-notice class="today-notice" role="status" aria-live="polite"></p>
      <section class="today-briefing" data-briefing hidden aria-labelledby="today-briefing-heading">
        <div class="today-briefing-top"><h2 id="today-briefing-heading" tabindex="-1">A place to begin</h2>
          <div><button class="text-button" data-stop>Stop speaking</button><button class="text-button" data-replay>Read again</button><button class="text-button" data-refresh>Refresh</button></div></div>
        <p data-intro></p><p data-goal></p><div class="today-priorities" data-priorities></div><p data-closing></p>
        <button class="secondary-button" data-reply>Let’s talk it through</button>
      </section>
      <p data-speech class="today-speech-status" role="status" aria-live="polite"></p>
      <section data-conversation aria-label="Your continuing conversation" hidden></section>
      <div class="today-details">
        <details><summary>Listening options &amp; privacy</summary>
          <label><input type="checkbox" data-voice checked> Read the briefing aloud when I choose Speak to me</label>
          <p>Browser speech is an optional experiment using an available local voice. Text always works. The final voice technology is still undecided.</p>
          <p>The conversation’s microphone starts only when you choose it. Your browser may send audio to its speech service for transcription. Review your words before sending; ACC keeps only the text you choose to send.</p>
        </details>
        <details><summary>What this briefing is based on</summary><div data-context>Context is checked when you open the conversation. No external activity is assumed.</div></details>
        <details data-progress hidden><summary>Your completed work &amp; corrections</summary><div data-completed></div><div data-corrections></div></details>
        <a href="#project-context">Where we are →</a><a href="#history">Saved conversations →</a>
      </div>
    </div>`;
    const q=s=>host.querySelector(s);let view=null,opened=null;
    const current=()=>host.isConnected;
    const notice=text=>{if(current())q('[data-notice]').textContent=text;};
    const callbacks={onNotice:text=>{if(current())q('[data-speech]').textContent=text;},onActive:index=>{
      if(!current())return;
      host.querySelectorAll('[data-priority]').forEach((card,i)=>{
        card.classList.toggle('marketing-speaking',i===index);
        if(i===index)card.setAttribute('aria-current','step');else card.removeAttribute('aria-current');
      });
    }};
    playback=root.ACCTodayMarketing.textPlayback(callbacks);
    const stop=()=>playback.stop();
    const guarded=()=>busy||root.ACCNativeBrainDump?.isPending();
    function controls(){host.querySelectorAll('[data-speak],[data-type],[data-refresh],[data-done],[data-undo]').forEach(b=>{b.disabled=!!guarded();});}
    function play(){
      stop();if(!view)return;
      const b=view.briefing;
      const parts=[{text:b.intro,priority:-1},...b.cards.map((c,i)=>({text:c.lead+' '+c.task,priority:i})),{text:b.closing,priority:-1}];
      if(!q('[data-voice]').checked){callbacks.onNotice('Your written briefing is ready. Continue below whenever you’re ready.');return;}
      try{
        playback=speechFactory?speechFactory(callbacks):root.ACCTodayMarketing.createPlayback({...callbacks,synth:root.speechSynthesis,Utterance:root.SpeechSynthesisUtterance});
        playback.play(parts);
      }catch{playback=root.ACCTodayMarketing.textPlayback(callbacks);callbacks.onActive(-1);callbacks.onNotice('Speech isn’t available right now. Your written briefing and conversation are ready.');}
    }
    function reply(task){
      stop();const input=q('#conversation-text');
      if(!input){notice('Open your saved conversation in History to continue writing.');return;}
      if(task&&!input.value.trim()){
        input.value='Let’s work on this: '+task.text;input.dispatchEvent(new root.Event('input',{bubbles:true}));
      }
      input.focus();input.scrollIntoView({block:'center',behavior:'auto'});
    }
    function render(){
      const b=view.briefing;
      q('[data-briefing]').hidden=false;q('[data-progress]').hidden=false;
      q('[data-intro]').textContent=b.intro;q('[data-closing]').textContent=b.closing;
      q('[data-goal]').textContent=view.objective?`Your ${view.objective.days}-day goal: ${view.objective.text}`:'';
      q('[data-priorities]').innerHTML=b.cards.map(c=>`<article data-priority class="today-priority"><h3>${escape(c.heading)}</h3><p>${escape(c.lead)}</p><ul><li>${escape(c.task)}</li></ul><div class="today-priority-actions"><button class="secondary-button" data-work="${escape(c.task_id)}">Let’s work on that</button><button class="text-button" data-done="${escape(c.task_id)}">Mark as done</button></div></article>`).join('');
      q('[data-context]').innerHTML='<p>'+escape(view.limitations.join(' '))+'</p><p>'+escape(view.reviewed_business_context?.notice||'Only currently authorized reviewed records are included.')+'</p>'+view.priorities.map(p=>'<p>'+escape(p.reason)+'</p>').join('');
      q('[data-completed]').innerHTML=view.completed.map(c=>`<article><p>${escape(c.task)}</p><small>You confirmed · ${escape(c.confirmed_at)} · ${escape(c.receipt_id)} · not independently verified external activity</small><label>Why should this completion be corrected?<input data-reason="${escape(c.receipt_id)}" maxlength="500"></label><button class="secondary-button" data-undo="${escape(c.receipt_id)}">Undo completion</button></article>`).join('')||'<p>No work marked as done yet.</p>';
      q('[data-corrections]').innerHTML=(view.corrections||[]).map(c=>`<p>Completion corrected: ${escape(c.task)}<br>${escape(c.correction_reason)} · ${escape(c.corrected_at)}. Original receipt retained.</p>`).join('');
      host.querySelectorAll('[data-work]').forEach(button=>button.addEventListener('click',()=>reply(view.priorities.find(p=>p.id===button.dataset.work))));
      host.querySelectorAll('[data-done]').forEach(button=>button.addEventListener('click',async()=>{
        if(guarded())return;busy=true;controls();stop();
        const task=view.priorities.find(p=>p.id===button.dataset.done);
        try{view=await request('/api/today/marketing/complete',{method:'POST',body:JSON.stringify({task_id:task.id,task:task.text,confirmed:true,context_sha256:view.context_sha256})});if(current()){render();notice('Recorded as done, with your confirmation. You can correct it in completed work.');q('[data-reply]').focus({preventScroll:true});}}
        catch(error){notice(error.message+' Nothing is assumed complete. Refresh to check the saved state before retrying.');}
        finally{busy=false;if(current())controls();}
      }));
      host.querySelectorAll('[data-undo]').forEach(button=>button.addEventListener('click',async()=>{
        if(guarded())return;
        const receipt=view.completed.find(c=>c.receipt_id===button.dataset.undo);
        const reason=[...host.querySelectorAll('[data-reason]')].find(input=>input.dataset.reason===receipt.receipt_id).value.trim();
        if(!reason){notice('Please give a correction reason. The original receipt will be kept.');return;}
        busy=true;controls();stop();
        try{view=await request('/api/today/marketing/undo',{method:'POST',body:JSON.stringify({receipt_id:receipt.receipt_id,revision:receipt.revision,reason,confirmed:true})});if(current()){render();notice('Completion corrected. The original receipt is still in your history.');q('[data-reply]').focus({preventScroll:true});}}
        catch(error){notice(error.message);}
        finally{busy=false;if(current())controls();}
      }));
    }
    async function refresh(){const fresh=await request('/api/today/marketing');if(current()){view=fresh;render();}}
    function refreshFailed(){
      notice('Your conversation was saved. The briefing couldn’t refresh. Use Refresh before marking work done; don’t send the message again.');
      host.querySelectorAll('[data-done],[data-undo]').forEach(b=>{b.disabled=true;});
    }
    async function open(speak){
      if(guarded())return;
      if(opened){if(speak)play();else reply();return;}
      if(root.ACCNativeBrainDump?.isDirty()){notice('Please save your current conversation draft before opening the briefing.');return;}
      busy=true;controls();notice('Opening your conversation…');
      try{
        const result=await request('/api/today/marketing/start',{method:'POST',body:JSON.stringify({start:true})});
        if(!current())return;
        view=result.context;render();q('[data-conversation]').hidden=false;
        root.ACCNativeBrainDump.mount({host:q('[data-conversation]'),conversation:result.conversation,ownerScope:view.owner,nativeAI,navigate,isCurrent:current,
          request:root.ACCTodayMarketing.afterSuccessfulSave(request,async()=>{stop();await refresh();},refreshFailed)});
        opened=result;notice('');
        if(speak){q('#today-briefing-heading').focus({preventScroll:true});q('#today-briefing-heading').scrollIntoView({block:'start',behavior:'auto'});play();}else reply();
      }catch(error){notice(error.message);}
      finally{busy=false;if(current())controls();}
    }
    q('[data-speak]').addEventListener('click',()=>open(true));
    q('[data-type]').addEventListener('click',()=>open(false));
    q('[data-reply]').addEventListener('click',()=>reply());
    q('[data-stop]').addEventListener('click',stop);
    q('[data-replay]').addEventListener('click',()=>{if(!guarded())play();});
    q('[data-voice]').addEventListener('change',stop);
    q('[data-refresh]').addEventListener('click',async()=>{
      if(guarded())return;busy=true;controls();stop();
      try{await refresh();notice('Briefing updated.');}catch(error){refreshFailed();}
      finally{busy=false;/* A failed refresh keeps receipt controls disabled. */if(current())host.querySelectorAll('[data-speak],[data-type],[data-refresh]').forEach(b=>{b.disabled=false;});}
    });
    // Delegation also covers composer re-renders. Never start microphone capture.
    q('[data-conversation]').addEventListener('focusin',stop);
    q('[data-conversation]').addEventListener('pointerdown',stop);
  }
  root.ACCTodayConversation={mount,isPending:()=>busy,stop:()=>playback?.stop()};
  root.addEventListener('beforeunload',event=>{if(busy){event.preventDefault();event.returnValue='';}});
  root.addEventListener('pagehide',()=>playback?.stop());
})(window);
