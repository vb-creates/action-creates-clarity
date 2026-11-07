"use strict";
(function(root){
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  const dateOf=value=>new Date(value).toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
  function project(view){
    const j=view.journey,activities=j.activities||[],done=activities.filter(t=>t.state==='user_confirmed');
    const yesterday=new Date(j.date+'T12:00:00Z');yesterday.setUTCDate(yesterday.getUTCDate()-1);
    const previous=yesterday.toISOString().slice(0,10);
    const dates=activities.map(t=>t.planned_for).filter(d=>d<j.date).sort();
    const last=dates.at(-1)||null,date=dates.includes(previous)?previous:last;
    const past=activities.filter(t=>t.planned_for===date);
    const current=activities.filter(t=>t.planned_for===j.date);
    const pending=activities.filter(t=>t.state==='unconfirmed');
    const notes=(j.notes||[]).filter(n=>date&&dateOf(n.at)===date);
    const first=!j.recorded_sessions&&!j.has_conversation_history&&!done.length&&!dates.length&&!(j.notes||[]).length;
    const greeting=first?`Hi${j.name?' '+j.name:''}, welcome. Shall we find a useful place to begin?`:
      'Hi there, welcome back! Shall we pick up where we left off?';
    const attention=j.conversation_objective_differs?{
      title:'Your direction changed. Let’s bring the plan up to date.',
      observation:`Your conversation chooses ${view.objective.days} days; the saved pace plan still says ${j.plan.days}.`,
      evidence:'Your recorded conversation and confirmed plan disagree on duration.',
      explanation:'A later correction may not have been applied to the saved pace plan yet.',
      next:'Review your direction and pace together. Previous work and corrections will remain saved.'
    }:pending.some(t=>t.planned_for<j.date)?{
      title:'Some earlier work has no completion confirmation.',
      observation:`${pending.filter(t=>t.planned_for<j.date).length} earlier activities remain unconfirmed. This does not establish that they were not done.`,
      evidence:'Saved commitments and their current completion receipts.',
      explanation:'The work may still be open, or you may simply not have recorded the outcome. The records cannot tell us which.',
      next:'Tell ACC what happened, then confirm completed work or discuss a smaller next step.'
    }:{
      title:'Let’s learn what is helping before judging the strategy.',
      observation:'Your plan is recorded. Real X responses, audience changes and customer outcomes are unknown.',
      evidence:done.length?`${done.length} activities have your confirmation; none establish verified publication or customer demand.`:'There are no confirmed activity outcomes in this journey yet.',
      explanation:'There is not enough evidence to explain marketing performance or prescribe a change in strategy.',
      next:'Bring one real draft, public conversation link or observation. We can discuss what it teaches us without fetching X.'
    };
    return {j,activities,done,pending,current,past,notes,previous,date,first,greeting,attention};
  }
  function taskList(tasks){return tasks.length?'<ul class="compact-records">'+tasks.map(t=>`<li>${esc(t.text)}<small>${esc(t.planned_for)} · ${t.state==='user_confirmed'?'You confirmed · '+esc(t.confirmed_at):'Unconfirmed; outcome unknown'}</small></li>`).join('')+'</ul>':'<p>No activity records for this date.</p>';}
  function recommend(view,question=''){
    const j=view.journey;
    const selected=root.ACCStorageOwners?root.ACCStorageOwners.current():view.owner;
    return root.ACCMethodSelector.select({owner:view.owner,selected_owner:selected,authorized:Boolean(view.owner&&selected===view.owner),
      question,goal:j.goals.join(' '),interests:j.interests||[],current_task:view.priorities?.[0]?.text||'',
      unfinished:j.activities.some(t=>t.planned_for<j.date&&t.state==='unconfirmed'),
      evidence:{public_reference:/https:\/\/(?:x|twitter)\.com\//i.test(question),relationship_history:false,customer_problem:false,user_words:Boolean(question)}});
  }
  function applyKnowledge(host,view,question=''){
    const target=host.querySelector('[data-attention-body]');if(!target||!view.owner)return;
    let result;try{result=recommend(view,question);}catch{result={public:{status:'insufficient',action:'The research snapshot or authorized context is unavailable. Your saved work is unchanged.'}};}
    // Ephemeral, owner-bound audit trace; never written into the shared catalog
    // or another owner's storage, and never printed as normal product copy.
    host.accIntelligence=result.trace||null;
    const old=target.querySelector?.('[data-knowledge-option]');if(old)old.remove();
    const p=result.public;
    const next=target.querySelector?.('[data-next-step]');if(next)next.textContent=p.action;
    const content=`<section data-knowledge-option><h4>${p.status==='proposal'?'Why this possible approach?':'What we still need'}</h4>${next?'':'<p>'+esc(p.action)+'</p>'}${p.why?'<p>'+esc(p.why)+'</p>':''}${p.review_notice?'<small>'+esc(p.review_notice)+'</small>':''}</section>`;
    target.insertAdjacentHTML?.('beforeend',content);
  }
  function render(host,view){
    const p=project(view),q=s=>host.querySelector(s),j=p.j,baseline=j.baseline_plan||j.plan;
    q('[data-welcome]').textContent=p.greeting;
    q('[data-journey-subtitle]').textContent=`Day ${j.day} of ${j.plan.days} · View progress`;
    q('[data-yesterday-subtitle]').textContent=p.date?`${p.past.filter(t=>t.state==='user_confirmed').length} confirmed · ${p.past.filter(t=>t.state==='unconfirmed').length} unconfirmed${p.date!==p.previous?' · '+p.date:''}`:j.day===1?'Day 1 · No earlier day recorded':'No earlier activity recorded';
    q('[data-focus-subtitle]').textContent=`${p.current.filter(t=>t.state==='user_confirmed').length} of ${p.current.length} confirmed`;
    q('[data-journey-body]').innerHTML=`<div class="compact-timeline"><article><small>Starting point · ${esc(j.start_date)}</small><h3>Your direction, recorded</h3><p>${esc(baseline.days)} days · ${esc(baseline.pace)}</p><p>Initial X metrics and customer outcomes were not recorded.</p></article><article><small>Today · ${esc(j.date)} · Week ${j.week}</small><h3>${p.done.length} activities confirmed by you</h3><p>Current plan: ${j.plan.days} days · ${esc(j.plan.pace)}. ${j.business_sessions_confirmed} business-building sessions · ${j.context_revisions} confirmed plan revision${j.context_revisions===1?'':'s'}</p><p>These are your confirmations, not independently verified external results.</p></article></div>
      <dl class="compact-evidence"><div><dt>Content work</dt><dd>${p.done.filter(t=>t.category==='content').length} activities confirmed · published posts unknown</dd></div><div><dt>Public conversations & relationships</dt><dd>${p.done.filter(t=>t.category==='people').length} people activities confirmed · X conversations and reciprocal relationships unknown</dd></div><div><dt>Audience / followers</dt><dd>Starting point unknown → current unknown · X not connected</dd></div><div><dt>Customer discovery & business outcomes</dt><dd>${j.business_sessions_confirmed} business activities confirmed · customer demand and revenue unknown</dd></div></dl>
      <p>Business development: ${j.plan.targets.business_minutes} minutes/day, not total daily time. Your draft content and outreach targets are editable aspirations, not quotas.</p><p>${esc(j.goals.join(' '))}</p><p>Interests: ${esc(j.interests.join(', ')||'Still exploring')} · Inspiration anchors: ${esc(j.inspirations.map(x=>'@'+x).join(', ')||'None selected')}</p><a href="/onboarding?edit=1">Edit my direction, interests or pace →</a>`;
    q('[data-yesterday-body]').innerHTML=p.date?`<p>${p.date===p.previous?'Yesterday':'Last recorded work'} · ${esc(p.date)}</p>${taskList(p.past)}<h3>Recorded notes & decisions</h3>${p.notes.length?'<ul>'+p.notes.map(n=>`<li>${esc(n.kind)}: ${esc(n.text)}</li>`).join('')+'</ul>':'<p>No notes for this date appear in the recent notes available here. Your full saved conversations remain in History.</p>'}`:`<p>No earlier day of activity is recorded in this journey. Nothing is assumed about ${esc(p.previous)}.</p>`;
    const earlier=p.pending.filter(t=>t.planned_for<j.date);
    if(earlier.length)q('[data-yesterday-body]').innerHTML+='<h3>Earlier work to revisit</h3>'+taskList(earlier);
    const a=p.attention;
    q('[data-attention-body]').innerHTML=`<h3>${esc(a.title)}</h3><p>${esc(a.observation)}</p><h4>What the records show</h4><p>${esc(a.evidence)}</p>${earlier.length?taskList(earlier.slice(0,2)):''}<h4>What could explain it</h4><p>${esc(a.explanation)}</p><h4>A useful next step</h4><p data-next-step>${esc(a.next)}</p><button class="secondary-button" data-discuss-attention>Let’s talk about this</button>`;
    q('[data-recorded-notes]').innerHTML=(j.notes||[]).length?'<ul class="compact-records">'+j.notes.slice().reverse().map(n=>`<li>${esc(n.kind)}: ${esc(n.text)}<small>You recorded this · ${esc(n.at)}</small></li>`).join('')+'</ul>':'<p>No notes or decisions recorded yet.</p>';
    applyKnowledge(host,view);
    return p;
  }
  const api={project,render,esc,recommend,applyKnowledge};root.ACCFounderJourney=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window==='undefined'?globalThis:window);
