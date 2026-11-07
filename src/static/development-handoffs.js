"use strict";
(function(root) {
  const escape=v=>String(v??"").replace(/[&<>"']/g,c=>"&#"+c.charCodeAt(0)+";");
  const fields={objective:"Exact task",business_benefit:"Business or user benefit",scope:"Permitted code and test work",acceptance_test:"Done when"};
  const drafts=new Map();let active=null;
  async function mount({host,conversation,request,ownerScope,isCurrent=()=>true}) {
    if(!ownerScope||conversation.storage_owner!==ownerScope)throw new Error("Choose this conversation's exact workspace.");
    const path="brain-dump/"+conversation.id+"/codex-task",base="/api/brain-dump/threads/"+encodeURIComponent(conversation.id)+"/development-handoffs";
    const key=ownerScope+"|"+conversation.id,draft=drafts.get(key)||{turn:"",...Object.fromEntries(Object.keys(fields).map(k=>[k,""]))};drafts.set(key,draft);
    let view=null,busy=false,message="",selected=null,prompt="",pending=draft._pending||null;
    const current=()=>isCurrent()&&host.isConnected!==false,q=id=>host.querySelector("#"+id),task=()=>view?.tasks.find(t=>t.id===selected);
    const values=()=>({turn_ids:draft.turn?[draft.turn]:[],task:Object.fromEntries(Object.keys(fields).map(k=>[k,draft[k]]))});
    const dirty=()=>(!!draft.turn||Object.keys(fields).some(k=>draft[k]!==""))&&JSON.stringify(values())!==draft._saved;
    active={dirty,pending:()=>busy,path,canLeave:()=>!busy&&(!dirty()||root.confirm("Leave the task review? Your wording stays in this open app."))};
    async function reload(){const fresh=await request(base);if(current())view=fresh;}
    async function run(action){if(busy)return;busy=true;render();try{await action();}catch(e){message=e.message+" Your wording is retained. Nothing was submitted to Codex automatically.";}finally{busy=false;if(current())render();}}
    function render(){
      if(!current())return;
      const users=conversation.turns.filter(t=>t.speaker==="user"&&["text","voice"].includes(t.input_method)),source=users.find(t=>t.id===draft.turn),saved=task();
      host.innerHTML='<a href="#brain-dump/'+escape(conversation.id)+'">← Your conversation</a><h1>Prepare a Codex task</h1><p>Review one useful task, then copy it to your existing Codex chat and submit it yourself. Nothing runs here.</p><p role="status">'+escape(message)+'</p>'+
        (view?'<p>Existing worktree: '+escape(view.worktree)+'</p><ul>'+view.restrictions.map(t=>'<li>'+escape(t)+'</li>').join('')+'</ul>':'<p>Opening saved handoffs…</p>')+
        '<label for="dev-source">Saved user message</label><select id="dev-source"'+(busy?' disabled':'')+'><option value="">Choose saved words…</option>'+users.map(t=>'<option value="'+escape(t.id)+'"'+(t.id===draft.turn?' selected':'')+'>Message '+Number(t.sequence)+' · '+escape(t.created_at)+'</option>').join('')+'</select>'+
        (source?'<blockquote>'+escape(source.text)+'</blockquote>':'<p>Saved user messages anchor the task. Assistant suggestions and unsent drafts are not permission.</p>')+
        Object.entries(fields).map(([k,label])=>'<label for="dev-'+k+'">'+label+'</label><textarea id="dev-'+k+'" maxlength="2000"'+(busy?' disabled':'')+'>'+escape(draft[k])+'</textarea>').join('')+
        '<button type="button" id="dev-preview"'+(busy||!view?' disabled':'')+'>Preview saved task</button>'+
        (saved?'<section><h2>Exact saved preview</h2><p>Task '+escape(saved.id)+' · '+escape(saved.status)+' · revision '+Number(saved.revision)+(saved.fresh?'':' · Stale source')+'</p>'+
          Object.entries(fields).map(([k,label])=>'<h3>'+label+'</h3><p>'+escape(saved.task[k])+'</p>').join('')+
          '<h3>Selected saved sources</h3>'+(saved.sources||[]).map(ref=>'<p>Message '+escape(ref.turn_id)+' · '+escape(ref.created_at)+' · hash '+escape(ref.sha256)+'</p><blockquote>'+escape(users.find(t=>t.id===ref.turn_id)?.text||'Source text is unavailable in this view.')+'</blockquote>').join('')+'<p>Digest: '+escape(saved.payload_sha256)+'</p>'+
          (saved.status==='preview'&&saved.fresh?'<label><input type="checkbox" id="dev-consent"'+(busy?' disabled':'')+'> I approve sharing this exact handoff with Codex and using its task summary and linked report in TODAY when I Send. I will submit it myself; this does not start work.</label><button type="button" id="dev-approve" disabled>Approve handoff</button>':'')+
          (saved.status==='approve'?'<button type="button" id="dev-copy"'+(busy||!saved.fresh?' disabled':'')+'>Copy task for Codex</button><button type="button" id="dev-revoke"'+(busy?' disabled':'')+'>Withdraw approval</button>':'')+
          (prompt?'<label for="dev-prompt">Exact packet · copy manually if needed</label><textarea id="dev-prompt" readonly>'+escape(prompt)+'</textarea>':'')+
          '<h3>Codex delivery evidence</h3>'+saved.events.map(e=>'<p>'+escape(e.speaker==='assistant'?'Codex-reported result; not independently verified':'Captured Codex submission')+' · '+escape(e.received_at)+' · thread '+escape(e.thread_id)+' · turn '+escape(e.turn_id)+' · hash '+escape(e.text_sha256)+'</p>').join('')+
          (!saved.events.length?'<p>No linked submission or result received.</p>':'')+'</section>':'')+
        '<h2>Saved handoffs</h2>'+(view?.tasks||[]).map((t,i)=>'<button type="button" id="dev-open-'+i+'"'+(busy?' disabled':'')+'>'+escape(t.task.objective)+' · '+escape(t.status)+'</button>').join('');
      Object.keys(fields).forEach(k=>q('dev-'+k)?.addEventListener('input',e=>{draft[k]=e.target.value;}));
      q('dev-source')?.addEventListener('change',e=>{draft.turn=e.target.value;render();});
      q('dev-preview')?.addEventListener('click',()=>run(async()=>{
        if(!draft.turn||Object.keys(fields).some(k=>!draft[k].trim()))throw new Error('Choose saved words and fill all four fields.');
        const submitted=values(),signature=JSON.stringify(submitted);
        if(!pending||pending.signature!==signature)pending={signature,data:{id:root.crypto.randomUUID(),...submitted}};
        draft._pending=pending;
        const saved=await request(base,{method:'POST',body:JSON.stringify(pending.data)});
        if(!current())return;draft._saved=pending.signature;selected=saved.id;prompt='';await reload();message='Review this saved preview. No work has started.';
      }));
      q('dev-consent')?.addEventListener('change',e=>{q('dev-approve').disabled=busy||!e.target.checked;});
      async function review(action){const saved=task();prompt='';await request(base+'/'+encodeURIComponent(saved.id)+'/review',{method:'POST',body:JSON.stringify({revision:saved.revision,payload_sha256:saved.payload_sha256,action,consent:action==='approve'})});await reload();message=action==='approve'?'Handoff approved. Copy and submit it yourself in the named Codex worktree.':'Approval withdrawn. Previously copied text cannot be recalled; later results will not be linked as approved.';}
      q('dev-approve')?.addEventListener('click',()=>{if(q('dev-consent')?.checked)return run(()=>review('approve'));});
      q('dev-revoke')?.addEventListener('click',()=>run(()=>review('revoke')));
      q('dev-copy')?.addEventListener('click',()=>run(async()=>{prompt='';const result=await request(base+'/'+encodeURIComponent(task().id)+'/prompt');if(!current())return;prompt=result.prompt;try{await root.navigator.clipboard.writeText(prompt);message='Copied. Submit this exact packet in your existing Codex chat. ACC did not dispatch it.';}catch{message='Clipboard unavailable. The exact packet is shown for manual copying.';}}));
      (view?.tasks||[]).forEach((t,i)=>q('dev-open-'+i)?.addEventListener('click',()=>{if(!busy){selected=t.id;prompt='';render();}}));
    }
    render();try{await reload();}catch(e){message=e.message;}if(current())render();return active;
  }
  const api={mount,isDirty:()=>!!active?.dirty(),isPending:()=>!!active?.pending(),canLeave:()=>{if(active&&!active.canLeave()){root.history?.replaceState(null,"","#"+active.path);return false;}active=null;return true;}};
  root.addEventListener?.('beforeunload',event=>{if(api.isDirty()||api.isPending()){event.preventDefault();event.returnValue='';}});
  root.ACCDevelopmentHandoffs=api;if(typeof module!=="undefined"&&module.exports)module.exports=api;
})(typeof window!=="undefined"?window:globalThis);
