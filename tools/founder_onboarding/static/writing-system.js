/* Existing TODAY conversation only. No Send, generated topic or publication here. */
"use strict";
(function(root){
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
  function topics(view){return view.turns.filter(t=>t.speaker==='assistant'&&/^gpt-6\.1-sol(?:-|$)/.test(t.model||'')&&t.response_diagnostic?.send_report?.outcome==='response_saved'&&t.response_diagnostic?.writing_workflow?.step==='topics').at(-1);}
  function calendarHtml(state){
    const cal=state.calendar;
    return '<p>'+esc(state.date)+' · '+esc(state.weekday)+' · five planned X posts; slots six and seven only with genuine material. Not publication evidence.</p>'+
      '<label>Slot for your next topic<select data-writing-slot>'+cal.days[state.weekday].map(s=>'<option value="'+esc(s.id)+'"'+(s.id===state.current_slot.id?' selected':'')+'>Slot '+esc(s.id)+' · '+esc(s.format.replaceAll('_',' '))+' · '+esc(s.purpose)+(s.optional?' · optional':'')+'</option>').join('')+'</select></label>'+
      '<details><summary>Your stable weekly plan</summary>'+Object.entries(cal.days).map(([day,slots])=>'<h4>'+esc(day)+'</h4><ol>'+slots.map(s=>'<li>'+esc(s.purpose)+' · '+esc(s.format.replaceAll('_',' '))+' · '+esc(s.structure)+' (optional structure)'+(s.optional?' · only with genuine material':'')+'</li>').join('')+'</ol>').join('')+'<p>Separate Sunday newsletter. Three long X posts: Tuesday, Thursday and Saturday.</p></details>';
  }
  async function attach({host,view,request,isBusy}){
    if(host.querySelector('[data-writing-system]'))return;
    const owner=root.ACCStorageOwners.current(),panel=root.document.createElement('details');
    panel.dataset.writingSystem='';panel.className='voice-provenance';
    panel.innerHTML='<summary>Your writing plan & topic choice</summary><p data-writing-state role="status">Checking permitted writing context…</p><div data-writing-controls></div>';
    host.prepend(panel);
    try{
      let state=await request('/api/founder-writing?conversation_id='+encodeURIComponent(view.id));
      if(root.ACCStorageOwners.current()!==owner||!panel.isConnected)return;
      const message=panel.querySelector('[data-writing-state]'),controls=panel.querySelector('[data-writing-controls]');
      if(!state.available){message.textContent=state.notice;return;}
      message.textContent=state.choice?'Selected topic: '+state.choice.topic+'. Continue in the same conversation to draft or revise.':'Ask ACC for six topic options in the existing composer, or explicitly choose your own topic below.';
      const turn=topics(view),proposal=turn?.response_diagnostic.writing_workflow;
      const options=proposal?.date===state.date&&proposal?.calendar_sha256===state.calendar.calendar_sha256?proposal.topic_options:[];
      controls.innerHTML=calendarHtml(state)+'<div data-writing-options>'+options.map(o=>'<button type="button" class="secondary-button" data-writing-option="'+esc(o.id)+'">'+esc(o.text)+'</button>').join('')+'</div>'+
        '<label>Or choose/change to your own real topic<input data-writing-own maxlength="400"></label><label><input type="checkbox" data-writing-confirm> I choose this topic. For optional slots, I confirm genuine useful material exists.</label><button type="button" class="secondary-button" data-writing-choose-own>Choose my topic</button>';
      let busy=false;
      async function choose(option){
        if(busy||isBusy()||root.ACCStorageOwners.current()!==owner)return;
        if(!controls.querySelector('[data-writing-confirm]').checked){message.textContent='Confirm your topic choice first.';return;}
        const topic=option?null:controls.querySelector('[data-writing-own]').value.trim();
        if(!option&&!topic){message.textContent='Enter your real topic first.';return;}
        busy=true;
        const command={conversation_id:view.id,assistant_turn_id:option?turn.id:null,option_id:option?.id||null,own_topic:topic||'',
          slot_id:controls.querySelector('[data-writing-slot]').value,date:state.date,selection_sha256:state.selection_sha256,
          confirmed:true,optional_material_confirmed:true,request_id:root.crypto.randomUUID(),csrf:state.csrf};
        try{
          const saved=await request('/api/founder-writing/choose',{method:'POST',body:JSON.stringify(command)});
          state={...saved,csrf:state.csrf};controls.querySelector('[data-writing-confirm]').checked=false;
          message.textContent='Topic saved: '+state.choice.topic+'. Continue in the existing composer to request one draft. No AI request or publication was made.';
        }catch(error){message.textContent=error.message+' No automatic retry. Your saved conversation is unchanged.';}
        finally{busy=false;}
      }
      controls.querySelectorAll('[data-writing-option]').forEach(button=>button.addEventListener('click',()=>choose(options.find(o=>o.id===button.dataset.writingOption))));
      controls.querySelector('[data-writing-choose-own]').addEventListener('click',()=>choose(null));
      controls.querySelector('[data-writing-own]').addEventListener('input',()=>{controls.querySelector('[data-writing-confirm]').checked=false;});
      controls.querySelector('[data-writing-slot]').addEventListener('change',()=>{controls.querySelector('[data-writing-confirm]').checked=false;});
    }catch(error){const target=panel.querySelector('[data-writing-state]');if(target)target.textContent=error.message;}
  }
  root.ACCWritingSystem={attach,topics,calendarHtml};
  if(typeof module!=='undefined'&&module.exports)module.exports=root.ACCWritingSystem;
})(typeof window==='undefined'?globalThis:window);
