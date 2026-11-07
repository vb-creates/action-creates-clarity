"use strict";
(function(root){
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  function mount({host,request}){
    let state=null,busy=false,connectCommand=null;
    host.innerHTML=`<p>Connect ACC separately from the desktop Notion connector. Only these three pages may be read; linked pages and descendants are excluded.</p>
      <div data-pages></div><p data-coverage role="status"></p><details><summary>Synced source revisions and coverage</summary><div data-source-status></div></details>
      <label>Expected Notion workspace ID <input data-workspace type="text" maxlength="36" autocomplete="off"></label>
      <label>Live source permission <select data-days><option value="1">1 day</option><option value="3">3 days</option><option value="7">7 days</option></select></label>
      <p>Notion may offer broader account capabilities in its authorization screen. ACC itself permits identity/access checks and reads of these exact pages only. No search or write tools are invoked. Decline if the offered access is unacceptable.</p>
      <label><input data-consent type="checkbox"> I authorize ACC to connect to this workspace for these exact three pages, refresh their research metadata when I choose Sync, and retain a private revisioned cache. This is separate from my manual excerpt permissions. Writing examples and edit histories need separate permission.</label>
      <button type="button" data-connect>Connect Notion</button>
      <button type="button" class="secondary-button" data-sync>Sync these three pages now</button>
      <button type="button" class="secondary-button" data-review>Review existing application bindings</button>
      <button type="button" class="text-button" data-disconnect>Disconnect live Notion</button>
      <button type="button" class="text-button" data-status>Refresh local status</button>
      <p data-notice role="status"></p><div data-review-panel></div>`;
    const q=selector=>host.querySelector(selector),notice=text=>{q('[data-notice]').textContent=text;};
    const post=(operation,data)=>request('/api/founder-intelligence/notion/'+operation,
      {method:'POST',body:JSON.stringify({...data,csrf:state?.csrf})});
    function render(value){
      state={...value,csrf:value.csrf||state?.csrf};
      q('[data-pages]').innerHTML='<ul>'+state.pages.map(p=>`<li><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.title)}</a> <code>${esc(p.id)}</code></li>`).join('')+'</ul>';
      q('[data-coverage]').textContent=state.connection_state+' · '+state.sync.state+'. '+state.sync.notice+' '+state.notice+
        ' Permission expires: '+(state.permission_expires_at||'not granted')+'. Research records discovered: '+state.new_research_records+'.'+
        (state.failure_code?' Last connection issue: '+state.failure_code+'.':'');
      q('[data-source-status]').innerHTML=(state.sources||[]).map(source=>'<pre style="white-space:pre-wrap;overflow-wrap:anywhere">'+
        esc(JSON.stringify(source,null,2))+'</pre>').join('')||'<p>No live source revision has been synchronized.</p>';
      if(!q('[data-workspace]').value&&state.workspace_id)q('[data-workspace]').value=state.workspace_id;
    }
    async function refresh(){render(await request('/api/founder-intelligence/notion'));}
    async function run(action){if(busy)return;busy=true;notice('');try{await action();}catch(error){notice(error.message+' No automatic retry was made.');}finally{busy=false;}}
    q('[data-connect]').onclick=()=>run(async()=>{
      if(!state||!q('[data-consent]').checked)throw new Error('Review and confirm the exact live-source permission first.');
      const data={workspace_id:q('[data-workspace]').value.trim(),valid_days:Number(q('[data-days]').value),
        confirmed:true,cache_revision:state.cache_revision,purpose:'founder_shared_intelligence_only'};
      const signature=JSON.stringify(data);
      if(connectCommand?.signature!==signature)connectCommand={signature,id:root.crypto.randomUUID()};
      const value=await post('connect',{...data,request_id:connectCommand.id});
      const target=new URL(value.auth_url);
      if(target.origin!=='https://mcp.notion.com'||target.pathname!=='/authorize')throw new Error('Unexpected authorization destination.');
      root.location.assign(target.href); // Only this explicit Connect action leaves ACC.
    });
    q('[data-sync]').onclick=()=>run(async()=>{render(await post('refresh',{confirmed:true}));q('[data-review-panel]').innerHTML='';notice('Refresh finished. New research stays pending. Changed application bindings require review before use.');});
    q('[data-disconnect]').onclick=()=>run(async()=>{
      if(!root.confirm('Exclude live Notion sources from future requests? Saved history remains. This disconnects ACC locally; it does not revoke the provider account grant.'))return;
      render(await post('disconnect',{confirmed:true}));q('[data-review-panel]').innerHTML='';notice('Live source permission withdrawn. No old approval release will be substituted.');
    });
    q('[data-review]').onclick=()=>run(async()=>{
      const review=await request('/api/founder-intelligence/notion/review');
      q('[data-review-panel]').innerHTML='<p>'+esc(review.notice)+'</p>'+review.entries.map(e=>`<article><p>${esc(e.kind)}</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(e.text)}</pre>${e.authorities.map(a=>`<p><a href="${esc(a.url)}" target="_blank" rel="noopener noreferrer">Compare current Notion source</a> · ${esc(a.source_revision)} · SHA-256 <code>${esc(a.source_sha256)}</code></p>`).join('')}</article>`).join('')+
        '<label><input type="checkbox" data-binding-consent> I checked these unchanged application texts against the displayed source revisions. Bind only these existing approved applications for my use; do not approve research cards or renew manual excerpt permissions.</label><button type="button" data-binding-approve>Confirm these exact application bindings</button>';
      q('[data-binding-approve]').onclick=()=>run(async()=>{
        if(!q('[data-binding-consent]').checked)throw new Error('Review the exact application texts and source revisions first.');
        render(await post('approve',{review_sha256:review.review_sha256,cache_revision:review.cache_revision,confirmed:true}));
        q('[data-review-panel]').innerHTML='';notice('Existing bounded application bindings reviewed. Research cards remain pending. No model request was made.');
      });
    });
    q('[data-status]').onclick=()=>run(refresh);
    run(refresh); // Local metadata only; never OAuth, vault access, sync or Send.
  }
  const api={mount,esc};root.ACCNotionIntelligence=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window==='undefined'?globalThis:window);
