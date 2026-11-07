"use strict";
(async function(){
  const q=s=>document.querySelector(s), esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  let state,answers,step=0,busy=false,requestCache=null;
  const editing=new URLSearchParams(location.search).get('edit')==='1';
  const stages=['Welcome','Your name','Your direction','Interests','Inspirations','Growth plan','Your context','Begin'];
  const storageKey='acc-founder-manual-draft-v1';
  const error=text=>{q('#error').textContent=text;};
  function retain(){try{sessionStorage.setItem(storageKey,JSON.stringify({manifest:state.manifest_sha256,revision:state.revision,answers,step}));}catch{}}
  async function request(path,body){
    const response=await fetch(path,{method:body===undefined?'GET':'POST',credentials:'same-origin',headers:body===undefined?{}:{'Content-Type':'application/json','X-ACC-Onboarding-CSRF':state.csrf},body:body===undefined?undefined:JSON.stringify(body)});
    const value=await response.json();if(!response.ok)throw new Error(value.error||'This step could not finish. Your draft is kept.');return value;
  }
  function command(kind,extra){const signature=JSON.stringify([kind,extra,state.revision]);if(requestCache?.signature!==signature)requestCache={signature,id:crypto.randomUUID()};return {...extra,revision:state.revision,request_id:requestCache.id};}
  function capture(){
    if(step===1&&q('#name'))answers.name=q('#name').value;
    if(step===2&&q('#detail'))answers.purpose_detail=q('#detail').value;
    if(step===5&&q('#business-minutes')){
      const g=answers.growth;g.targets.business_minutes=Number(q('#business-minutes').value);
      g.targets.posts=[Number(q('#post-min').value),Number(q('#post-max').value)];g.targets.dms=[Number(q('#dm-min').value),Number(q('#dm-max').value)];
    }
    if(step===6&&q('#resources'))answers.resources=q('#resources').value.split('\n').map(x=>x.trim()).filter(Boolean);
    retain();
  }
  async function save(){capture();const result=await request('/api/founder-onboarding/answers',command('draft',{answers}));state={...state,...result};requestCache=null;retain();}
  async function act(work){if(busy)return;busy=true;controls();error('');try{await work();}catch(e){error(e.message);retain();}finally{busy=false;controls();}}
  function controls(){q('#back').disabled=busy||step===0;q('#next').disabled=busy;q('#next').textContent=step===7?'Confirm and begin my day ↗':step===0?'Continue manually →':'Continue →';}
  const chosen=(value,list)=>list.includes(value);
  const range=v=>v[0]===v[1]?String(v[0]):v.join('–');
  function toggle(value,list,max){if(chosen(value,list))return list.filter(v=>v!==value);if(list.length>=max){error('Choose up to '+max+' interests. Remove one before adding another.');return list;}return [...list,value];}
  function render(){
    q('#progress').innerHTML=stages.map((s,i)=>`<button class="${i===step?'current':i<step?'visited':''}" aria-label="${i+1}. ${s}" ${i===step?'aria-current="step"':''} disabled></button>`).join('');
    const head=(title,intro)=>`<span class="eyebrow">${step+1} of 8 · ${stages[step]}</span><h1 tabindex="-1">${title}</h1><p class="intro">${intro}</p>`;
    let page='';
    if(step===0)page=head('A little context. A useful next step.','Start with what you care about. We’ll shape a flexible plan and carry it into your ongoing ACC conversation.')+'<div class="connect"><div><strong>Your founder test, at your pace.</strong><p>You can complete this journey manually. X connection and paid reads are deferred.</p></div></div><details><summary>What ACC knows right now</summary><p>No X data has been retrieved for this journey. No live AI, posts, followers, relationships or customer interest are assumed. Your own answers are the starting point.</p><p>The existing OAuth code and protected token files are preserved; this manual test does not read them.</p></details>';
    if(step===1)page=head('What should I call you?','A name that feels like you. You can edit it later.')+`<label for="name">Your name</label><input id="name" maxlength="100" autocomplete="given-name" value="${esc(answers.name)}" placeholder="What would you like ACC to call you?"><p class="source">You provide this name. It has not been inferred from X.</p>`;
    if(step===2)page=head('What brings you to ACC?','Choose every direction that feels relevant. You don’t need a business idea figured out yet.')+`<div class="goal-options">${state.goals.map((g,i)=>`<button class="choice goal-choice" data-goal="${i}" aria-pressed="${chosen(g,answers.goals)}"><span class="selection-box" aria-hidden="true">${chosen(g,answers.goals)?'✓':'+'}</span>${esc(g)}</button>`).join('')}</div><label for="detail">Something else? Or a little more about your project.</label><textarea id="detail" maxlength="1500" placeholder="Tell me in your own words…">${esc(answers.purpose_detail)}</textarea>`;
    if(step===3)page=head('What interests you?','Choose up to three spaces you’d like to explore. Your interests can evolve.')+`<label for="niche-search">Search interests</label><input id="niche-search" type="search" placeholder="Search the 12 interests…"><div class="chips" id="selected-niches">${answers.interests.map(x=>`<button class="chip" data-remove-interest="${esc(x)}">${esc(x)} ×</button>`).join('')}</div><p class="source">${answers.interests.length} of 3 selected</p><div class="niche-grid">${state.niches.map((n,i)=>`<button class="choice niche-card" data-niche="${i}" aria-pressed="${chosen(n,answers.interests)}">${esc(n)}<span>${chosen(n,answers.interests)?'Selected ✓':'Choose interest +'}</span></button>`).join('')}</div><div class="inline"><input id="custom-niche" maxlength="100" aria-label="Your own interest" placeholder="Add a custom niche"><button id="add-niche">Add</button></div>`;
    if(step===4){page=head('Who inspires you?','A few starting anchors for future PEOPLE discovery. Choose, remove, add your own, or skip.')+'<p class="source">Curated local examples matched to your choices. No profiles or following relationships were fetched from X.</p><div id="creator-suggestions"><p>Matching your selected direction…</p></div>'+`<div class="inline"><input id="creator" maxlength="16" aria-label="X creator handle" placeholder="@a_real_creator"><button id="add-creator">Add</button></div><div class="chips">${answers.inspirations.map(x=>`<button class="chip" data-remove-creator="${esc(x)}">@${esc(x)} ×</button>`).join('')}</div>`;}
    if(step===5){const g=answers.growth,t=g.targets;page=head('Set your daily X goals.','Build a personal brand that can become a business.')+`<p class="intro small">Develop direction, reach the right audience, build genuine relationships, understand potential customers and move toward a useful product or service.</p><div class="chips">${[60,90].map(d=>`<button class="chip" data-days="${d}" aria-pressed="${g.days===d}">${d}-day journey</button>`).join('')}</div><div class="pace-grid">${Object.entries(state.paces).map(([name,p])=>`<button class="choice" data-pace="${name}" aria-pressed="${g.pace===name}"><strong>${name.toUpperCase()}</strong><span>3–5 useful posts/day · draft target</span><span>${p.dms[0]===p.dms[1]?p.dms[0]:p.dms.join('–')} meaningful DMs/day · aspiration</span><span>${p.business_minutes} min/day · business development</span></button>`).join('')}</div><details open><summary>Adjust your draft targets</summary><div class="target-grid"><label>Posts · from<input id="post-min" type="number" min="0" max="20" value="${t.posts[0]}"></label><label>Posts · up to<input id="post-max" type="number" min="0" max="20" value="${t.posts[1]}"></label><label>DM aspiration · from<input id="dm-min" type="number" min="0" max="20" value="${t.dms[0]}"></label><label>DM aspiration · up to<input id="dm-max" type="number" min="0" max="20" value="${t.dms[1]}"></label><label class="wide">Business development · minutes per day<input id="business-minutes" type="number" min="1" max="480" value="${t.business_minutes}"></label></div></details><p class="blocked">These are founder-selected draft targets, not validated growth formulas or guaranteed outcomes. Public conversations come first. DMs are not a quota: don’t message strangers to hit a number; zero is fine. ACC never sends automatically.</p><p class="source">Business-development minutes are not total daily commitment. Daily business work can mean exploring strengths, researching a problem, testing an idea or improving an existing offer. There is no rigid timeline.</p>`;}
    if(step===6)page=head('Bring a little of your world.','A project note or link can help. Add it now, or leave this for later.')+`<div class="upload">Documents & resources<br><span class="hint">Uploads are still a draft. No files are uploaded.</span></div><label for="resources">Optional context notes or links · one per line</label><textarea id="resources" maxlength="8000">${esc(answers.resources.join('\n'))}</textarea><p class="source">References are saved locally. Their contents are not fetched.</p>`;
    if(step===7){const g=answers.growth,t=g.targets;page=head('A direction we can return to.','Check what feels true. You can revise your plan without erasing past work.')+`<div class="review"><section><h2>Your choices to confirm</h2><dl><dt>Call me</dt><dd>${esc(answers.name)}</dd><dt>My directions</dt><dd><ul>${answers.goals.map(x=>'<li>'+esc(x)+'</li>').join('')}</ul>${esc(answers.purpose_detail)}</dd><dt>Interests</dt><dd>${esc(answers.interests.join(', ')||'Still exploring')}</dd><dt>Inspiration anchors</dt><dd>${esc(answers.inspirations.map(x=>'@'+x).join(', ')||'None selected')}</dd><dt>Growth plan</dt><dd>${g.days}-day ${esc(g.pace)} · ${t.business_minutes} business-development minutes/day<br>${t.posts.join('–')} useful posts/day target · ${range(t.dms)} DM aspiration</dd><dt>Your supplied context</dt><dd>${esc(answers.resources.join(' · ')||'Nothing added')}</dd></dl></section><section><h2>What’s still unknown</h2><p>X identity and activity, publications, DMs, following relationships, customer interest and live AI are unavailable.</p><p>Creator recommendations are local examples, not discoveries or followed accounts. Links and documents have not been read.</p><p>Your confirmed words and actions will guide the same TODAY / Speak to me conversation.</p></section></div><p class="hint">Begin saves this revision once. Existing tasks and completion/correction history remain intact. Changes guide new commitments; already saved activities keep their exact original wording.</p>`;}
    if(step===6&&state.source_context_available)page=page.replace('Uploads are still a draft. No files are uploaded.','Use the source review controls below to permit selected local excerpts. Other links are not fetched.');
    if(step===7&&state.source_context_available)page=page.replace('Links and documents have not been read.','Links entered here are not fetched. Separately reviewed source snapshots retain only the excerpts you permitted.');
    q('#stage').innerHTML=page;controls();retain();
    if(step===6&&state.source_context_available&&window.ACCSourceContext){
      const panel=document.createElement('details');panel.innerHTML='<summary>Review a project or writing source</summary><div data-source-manager></div>';q('#stage').append(panel);
      panel.addEventListener('toggle',()=>{if(!panel.open||panel.dataset.mounted)return;panel.dataset.mounted='1';
        ACCSourceContext.mount({host:panel.querySelector('[data-source-manager]'),request:async(path,options={})=>{
          const response=await fetch(path,{...options,credentials:'same-origin',headers:{'Content-Type':'application/json','X-ACC-Storage-Owner':state.owner,'X-ACC-Ownership-Manifest':state.manifest_sha256}});
          const value=await response.json();if(!response.ok)throw new Error(value.error||'Source step could not finish.');return value;
        }});
      });
    }
    q('#stage').querySelectorAll('input,textarea').forEach(el=>el.addEventListener('input',capture));
    document.querySelectorAll('[data-goal]').forEach(b=>b.onclick=()=>{capture();const g=state.goals[Number(b.dataset.goal)];answers.goals=chosen(g,answers.goals)?answers.goals.filter(v=>v!==g):[...answers.goals,g];render();});
    document.querySelectorAll('[data-niche]').forEach(b=>b.onclick=()=>{answers.interests=toggle(state.niches[Number(b.dataset.niche)],answers.interests,3);render();});
    document.querySelectorAll('[data-remove-interest]').forEach(b=>b.onclick=()=>{answers.interests=answers.interests.filter(v=>v!==b.dataset.removeInterest);render();});
    q('#niche-search')?.addEventListener('input',e=>{document.querySelectorAll('[data-niche]').forEach(b=>b.hidden=!b.textContent.toLowerCase().includes(e.target.value.toLowerCase()));});
    q('#add-niche')?.addEventListener('click',()=>{const x=q('#custom-niche').value.trim();if(x){answers.interests=toggle(x,answers.interests,3);render();}});
    document.querySelectorAll('[data-days]').forEach(b=>b.onclick=()=>{capture();answers.growth.days=Number(b.dataset.days);render();});
    document.querySelectorAll('[data-pace]').forEach(b=>b.onclick=()=>{answers.growth.pace=b.dataset.pace;answers.growth.targets=structuredClone(state.paces[b.dataset.pace]);render();});
    document.querySelectorAll('[data-remove-creator]').forEach(b=>b.onclick=()=>{answers.inspirations=answers.inspirations.filter(v=>v!==b.dataset.removeCreator);render();});
    q('#add-creator')?.addEventListener('click',()=>{const x=q('#creator').value.trim().replace(/^@/,'');if(!/^[A-Za-z0-9_]{1,15}$/.test(x)){error('Enter a valid X handle, without a URL.');return;}if(!answers.inspirations.includes(x)&&answers.inspirations.length<8){answers.inspirations.push(x);render();}});
    if(step===4)loadCreators();
  }
  async function loadCreators(){
    try{const fresh=await request('/api/founder-onboarding');state={...state,...fresh};if(step!==4)return;
      // Internal methodology attribution is not an onboarding inspiration default.
      // Existing explicit user selections remain editable and are never deleted.
      const examples=fresh.creators.filter(c=>c.handle!=='thedankoe');
      q('#creator-suggestions').innerHTML=examples.length?examples.map(c=>`<article class="creator-card"><div><h2>${esc(c.name)}</h2><p>@${esc(c.handle)} · Curated example</p><p>${esc(c.reason)}</p><a href="https://x.com/${encodeURIComponent(c.handle)}" target="_blank" rel="noopener noreferrer">Profile link · not fetched ↗</a></div><button data-pick-creator="${esc(c.handle)}" aria-pressed="${answers.inspirations.includes(c.handle)}">${answers.inspirations.includes(c.handle)?'Selected ✓':'Select +'}</button></article>`).join(''):'<p class="source">No local match for these choices yet. Add someone you know, or skip.</p>';
      document.querySelectorAll('[data-pick-creator]').forEach(b=>b.onclick=()=>{answers.inspirations=toggle(b.dataset.pickCreator,answers.inspirations,8);render();});
    }catch(e){error(e.message);}
  }
  q('#back').onclick=()=>act(async()=>{await save();step--;render();q('h1')?.focus();});
  q('#next').onclick=()=>act(async()=>{
    capture();if(step===1&&!answers.name.trim())throw new Error('Tell ACC what you’d like to be called.');
    if(step===2&&!answers.goals.length&&!answers.purpose_detail.trim())throw new Error('Choose a direction or tell ACC in Something else.');
    if(step===5&&(!answers.growth.days||!answers.growth.pace))throw new Error('Choose your journey duration and pace.');
    await save();
    if(step===7){state={...state,...await request('/api/founder-onboarding/confirm',command('confirm',{confirmed:true}))};sessionStorage.removeItem(storageKey);location.assign('/workspace#today');return;}
    step++;render();q('h1')?.focus();window.scrollTo({top:0,behavior:'auto'});
  });
  try{
    state=await request('/api/founder-onboarding');answers=structuredClone(state.answers);
    if(state.confirmed&&!editing){location.replace('/workspace#today');return;}
    try{const draft=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(draft?.manifest===state.manifest_sha256&&draft.revision===state.revision){answers=draft.answers;step=Math.max(0,Math.min(7,draft.step));}}catch{}
    render();
  }catch(e){error(e.message);q('#next').disabled=true;}
})();
