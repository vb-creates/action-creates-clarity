/* Local handoff only. Actual writing revisions use ACC's existing POSTS editor. */
"use strict";
(function(root){
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
  const hash=async text=>[...new Uint8Array(await root.crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(n=>n.toString(16).padStart(2,'0')).join('');
  function attach({host,view,request,isBusy}){
    if(root.ACCWritingSystemEnabled)root.ACCWritingSystem?.attach({host,view,request,isBusy});
    const owner=root.ACCStorageOwners.current();
    view.turns.forEach((turn,index)=>{
      if(turn.speaker!=='assistant'||!/^gpt-6\.1-sol(?:-|$)/.test(turn.model||'')||turn.response_diagnostic?.send_report?.outcome!=='response_saved')return;
      if(turn.response_diagnostic?.writing_workflow&&turn.response_diagnostic.writing_workflow.step!=='draft')return;
      const article=host.querySelector('[data-conversation-turn="'+index+'"]');if(!article)return;
      const users=view.turns.filter(t=>t.speaker==='user'&&['text','voice'].includes(t.input_method)&&t.sequence<turn.sequence);
      if(!users.length)return;
      const panel=root.document.createElement('details');panel.className='voice-provenance';
      const longPost=turn.response_diagnostic?.writing_workflow?.current_slot?.format==='long_x';
      panel.innerHTML='<summary>Save an X draft in POSTS</summary><p>Select your own source words, review just the post text, then save. No new model call or publication.</p>'+
        '<label>Your source message<select data-post-source>'+users.map((t,i)=>'<option value="'+esc(t.id)+'"'+(i===users.length-1?' selected':'')+'>'+esc(t.text.slice(0,100))+'</option>').join('')+'</select></label><blockquote data-post-quote></blockquote>'+
        '<label>Exact X draft<textarea data-post-text rows="5"></textarea></label><p>'+(longPost?'Substantial long X post; do not pad missing evidence.':'Keep one short post (280 weighted characters).')+' For a revised AI draft, review and save it as a separate version; existing saved drafts stay intact.</p>'+
        '<label><input type="checkbox" data-post-consent> I reviewed this draft and authorize this selected message as its local POSTS source. This saves an unapproved, unpublished draft.</label><p data-post-status role="status"></p><button type="button" class="secondary-button" data-post-save>Save in POSTS</button>';
      article.append(panel);
      const q=s=>panel.querySelector(s),key='acc-today-post-handoff:'+owner+':'+view.id+':'+turn.id;
      let previous=null;try{previous=JSON.parse(root.localStorage.getItem(key)||'null');}catch{}
      q('[data-post-text]').value=previous?.text??turn.text;
      if(users.some(t=>t.id===previous?.user_turn_id))q('[data-post-source]').value=previous.user_turn_id;
      const quote=()=>{q('[data-post-quote]').textContent=users.find(t=>t.id===q('[data-post-source]').value)?.text||'';};quote();
      let saving=false;
      const retain=()=>{const value={text:q('[data-post-text]').value,user_turn_id:q('[data-post-source]').value,request_id:previous?.request_id||root.crypto.randomUUID()};
        if(previous&&(previous.text!==value.text||previous.user_turn_id!==value.user_turn_id))value.request_id=root.crypto.randomUUID();
        previous=value;try{root.localStorage.setItem(key,JSON.stringify(value));}catch{}return value;};
      q('[data-post-text]').addEventListener('input',()=>{retain();q('[data-post-consent]').checked=false;});
      q('[data-post-source]').addEventListener('change',()=>{quote();retain();q('[data-post-consent]').checked=false;});
      q('[data-post-save]').addEventListener('click',async()=>{
        const message=q('[data-post-status]');
        if(saving||isBusy()||root.ACCStorageOwners.current()!==owner)return;
        if(!q('[data-post-consent]').checked){message.textContent='Review and confirm the exact draft and selected source first.';return;}
        const draft=retain();saving=true;q('[data-post-save]').disabled=true;
        try{
          const saved=await request('/api/founder-posts/save',{method:'POST',body:JSON.stringify({...draft,conversation_id:view.id,assistant_turn_id:turn.id,assistant_sha256:await hash(turn.text),confirmed:true})});
          message.innerHTML='Saved · revision '+Number(saved.revision)+' · not approved or published. <a href="#posts/draft/'+encodeURIComponent(saved.id)+'">Open existing POSTS editor →</a>';
        }catch(error){message.textContent=error.message+' Your draft is retained; no automatic retry.';}
        finally{saving=false;q('[data-post-save]').disabled=false;}
      });
    });
  }
  function installEditor(){
    const posts=root.ACCPosts;if(!posts||posts.marketingApprovalInstalled)return;
    posts.marketingApprovalInstalled=true;const original=posts.mountEditor;
    // These batches record a per-draft local handoff, not a reusable source
    // authorization. Keep the existing provenance area truthful about that.
    if(root.ACCShortPosts){
      const provenance=root.ACCShortPosts.mountProvenance;
      root.ACCShortPosts.mountProvenance=options=>{
        const source=options.draft.source_snapshot;
        if(!source?.consent)return provenance(options);
        const target=options.host.querySelector('[data-writing-generation-info]');
        if(target)target.textContent='Saved model reply '+source.assistant_turn_id+'. Exact request SHA-256: '+source.request_sha256+'. '+source.consent+' Selected source provenance: '+JSON.stringify((source.source_context?.entries||[]).map(e=>({url:e.original_url,revision:e.revision,lines:[e.line_start,e.line_end],sha256:e.section_sha256})));
        return Promise.resolve();
      };
    }
    posts.mountEditor=function(options){
      const result=original(options),{host,draft,request}=options;
      if(draft.source_type!=='brain_dump_conversation'||!['x','long_post'].includes(draft.format))return result;
      const panel=root.document.createElement('details');panel.innerHTML='<summary>Review saved draft status</summary><p data-approval-status>Saved draft · not published.</p><label><input type="checkbox" data-approval-consent> I approve this exact saved revision as a draft. This does not publish it.</label><button type="button" class="secondary-button" data-approval-save>Approve saved draft</button>';
      host.append(panel);const message=panel.querySelector('[data-approval-status]'),button=panel.querySelector('[data-approval-save]');
      let command=null;
      const refresh=async()=>{const state=await request('/api/founder-posts/state?draft_id='+encodeURIComponent(draft.id));message.textContent=state.status.replaceAll('_',' ')+' · revision '+state.revision+' · not published.';};
      refresh().catch(e=>{message.textContent=e.message;});
      button.addEventListener('click',async()=>{
        if(!panel.querySelector('[data-approval-consent]').checked){message.textContent='Review and confirm first.';return;}
        button.disabled=true;
        try{
          const saved=await request('/api/writing/'+encodeURIComponent(draft.id));
          if(host.querySelector('[data-writing-body]').value.replace(/\r\n?/g,'\n')!==saved.text.replace(/\r\n?/g,'\n'))throw new Error('Save your edits in POSTS before approving this revision.');
          const value={draft_id:saved.id,revision:saved.revision,text_sha256:await hash(saved.text),confirmed:true};
          if(!command||command.revision!==value.revision||command.text_sha256!==value.text_sha256)command={...value,request_id:root.crypto.randomUUID()};
          await request('/api/founder-posts/approve',{method:'POST',body:JSON.stringify(command)});await refresh();
        }catch(error){message.textContent=error.message;}finally{button.disabled=false;}
      });
      host.querySelector('[data-writing-body]').addEventListener('input',()=>{panel.querySelector('[data-approval-consent]').checked=false;message.textContent='Unsaved edits; previous approval applies only to its saved revision.';});
      return result;
    };
  }
  root.ACCMarketingPosts={attach,installEditor};
  if(root.document?.readyState==='loading')root.document.addEventListener('DOMContentLoaded',installEditor);else installEditor();
  if(typeof module!=='undefined'&&module.exports)module.exports=root.ACCMarketingPosts;
})(typeof window==='undefined'?globalThis:window);
