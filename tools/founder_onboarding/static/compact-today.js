"use strict";
/* Isolated preview presentation of ACC TODAY. Native conversation, speech
   adapter, save wrapper and completion/correction APIs remain the existing ones. */
(function(root){
  let busy=false,playback=null;
  function mount({host,request,navigate,nativeAI=null,speechFactory}){
    if(!root.document.querySelector('[data-today-conversation-style]')){
      const link=root.document.createElement('link');link.rel='stylesheet';link.href='/today-conversation.css';link.dataset.todayConversationStyle='';root.document.head.append(link);
    }
    const journey=root.ACCFounderJourney,escape=journey.esc;
    host.innerHTML=`<div class="today-conversation today-compact">
      <header class="today-welcome"><h1 class="acc-chat-sr-only">Today</h1><p class="compact-welcome-bubble" data-welcome>Hi there. Shall we find a useful place to begin?</p>
        <div class="today-invitation"><button class="primary-button" data-speak>Speak to me <span aria-hidden="true">↗</span></button><button class="text-button" data-type>Type to me <span aria-hidden="true">→</span></button></div></header>
      <p class="today-notice" data-notice role="status" aria-live="polite"></p>
      <div class="compact-sections">
        <details class="compact-section" data-panel="journey"><summary><span><strong>Your journey</strong><small data-journey-subtitle>View your recorded progress</small></span><span class="compact-chevron" aria-hidden="true">+</span></summary><div class="compact-section-body"><div data-journey-body></div><h3>Recent notes & decisions</h3><div data-recorded-notes></div><label for="journey-note">Something to remember</label><textarea id="journey-note" maxlength="2000" placeholder="A real observation, a decision, or something to explore…"></textarea><div class="journey-note-actions"><label>Record as <select id="journey-note-kind"><option value="note">Note</option><option value="decision">My decision</option></select></label><button class="secondary-button" data-save-note>Save note</button></div><p data-note-status role="status"></p></div></details>
        <details class="compact-section" data-panel="yesterday"><summary><span><strong>Yesterday</strong><small data-yesterday-subtitle>No earlier activity assumed</small></span><span class="compact-chevron" aria-hidden="true">+</span></summary><div class="compact-section-body" data-yesterday-body></div></details>
        <details class="compact-section" data-panel="attention"><summary><span><strong>What needs attention</strong><small>Your strategy and next adjustments</small></span><span class="compact-chevron" aria-hidden="true">+</span></summary><div class="compact-section-body" data-attention-body></div></details>
        <details class="compact-section" data-panel="focus"><summary><span><strong>Today’s focus</strong><small data-focus-subtitle>Your next useful actions</small></span><span class="compact-chevron" aria-hidden="true">+</span></summary><div class="compact-section-body">
          <section data-briefing aria-labelledby="today-briefing-heading"><div class="today-briefing-top"><h2 id="today-briefing-heading" tabindex="-1">One useful step at a time</h2><div><button class="text-button" data-stop>Stop speaking</button><button class="text-button" data-replay>Read again</button><button class="text-button" data-refresh>Refresh</button></div></div><p data-intro></p><p data-goal></p><div data-priorities></div><p data-closing></p><button class="secondary-button" data-reply>Let’s talk it through</button></section>
          <details class="compact-corrections"><summary>Your completed work & corrections</summary><div data-completed></div><div data-corrections></div></details>
        </div></details>
      </div>
      <p data-speech class="today-speech-status" role="status" aria-live="polite"></p>
      <section class="compact-chat" aria-label="Chat with ACC"><div class="compact-chat-title"><h2>Chat with ACC</h2><button class="text-button" data-show-conversation aria-expanded="false">Show conversation</button></div><section data-conversation aria-label="Your continuing conversation"><p>Your saved conversation is opening…</p></section></section>
      <div class="today-details"><details><summary>Listening options & privacy</summary><label><input type="checkbox" data-voice checked> Read aloud when I choose Speak to me</label><p>Browser speech is optional and uses an available local voice. Text always works. Final voice technology is undecided.</p><p>The conversation’s microphone starts only when you choose it. Your browser may send audio to its speech service for transcription. Review your words before sending; ACC keeps only the text you send.</p></details><details><summary>What this briefing is based on</summary><div data-context>Only your saved, authorized context is used.</div></details><a href="#project-context">Where we are →</a><a href="#history">Saved conversations →</a></div>
    </div>`;
    const q=s=>host.querySelector(s),current=()=>host.isConnected;
    let view=null,mountedId=null,started=false,initializing=true,noteCommand=null,receiptsCurrent=false;
    const notice=text=>{if(current())q('[data-notice]').textContent=text;};
    const callbacks={onNotice:text=>{if(current())q('[data-speech]').textContent=text;},onActive:index=>{
      if(!current())return;
      host.querySelectorAll('[data-priority]').forEach((card,i)=>{card.classList.toggle('marketing-speaking',i===index);if(i===index)card.setAttribute('aria-current','step');else card.removeAttribute('aria-current');});
    }};
    playback=root.ACCTodayMarketing.textPlayback(callbacks);
    const stop=()=>playback.stop();
    const guarded=()=>busy||initializing||root.ACCNativeBrainDump?.isPending();
    function controls(){host.querySelectorAll('[data-speak],[data-type],[data-refresh],[data-done],[data-undo],[data-work]').forEach(b=>{b.disabled=!!guarded()||(!receiptsCurrent&&(b.hasAttribute('data-done')||b.hasAttribute('data-undo')));});}
    function revealConversation(){q('.today-compact').classList.add('conversation-open');q('[data-show-conversation]').setAttribute('aria-expanded','true');q('[data-show-conversation]').textContent='Hide conversation';}
    function reply(task){
      stop();const input=q('#conversation-text');
      if(!input){notice('This conversation may be paused. Use Continue writing below or open it in History.');q('.compact-chat').scrollIntoView({block:'center'});return;}
      revealConversation();
      if(task&&!input.value.trim()){input.value='Let’s work on this: '+task.text;input.dispatchEvent(new root.Event('input',{bubbles:true}));}
      input.focus();input.scrollIntoView({block:'center',behavior:'auto'});
    }
    function play(){
      stop();if(!view)return;q('[data-panel="focus"]').open=true;
      const b=view.briefing,parts=[{text:b.intro,priority:-1},...b.cards.map((c,i)=>({text:c.lead+' '+c.task,priority:i})),{text:b.closing,priority:-1}];
      if(!q('[data-voice]').checked){callbacks.onNotice('Your written briefing is ready. Continue whenever you’re ready.');return;}
      try{playback=speechFactory?speechFactory(callbacks):root.ACCTodayMarketing.createPlayback({...callbacks,synth:root.speechSynthesis,Utterance:root.SpeechSynthesisUtterance});playback.play(parts);}
      catch{playback=root.ACCTodayMarketing.textPlayback(callbacks);callbacks.onActive(-1);callbacks.onNotice('Speech isn’t available right now. Your written briefing and conversation are ready.');}
    }
    if(root.ACCSourceContextEnabled){
      const panel=root.document.createElement('details');panel.innerHTML='<summary>Sources you permit ACC to use</summary><div data-source-manager></div>';
      host.querySelector('.today-details').append(panel);
      panel.addEventListener('toggle',async()=>{
        if(!panel.open||panel.dataset.mounted)return;
        try{
          if(!root.ACCSourceContext)await new Promise((resolve,reject)=>{const script=root.document.createElement('script');script.src='/founder-sources.js';script.onload=resolve;script.onerror=()=>reject(new Error('Source controls are unavailable; your conversation is kept.'));root.document.head.append(script);});
          if(!current())return;panel.dataset.mounted='1';
          root.ACCSourceContext.mount({host:panel.querySelector('[data-source-manager]'),request,conversationId:'founder-onboarding-confirmation'});
        }catch(error){notice(error.message);}
      });
    }
    function render(){
      if(!current())return;const b=view.briefing;journey.render(host,view);
      q('[data-intro]').textContent=b.intro;q('[data-closing]').textContent=b.closing;
      q('[data-goal]').textContent=view.objective?`Your ${view.objective.days}-day direction: ${view.objective.text}`:'';
      q('[data-priorities]').innerHTML=b.cards.map(c=>`<article data-priority class="today-priority"><h3>${escape(c.heading)}</h3><p>${escape(c.task)}</p><details><summary>Why this step?</summary><p>${escape(c.lead)}</p></details><div class="today-priority-actions"><button class="secondary-button" data-work="${escape(c.task_id)}">Let’s work on this</button><button class="text-button" data-done="${escape(c.task_id)}">Mark as done</button></div></article>`).join('')||'<p>Your planned work is confirmed. Tell ACC what you learned or what has changed.</p>';
      const modelNotice=nativeAI?.billing==='research_api_evaluation'?'Real-model evaluation is limited to one approved request through exact-request review and consent. Nothing is sent automatically.':'Live model replies are unavailable in this preview.';
      q('[data-context]').innerHTML='<p>'+escape(view.limitations.join(' '))+'</p><p>'+escape(view.reviewed_business_context?.notice||'Only currently authorized reviewed records are included.')+'</p><p>X is not connected. Briefings use saved context and local rules. '+escape(modelNotice)+'</p>';
      q('[data-completed]').innerHTML=view.completed.map(c=>`<article><p>${escape(c.task)}</p><small>You confirmed · ${escape(c.confirmed_at)} · not externally verified</small><label>Why should this completion be corrected?<input data-reason="${escape(c.receipt_id)}" maxlength="500"></label><button class="secondary-button" data-undo="${escape(c.receipt_id)}">Undo completion</button></article>`).join('')||'<p>No work marked as done yet.</p>';
      q('[data-corrections]').innerHTML=(view.corrections||[]).map(c=>`<p>Completion corrected: ${escape(c.task)}<br>${escape(c.correction_reason)} · ${escape(c.corrected_at)}. Original receipt retained.</p>`).join('');
      q('[data-discuss-attention]').onclick=()=>reply({text:q('[data-next-step]')?.textContent||'Review the next useful step together.'});
      host.querySelectorAll('[data-work]').forEach(button=>button.onclick=()=>reply(view.priorities.find(p=>p.id===button.dataset.work)));
      host.querySelectorAll('[data-done]').forEach(button=>button.onclick=async()=>{
        if(guarded())return;
        if(!started&&root.ACCNativeBrainDump?.isDirty()){notice('Your unsent draft is kept. Send or save it before recording this activity.');return;}
        busy=true;controls();stop();const task=view.priorities.find(p=>p.id===button.dataset.done);
        try{if(!started)await startBriefing();view=await request('/api/today/marketing/complete',{method:'POST',body:JSON.stringify({task_id:task.id,task:task.text,confirmed:true,context_sha256:view.context_sha256})});if(current()){render();notice('Recorded with your confirmation. Undo is available in completed work.');q('[data-panel="focus"]>summary').focus({preventScroll:true});}}
        catch(error){notice(error.message+' Refresh to check the saved state before retrying. Your conversation and draft are retained.');}
        finally{busy=false;if(current())controls();}
      });
      host.querySelectorAll('[data-undo]').forEach(button=>button.onclick=async()=>{
        if(guarded())return;const receipt=view.completed.find(c=>c.receipt_id===button.dataset.undo);
        const reason=[...host.querySelectorAll('[data-reason]')].find(i=>i.dataset.reason===receipt.receipt_id).value.trim();
        if(!reason){notice('Please give a correction reason. The original receipt will be kept.');return;}
        busy=true;controls();stop();
        try{view=await request('/api/today/marketing/undo',{method:'POST',body:JSON.stringify({receipt_id:receipt.receipt_id,revision:receipt.revision,reason,confirmed:true})});if(current()){render();notice('Completion corrected. The original receipt remains in your history.');q('[data-panel="focus"]>summary').focus({preventScroll:true});}}
        catch(error){notice(error.message);}finally{busy=false;if(current())controls();}
      });controls();
      syncKnowledge();
    }
    function syncKnowledge(){
      if(!view||!root.ACCFounderJourney.applyKnowledge)return;
      const turns=[...host.querySelectorAll('[data-conversation-speaker="user"] p')];
      const question=turns.at(-1)?.textContent||'';
      const actual=question.startsWith('Here is the starting context I confirm.')||question.startsWith('My confirmed growth plan ')?'':question;
      root.ACCFounderJourney.applyKnowledge(host,view,actual);
    }
    async function refresh(){const fresh=await request('/api/today/marketing');if(current()){view=fresh;receiptsCurrent=true;render();}}
    function refreshFailed(){receiptsCurrent=false;notice('Your conversation was saved. The briefing couldn’t refresh. Use Refresh before marking work done; don’t send the message again.');controls();}
    function mountConversation(conversation,refreshSaved=false){
      if(mountedId===conversation.id&&!refreshSaved)return;
      const selectedRequest=root.ACCResearchConversation?root.ACCResearchConversation.decorate(request,()=>view,()=>[...host.querySelectorAll('[data-conversation-speaker="user"] p')].at(-1)?.textContent||''):request;
      root.ACCNativeBrainDump.mount({host:q('[data-conversation]'),conversation,ownerScope:view.owner,nativeAI,navigate,isCurrent:current,request:root.ACCTodayMarketing.afterSuccessfulSave(selectedRequest,async()=>{stop();await refresh();notice('');},refreshFailed)});
      mountedId=conversation.id;
    }
    async function startBriefing(){
      const result=await request('/api/today/marketing/start',{method:'POST',body:JSON.stringify({start:true})});
      if(!current())return;view=result.context;receiptsCurrent=true;mountConversation(result.conversation,true);started=true;render();
    }
    async function speak(){
      if(guarded())return;
      if(!started&&root.ACCNativeBrainDump?.isDirty()){notice('Your unsent thought is kept. Send or save it before opening a new spoken briefing.');return;}
      busy=true;controls();notice('');
      try{if(!started)await startBriefing();if(!current())return;q('[data-panel="focus"]').open=true;q('#today-briefing-heading').focus({preventScroll:true});q('#today-briefing-heading').scrollIntoView({block:'start',behavior:'auto'});play();}
      catch(error){notice(error.message);}finally{busy=false;if(current())controls();}
    }
    q('[data-speak]').onclick=speak;q('[data-type]').onclick=()=>reply();q('[data-reply]').onclick=()=>reply();
    q('[data-stop]').onclick=stop;q('[data-replay]').onclick=speak;q('[data-voice]').onchange=stop;
    q('[data-show-conversation]').onclick=()=>{const expanded=q('.today-compact').classList.toggle('conversation-open');q('[data-show-conversation]').setAttribute('aria-expanded',String(expanded));q('[data-show-conversation]').textContent=expanded?'Hide conversation':'Show conversation';stop();};
    q('[data-refresh]').onclick=async()=>{if(guarded())return;busy=true;controls();stop();try{await refresh();notice('Briefing updated.');}catch{refreshFailed();}finally{busy=false;if(current())host.querySelectorAll('[data-speak],[data-type],[data-refresh]').forEach(b=>{b.disabled=false;});}};
    q('[data-conversation]').addEventListener('focusin',stop);q('[data-conversation]').addEventListener('pointerdown',stop);
    // Native saves re-render after their own busy flag clears. Re-enable these
    // controls then, while retaining a failed-refresh receipt lock.
    const nativeObserver=new root.MutationObserver(()=>{if(current()){controls();syncKnowledge();}else nativeObserver.disconnect();});
    nativeObserver.observe(q('[data-conversation]'),{childList:true,subtree:true});
    const noteKey='acc-founder-journey-note-'+root.ACCStorageOwners.current();
    try{q('#journey-note').value=root.sessionStorage.getItem(noteKey)||'';}catch{}
    q('#journey-note').oninput=()=>{try{root.sessionStorage.setItem(noteKey,q('#journey-note').value);}catch{}};
    q('[data-save-note]').onclick=async()=>{
      const input=q('#journey-note'),text=input.value.trim(),kind=q('#journey-note-kind').value,status=q('[data-note-status]'),button=q('[data-save-note]');
      if(!text){status.textContent='Write a note or decision first.';return;}
      const signature=JSON.stringify([text,kind]);if(noteCommand?.signature!==signature)noteCommand={signature,id:root.crypto.randomUUID()};button.disabled=true;
      try{const fresh=await request('/api/founder-journey/note',{method:'POST',body:JSON.stringify({text,kind,request_id:noteCommand.id})});view=fresh;render();if(input.value.trim()===text){input.value='';try{root.sessionStorage.removeItem(noteKey);}catch{}}noteCommand=null;status.textContent='Saved. Your next briefing will use this note. Nothing was sent to X.';started=false;}
      catch(error){status.textContent=error.message+' Your draft is kept. Check saved notes before retrying.';}finally{button.disabled=false;}
    };
    controls();
    (async()=>{
      try{
        await refresh();const list=await request('/api/brain-dump/threads');
        if(!current())return;const id=list.threads[0]?.id;
        if(!id)throw new Error('Open your saved conversation in History to continue.');
        const conversation=await request('/api/brain-dump/threads/'+encodeURIComponent(id));
        if(current())mountConversation(conversation);
      }catch(error){notice(error.message+' Your saved work is unchanged.');}
      finally{initializing=false;if(current())controls();}
    })();
  }
  root.ACCTodayConversation={mount,isPending:()=>busy,stop:()=>playback?.stop()};
  root.addEventListener('beforeunload',event=>{if(busy){event.preventDefault();event.returnValue='';}});
  root.addEventListener('pagehide',()=>playback?.stop());
})(window);
