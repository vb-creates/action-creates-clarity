"use strict";
(function(root){
  const e=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const safeUrl=url=>{try{const p=new URL(url);return ["http:","https:"].includes(p.protocol)&&!p.username&&!p.password?p.href:"";}catch{return "";}};
  const hashText=async text=>Array.from(new Uint8Array(await root.crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,"0")).join("");
  let active=null;
  function sourceHtml(source){return (source.turns||[]).map(t=>`<article class="voice-turn"><p>User message ${e(t.sequence)} · ${e(t.created_at)} · ${e(t.id)}</p><pre>${e(t.text)}</pre></article>`).join("")||"<p>Your direct question only; no conversation history is included.</p>";}
  function notice(){return '<h1>Contextual LEARN</h1><p>Knowledge gaps, relevant learning sources and real-world possibilities belong in one learning activity.</p><p>This owner needs separately approved contextual LEARN storage and write access. No migration, source import or provider call was performed.</p><p><a href="#learn">Existing recommendations and reading history</a></p>';}
  function resultHtml(run,choices={},capabilities=null){
    const result=run.result;if(!result)return `<article><p>${e(run.notice)}</p></article>`;
    const label=run.provider==="mock"?"MOCK research fixture · not real external research":"External research unavailable · selected saved references only";
    const sources=new Map(result.sources.map(s=>[s.id,s]));
    function citation(s){const url=safeUrl(s.url);return `<p>${url?`<a href="${e(url)}" target="_blank" rel="noopener noreferrer">${e(s.title)}</a>`:e(s.title)} · ${e(s.publisher)} · ${e(s.verification)} · ${e(s.retrieved_at)}</p>`;}
    function controls(kind,item){const choice=choices[run.id+":"+kind+":"+item.id]?.choice||"Not selected";return `<p>Decision: ${e(choice)}</p><button type="button" data-context-decision="${e(run.id)}|${kind}|${e(item.id)}|${kind==="resource"?"saved":"exploring"}">${kind==="resource"?"Save resource":"Explore direction"}</button><button type="button" data-context-decision="${e(run.id)}|${kind}|${e(item.id)}|selected">Select</button><button type="button" data-context-decision="${e(run.id)}|${kind}|${e(item.id)}|rejected">Reject</button><select aria-label="Destination for approved local packet" data-context-destination="${e(run.id)}|${kind}|${e(item.id)}"><option value="build">BUILD</option><option value="posts">POSTS</option><option value="people">PEOPLE</option></select><button type="button" data-context-handoff="${e(run.id)}|${kind}|${e(item.id)}">Review local handoff</button>`;}
    return `<section class="reading-panel"><h3>${e(label)}</h3><p>${e(run.notice)}</p><p>Relevance and opportunity interpretations are suggestions, not verified personal facts or income guarantees.</p><div class="learn-context-columns"><section><h3>1. Knowledge gaps and learning</h3>${result.gaps.map(g=>`<h4>${e(g.question)}</h4><p>${e(g.why_now)}</p>`).join("")}${result.resources.map(r=>`<article class="writing-card">${citation(sources.get(r.source_id))}<p>Why now: ${e(r.why_now)}</p><p>Format: ${e(r.format)} · gaps: ${r.gap_ids.map(e).join(", ")}</p>${controls("resource",r)}${r.legacy_recommendation_id&&(!capabilities?.owner_routing||capabilities.reading)?`<p><a href="#learn/reading?recommendation=${encodeURIComponent(r.legacy_recommendation_id)}">Start or resume reading from this saved recommendation</a></p>`:"<p>Reading registration for new contextual-only references is not connected yet. No progress is inferred.</p>"}</article>`).join("")||"<p>No attributable learning source was discovered. No links were invented.</p>"}</section><section><h3>2. Real-world applications and opportunities</h3>${result.opportunities.map(o=>`<article class="writing-card"><h4>${e(o.identity.text)}</h4><p>Why investigate: ${e(o.why_now)}</p>${["problem","audience","offering","distribution","business_model","earning_pathway"].map(k=>`<p><strong>${e(k.replaceAll("_"," "))}</strong>: ${e(o[k].text||"Not established by available evidence")}</p>`).join("")}<p>Earnings evidence: ${e(o.revenue.status)} · ${e(o.revenue.text||"No earnings established")}</p><details><summary>Attribution and exact evidence</summary>${[o.identity,...["problem","audience","offering","distribution","business_model","earning_pathway"].map(k=>o[k]),o.revenue].flatMap(v=>v.evidence).map(v=>citation(sources.get(v.source_id))+`<blockquote>${e(v.quote)}</blockquote>`).join("")}</details>${controls("opportunity",o)}</article>`).join("")||"<p>No real-world business or earnings evidence is available for this question. Nothing has been fabricated.</p>"}</section></div></section>`;
  }
  function homeHtml(catalog,activities){return `<a href="#learn">← LEARN history</a><h1>Learn from your current direction</h1><p>Answer a specific question, find the knowledge gap, then investigate relevant sources and real-world possibilities.</p><section class="reading-panel"><label>Start from<select data-context-origin><option value="direct">A direct learning question</option>${catalog.brain_dumps.map(s=>`<option value="brain_dump:${e(s.id)}">Brain Dump · ${e(s.title)}</option>`).join("")}${catalog.projects.map(s=>`<option value="build:${e(s.id)}">BUILD · ${e(s.name)}</option>`).join("")}</select></label><div data-context-material></div><button type="button" data-context-use>Use selected original words as my question</button><label>What do you want to understand?<textarea data-context-question maxlength="3000"></textarea></label><label>What do you already know? (your account)<textarea data-context-known maxlength="3000"></textarea></label><label>What meaningful next step would this help?<textarea data-context-next_step maxlength="3000"></textarea></label><button type="button" data-context-preview>Review this local source</button><div data-context-review></div><label><input type="checkbox" data-context-consent>Allow these selected words for this local LEARN activity only. No external research, writing or ongoing profiling permission.</label><button type="button" data-context-create>Save learning activity</button><p data-context-message role="status"></p></section><h2>Return to a learning activity</h2>${activities.map(a=>`<p><a href="#learn/context/activity/${e(a.id)}">${e(a.original.question)}</a> · revision ${e(a.revision)} · ${e(a.updated_at)}</p>`).join("")||"<p>No saved contextual activities in this owner.</p>"}`;}
  function activityHtml(state,references,capabilities=null){return `<a href="#learn/context">← Learning activities</a><h1>${e(state.current.question)}</h1><p>Source permission: ${e(state.source_state)} · revision ${e(state.permission.revision)}</p><details><summary>Original question and exact authorized sources</summary><p>${e(state.original.question)}</p>${sourceHtml(state.source)}</details><section class="reading-panel"><h2>Continue or correct your learning</h2><label>Current question<textarea data-context-question maxlength="3000">${e(state.current.question)}</textarea></label><label>What I know<textarea data-context-known maxlength="3000">${e(state.current.known)}</textarea></label><label>Next meaningful step<textarea data-context-next_step maxlength="3000">${e(state.current.next_step)}</textarea></label><button type="button" data-context-amend>Save corrected question</button><label>Note, unresolved question or reflection<textarea data-context-note maxlength="6000"></textarea></label><button type="button" data-context-note-save>Save note</button><button type="button" data-context-revoke>Withdraw local source permission</button><details><summary>Review and renew source consent</summary><button type="button" data-context-renew-load>Inspect original source</button><div data-context-renew-material></div><button type="button" data-context-renew-preview>Review selected words</button><div data-context-renew-review></div><label><input type="checkbox" data-context-renew-consent>Allow only this reviewed local source again</label><button type="button" data-context-renew-save>Save renewed permission</button></details><p data-context-message role="status"></p></section><section class="reading-panel"><h2>Review a learning and opportunity request</h2><p>${e(state.availability.notice)}</p><p>Optional existing saved references. Selecting one does not verify it or mark it read.</p>${references.map(r=>`<label><input type="checkbox" data-context-reference="${e(r.id)}">${e(r.source_title)} · ${e(r.publisher)}</label>`).join("")}<button type="button" data-context-prepare>Review exact request</button><div data-context-request></div><label><input type="checkbox" data-context-research-consent>Run this exact local request. External transmission remains disabled.</label><button type="button" data-context-research>Check evidence and possibilities</button></section><div data-context-results>${state.runs.map(r=>resultHtml(r,state.choices,capabilities)).join("")}</div><details><summary>Saved learning history and corrections</summary>${state.events.map(v=>`<p>Revision ${e(v.revision)} · ${e(v.kind)} · ${e(v.created_at)}</p><pre>${e(JSON.stringify(v.payload,null,2))}</pre>`).join("")}</details><pre data-context-packet></pre>`;}
  async function mount({host,path,request,navigate,isCurrent=()=>host.isConnected,storage=root.localStorage,hash=hashText,identify=()=>root.crypto.randomUUID(),capabilities=null}){
    if(capabilities?.owner_routing&&(!capabilities.contextual_learn||!capabilities.contextual_learn_write)){host.innerHTML=notice();return null;}
    let state=null,prepared=null,preview=null,origin="direct",reviewedSelector=null,renewSelector=null,busy=false,leaving=false,baseline="";
    const id=path.startsWith("learn/context/activity/")?path.split("/")[3]:null;
    const [index,catalog,references]=await Promise.all([id?request("/api/learn/context/activities/"+encodeURIComponent(id)):request("/api/learn/context"),id?null:request("/api/learn/context/sources"),id?request("/api/learn/context/references"):Promise.resolve([])]);
    if(!isCurrent())return null;
    state=id?index:null;
    const q=n=>host.querySelector("[data-context-"+n+"]");
    const current=()=>({question:q("question").value,known:q("known").value,next_step:q("next_step").value});
    const dirty=()=>JSON.stringify(current())!==baseline||!!q("note")?.value;
    const controls=()=>Array.from(host.querySelectorAll("input,textarea,select,button"));
    function lock(){leaving=true;controls().forEach(c=>{c.disabled=true;});}
    function message(text){if(isCurrent())q("message").textContent=text;}
    const controller={dirty,pending:()=>busy,lock,path};
    async function keyId(kind,payload){const key="acc-contextual-learn-v1:"+(capabilities?.storage_owner||"local")+":"+kind+":"+await hash(JSON.stringify(payload));let id=storage.getItem(key);if(!id){id=identify();storage.setItem(key,id);}return id;}
    async function run(work){if(busy||leaving)return;busy=true;controls().forEach(c=>{c.disabled=true;});try{await work();}catch(error){message(error.message+" Your unsaved text remains here.");}finally{busy=false;if(isCurrent()&&!leaving)controls().forEach(c=>{c.disabled=false;});}}
    const clean=()=>{if(dirty()){message("Save the corrected question and notes before using findings or preparing research.");return false;}return true;};
    function selector(material="material",value=origin){if(value==="direct")return {type:"direct"};const [type,id]=value.split(":");return {type,id,turn_ids:Array.from(q(material).querySelectorAll("[data-context-turn]:checked")).map(c=>c.getAttribute("data-context-turn"))};}
    async function showSource(value,target="material"){
      if(value==="direct"){q(target).innerHTML="<p>No saved conversation or project is selected.</p>";return;}
      const [kind,id]=value.split(":");const source=await request("/api/learn/context/sources/"+kind+"/"+encodeURIComponent(id));
      if(!isCurrent())return;
      q(target).innerHTML=source.turns.map(t=>`<label><input type="checkbox" data-context-turn="${e(t.id)}">Use message ${e(t.sequence)} · ${e(t.created_at)}</label><pre>${e(t.text)}</pre>`).join("");
      q(target).querySelectorAll("[data-context-turn]").forEach(c=>c.addEventListener("change",()=>{preview=null;prepared=null;if(q("consent"))q("consent").checked=false;if(q("renew-consent"))q("renew-consent").checked=false;}));
    }
    function draw(note=""){
      host.innerHTML=state?activityHtml(state,references,capabilities):homeHtml(catalog,index.activities);
      if(state)q("note").value=note;
      baseline=JSON.stringify(current());prepared=null;preview=null;
      for(const field of ["question","known","next_step"])q(field).addEventListener("input",()=>{prepared=null;preview=null;if(q("consent"))q("consent").checked=false;if(q("research-consent"))q("research-consent").checked=false;});
      if(!state){
        q("origin").value=origin;q("origin").addEventListener("change",()=>run(async()=>{origin=q("origin").value;preview=null;q("consent").checked=false;await showSource(origin);}));
        q("use").addEventListener("click",()=>run(async()=>{const raw=await request("/api/learn/context/preview",{method:"POST",body:JSON.stringify({source:selector()})});if(isCurrent()){q("question").value=raw.turns.map(t=>t.text).join("\n\n");preview=null;q("consent").checked=false;}}));
        q("preview").addEventListener("click",()=>run(async()=>{reviewedSelector=selector();preview=await request("/api/learn/context/preview",{method:"POST",body:JSON.stringify({source:reviewedSelector})});if(isCurrent()){q("review").innerHTML=sourceHtml(preview);q("consent").checked=false;}}));
        q("create").addEventListener("click",()=>{if(!preview||!q("consent").checked){message("Review the exact source and grant local LEARN permission first.");return;}return run(async()=>{const payload={...current(),source:reviewedSelector,reviewed_source_hash:preview.source_hash,allow_local:true};payload.id=await keyId("activity",payload);const saved=await request("/api/learn/context",{method:"POST",body:JSON.stringify(payload)});const previous=active;lock();active=null;try{const moved=await navigate("learn/context/activity/"+saved.id);if(moved===false)throw Error("Destination navigation did not finish; the activity is saved and can be reopened.");}catch(error){leaving=false;active=previous;throw error;}});});
      }else{
        const endpoint="/api/learn/context/activities/"+encodeURIComponent(state.id);
        q("amend").addEventListener("click",()=>run(async()=>{const note=q("note").value,data={revision:state.revision,kind:"amend",payload:current()};data.id=await keyId("amend",data);state=await request(endpoint+"/events",{method:"POST",body:JSON.stringify(data)});if(isCurrent())draw(note);}));
        q("note-save").addEventListener("click",()=>{if(JSON.stringify(current())!==baseline){message("Save your corrected question first; the note will remain here.");return;}return run(async()=>{const data={revision:state.revision,kind:"note",payload:{text:q("note").value}};data.id=await keyId("note",data);state=await request(endpoint+"/events",{method:"POST",body:JSON.stringify(data)});if(isCurrent())draw();});});
        q("revoke").addEventListener("click",()=>run(async()=>{const drafts=current(),note=q("note").value;state=await request(endpoint+"/permission",{method:"POST",body:JSON.stringify({revision:state.permission.revision,allowed:false,source:null,reviewed_source_hash:null})});if(isCurrent()){draw(note);for(const k of Object.keys(drafts))q(k).value=drafts[k];}}));
        q("renew-load").addEventListener("click",()=>run(async()=>{const s=state.source.selector;origin=s.type==="direct"?"direct":s.type+":"+s.id;await showSource(origin,"renew-material");}));
        q("renew-preview").addEventListener("click",()=>run(async()=>{renewSelector=selector("renew-material");preview=await request("/api/learn/context/preview",{method:"POST",body:JSON.stringify({source:renewSelector})});if(isCurrent()){q("renew-review").innerHTML=sourceHtml(preview);q("renew-consent").checked=false;}}));
        q("renew-save").addEventListener("click",()=>{if(!preview||!q("renew-consent").checked){message("Review and allow the current exact words first.");return;}return run(async()=>{const drafts=current(),note=q("note").value;state=await request(endpoint+"/permission",{method:"POST",body:JSON.stringify({revision:state.permission.revision,allowed:true,source:renewSelector,reviewed_source_hash:preview.source_hash})});if(isCurrent()){draw(note);for(const k of Object.keys(drafts))q(k).value=drafts[k];}});});
        q("prepare").addEventListener("click",()=>{if(!clean())return;return run(async()=>{const data={revision:state.revision,authorization_revision:state.permission.revision,reference_ids:Array.from(host.querySelectorAll("[data-context-reference]:checked")).map(c=>c.getAttribute("data-context-reference"))};prepared=await request(endpoint+"/prepare",{method:"POST",body:JSON.stringify(data)});prepared.input=data;if(isCurrent()){q("request").innerHTML=`<h3>Exact local request</h3><pre>${e(JSON.stringify(prepared.context,null,2))}</pre>`;q("research-consent").checked=false;}});});
        host.querySelectorAll("[data-context-reference]").forEach(c=>c.addEventListener("change",()=>{prepared=null;q("research-consent").checked=false;}));
        q("research").addEventListener("click",()=>{if(!clean()||!prepared||!q("research-consent").checked){message("Review and approve this exact local request first.");return;}return run(async()=>{const data={...prepared.input,request_sha256:prepared.request_sha256,allow_external:false};data.id=await keyId("research",data);await request(endpoint+"/research",{method:"POST",body:JSON.stringify(data)});state=await request(endpoint);if(isCurrent())draw();});});
        host.querySelectorAll("[data-context-decision]").forEach(c=>c.addEventListener("click",()=>{if(!clean())return;return run(async()=>{const [run_id,kind,item_id,choice]=c.getAttribute("data-context-decision").split("|");const data={revision:state.revision,kind:"decision",payload:{run_id,kind,item_id,choice,reason:""}};data.id=await keyId("decision",data);state=await request(endpoint+"/events",{method:"POST",body:JSON.stringify(data)});if(isCurrent())draw();});}));
        host.querySelectorAll("[data-context-handoff]").forEach(c=>c.addEventListener("click",()=>{if(!clean())return;const value=c.getAttribute("data-context-handoff"),[run_id,kind,item_id]=value.split("|");const destination=Array.from(host.querySelectorAll("[data-context-destination]")).find(n=>n.getAttribute("data-context-destination")===value).value;if(!root.confirm("Approve a local packet containing the displayed finding and this activity's selected source words for "+destination.toUpperCase()+"? The destination is not connected. Nothing will be sent or created there."))return;return run(async()=>{const data={revision:state.revision,run_id,kind,item_id,destination,approve:true};data.id=await keyId("handoff",data);const packet=await request(endpoint+"/handoff",{method:"POST",body:JSON.stringify(data)});state=await request(endpoint);if(isCurrent()){draw();q("packet").textContent=JSON.stringify(packet,null,2);}});}));
      }
    }
    if(!id&&path.startsWith("learn/context/from/")){const parts=path.split("/");origin=parts[3]+":"+parts[4];}
    draw();if(!id&&origin!=="direct")await run(()=>showSource(origin));
    return controller;
  }
  async function mountPage(options){
    const controller=await (options.path.endsWith("/manage")?mount(options):mountValue(options));
    if(!options.isCurrent||options.isCurrent())active=controller;
  }
  function canLeave(){if(!active)return true;if(active.pending()||(active.dirty()&&!root.confirm("Leave this learning activity with unsaved text?"))){root.history?.replaceState(null,"","#"+active.path);return false;}active.lock();active=null;return true;}
  function answerHtml(item){
    if(item.status!=="complete"||!item.answer)return `<article class="reading-panel"><p>${e(item.notice)}</p></article>`;
    const answer=item.answer,sources=new Map(answer.sources.map(s=>[s.url,s]));
    function claim(c){return `<p><strong>${e(c.kind.replaceAll("_"," "))}</strong> · ${e(c.text)}</p>${c.citations.map(url=>{const source=sources.get(url),href=safeUrl(url);return href&&source?`<p><a href="${e(href)}" target="_blank" rel="noopener noreferrer">${e(source.title)}</a></p>`:"";}).join("")}`;}
    return `<article class="reading-panel"><h2>Your learning answer</h2><p>AI-assisted · ${e(answer.model)} · ${e(item.created_at)}</p>${!item.usable?"<p>This is historical output. Source permission has changed; it will not be reused for a new answer.</p>":""}<h3>The knowledge gap</h3><p>${e(answer.knowledge_gap)}</p>${answer.explanation.map(claim).join("")}<h3>Sources worth exploring now</h3>${answer.resources.map(r=>`<p><a href="${e(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">${e(sources.get(r.url)?.title||"Cited source")}</a> · ${e(r.why)}</p>`).join("")||"<p>No additional attributable learning resource was found.</p>"}<h3>Real-world applications and possibilities</h3>${answer.applications.map(claim).join("")||"<p>No supported real-world example was established. No company or earnings claim was invented.</p>"}<h3>A meaningful next action</h3>${claim(answer.next_action)}${answer.follow_up?`<p>${e(answer.follow_up)}</p>`:""}<p>${e(answer.evidence_notice)}</p><h3>Was this valuable?</h3><button type="button" data-value-feedback="${e(item.id)}|valuable">Valuable</button> <button type="button" data-value-feedback="${e(item.id)}|not_valuable">Not valuable</button><p>${item.feedback?"Your judgment: "+e(item.feedback.verdict.replaceAll("_"," ")):"Your judgment is optional and does not create preferences or external actions."}</p></article>`;
  }
  function valueHtml(state,catalog,activities,prepared){
    const answers=state?.answers||[],complete=answers.some(a=>a.status==="complete");
    return `<a href="#learn">← LEARN history and reading</a><h1>LEARN</h1><p>Ask a question. Understand the gap, explore credible sources, and find a useful next step.</p>${state?`<h2>${e(state.current.question)}</h2>`:""}${answers.slice().reverse().map(answerHtml).join("")}
      <section class="reading-panel"><label>${complete?"Ask a follow-up":"What do you want to understand?"}<textarea data-value-question maxlength="3000" rows="3"></textarea></label><p>Asking saves only this question locally. No prior private material or external transmission is included without your approval.</p>
      ${!state?`<details data-value-source-panel><summary>Use selected Brain Dump or permitted project words (optional)</summary><label>Source<select data-value-origin><option value="direct">Only my question</option>${catalog.brain_dumps.map(s=>`<option value="brain_dump:${e(s.id)}">Brain Dump · ${e(s.title)}</option>`).join("")}${catalog.projects.map(s=>`<option value="build:${e(s.id)}">BUILD · ${e(s.name)}</option>`).join("")}</select></label><div data-value-material></div><button type="button" data-value-review>Review selected words</button><div data-value-source-review></div><label><input type="checkbox" data-value-source-consent>Allow only these reviewed user words for this LEARN question. No writing or external AI permission.</label></details>`:""}
      <button type="button" data-value-ask>${complete?"Ask follow-up":state?"Get help with this question":"Ask ACC"}</button><p data-value-message role="status"></p></section>
      ${prepared?`<section class="reading-panel"><h2>${prepared.availability.enabled?"Approve this answer request":"AI answers are not activated"}</h2><p>${e(prepared.availability.notice)}</p>${prepared.availability.enabled?`<p>OpenAI · ${e(prepared.model)} · one request and at most one web search · up to 2,400 output tokens. Conservative estimate up to $${e(prepared.availability.maximum_estimate_usd)} before tax; not a guaranteed billing cap.</p><p>${e(prepared.privacy)}</p><details><summary>Inspect the exact data to be sent</summary><pre>${e(JSON.stringify(prepared.context,null,2))}</pre></details><label><input type="checkbox" data-value-transmission>I approve sending this exact request to OpenAI and its web-search service.</label><button type="button" data-value-send>Approve and get answer</button>`:"<p>Your question is saved, but no answer, research or learning value is claimed. No provider was called.</p>"}</section>`:""}
      ${state?`<details><summary>Privacy, original source and optional corrections</summary><p>Permission: ${e(state.source_state)} · revision ${e(state.permission.revision)}</p>${sourceHtml(state.source)}<button type="button" data-value-revoke>Withdraw this activity's source permission</button><a href="#learn/context/activity/${e(state.id)}/manage">Review history, correct context or renew permission</a></details>`:`<h2>Return to a question</h2>${activities.map(a=>`<p><a href="#learn/context/activity/${e(a.id)}">${e(a.original.question)}</a></p>`).join("")||"<p>No saved questions in this owner.</p>"}`}`;
  }
  async function mountValue({host,path,request,navigate,isCurrent=()=>host.isConnected,storage=root.localStorage,hash=hashText,identify=()=>root.crypto.randomUUID(),capabilities=null}){
    if(capabilities?.owner_routing&&(!capabilities.contextual_learn||!capabilities.contextual_learn_write)){if(isCurrent())host.innerHTML=notice();return null;}
    const id=path.startsWith("learn/context/activity/")?path.split("/")[3]:null;
    let state=id?await request("/api/learn/context/activities/"+encodeURIComponent(id)):null;
    const index=state?null:await request("/api/learn/context"),availability=state?.availability||index.availability;
    if(!isCurrent())return null;
    if(availability?.answers?.version!==1){
      host.innerHTML='<h1>LEARN update awaiting activation</h1><p>The useful-answer workflow is prepared, but this running backend has not been restarted with the reviewed code. AI/research is disabled. Existing questions are preserved.</p><a href="#learn">Saved LEARN history</a>'+(state?`<p><a href="#learn/context/activity/${e(state.id)}/manage">Inspect this saved activity</a></p>`:(index.activities||[]).map(a=>`<p><a href="#learn/context/activity/${e(a.id)}/manage">${e(a.original.question)}</a></p>`).join(""));
      return null;
    }
    const catalog=state?{brain_dumps:[],projects:[]}:await request("/api/learn/context/sources");
    if(!isCurrent())return null;
    let prepared=null,reviewed=null,reviewedSelector=null,origin="direct",busy=false,leaving=false;
    const q=n=>host.querySelector("[data-value-"+n+"]"),controls=()=>Array.from(host.querySelectorAll("input,textarea,select,button"));
    const controller={path,dirty:()=>!!q("question")?.value,pending:()=>busy,lock(){leaving=true;controls().forEach(c=>{c.disabled=true;});}};
    async function keyId(kind,payload){const key="acc-learn-value-v1:"+(capabilities?.storage_owner||"local")+":"+kind+":"+await hash(JSON.stringify(payload));let value=storage.getItem(key);if(!value){value=identify();storage.setItem(key,value);}return value;}
    function message(text){if(isCurrent()&&q("message"))q("message").textContent=text;}
    async function run(work){if(busy||leaving)return;busy=true;controls().forEach(c=>{c.disabled=true;});try{await work();}catch(error){message(error.message+" Your entered question remains here.");}finally{busy=false;if(isCurrent()&&!leaving)controls().forEach(c=>{c.disabled=false;});}}
    function source(){if(origin==="direct")return {type:"direct"};const [type,id]=origin.split(":");return {type,id,turn_ids:Array.from(q("material").querySelectorAll("[data-value-turn]:checked")).map(c=>c.getAttribute("data-value-turn"))};}
    async function showSource(){
      if(origin==="direct"){q("material").innerHTML="";return;}
      const [type,id]=origin.split(":"),original=await request("/api/learn/context/sources/"+type+"/"+encodeURIComponent(id));
      if(!isCurrent())return;
      q("material").innerHTML=original.turns.map(t=>`<label><input type="checkbox" data-value-turn="${e(t.id)}">User message ${e(t.sequence)} · ${e(t.created_at)} · ${e(t.id)}</label><pre>${e(t.text)}</pre>`).join("");
      q("material").querySelectorAll("[data-value-turn]").forEach(c=>c.addEventListener("change",()=>{reviewed=null;reviewedSelector=null;q("source-consent").checked=false;}));
    }
    function commit(next){state=next;controller.path="learn/context/activity/"+state.id;root.history?.replaceState(null,"","#"+controller.path);}
    async function prepare(){prepared=await request("/api/learn/context/activities/"+encodeURIComponent(state.id)+"/answer-prepare",{method:"POST",body:JSON.stringify({revision:state.revision,authorization_revision:state.permission.revision})});}
    function draw(){
      host.innerHTML=valueHtml(state,catalog,index?.activities||[],prepared);
      q("question").addEventListener("input",()=>{prepared=null;if(q("transmission"))q("transmission").checked=false;});
      if(!state){
        q("origin").value=origin;
        q("origin").addEventListener("change",()=>run(async()=>{origin=q("origin").value;reviewed=null;reviewedSelector=null;q("source-consent").checked=false;q("source-review").innerHTML="";await showSource();}));
        q("review").addEventListener("click",()=>run(async()=>{reviewedSelector=source();reviewed=await request("/api/learn/context/preview",{method:"POST",body:JSON.stringify({source:reviewedSelector})});if(isCurrent()){q("source-review").innerHTML=sourceHtml(reviewed);q("source-consent").checked=false;}}));
      }
      q("ask").addEventListener("click",()=>run(async()=>{
        const question=q("question").value.trim()||(state&&!state.answers.some(a=>a.status==="complete")?state.current.question:"");
        if(!question){message("Ask the question you want help with.");return;}
        if(!state){
          const selector=source(),privateSource=origin!=="direct";
          if(privateSource&&(!reviewed||JSON.stringify(selector)!==JSON.stringify(reviewedSelector)||!q("source-consent").checked)){message("Inspect and allow the exact private words you selected first.");return;}
          const data={question,source:selector,reviewed_source_hash:privateSource?reviewed.source_hash:null,allow_source:privateSource};data.id=await keyId("ask",data);
          commit(await request("/api/learn/context/ask",{method:"POST",body:JSON.stringify(data)}));
        }else if(question!==state.current.question){
          const data={question,revision:state.revision};data.id=await keyId("follow-up",{activity:state.id,...data});
          commit(await request("/api/learn/context/activities/"+encodeURIComponent(state.id)+"/ask",{method:"POST",body:JSON.stringify(data)}));
        }
        // Once saved, clear only the committed input even if request preparation fails.
        q("question").value="";
        try{await prepare();}finally{if(isCurrent())draw();}
      }));
      q("send")?.addEventListener("click",()=>run(async()=>{
        if(!prepared||!q("transmission").checked||q("question").value.trim()){message("Ask your current question, inspect this exact request and approve transmission first.");return;}
        const data={revision:state.revision,authorization_revision:state.permission.revision,request_sha256:prepared.request_sha256,allow_external:true};data.id=await keyId("answer",{activity:state.id,...data});
        commit(await request("/api/learn/context/activities/"+encodeURIComponent(state.id)+"/answer",{method:"POST",body:JSON.stringify(data)}));prepared=null;if(isCurrent())draw();
      }));
      host.querySelectorAll("[data-value-feedback]").forEach(button=>button.addEventListener("click",()=>run(async()=>{
        const [answer_id,verdict]=button.getAttribute("data-value-feedback").split("|"),data={revision:state.revision,answer_id,verdict,reason:""};data.id=await keyId("feedback",{activity:state.id,...data});
        const question=q("question").value;
        commit(await request("/api/learn/context/activities/"+encodeURIComponent(state.id)+"/feedback",{method:"POST",body:JSON.stringify(data)}));
        prepared=null;if(isCurrent()){draw();q("question").value=question;}
      })));
      q("revoke")?.addEventListener("click",()=>run(async()=>{
        const question=q("question").value;
        commit(await request("/api/learn/context/activities/"+encodeURIComponent(state.id)+"/permission",{method:"POST",body:JSON.stringify({revision:state.permission.revision,allowed:false,source:null,reviewed_source_hash:null})}));prepared=null;if(isCurrent()){draw();q("question").value=question;}
      }));
    }
    if(!id&&path.startsWith("learn/context/from/")){const parts=path.split("/");origin=parts[3]+":"+parts[4];}
    draw();if(origin!=="direct"){q("source-panel").open=true;await run(showSource);}
    return controller;
  }
  const api={notice,sourceHtml,resultHtml,homeHtml,activityHtml,safeUrl,mount,mountValue,valueHtml,answerHtml,mountPage,canLeave,isDirty:()=>!!active?.dirty(),isPending:()=>!!active?.pending()};
  root.ACCContextLearn=api;if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
