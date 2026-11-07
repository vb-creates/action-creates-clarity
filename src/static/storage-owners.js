"use strict";
(function(root){
  const escape=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const key="acc-explicit-storage-owner-v1";
  let catalog=null,selected=null,revision=0,enabled=null,requestedPath=null;
  function current(){return selected;}
  function token(){return revision;}
  function active(){return enabled===true;}
  function readOnlyConversation(host,conversation){
    host.innerHTML='<a class="back-link" href="#history">← History</a><h1>'+escape(conversation.title)+'</h1><p>Saved history · read only. Native V2 and BUILD changes use their own authorized routes.</p><section class="conversation-card">'+conversation.turns.map(t=>'<article class="conversation-turn '+(t.speaker==="user"?"user":"assistant")+'"><span>'+escape(t.speaker)+' · '+escape(t.created_at)+'</span><p>'+escape(t.text)+'</p></article>').join("")+'</section>';
  }
  function buildList(host,projects){
    host.innerHTML='<h1>BUILD</h1><p>Existing projects in the selected history owner. Opening a project performs no discovery, Git refresh or Codex ingestion. Project changes are disabled.</p>'+
      projects.map(p=>'<p><a class="secondary-button" href="#build/project/'+encodeURIComponent(p.id)+'">'+escape(p.name)+'</a></p>').join("");
  }
  function buildContinuityHtml(project){
    const conversation=project.conversation,turns=(conversation?.turns||[]).slice().sort((a,b)=>a.sequence-b.sequence);
    const lastUser=turns.filter(t=>t.speaker==="user"&&["text","voice"].includes(t.input_method)).at(-1);
    const lastAssistant=turns.filter(t=>t.speaker==="assistant").at(-1);
    function evidence(turn,label){
      return turn?'<section class="reading-panel"><h2>'+label+'</h2><p>'+escape(turn.created_at)+' · message '+escape(turn.id)+'</p><blockquote>'+escape(turn.text)+'</blockquote></section>':'';
    }
    return '<a href="#build">← Your BUILD projects</a><h1>'+escape(project.name)+'</h1><p>'+escape(project.description||"")+'</p><p>Saved project status: '+escape(project.status)+' · updated '+escape(project.updated_at)+'</p>'+
      '<p>Project '+escape(project.id)+(conversation?' · conversation '+escape(conversation.id):'')+'</p>'+
      evidence(lastUser,'Latest recorded user words')+evidence(lastAssistant,'Latest saved assistant suggestion · not user approval')+
      (!lastUser?'<p>No user-authored project discussion is saved. No progress or decision has been inferred.</p>':'')+
      '<p>This private host does not expose an approved-checkpoint contract. Saved suggestions are not approved project state. Continuing or changing this project needs a separately authorized BUILD write contract.</p>';
  }
  function blocked(){
    if(root.ACCTodayMarketing?.isPending())return true;
    return !!(root.ACCDevelopmentHandoffs?.isDirty?.()||root.ACCDevelopmentHandoffs?.isPending?.()||root.ACCContextLearn?.isDirty?.()||root.ACCContextLearn?.isPending?.()||root.ACCPosts?.hasUnsavedChanges?.()||root.ACCPosts?.isPending?.()||
      root.ACCNativeBrainDump?.isDirty?.()||root.ACCNativeBrainDump?.isPending?.()||
      root.ACCProjectContext?.isDirty?.()||root.ACCProjectContext?.isPending?.()||
      root.ACCReading?.isDirty?.()||root.ACCReading?.isPending?.()||
      root.ACCConversationPosts?.isDirty?.()||root.ACCConversationPosts?.isPending?.()||
      root.ACCNewsletter?.isDirty?.()||root.ACCNewsletter?.isPending?.()||root.ACCShortPosts?.isPending?.());
  }
  async function ensure({request,host,main,navigate,storage=root.localStorage}){
    if(enabled===false)return true;
    if(catalog===null){
      try{
        catalog=await request("/api/storage-owners");
        if(!catalog||!Array.isArray(catalog.owners)||catalog.default_selection!==null)throw new Error("Explicit owner catalog unavailable");
        enabled=true;
        try{
          const saved=JSON.parse(storage.getItem(key)||"null");
          if(saved?.manifest_sha256===catalog.manifest_sha256&&catalog.owners.some(o=>o.id===saved.owner))selected=saved.owner;
        }catch{}
        // A reviewed daily-use policy names this exact existing owner. No first-
        // native fallback, data movement or permission change is involved.
        const daily=catalog.daily_workspace;
        if(daily && (!catalog.owners.some(o=>o.id===daily.owner&&o.role==="native") || daily.label!=="My ACC"))throw new Error("Daily workspace identity unavailable");
        if(selected===null && daily){
          selected=daily.owner;
          try{storage.setItem(key,JSON.stringify({manifest_sha256:catalog.manifest_sha256,owner:selected}));}catch{}
        }
      }catch(error){catalog=null;if(error.status===403||error.status===404){enabled=false;return true;}enabled=null;throw error;}
    }
    if(selected===null&&requestedPath===null){
      const path=root.location?.hash?.slice(1)||"";
      if(/^(project-context$|posts\/draft\/|brain-dump\/|build\/project\/|conversation\/|session\/|learn(?:\/|$))/.test(path))requestedPath=path;
    }
    if(host){
      host.hidden=false;
      const daily=catalog.daily_workspace;
      host.innerHTML=(daily?'<details><summary>'+escape(selected===daily.owner?daily.label:'Saved workspace')+' · Workspaces</summary>':'')+
        '<label for="storage-owner-select">'+(daily?'Workspace':'Storage owner')+'</label><select id="storage-owner-select"><option value="">Choose explicitly…</option>'+
        catalog.owners.map(o=>'<option value="'+escape(o.id)+'"'+(o.id===selected?' selected':'')+'>'+escape(o.id===daily?.owner?daily.label:o.label)+'</option>').join("")+'</select><span data-owner-error role="status"></span>'+(daily?'</details>':'');
      const select=host.querySelector("#storage-owner-select"),error=host.querySelector("[data-owner-error]");
      select.addEventListener("change",async()=>{
        if(blocked()){select.value=selected||"";error.textContent="Save or finish the current operation before changing owner.";return;}
        const next=select.value;
        if(!catalog.owners.some(o=>o.id===next)){select.value=selected||"";return;}
        const previous=selected;selected=next;revision++;select.disabled=true;
        try{
          storage.setItem(key,JSON.stringify({manifest_sha256:catalog.manifest_sha256,owner:selected}));
        }catch{error.textContent="Owner choice will last only for this page; browser storage is unavailable.";}
        try{
          const role=catalog.owners.find(o=>o.id===selected).role;
          const path=root.location?.hash?.slice(1)||"";
          // Keep LEARN open, but never carry another owner's activity/source ID.
          const learningPath=path==="learn"?"learn/context":/^learn\/context(?:\/|$)/.test(path)?"learn/context":
            /^learn\/reading(?:[/?]|$)/.test(path)?"learn/reading":null;
          const destination=previous===null&&requestedPath?requestedPath:learningPath||
            (role==="native"?"today":role==="writing"?"posts/history":"history");
          requestedPath=null;
          await navigate(destination);
        }catch(e){error.textContent=e.message;}
        finally{select.disabled=false;}
      });
    }
    if(!selected){
      main.innerHTML='<h1>Choose your storage owner</h1><p>Original ACC history, the two native conversation stores and founder writing remain separate. Choose a named owner above. Nothing has been copied or selected automatically.</p>';
      return false;
    }
    return true;
  }
  const api={ensure,current,token,active,blocked,readOnlyConversation,buildList,buildContinuityHtml,manifest:()=>catalog?.manifest_sha256};
  root.ACCStorageOwners=api;
  if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
