"use strict";
(function(root) {
  const drafts = new Map();
  let active = null;
  const escape = value => String(value ?? "").replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
  async function mount({host,request,isCurrent=()=>true,ownerScope=""}) {
    let view = null, busy = false, message = "";
    const key = id => ownerScope + "|" + id;
    const current = () => isCurrent() && host.isConnected !== false;
    const dirty = () => !!view?.proposals.some(p=>drafts.has(key(p.id)) && drafts.get(key(p.id)) !== p.wording);
    const controller = {dirty,pending:()=>busy,canLeave:()=>!busy && (!dirty() || root.confirm("Leave this review? Your unsaved wording will remain available in this open app."))};
    active = controller;
    async function reload() {
      const fresh = await request("/api/project-context");
      if (!current()) return;
      view = fresh; render();
    }
    async function review(proposal, action) {
      if (busy) return;
      const submitted = action === "accept" || action === "edit" ? (drafts.get(key(proposal.id)) ?? proposal.wording) : proposal.wording;
      if ((action === "accept" || action === "edit") && (!submitted.trim() || submitted.length > 4000)) {
        message="Use 1–4,000 characters for your reviewed wording."; render(); return;
      }
      if (action === "accept" && submitted !== proposal.wording) action = "edit";
      busy = true; render();
      try {
        const saved = await request("/api/project-context/proposals/"+encodeURIComponent(proposal.id)+"/review", {
          method:"POST",body:JSON.stringify({revision:proposal.revision,payload_sha256:proposal.payload_sha256,action,wording:submitted})});
        if (!current()) return;
        view.proposals = view.proposals.map(p=>p.id===saved.id?saved:p);
        if (drafts.get(key(proposal.id)) === submitted) drafts.delete(key(proposal.id));
        message = "Review saved. Accepting a task does not run it. Reported progress remains reported.";
      } catch(error) {
        message = error.message + " Your wording is retained. Reload the latest review before trying again.";
      } finally {busy=false;if(current())render();}
    }
    function render() {
      host.innerHTML='<a href="#today">← Today</a><h1>Where we are</h1><p>Review business decisions, priorities and progress shared by Gita and Codex. Your Brain Dump workflow stays in Today.</p>'+
        '<p>Source permissions: '+(view.connectors_active?'active':'expired or withdrawn; saved proposals remain available')+'. Source membership and progress are reported; reviewing them does not verify business outcomes.</p>'+
        '<p id="project-context-message" role="status">'+escape(message)+'</p><button id="project-context-reload" type="button"'+(busy?' disabled':'')+'>Reload latest reviews</button>'+
        (view.omitted?'<p>'+escape(view.omitted)+' older proposals are outside this bounded view.</p>':'')+
        (view.proposals.length ? view.proposals.map(p=>'<article><h2>'+escape(p.title)+'</h2><p>'+escape(p.kind)+' · '+escape(p.status)+' · '+escape(p.source_kind==='chatgpt_project'?'Gita connector':'Codex connector')+'</p>'+
          '<p>Reported '+escape(p.reported_at)+' · Received '+escape(p.received_at)+'</p><details><summary>Original proposal and source</summary><p>'+escape(p.text)+'</p><pre>'+escape(JSON.stringify({source:p.source_id,project:p.source_project_id,locators:p.source_record,sha256:p.payload_sha256},null,2))+'</pre></details>'+
          '<label for="project-wording-'+escape(p.id)+'">Your reviewed wording</label><textarea class="brain-dump conversation-input" id="project-wording-'+escape(p.id)+'" maxlength="4000"'+(busy?' disabled':'')+'>'+escape(drafts.get(key(p.id)) ?? p.wording)+'</textarea>'+
          '<button id="project-accept-'+escape(p.id)+'" type="button"'+(busy?' disabled':'')+'>'+(p.status==='accepted'?'Save reviewed wording':'Accept')+'</button> '+
          '<button id="project-reject-'+escape(p.id)+'" type="button"'+(busy?' disabled':'')+'>Reject</button> '+
          (p.status==='accepted'?'<button id="project-revoke-'+escape(p.id)+'" type="button"'+(busy?' disabled':'')+'>Withdraw acceptance</button>':'')+'</article>').join(""):'<p>No business proposals have been received. Gita and Codex are connected only after their scoped connectors are configured.</p>');
      host.querySelector("#project-context-reload").addEventListener("click",()=>{
        if(busy)return;busy=true;render();
        return reload().catch(error=>{message=error.message;}).finally(()=>{busy=false;if(current())render();});
      });
      for(const p of view.proposals){
        host.querySelector("#project-wording-"+p.id).addEventListener("input",event=>{
          const input=host.querySelector("#project-wording-"+p.id);
          drafts.set(key(p.id),input.value);
        });
        host.querySelector("#project-accept-"+p.id).addEventListener("click",()=>review(p,p.status==='accepted'?'edit':'accept'));
        host.querySelector("#project-reject-"+p.id).addEventListener("click",()=>review(p,"reject"));
        host.querySelector("#project-revoke-"+p.id)?.addEventListener("click",()=>review(p,"revoke"));
      }
    }
    try {await reload();}
    catch(error){if(current())host.innerHTML='<h1>Business context unavailable</h1><p>'+escape(error.message)+'</p><a href="#today">Back to Today</a>';}
    return controller;
  }
  const api={mount,isPending:()=>!!active?.pending(),isDirty:()=>!!active?.dirty(),canLeave:()=>{
    if(active&&!active.canLeave()){root.history?.replaceState(null,"","#project-context");return false;}
    active=null;return true;
  }};
  root.addEventListener?.("beforeunload",event=>{if(active&&(active.pending()||active.dirty())){event.preventDefault();event.returnValue="";}});
  root.ACCProjectContext=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
