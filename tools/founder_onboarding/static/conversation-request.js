"use strict";
(function(root){
  const hash=async text=>[...new Uint8Array(await root.crypto.subtle.digest('SHA-256',new TextEncoder().encode(text)))].map(x=>x.toString(16).padStart(2,'0')).join('');
  function decorate(request,getView,lastSavedQuestion){
    return async(path,options={})=>{
      if(options.method!=='POST'||!/\/ai\/prepare$/.test(path))return request(path,options);
      const data=JSON.parse(options.body),view=getView(),j=view.journey;
      const question=data.retry?lastSavedQuestion():data.text;
      if(typeof question!=='string'||!question.trim())throw new Error('Use the exact saved question before preparing a research reply.');
      const reviewed=root.ACCReviewedEvaluation;
      // Daily mode accepts genuine questions. The server selects permitted
      // excerpts; research-pending method cards are not promoted into policy.
      if(root.ACCDailyMarketing)return request(path,options);
      if(reviewed){
        if(data.retry||question!==reviewed.question||view.owner!==reviewed.owner||root.ACCStorageOwners.current()!==reviewed.owner||path!==('/api/brain-dump/threads/'+encodeURIComponent(reviewed.conversation_id)+'/ai/prepare'))throw new Error('Use the exact reviewed question in its original conversation. Your draft is kept; no request was prepared.');
        data.research_selection=reviewed.research_selection;
        return request(path,{...options,body:JSON.stringify(data)});
      }
      const decision=root.ACCMethodSelector.select({owner:view.owner,selected_owner:root.ACCStorageOwners.current(),authorized:true,
        question,goal:j.goals.join(' '),interests:j.interests,current_task:view.priorities[0]?.text||'',
        unfinished:j.activities.some(t=>t.state==='unconfirmed'&&t.planned_for<j.date),
        evidence:{user_words:true,public_reference:/https:\/\/(?:x|twitter)\.com\//i.test(question),relationship_history:false,customer_problem:false}});
      data.research_selection={catalog_sha256:decision.trace.catalog_sha256,method_ids:decision.trace.candidates.map(c=>c.method_id),question_sha256:await hash(question)};
      return request(path,{...options,body:JSON.stringify(data)});
    };
  }
  const api={decorate};root.ACCResearchConversation=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window==='undefined'?globalThis:window);
