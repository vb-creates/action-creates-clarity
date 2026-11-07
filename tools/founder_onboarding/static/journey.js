"use strict";
(async function(){
  const range=v=>v[0]===v[1]?String(v[0]):v.join('–');
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const response=await fetch('/api/founder-onboarding',{credentials:'same-origin'});
  if(!response.ok)return;
  const meta=await response.json();if(!meta.confirmed)return;
  let panel=null,inflight=false,queued=false,noteCommand=null;
  async function request(path,body){
    const result=await fetch(path,{method:body===undefined?'GET':'POST',credentials:'same-origin',headers:{'Content-Type':'application/json','X-ACC-Onboarding-CSRF':meta.csrf,'X-ACC-Storage-Owner':meta.owner,'X-ACC-Ownership-Manifest':meta.manifest_sha256},body:body===undefined?undefined:JSON.stringify(body)});
    const data=await result.json();if(!result.ok)throw new Error(data.error||'Your journey could not refresh.');return data;
  }
  function render(view){
    if(!panel?.isConnected)return;const j=view.journey;if(!j)return;
    panel.querySelector('[data-journey-summary]').innerHTML=`<strong>Day ${j.day} · Week ${j.week}</strong><span>${j.plan.days}-day ${esc(j.plan.pace)} journey</span>`;
    panel.querySelector('[data-journey-pace]').textContent=`Business development: ${j.plan.targets.business_minutes} min/day. Content target: ${j.plan.targets.posts.join('–')} useful posts/day. DM aspiration: ${range(j.plan.targets.dms)}/day, never a quota. These are draft targets, not total daily time or promised growth.`;
    const pending=j.activities.filter(t=>t.state==='unconfirmed'),done=j.activities.filter(t=>t.state==='user_confirmed');
    panel.querySelector('[data-journey-counts]').textContent=`${done.length} activities confirmed by you · ${pending.length} unfinished or unconfirmed. External X activity remains unknown.`;
    panel.querySelector('[data-journey-context]').innerHTML=`<p>${esc(j.goals.join(' '))}</p><p>Interests: ${esc(j.interests.join(', ')||'Still exploring')} · Inspiration anchors: ${esc(j.inspirations.map(x=>'@'+x).join(', ')||'None selected')}</p><p><a href="/onboarding?edit=1">Edit my direction, interests or pace →</a></p>`;
    panel.querySelector('[data-journey-pending]').innerHTML=pending.slice(-12).map(t=>`<li>${esc(t.text)}<br><small>${esc(t.planned_for)} · ${esc(t.category.toUpperCase())} · unconfirmed</small></li>`).join('')||'<li>No saved unfinished activities. Speak to me to plan today.</li>';
    panel.querySelector('[data-journey-done]').innerHTML=done.slice(-12).map(t=>`<li>${esc(t.text)}<br><small>You confirmed · ${esc(t.confirmed_at)} · external verification unknown</small></li>`).join('')||'<li>No activities confirmed yet.</li>';
    panel.querySelector('[data-journey-notes]').innerHTML=j.notes.slice().reverse().map(n=>`<li>${esc(n.kind)}: ${esc(n.text)}<br><small>You recorded this · ${esc(n.at)}</small></li>`).join('')||'<li>No notes or decisions yet.</li>';
    panel.querySelector('[data-journey-milestones]').innerHTML=`<span>Direction recorded<br><strong>${j.context_revisions} confirmed revision${j.context_revisions===1?'':'s'}</strong></span><span>Business work<br><strong>${j.business_sessions_confirmed} sessions confirmed by you</strong></span><span>Customer demand / revenue<br><strong>Unknown</strong></span>`;
    panel.querySelector('[data-journey-revision]').textContent=(j.profile_revision!==j.task_plan_revision?'Your revised plan guides new days. Already saved activities retain their original wording and receipts. ':'')+(j.conversation_objective_differs?'Your conversation has a different journey duration. Review Edit my direction to update the saved pace plan.':'');
  }
  async function refresh(){if(inflight||!panel?.isConnected)return;inflight=true;try{render(await request('/api/founder-journey'));}catch(e){panel.querySelector('[data-journey-status]').textContent=e.message;}finally{inflight=false;}}
  function mount(){
    const host=document.querySelector('.today-conversation');if(!host||window.ACCStorageOwners?.current()!==meta.owner)return;
    if(panel?.isConnected)return;
    panel=document.createElement('section');panel.className='journey-panel';panel.setAttribute('aria-label','Your growth journey');
    panel.innerHTML='<div class="journey-summary" data-journey-summary></div><small data-journey-counts></small><details><summary>Your journey, commitments & notes</summary><p data-journey-pace></p><p class="journey-status">Public conversations and appropriate reciprocal outreach come first. ACC never sends posts, replies, follows or DMs automatically.</p><div data-journey-context></div><p data-journey-revision></p><h3>Useful business milestones</h3><div class="journey-milestones" data-journey-milestones></div><h3>Unfinished / unconfirmed</h3><ul data-journey-pending></ul><h3>Confirmed work</h3><ul data-journey-done></ul><p><small>Completion corrections are available in “Your completed work & corrections” after opening Speak to me.</small></p><h3>Recent notes & decisions</h3><ul data-journey-notes></ul><label for="journey-note">Something to remember for our next conversation</label><textarea id="journey-note" maxlength="2000" placeholder="A real observation, a change of direction, or a decision…"></textarea><div class="journey-note-actions"><label>Record as <select id="journey-note-kind"><option value="note">Note</option><option value="decision">My decision</option></select></label><button type="button" id="journey-note-save" class="secondary-button">Save note</button></div></details><p data-journey-status role="status"></p>';
    host.querySelector('.today-welcome').after(panel);
    const draftKey='acc-founder-journey-note-'+meta.manifest_sha256;
    try{panel.querySelector('#journey-note').value=sessionStorage.getItem(draftKey)||'';}catch{}
    panel.querySelector('#journey-note').oninput=()=>{try{sessionStorage.setItem(draftKey,panel.querySelector('#journey-note').value);}catch{}};
    panel.querySelector('#journey-note-save').onclick=async()=>{
      const input=panel.querySelector('#journey-note'),button=panel.querySelector('#journey-note-save'),status=panel.querySelector('[data-journey-status]');
      const text=input.value.trim(),kind=panel.querySelector('#journey-note-kind').value;if(!text){status.textContent='Write a note or decision first.';return;}
      const signature=JSON.stringify([text,kind]);if(noteCommand?.signature!==signature)noteCommand={signature,id:crypto.randomUUID()};
      button.disabled=true;try{const view=await request('/api/founder-journey/note',{text,kind,request_id:noteCommand.id});render(view);if(input.value.trim()===text){input.value='';try{sessionStorage.removeItem(draftKey);}catch{}}noteCommand=null;status.textContent='Saved. Use Refresh in the briefing to include this note now, or return next session. Nothing was sent to X.';}
      catch(e){status.textContent=e.message+' Your note draft is kept. Check the saved notes before retrying.';}finally{button.disabled=false;}
    };
    refresh();
  }
  const observer=new MutationObserver(records=>{
    if(records.every(r=>r.target.closest?.('.journey-panel')))return;
    mount();if(panel?.isConnected&&!queued){queued=true;setTimeout(()=>{queued=false;refresh();},150);}
  });
  observer.observe(document.body,{childList:true,subtree:true});mount();
})();
