"use strict";
(function(root) {
  const e=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  let active=null;
  const safeUrl=value=>{try{const u=new URL(value);return ["http:","https:"].includes(u.protocol)&&!u.username&&!u.password?u.href:null;}catch{return null;}};
  const sourceLink=source=>safeUrl(source.reference)?`<a href="${e(safeUrl(source.reference))}" target="_blank" rel="noopener noreferrer">Open original source ↗</a>`:`<span>${e(source.reference)}</span>`;
  const hashText=async text=>Array.from(new Uint8Array(await root.crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))),b=>b.toString(16).padStart(2,"0")).join("");
  function summaryHtml(items) {
    return `<h2>Your reading, ready to resume</h2><p>Opening a source is not proof that it was read. Only your explicit confirmations update progress.</p><p><a class="secondary-button" href="#learn/reading">Start or continue reading ↗</a></p>
      ${items.length?items.slice(0,6).map(a=>`<a class="writing-list-item" href="#learn/reading/${e(a.id)}"><strong>${e(a.title)}</strong><span>${e(a.source.title)} · ${a.last_confirmed_position?"Last confirmed: "+e(a.last_confirmed_position.label):"No reading confirmed yet"}</span></a>`).join(""):"<p>No reading activities saved yet.</p>"}`;
  }
  async function mountSummary({host,request,isCurrent=()=>true}) {
    if(!host)return;
    try{const items=await request("/api/learn/reading");if(isCurrent()&&host.isConnected)host.innerHTML=summaryHtml(items);}
    catch(error){if(isCurrent()&&host.isConnected)host.innerHTML=`<h2>Reading history unavailable here</h2><p>${e(error.message)}</p>`;}
  }
  function startHtml(items,recommendation) {
    return `<a href="#learn">← LEARN</a><div class="intro"><h1>Read, record, resume.</h1><p>Keep the source, your actual notes and the last position you explicitly confirmed. No AI call or external import.</p></div>
      <section class="reading-panel"><h2>Continue reading</h2>${items.length?items.map(a=>`<a class="writing-list-item" href="#learn/reading/${e(a.id)}"><strong>${e(a.title)}</strong><span>${e(a.source.title)} · ${a.last_confirmed_position?e(a.last_confirmed_position.label):"Not confirmed read"}</span></a>`).join(""):"<p>No saved reading activities yet.</p>"}</section>
      <form data-reading-create class="reading-panel"><h2>Start an activity</h2>${recommendation?`<p>From your saved LEARN recommendation: <strong>${e(recommendation.source_title)}</strong> · ${e(recommendation.publisher)}</p><p>${e(recommendation.source_url)}</p><p>The original recommendation identity and citation will be retained.</p>`:`<label>Source title<input data-reading-title required maxlength="240"></label><label>Source reference · URL, ISBN, edition or another precise reference<input data-reading-reference required maxlength="2000"></label><label>Edition / translation / version (optional)<input data-reading-edition maxlength="500"></label>`}
      <label>Activity name<input data-reading-activity-title required maxlength="160" value="${e(recommendation?.source_title||"")}"></label>
      <label>Ordered reading positions (optional; one exact chapter/verse/section label per line)<textarea data-reading-catalog rows="5" placeholder="Use positions from your actual source; ACC will not invent them."></textarea></label>
      <label class="voice-consent"><input type="checkbox" data-reading-complete>This list covers the entire source in reading order.</label>
      <p>For an incomplete or absent list, ACC records your exact location but cannot infer the exact next unread position. A catalog is your supplied source order, not independently verified book content.</p>
      <label class="voice-consent"><input type="checkbox" data-reading-allow>I authorize local storage of this source information, any supplied excerpts and my reading records. This grants no AI transmission, POSTS or connected-source permission.</label>
      <button class="primary-button" type="submit" data-reading-start>Start or reopen this activity</button><p data-reading-message role="status"></p></form>`;
  }
  function activityHtml(a,draft={}) {
    const option=a.positions.map(p=>`<option value="${e(p.id)}"${p.id===draft.position?" selected":""}>${e(p.label)} · ${p.read?"read confirmed":"not confirmed read"}${p.discussed?" · discussed":""}</option>`).join("");
    const targets=a.positions.filter(p=>a.history.some(h=>h.id===p.last_event_id&&h.position_id===p.id));
    const point=id=>a.positions.find(p=>p.id===id)?.label||"Source as a whole";
    return `<a href="#learn/reading">← Reading activities</a><div class="intro"><h1>${e(a.title)}</h1><p>${e(a.source.title)}${a.source.edition?" · "+e(a.source.edition):""}</p>${sourceLink(a.source)}<p>Saved activity · revision ${e(a.revision)} · ${e(a.id)}</p></div>
      <section class="reading-panel"><h2>Where you left off</h2><p><strong>Last confirmed reading:</strong> ${a.last_confirmed_position?e(a.last_confirmed_position.label):"No reading confirmed yet."}</p>
      <p><strong>Next unread:</strong> ${a.next_unread?e(a.next_unread.label):a.source.catalog_complete?"No unread position in your supplied complete catalog.":"Unknown; the source has no complete ordered catalog."}</p>
      ${!a.source.catalog_complete&&a.next_known_listed?`<p>Next known listed position: ${e(a.next_known_listed.label)}. Gaps outside this partial catalog are unknown.</p>`:""}<p>${e(a.next_notice)}</p>
      <h3>Unresolved questions</h3>${a.unresolved_questions.length?a.unresolved_questions.map(q=>`<blockquote>${e(q.text)}</blockquote><p class="small-copy">${e(point(q.position_id))} · recorded ${e(q.saved_at)}</p>`).join(""):"<p>No unresolved questions recorded.</p>"}</section>
      <section class="reading-panel"><h2>Read or discuss a position</h2><p>Showing a passage never changes progress. Reading and discussion are separate user-confirmed claims.</p>
      <label>Position<select data-reading-position><option value="">Choose a retained position or enter an exact locator</option>${option}</select></label>
      ${!a.source.catalog_complete?'<label>Or exact locator from your source<input data-reading-locator maxlength="240" placeholder="For example: page 17, paragraph 3"></label>':""}
      <div data-reading-passage></div>
      <label class="voice-consent"><input type="checkbox" data-reading-read${draft.read?" checked":""}>I confirm I actually read this position.</label>
      <label class="voice-consent"><input type="checkbox" data-reading-discussed${draft.discussed?" checked":""}>I confirm this material was discussed.</label>
      <button type="button" class="primary-button" data-reading-confirm>Save confirmations</button><p>Confirmations add facts for this position. They never mark earlier passages read automatically. Use a correction to retract or replace a mistaken confirmation.</p>
      <details><summary>Correct a previous progress record</summary><label>Record to correct<select data-reading-target><option value="">Choose the current record you are correcting</option>${targets.map(p=>`<option value="${e(p.last_event_id)}"${p.last_event_id===draft.target?" selected":""}>${e(p.label)}</option>`).join("")}</select></label>
      <p>The chosen old record will be retracted. The position selected above and the two confirmation boxes become its exact replacement. Unchecked boxes mean not confirmed.</p>
      <label>Why this correction is needed<textarea data-reading-reason maxlength="2000" rows="3">${e(draft.reason||"")}</textarea></label>
      <button type="button" class="secondary-button" data-reading-correct>Save correction and keep its history</button></details></section>
      <section class="reading-panel"><h2>Your notes, questions and reflections</h2><p>Saved as your words, with this source and optionally the position selected above. Nothing is automatically sent to AI or converted into a belief.</p>
      <label>Record type<select data-reading-note-kind>${["note","question","reflection"].map(k=>`<option value="${k}"${k===draft.noteKind?" selected":""}>${k}</option>`).join("")}</select></label>
      <label class="voice-consent"><input type="checkbox" data-reading-whole${draft.whole?" checked":""}>This record concerns the source as a whole.</label>
      <label>Your words<textarea data-reading-note maxlength="10000" rows="6">${e(draft.note||"")}</textarea></label><button type="button" class="primary-button" data-reading-save-note>Save my words</button>
      ${a.notes.map(n=>`<article class="writing-card"><p>${e(n.note_kind)} · ${e(point(n.position_id))} · ${e(n.saved_at)}</p><pre>${e(n.text)}</pre>${n.note_kind==="question"?`<p>${n.resolved?"Marked answered by you":"Unresolved"}</p><button type="button" class="text-button" data-reading-question="${e(n.id)}" data-reading-resolved="${n.resolved?"true":"false"}">${n.resolved?"Reopen question":"I have answered this question"}</button><p class="small-copy">This changes your question status; ACC does not invent an answer.</p>`:""}</article>`).join("")||"<p>No notes recorded yet.</p>"}</section>
      <section class="reading-panel"><p data-reading-message role="status"></p><button type="button" class="secondary-button" data-reading-reload>Reopen current saved history · keep my unsaved form text</button>
      <details><summary>Local source permission and history</summary><p>Source identity: ${e(a.source.id)} · permission revision ${e(a.source.authorization.revision)}</p>
      <label class="voice-consent"><input type="checkbox" data-reading-permission${a.source.authorization.allowed?" checked":""}>Allow new local reading records for this source.</label><button type="button" class="secondary-button" data-reading-authorize>Apply local permission</button><p>${a.source.authorization.allowed?"New local records are permitted.":"Retained history is read-only until you explicitly reauthorize this source."}</p></details>
      <details><summary>Progress and note history · ${a.history.length} records</summary>${a.history.map(h=>`<article><p>Revision ${e(h.revision)} · ${e(h.kind)} · ${e(point(h.position_id))} · ${e(h.saved_at)}</p>${h.kind==="progress"||h.kind==="correction"?`<p>Read confirmed: ${h.data.read?"yes":"no"} · discussed: ${h.data.discussed?"yes":"no"}</p>`:""}${h.target_event_id?`<p>References prior record ${e(h.target_event_id)}</p>`:""}${h.data.reason?`<blockquote>${e(h.data.reason)}</blockquote>`:""}${h.data.text?`<pre>${e(h.data.text)}</pre>`:""}</article>`).join("")||"<p>No progress, discussion or notes inferred from opening this activity.</p>"}</details></section>`;
  }
  function mount({host,activity=null,items=[],recommendation=null,request,navigate,isCurrent=()=>host.isConnected,storage=root.localStorage,hash=hashText,identify=()=>root.crypto.randomUUID()}){
    let busy=false,leaving=false,view=activity,startBaseline="";
    const path=activity?"learn/reading/"+activity.id:"learn/reading";
    const q=n=>host.querySelector("[data-reading-"+n+"]");
    const controls=()=>Array.from(host.querySelectorAll("input,textarea,select,button"));
    function capture(){return view?{position:q("position").value,locator:q("locator")?.value||"",read:q("read").checked,discussed:q("discussed").checked,
      target:q("target").value,reason:q("reason").value,noteKind:q("note-kind").value,note:q("note").value,whole:q("whole").checked}:null;}
    function startValues(){return JSON.stringify(["title","reference","edition","activity-title","catalog","complete","allow"].map(n=>[n,q(n)?.value,q(n)?.checked]));}
    function dirty(){if(!view)return startValues()!==startBaseline;
      const d=capture();return !!(d.note||d.reason||d.locator||d.read||d.discussed);}
    function update(){
      controls().forEach(c=>{c.disabled=busy||leaving;});
      if(view){for(const n of ["confirm","correct","save-note"])q(n).disabled=busy||leaving||!view.source.authorization.allowed;
        host.querySelectorAll("[data-reading-question]").forEach(c=>{c.disabled=busy||leaving||!view.source.authorization.allowed;});}
    }
    async function send(url,data){
      const key="acc-reading-v1:"+await hash(JSON.stringify({url,data}));
      let id=storage.getItem(key);if(!id){id=identify();storage.setItem(key,id);}
      return request(url,{method:"POST",body:JSON.stringify({...data,request_id:id})});
    }
    async function run(work){
      if(busy||leaving)return;
      busy=true;update();
      try{await work();}
      catch(error){if(isCurrent())q("message").textContent=error.message+" Your unsaved text remains here. Reopen saved history before retrying a stale revision.";}
      finally{busy=false;if(isCurrent())update();}
    }
    function position(required=true){
      if(q("locator")?.value)return {id:null,label:q("locator").value};
      if(q("position").value)return {id:q("position").value,label:null};
      if(required)throw new Error("Choose a source position or record an exact locator.");
      return null;
    }
    function base(kind){return {kind,revision:view.revision,authorization_revision:view.source.authorization.revision};}
    async function record(data,clear){
      const draft=capture();
      const saved=await send("/api/learn/reading/"+encodeURIComponent(view.id)+"/events",data);
      if(!isCurrent())return;
      view=saved.activity;render({...draft,...clear});q("message").textContent="Saved locally · revision "+view.revision+". Original source and history retained.";
    }
    function showPassage(){
      const p=view.positions.find(p=>p.id===q("position").value);
      q("passage").innerHTML=p?`<p>Retained source position: ${e(p.label)} · source ${e(view.source.id)}</p>${p.excerpt?`<pre>${e(p.excerpt)}</pre>`:"<p>No passage text is stored for this position. ACC has not fetched or invented it.</p>"}`:"";
    }
    function render(draft={}){
      if(!isCurrent())return;
      if(!view){host.innerHTML=startHtml(items,recommendation);
        host.querySelector("[data-reading-create]").addEventListener("submit",event=>{event.preventDefault();return run(async()=>{
          if(!q("allow").checked)throw new Error("Explicitly authorize local source and reading-record storage first.");
          const source=recommendation?{type:"recommendation",recommendation_id:recommendation.id}:{type:"manual",title:q("title").value,reference:q("reference").value,edition:q("edition").value};
          const catalog=q("catalog").value.split(/\r?\n/).filter(v=>v.trim()).map(label=>({label,excerpt:""}));
          const result=await send("/api/learn/reading",{source,catalog,catalog_complete:q("complete").checked,allow_local:true,activity_title:q("activity-title").value});
          if(!isCurrent())return;
          startBaseline=startValues();
          q("message").innerHTML=`Saved locally. Opening does not confirm progress. <a href="#learn/reading/${e(result.activity.id)}">Open saved reading activity ↗</a>`;
        });});startBaseline=startValues();update();return;
      }
      const selected=draft.position??view.next_unread?.id??view.next_known_listed?.id??view.last_confirmed_position?.id??"";
      host.innerHTML=activityHtml(view,{...draft,position:selected});
      q("position").value=selected;q("target").value=draft.target||"";q("note-kind").value=draft.noteKind||"note";
      if(q("locator"))q("locator").value=draft.locator||"";
      q("position").addEventListener("change",showPassage);showPassage();
      q("confirm").addEventListener("click",()=>run(async()=>{
        if(!q("read").checked&&!q("discussed").checked)throw new Error("Confirm actual reading or discussion. Opening a passage does not count.");
        await record({...base("progress"),position:position(),read:q("read").checked,discussed:q("discussed").checked},{read:false,discussed:false,locator:""});
      }));
      q("correct").addEventListener("click",()=>run(async()=>{
        if(!q("target").value||!q("reason").value.trim())throw new Error("Choose the record to correct and explain the correction.");
        await record({...base("correction"),position:position(),read:q("read").checked,discussed:q("discussed").checked,
          target_event_id:q("target").value,reason:q("reason").value},{read:false,discussed:false,reason:"",target:"",locator:""});
      }));
      q("save-note").addEventListener("click",()=>run(async()=>{
        if(!q("note").value.trim())throw new Error("Enter your own note, question or reflection.");
        await record({...base("note"),position:q("whole").checked?null:position(),note_kind:q("note-kind").value,text:q("note").value},{note:""});
      }));
      host.querySelectorAll("[data-reading-question]").forEach(button=>button.addEventListener("click",()=>run(()=>record({
        ...base("question_status"),question_id:button.getAttribute("data-reading-question"),resolved:button.getAttribute("data-reading-resolved")!=="true",reason:""
      },{}))));
      q("reload").addEventListener("click",()=>run(async()=>{
        const draft=capture(),fresh=await request("/api/learn/reading/"+encodeURIComponent(view.id));
        if(isCurrent()){view=fresh;render(draft);q("message").textContent="Current saved history reopened. Unsaved form text was kept.";}
      }));
      q("authorize").addEventListener("click",()=>run(async()=>{
        const draft=capture();
        await send("/api/learn/reading/sources/"+encodeURIComponent(view.source.id)+"/permission",{revision:view.source.authorization.revision,allowed:q("permission").checked});
        const fresh=await request("/api/learn/reading/"+encodeURIComponent(view.id));
        if(isCurrent()){view=fresh;render(draft);q("message").textContent="Local source permission updated. No external or writing permission was granted.";}
      }));
      update();
    }
    render();
    const controller={pending:()=>busy,dirty,lock:()=>{leaving=true;update();},path,view:()=>view};
    return controller;
  }
  async function mountPage({host,path,request,navigate,isCurrent=()=>true}){
    const [route,query=""]=path.split("?"),identifier=route.split("/")[2];
    if(identifier&&identifier!=="new"){
      const activity=await request("/api/learn/reading/"+encodeURIComponent(identifier));
      if(isCurrent())active=mount({host,activity,request,navigate,isCurrent});
    }else{
      const recommendationId=new URLSearchParams(query).get("recommendation");
      const [items,recommendation]=await Promise.all([request("/api/learn/reading"),recommendationId?request("/api/learn/reading/recommendations/"+encodeURIComponent(recommendationId)):null]);
      if(isCurrent())active=mount({host,items,recommendation,request,navigate,isCurrent});
    }
  }
  function canLeave(){
    if(!active)return true;
    if(active.pending()||(active.dirty()&&!root.confirm("Leave unsaved reading form text? Saved history is retained."))){
      root.history?.replaceState(null,"","#"+active.path);return false;
    }
    active.lock();active=null;return true;
  }
  const api={safeUrl,summaryHtml,startHtml,activityHtml,mountSummary,mount,mountPage,canLeave,isPending:()=>!!active?.pending(),isDirty:()=>!!active?.dirty()};
  root.ACCReading=api;if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
