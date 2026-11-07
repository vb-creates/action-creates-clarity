"use strict";
(function(root) {
  const e=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const hashText=async text=>Array.from(new Uint8Array(await root.crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,"0")).join("");
  let active=null;
  function statusHtml(state) {
    return `<p role="status">${e(state.notice)}</p><p>${e(state.eligible_count)}/3 distinct authorized Brain Dumps · ${state.cycle_due?"Cycle due":"Cycle not due"}${state.due_at?" · Due "+e(new Date(state.due_at).toLocaleString()):""}</p>
      <details><summary>How the editorial cycle works</summary><p>${e(state.cycle_policy)}</p><p>Choose your sources for each issue. There is no scheduler, sending or automatic publication. Scripted checks never advance the real AI cycle.</p></details>`;
  }
  function html(state,preferences) {
    return `<section class="voice-composer"><h3>Choose the experiences behind your issue</h3><div data-news-status>${statusHtml(state)}</div>
      <p data-news-availability>${e(state.availability.notice)}</p><p>Select at least three different saved conversations, then choose the actual words in each. Three messages from one Brain Dump count as one source.</p>
      <div data-news-catalog>${state.catalog.map(s=>`<article class="writing-card"><label><input type="checkbox" data-news-source="${e(s.id)}"${s.eligible?"":" disabled"}>${e(s.title)}</label><p>${e(s.date)} · ${e(s.reason)}</p><a href="#posts/brain-dump/${e(s.id)}">Inspect original words / writing permission</a></article>`).join("")||"<p>No saved Brain Dump V2 conversations in this application database.</p>"}</div>
      <div data-news-selected></div><label for="newsletter-guidance">Optional guidance for this issue</label><textarea id="newsletter-guidance" data-news-guidance maxlength="2000" rows="2"></textarea>
      ${preferences.enabled&&preferences.usable?'<label class="voice-consent"><input type="checkbox" data-news-style>Include my reviewed reusable writing preferences (style only)</label>':""}
      <button type="button" class="secondary-button" data-news-prepare>Review Newsletter topic request</button><div data-news-review></div>
      <label class="voice-consent"><input type="checkbox" data-news-consent disabled><span data-news-consent-label>Review the exact request before granting generation permission.</span></label>
      <button type="button" class="primary-button" data-news-generate disabled>Suggest three topics</button>
      <button type="button" class="text-button" data-news-new>Return to topic selection</button>
      <p data-news-message role="status"></p><div data-news-topics></div><div data-news-result></div>
      <details><summary>Saved Newsletter requests and outlines</summary><div data-news-history></div></details></section>`;
  }
  function outputHtml(batch) {
    const output=batch.output;
    return `<article class="writing-card"><p>${e(batch.stage==="topics"?"Newsletter topics":"Newsletter draft")} · ${e(batch.status)} · ${batch.provider==="mock"?"Scripted offline check · NOT AI writing":e(batch.model)}</p><p>${e(batch.notice)}</p>
      ${output?.outline?.length?`<h4>Tentative outline</h4><ol>${output.outline.map(t=>`<li>${e(t)}</li>`).join("")}</ol>`:""}
      ${output?.questions?.length?`<h4>Optional questions to explore in your Brain Dumps</h4><ul>${output.questions.map(q=>`<li>${e(q)}</li>`).join("")}</ul><p>No answers or experiences have been invented. Save any new thoughts in Brain Dump, then review the changed sources and writing permissions.</p>`:""}
      ${batch.items.map(d=>`<a href="#posts/draft/${e(d.draft_id)}">Edit / reopen Newsletter · revision ${e(d.revision)}</a>`).join("")}
      ${root.ACCNativeWriting?.evaluationHtml(batch.evaluation)||""}</article>`;
  }
  function mount({host,state,preferences,request,storage=root.localStorage,hash=hashText,identify=()=>root.crypto.randomUUID()}) {
    host.innerHTML=html(state,preferences);
    const q=n=>host.querySelector("[data-news-"+n+"]");
    const selected=new Map();
    let busy=false,leaving=false,prepared=null,topicBatch=null,chosen=null,baseline="";
    let sourceControls=Array.from(host.querySelectorAll("[data-news-source]"));
    const stage=()=>chosen?"draft":"topics";
    const enabled=()=>((state.availability.stages||{})[stage()]||state.availability).available;
    const idKey=()=> "acc-newsletter-v1:"+state.availability.provider+":"+prepared.context_sha256;
    const controls=()=>Array.from(host.querySelectorAll("input,textarea,button"));
    function update() {
      controls().forEach(c=>{c.disabled=busy||leaving;});
      sourceControls.forEach(c=>{c.disabled=busy||leaving||!state.catalog.find(s=>s.id===c.getAttribute("data-news-source"))?.eligible;});
      q("prepare").disabled=busy||leaving||!state.ready||selected.size<3;
      q("prepare").textContent=chosen?"Review draft request for this topic":"Review Newsletter topic request";
      q("consent").disabled=busy||leaving||!prepared;
      q("generate").disabled=busy||leaving||!prepared||!q("consent").checked||!enabled();
      q("generate").textContent=(state.availability.provider==="mock"?"Run offline check: ":"")+(chosen?"Draft this Newsletter":"Suggest three Newsletter topics");
    }
    function clearReview(){prepared=null;q("consent").checked=false;q("review").innerHTML="";}
    function changed(){clearReview();chosen=null;topicBatch=null;q("topics").innerHTML="";q("message").textContent="Sources or guidance changed. Review topics and permission again.";update();}
    async function run(work){
      if(busy||leaving)return;
      busy=true;update();
      try{await work();}
      catch(error){if(host.isConnected)q("message").textContent=error.message+" Your selected sources and guidance remain here.";}
      finally{busy=false;if(host.isConnected)update();}
    }
    function renderSelected(){
      q("selected").innerHTML=[...selected.values()].map(s=>`<article class="voice-turn"><h4>${e(s.source.title)}</h4>${s.source.turns.map((t,i)=>`<label><input type="checkbox" data-news-turn="${e(t.id)}"${s.spans.has(t.id)?" checked":""}>Use message ${e(t.sequence)} · ${e(t.created_at)}</label><textarea data-news-material="${e(t.id)}" aria-label="Select words in ${e(t.id)}" readonly rows="3">${e(t.text)}</textarea><button type="button" class="text-button" data-news-span="${e(t.id)}">Use highlighted words</button>`).join("")}</article>`).join("");
      host.querySelectorAll("[data-news-turn]").forEach(c=>c.addEventListener("change",()=>{
        const id=c.getAttribute("data-news-turn"),s=[...selected.values()].find(v=>v.source.turns.some(t=>t.id===id)),turn=s.source.turns.find(t=>t.id===id);
        if(c.checked)s.spans.set(id,{turn_id:id,start:0,end:Array.from(turn.text).length});else s.spans.delete(id);changed();
      }));
      host.querySelectorAll("[data-news-span]").forEach(c=>c.addEventListener("click",()=>{
        const id=c.getAttribute("data-news-span"),s=[...selected.values()].find(v=>v.source.turns.some(t=>t.id===id)),turn=s.source.turns.find(t=>t.id===id);
        const area=Array.from(host.querySelectorAll("[data-news-material]")).find(n=>n.getAttribute("data-news-material")===id);
        const offsets=root.ACCNativeWriting.span(turn.text,area.selectionStart,area.selectionEnd);
        if(offsets.start===offsets.end){q("message").textContent="Highlight some of your saved words first.";return;}
        s.spans.set(id,{turn_id:id,...offsets});
        Array.from(host.querySelectorAll("[data-news-turn]")).find(n=>n.getAttribute("data-news-turn")===id).checked=false;changed();
      }));
      host.querySelectorAll("[data-news-material]").forEach(n=>{
        const id=n.getAttribute("data-news-material"),turn=[...selected.values()].flatMap(s=>s.source.turns).find(t=>t.id===id);
        n.value=turn.text.replace(/\r\n?/g,"\n");
      });
    }
    sourceControls.forEach(c=>c.addEventListener("change",()=>run(async()=>{
      const id=c.getAttribute("data-news-source");
      if(c.checked){
        try {
          const source=await request("/api/posts/brain-dumps/"+encodeURIComponent(id));
          if(!source.permission.content_allowed||source.needs_reauthorization)throw new Error("Review this source's writing permission first.");
          if(host.isConnected)selected.set(id,{source,spans:new Map()});
        } catch(error) {
          if(host.isConnected)c.checked=selected.has(id);
          throw error;
        }
      }else selected.delete(id);
      if(host.isConnected){renderSelected();changed();}
    })));
    async function input(){
      if(selected.size<3)throw new Error("Select at least three distinct saved Brain Dumps.");
      const sources=[];
      for(const {source,spans} of selected.values()){
        if(!spans.size)throw new Error("Choose actual user words in every selected Brain Dump.");
        const selections=[...spans.values()].map(s=>({...s})).sort((a,b)=>a.turn_id.localeCompare(b.turn_id));
        for(const span of selections)span.expected_text_sha256=await hash(source.turns.find(t=>t.id===span.turn_id).text);
        sources.push({type:"brain_dump_conversation",conversation_id:source.id,authorization_revision:source.permission.revision,preference_revision:null,selections});
      }
      sources.sort((a,b)=>a.conversation_id.localeCompare(b.conversation_id));
      return {sources,guidance:q("guidance").value,preference_revision:q("style")?.checked?preferences.revision:null,
              stage:stage(),topic_batch_id:chosen?topicBatch.id:null,topic_id:chosen?.id||null};
    }
    function showTopics(batch){
      topicBatch=batch;chosen=null;
      q("topics").innerHTML=`<h4>Choose one editorial topic</h4><p>${batch.provider==="mock"?"Scripted passage labels, NOT AI synthesis.":"Each angle should connect your selected experiences without inventing a story."}</p>`+
        batch.output.topics.map(t=>`<article class="writing-card"><button type="button" class="secondary-button" data-news-topic="${e(t.id)}">${e(t.title)}</button><p>${e(t.angle)}</p><details><summary>Evidence from ${new Set(t.evidence.map(c=>c.conversation_id)).size} Brain Dumps</summary>${t.evidence.map(c=>`<p>Conversation ${e(c.conversation_id)} · message ${e(c.turn_id)}</p><blockquote>${e(c.quote)}</blockquote>`).join("")}</details></article>`).join("");
      host.querySelectorAll("[data-news-topic]").forEach(c=>c.addEventListener("click",()=>{
        if(busy||leaving)return;
        chosen=topicBatch.output.topics.find(t=>t.id===c.getAttribute("data-news-topic"));clearReview();
        q("message").textContent="Chosen topic: "+chosen.title+". Review the issue request and grant separate permission. No issue has generated.";
        host.querySelectorAll("[data-news-topic]").forEach(b=>b.setAttribute("aria-pressed",String(b===c)));update();
      }));
    }
    function history(){
      q("history").innerHTML=state.batches.map(b=>outputHtml(b)+(b.stage==="topics"&&b.status==="complete"&&b.cycle_key===state.cycle_key?`<button type="button" class="secondary-button" data-news-resume="${e(b.id)}">Resume these saved topics</button>`:"")).join("")||"<p>No Newsletter requests yet.</p>";
      host.querySelectorAll("[data-news-resume]").forEach(c=>c.addEventListener("click",()=>run(async()=>{
        const batch=state.batches.find(b=>b.id===c.getAttribute("data-news-resume"));
        const restored=new Map();
        for(const raw of batch.request.sources){
          const source=await request("/api/posts/brain-dumps/"+encodeURIComponent(raw.conversation_id));
          if(!source.permission.content_allowed||source.needs_reauthorization||source.permission.revision!==raw.authorization_revision)throw new Error("Source permission changed; select current sources again.");
          restored.set(source.id,{source,spans:new Map(raw.selections.map(s=>[s.turn_id,{...s}]))});
        }
        if(!host.isConnected)return;
        selected.clear();restored.forEach((v,k)=>selected.set(k,v));
        sourceControls.forEach(c=>{c.checked=selected.has(c.getAttribute("data-news-source"));});
        q("guidance").value=batch.request.guidance;if(q("style"))q("style").checked=batch.request.preference_revision!==null;
        baseline=q("guidance").value;clearReview();renderSelected();showTopics(batch);
        q("message").textContent="Saved topics reopened. Choosing a topic still needs fresh draft-request consent.";
      })));
    }
    q("guidance").addEventListener("input",changed);q("style")?.addEventListener("change",changed);
    q("consent").addEventListener("change",update);q("new").addEventListener("click",changed);
    q("prepare").addEventListener("click",()=>run(async()=>{
      const data=await input();
      prepared=await request("/api/newsletter/prepare",{method:"POST",body:JSON.stringify(data)});prepared.request=data;
      if(!host.isConnected)return;
      q("consent").checked=false;
      q("review").innerHTML=`<details open><summary>Exact Newsletter ${e(stage())} request</summary>${prepared.sources.map(s=>`<h4>Brain Dump ${e(s.conversation_id)}</h4><pre>${e(s.quote)}</pre>`).join("")}<h4>Writing guidance</h4><pre>${e(prepared.guidance)}</pre>${prepared.selected_topic?`<h4>Chosen topic</h4><p>${e(prepared.selected_topic.title)} · ${e(prepared.selected_topic.angle)}</p>`:""}${root.ACCNativeWriting.evaluationHtml(prepared.evaluation)}</details>`;
      q("consent-label").textContent=state.availability.provider==="mock"?"I approve these exact source words, guidance and topic for an offline scripted check only. No external transmission permission."
        :"I authorize this one displayed request to OpenAI, including only the selected words, message metadata, writing guidance and selected topic, within its displayed bounds.";
      q("message").textContent="Prepared locally. No generation has run. Review and grant separate permission.";
    }));
    q("generate").addEventListener("click",()=>{
      if(!prepared||!q("consent").checked||!enabled())return;
      return run(async()=>{
        let id=storage.getItem(idKey());if(!id){id=identify();storage.setItem(idKey(),id);}
        const batch=await request("/api/newsletter",{method:"POST",body:JSON.stringify({...prepared.request,request_id:id,context_sha256:prepared.context_sha256,allow_external:state.availability.provider!=="mock"})});
        if(!host.isConnected)return;
        baseline=q("guidance").value;clearReview();q("result").innerHTML=outputHtml(batch);q("message").textContent=batch.notice;
        if(batch.stage==="topics"&&batch.status==="complete")showTopics(batch);
        state=await request("/api/newsletter");
        if(!host.isConnected)return;
        q("status").innerHTML=statusHtml(state);history();
      });
    });
    history();update();
    return {pending:()=>busy,dirty:()=>q("guidance").value!==baseline,lock:()=>{leaving=true;update();}};
  }
  async function mountPage({host,request,capabilities=null,isCurrent=()=>true}){
    if (capabilities?.owner_routing && capabilities.newsletter_storage !== true) {
      if (!isCurrent()) return;
      active=null;
      host.innerHTML=root.ACCPosts.workspaceHtml('<p><a href="#posts">Choose a Brain Dump for Short Posts</a></p>',null,
        '<p><a href="#posts">Return to your writing sources</a></p>',root.ACCConversationPosts.storageNotice("newsletter"));
      return;
    }
    const [state,preferences]=await Promise.all([request("/api/newsletter"),request("/api/posts/voice-preferences")]);
    if(!isCurrent())return;
    host.innerHTML=root.ACCPosts.workspaceHtml('<p><a href="#posts">Choose a Brain Dump for Short Posts</a></p>',null,'<p><a href="#posts">Choose a Brain Dump for Long Post</a></p>','<div data-news-workspace></div>');
    const nested=host.querySelector("[data-news-workspace]");
    active=mount({host:nested,state,preferences,request});
  }
  function canLeave(){
    if(!active)return true;
    if(active.pending()||(active.dirty()&&!root.confirm("Leave this Newsletter request with unsaved guidance?"))){
      root.history?.replaceState(null,"","#posts/newsletter");return false;
    }
    active.lock();active=null;return true;
  }
  const api={html,statusHtml,outputHtml,mount,mountPage,canLeave,isPending:()=>!!active?.pending(),isDirty:()=>!!active?.dirty()};
  root.ACCNewsletter=api;if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
