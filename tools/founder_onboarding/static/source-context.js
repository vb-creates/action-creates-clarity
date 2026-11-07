"use strict";
(function(root){
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
  async function selectedFile(file){
    if(!file||!/^.{1,120}\.(md|txt)$/i.test(file.name)||file.size>65536)throw new Error('Choose one Markdown or text file up to 64 KiB.');
    return {filename:file.name,text:new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer())};
  }
  function mount({host,request,conversationId=null}){
    let staged=null,replacing=null,approval=null,withdrawals=new Map(),busy=false;
    host.innerHTML=`<p>Share only a non-sensitive project or writing file you have permission to supply. Avoid full copyrighted books or transcripts. ACC keeps only the excerpts you approve. ${root.ACCNotionIntelligenceEnabled?'Live Notion has separate permission controls below. Local file review never fetches a link or sends to a model.':'Nothing is fetched from Notion or X, or sent to a model here.'}</p>
      <label>Markdown or text file <input type="file" accept=".md,.txt,text/plain,text/markdown" data-file></label>
      <label>Source type <select data-kind><option value="project_file">Project or writing file</option><option value="notion_export">Manually exported Notion page</option><option value="public_post_text">Manually supplied public X post text</option></select></label>
      <label>Original Notion or public X post URL (optional for project files)<input type="url" data-url maxlength="600"></label>
      <button type="button" class="secondary-button" data-review>Review selected file locally</button>
      <p data-status role="status"></p><section data-review-panel></section><section data-saved></section>
      <button type="button" class="text-button" data-refresh>Refresh sources and usage</button><section data-usage></section>`;
    const q=s=>host.querySelector(s),notice=text=>{q('[data-status]').textContent=text;};
    async function run(work){if(busy)return;busy=true;notice('');try{await work();}catch(error){notice(error.message+' No automatic retry was made.');}finally{busy=false;}}
    const post=(path,data)=>request(path,{method:'POST',body:JSON.stringify(data)});
    function renderList(value){
      q('[data-saved]').innerHTML='<h3>Your reviewed sources</h3><p>'+esc(value.notice)+'</p>'+value.sources.map(s=>`<article><h4>${esc(s.filename)} · revision ${s.revision}</h4><p>${esc(s.status)} · reviewed ${esc(s.confirmed_at)} · expires ${esc(s.expires_at)}</p><p>File SHA-256: <code>${esc(s.file_sha256)}</code></p><details><summary>Exact retained excerpts and evidence labels</summary>${s.sections.map(x=>`<p>${esc(x.role)} · owner-confirmed classification, not independently verified · lines ${x.line_start}–${x.line_end}</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(x.text)}</pre>`).join('')}</details><button type="button" class="text-button" data-correct="${esc(s.source_id)}">Correct / replace</button> <button type="button" class="text-button" data-withdraw="${esc(s.source_id)}" data-state="revoked">Revoke</button> <button type="button" class="text-button" data-withdraw="${esc(s.source_id)}" data-state="missing">Mark unavailable</button></article>`).join('');
      host.querySelectorAll('[data-correct]').forEach(b=>b.onclick=()=>{replacing=value.sources.find(s=>s.source_id===b.dataset.correct);staged=null;approval=null;q('[data-review-panel]').innerHTML='';q('[data-file]').value='';q('[data-kind]').value=replacing.kind;q('[data-url]').value=replacing.original_url;notice('Choose the corrected file, review its excerpts and confirm a new revision. The original history is retained.');q('[data-file]').focus();});
      host.querySelectorAll('[data-withdraw]').forEach(b=>b.onclick=()=>run(async()=>{
        const s=value.sources.find(s=>s.source_id===b.dataset.withdraw);
        if(!root.confirm('Exclude this source from future TODAY requests? Previously saved conversations remain.'))return;
        const data={source_id:s.source_id,expected_revision:s.revision,status:b.dataset.state,confirmed:true},key=JSON.stringify(data);
        if(!withdrawals.has(key))withdrawals.set(key,root.crypto.randomUUID());
        renderList(await post('/api/founder-sources/withdraw',{...data,request_id:withdrawals.get(key)}));
        notice('Source excluded. Previously transmitted information cannot be unsent.');
      }));
    }
    async function refresh(){
      renderList(await request('/api/founder-sources'));
      if(conversationId){
        const used=await request('/api/founder-sources/usage?conversation_id='+encodeURIComponent(conversationId));
        q('[data-usage]').innerHTML='<h3>Source material selected for saved replies</h3>'+(used.records.map(r=>`<details><summary>${esc(r.model||'Local response')} · ${esc(r.turn_id)}</summary><p>${esc(r.notice)}</p><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(JSON.stringify({permitted_excerpts:r.source_context,approved_intelligence:r.intelligence_context||null},null,2))}</pre><p>Model-declared references: ${esc(r.declared_used_sources.join(', ')||'None')}</p><p>Model-declared application references: ${esc((r.declared_used_approaches||[]).join(', ')||'None')}</p></details>`).join('')||'<p>No saved reply has selected imported source context yet.</p>');
      }
    }
    q('[data-review]').onclick=()=>run(async()=>{
      const file=await selectedFile(q('[data-file]').files[0]);
      staged=await post('/api/founder-sources/review',{...file,kind:q('[data-kind]').value,original_url:q('[data-url]').value.trim(),source_id:replacing?.source_id||null,expected_revision:replacing?.revision||0});
      approval=null;
      q('[data-review-panel]').innerHTML=`<h3>Review before retaining</h3><p>${esc(staged.notice)}</p><p>${esc(staged.filename)} · ${staged.bytes} bytes · SHA-256 <code>${esc(staged.file_sha256)}</code></p>`+staged.sections.map(s=>`<section><label><input type="checkbox" data-section="${esc(s.id)}"> Include ${esc(s.heading)} · lines ${s.line_start}–${s.line_end}</label><label>Evidence classification <select data-role="${esc(s.id)}"><option value="unverified_claim">Unverified claim / source statement</option><option value="approved_decision">I confirm this excerpt is an approved product decision</option><option value="plan">Plan / intention</option><option value="historical_report">Historical implementation report</option><option value="own_writing">My authentic writing example</option></select></label><pre style="white-space:pre-wrap;overflow-wrap:anywhere">${esc(s.text)}</pre></section>`).join('')+`<label>Permission lasts <select data-days><option value="1">1 day</option><option value="3">3 days</option><option value="7">7 days</option></select></label><label><input type="checkbox" data-consent> I reviewed these exact excerpts and classifications and permit local TODAY retrieval. Sending them to a model requires separate exact-request consent.</label><button type="button" class="secondary-button" data-approve>Confirm selected excerpts</button>`;
      q('[data-approve]').onclick=()=>run(async()=>{
        if(!q('[data-consent]').checked)throw new Error('Confirm the exact local source permission first.');
        const sections=[...host.querySelectorAll('[data-section]:checked')].map(c=>({id:c.dataset.section,role:[...host.querySelectorAll('[data-role]')].find(s=>s.dataset.role===c.dataset.section).value}));
        const data={review_token:staged.review_token,sections,valid_days:Number(q('[data-days]').value),confirmed:true},signature=JSON.stringify(data);
        if(approval?.signature!==signature)approval={signature,id:root.crypto.randomUUID()};
        renderList(await post('/api/founder-sources/approve',{...data,request_id:approval.id}));
        q('[data-review-panel]').innerHTML='';q('[data-file]').value='';staged=null;replacing=null;approval=null;
        notice('Reviewed excerpts saved for this owner. Nothing was sent to a model or X.');
      });
    });
    q('[data-refresh]').onclick=()=>run(refresh);run(refresh);
    if(root.ACCNotionIntelligenceEnabled){
      const panel=root.document.createElement('details');panel.innerHTML='<summary>Live Notion intelligence — exact three pages</summary><div data-notion-manager></div>';host.append(panel);
      panel.addEventListener('toggle',async()=>{
        if(!panel.open||panel.dataset.mounted)return;
        try{
          if(!root.ACCNotionIntelligence)await new Promise((resolve,reject)=>{const script=root.document.createElement('script');script.src='/founder-notion.js';script.onload=resolve;script.onerror=()=>reject(new Error('Notion connection controls are unavailable.'));root.document.head.append(script);});
          panel.dataset.mounted='1';root.ACCNotionIntelligence.mount({host:panel.querySelector('[data-notion-manager]'),request});
        }catch(error){notice(error.message);}
      });
    }
  }
  const api={mount,selectedFile,esc};root.ACCSourceContext=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window==='undefined'?globalThis:window);
