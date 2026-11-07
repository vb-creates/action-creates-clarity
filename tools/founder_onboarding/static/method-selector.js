"use strict";
(function(root){
  const catalog=root.ACCResearchCatalog||(typeof require==='function'?require('../knowledge/catalog-2026-11-05.json'):null);
  const freeze=value=>{if(value&&typeof value==='object'&&!Object.isFrozen(value)){Object.values(value).forEach(freeze);Object.freeze(value);}return value;};
  freeze(catalog);
  const sources=new Map((catalog?.sources||[]).map(s=>[s.id,s]));
  const words=text=>String(text||'').toLowerCase().replace(/\b(writing|writer|written|writes)\b/g,'write').replace(/\b(posts|posting)\b/g,'post').replace(/\b(networking|network|relationships|relationship|people|reciprocal)\b/g,'relationship').replace(/\b(customers|buyers|buyer)\b/g,'customer').replace(/\b(learning|learned|education)\b/g,'learn').replace(/\b(unfinished|unconfirmed|pending|carryover)\b/g,'unfinished').match(/[a-z]{3,}/g)||[];
  const stop=new Set('the and for with that this from your have into one only user when what their actual existing real source method should useful current would which does not are can through more person someone something before against want wants need needs first'.split(' '));
  const tokens=text=>new Set(words(text).filter(w=>!stop.has(w)));
  function kind(text){
    if(/network|relationship|public reply|connect with|meet people/i.test(text))return 'relationships';
    if(/customer|buyer|offer|product|service|discovery/i.test(text))return 'customer discovery';
    if(/writ|post|draft|essay|newsletter/i.test(text))return 'writing';
    if(/learn|study|research a subject/i.test(text))return 'learning';
    if(/direction|beginner|lost|interests|don't know|do not know|niche|what to work/i.test(text))return 'direction';
    return 'strategy';
  }
  function actionFor(method){
    let text=method.acc_adaptation||'';
    if(text.includes("At ACC's approved current stage,"))text=text.split("At ACC's approved current stage,")[1].split(';')[0];
    text=text.replace(/\[[DSAFU][^\]]*\]/g,'').replace(/\b(?:DK-\d{3}|M\d{2,3})(?:[\s/,–-]*(?:DK-\d{3}|M\d{2,3}))*/g,'').replace(/\s+/g,' ').trim();
    // Missing safe ACC adaptation is a research gap, never permission to invent
    // a teaching or expose an author's rhetoric as product advice.
    if(text.length<35||text.length>1600||/Dan Koe|\bDan['’s ]|Naval|Musashi|Dickie|Schwartz|https?:|\$|\bguarantee[ds]?\b/i.test(text))return null;
    if(/automat|scrap|cold.outreach|mass.DM|paid promotion|generate.{0,20}AI|train.{0,20}model/i.test(text))return null;
    return text.split(/(?<=[.!?])\s+/).slice(0,2).join(' ').slice(0,650);
  }
  function search(query){
    const q=tokens(query);
    return catalog.methods.map(m=>({method:m,score:[...tokens(m.title+' '+m.applicability+' '+m.principle)].filter(t=>q.has(t)).length})).filter(v=>v.score).sort((a,b)=>b.score-a.score||a.method.id.localeCompare(b.method.id));
  }
  function select(context,{mode='preview_proposal'}={}){
    if(!['preview_proposal','production'].includes(mode))throw new Error('Unknown selection mode.');
    if(!context||context.authorized!==true||!context.owner||context.owner!==context.selected_owner)throw new Error('Authorized same-owner context is required.');
    if(!catalog||catalog.sources.length!==81||catalog.methods.length!==102||new Set(catalog.sources.map(s=>s.id)).size!==81||new Set(catalog.methods.map(m=>m.id)).size!==102)throw new Error('The complete research snapshot is unavailable.');
    const question=String(context.question||''),task=String(context.current_task||''),goal=String(context.goal||'');
    const intent=question.trim()||task.trim()||goal.trim();const taskKind=kind(intent),q=tokens(intent),g=tokens(goal);
    const candidates=[],rejected=[];
    for(const m of catalog.methods){
      let reason=null;const action=actionFor(m),refs=m.source_ids.map(id=>sources.get(id));
      if(refs.some(s=>!s))reason='missing_source';
      else if(mode==='production'&&(!m.production_eligible||m.review_status!=='approved'))reason='founder_approval_missing';
      else if(m.review_status==='deprecated'||m.review_status==='revoked')reason='withdrawn_method';
      else if(!refs.some(s=>s.evidence.usable_for_preview))reason='insufficient_source_evidence';
      else if(!m.source_supported_preview)reason='insufficient_source_evidence';
      else if(!action)reason='safe_acc_adaptation_missing';
      const basis=m.title+' '+m.applicability+' '+m.principle;
      const methodKind=kind(m.title+' '+m.applicability);
      if(!reason&&taskKind==='relationships'&&!context.evidence?.public_reference&&!context.evidence?.relationship_history)reason='real_public_context_required';
      if(!reason&&taskKind==='writing'&&!context.evidence?.user_words)reason='actual_user_source_required';
      if(!reason&&methodKind==='relationships'&&!context.evidence?.public_reference&&!context.evidence?.relationship_history)reason='real_public_context_required';
      if(!reason&&/follow.through|follow.up|reciproci/i.test(m.title)&&!context.evidence?.relationship_history&&methodKind==='relationships')reason='relationship_evidence_required';
      if(!reason&&/micro offer|five.part product offer|risk reversal/i.test(m.title)&&!context.evidence?.customer_problem)reason='customer_problem_required';
      if(!reason&&/marketable skill|concrete service skill/i.test(m.applicability)&&!context.evidence?.skill)reason='skill_evidence_required';
      if(!reason&&/Domain of Mastery/i.test(m.title)&&(context.interests||[]).length<2)reason='confirmed_interests_required';
      if(!reason&&/newsletter/i.test(m.title)&&!/newsletter|long.form|essay|article/i.test(question+' '+task))reason='long_form_context_required';
      const terms=tokens(basis+' '+m.acc_adaptation),matched=[...q].filter(t=>terms.has(t));
      const overlap=text=>[...q].filter(t=>tokens(text).has(t)).length;
      let score=overlap(m.title)*5+overlap(m.applicability)*3+overlap(m.principle)+overlap(m.acc_adaptation)*2+[...g].filter(t=>terms.has(t)).length;
      if(methodKind===taskKind)score+=6;
      if(taskKind==='writing'&&context.evidence?.user_words&&/draft|develop one post|source-aware topic map/i.test(action||''))score+=8;
      if(context.unfinished&&/feedback|focused work|follow.through|checkpoint|follow.up/i.test(basis))score+=5;
      if(!matched.length||score<8)reason=reason||'no_specific_match';
      if(reason){rejected.push({method_id:m.id,reason});continue;}
      candidates.push({method:m,action,score,matched,methodKind});
    }
    candidates.sort((a,b)=>b.score-a.score||a.method.id.localeCompare(b.method.id));
    const selected=candidates[0];
    const trace={owner:context.owner,catalog_version:catalog.version,catalog_sha256:catalog.catalog_sha256,selector_version:'offline-lexical-v1',mode,task_kind:taskKind,
      candidates:candidates.slice(0,3).map(c=>({method_id:c.method.id,source_ids:c.method.source_ids,card_sha256:c.method.card_sha256,score:c.score,matched_terms:c.matched,review_status:c.method.review_status,reason:'Specific current-task match, source evidence and capability prerequisites checked.'})),
      excluded:rejected,authority:mode==='production'?'approved_only':'research_proposal_not_production_policy',capabilities:{model_called:false,external_source_read:false,private_context_written:false}};
    if(!selected)return {trace,public:{status:'insufficient',action:'I don’t have a sufficiently supported approach for this request yet. Bring one concrete question or source example, and we can review it together.',why:'Missing evidence, prerequisites or method approval cannot be filled with invented teachings.'}};
    const continuity=context.unfinished?'First review your existing unconfirmed commitment; this does not replace it. ':'';
    const voice=taskKind==='writing'?' Keep your own words, perspective and facts; this is not an imitation of another writer.':'';
    return {trace,public:{status:'proposal',action:continuity+selected.action+voice,
      why:`This is a possible approach to the ${taskKind} work in your saved context. It was matched to your current request rather than a fixed daily curriculum.`,
      review_notice:'Research-based option for your review. This method is not yet founder-approved policy; no action or result is assumed.'}};
  }
  const api=freeze({catalog,search,select,actionFor});root.ACCMethodSelector=api;
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window==='undefined'?globalThis:window);
