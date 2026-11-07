const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const script=fs.readFileSync(require.resolve('../tools/founder_onboarding/static/marketing-posts.js'),'utf8');
function element(){
  const nodes=new Map(),events={};let html='';
  return {value:'',checked:false,disabled:false,textContent:'',children:[],
    set innerHTML(text){html=text;const selected=/value="([^"]+)" selected/.exec(text);if(selected)this.querySelector('[data-post-source]').value=selected[1];},get innerHTML(){return html;},
    querySelector(selector){if(!nodes.has(selector))nodes.set(selector,element());return nodes.get(selector);},
    append(child){this.children.push(child);},addEventListener(name,fn){events[name]=fn;},fire(name){return events[name]?.();}};
}
function fixture(){
  let owner='synthetic-owner';const saved=new Map(),calls=[];
  const root={document:{readyState:'loading',addEventListener(){},createElement:element},
    crypto:require('node:crypto').webcrypto,ACCStorageOwners:{current:()=>owner},
    localStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)},
    ACCPosts:{mountEditor:({host,draft})=>{host.querySelector('[data-writing-body]').value=draft.text;}},
    ACCShortPosts:{mountProvenance(){throw new Error('Unrelated provenance should not be requested');}}};
  vm.runInNewContext(script,{window:root,TextEncoder});
  const view={id:'thread',turns:[{id:'user',sequence:1,speaker:'user',input_method:'text',text:'I fixed a confusing button.'},
    {id:'assistant',sequence:2,speaker:'assistant',model:'gpt-6.1-sol',text:'Ask what people need before adding features.',response_diagnostic:{send_report:{outcome:'response_saved'}}}]};
  const draft={id:'saved',revision:1,text:view.turns[1].text,format:'x',source_type:'brain_dump_conversation',
    source_snapshot:{consent:'Local selected-message confirmation',assistant_turn_id:'assistant',request_sha256:'a'.repeat(64),source_context:{entries:[]}}};
  async function request(path,options){calls.push({path,options});if(path==='/api/founder-posts/save')return draft;
    if(path.startsWith('/api/founder-posts/state'))return {status:'saved_draft',revision:1};
    if(path==='/api/writing/saved')return draft;if(path==='/api/founder-posts/approve')return {status:'approved_draft',revision:1};
    throw new Error('Unexpected route '+path);}
  return {root,view,draft,calls,request,setOwner:value=>{owner=value;}};
}
test('TODAY handoff needs explicit consent, preserves exact source and stable save identity, no AI call',async()=>{
  const f=fixture(),host=element();f.root.ACCMarketingPosts.attach({host,view:f.view,request:f.request,isBusy:()=>false});
  const panel=host.querySelector('[data-conversation-turn="1"]').children[0];
  assert.equal(f.calls.length,0);assert.equal(panel.querySelector('[data-post-quote]').textContent,f.view.turns[0].text);
  await panel.querySelector('[data-post-save]').fire('click');assert.equal(f.calls.length,0);
  panel.querySelector('[data-post-consent]').checked=true;
  await panel.querySelector('[data-post-save]').fire('click');await panel.querySelector('[data-post-save]').fire('click');
  assert.equal(f.calls.length,2);assert.ok(f.calls.every(c=>c.path==='/api/founder-posts/save'));
  const first=JSON.parse(f.calls[0].options.body),second=JSON.parse(f.calls[1].options.body);
  assert.deepEqual(first,second);assert.equal(first.user_turn_id,'user');assert.equal(first.confirmed,true);
  assert.match(panel.querySelector('[data-post-status]').innerHTML,/#posts\/draft\/saved/);
  panel.querySelector('[data-post-text]').value='An edited authentic draft.';panel.querySelector('[data-post-text]').fire('input');
  assert.equal(panel.querySelector('[data-post-consent]').checked,false);
  const returned=element();f.root.ACCMarketingPosts.attach({host:returned,view:f.view,request:f.request,isBusy:()=>false});
  assert.equal(returned.querySelector('[data-conversation-turn="1"]').children[0].querySelector('[data-post-text]').value,'An edited authentic draft.');
});
test('owner change, busy conversation and synthetic replies cannot hand off',async()=>{
  const f=fixture(),host=element();f.root.ACCMarketingPosts.attach({host,view:f.view,request:f.request,isBusy:()=>false});
  const panel=host.querySelector('[data-conversation-turn="1"]').children[0];panel.querySelector('[data-post-consent]').checked=true;
  f.setOwner('other');await panel.querySelector('[data-post-save]').fire('click');assert.equal(f.calls.length,0);
  const synthetic=element();f.view.turns[1].model='synthetic-fixture-not-ai';
  f.root.ACCMarketingPosts.attach({host:synthetic,view:f.view,request:f.request,isBusy:()=>false});
  assert.equal(synthetic.querySelector('[data-conversation-turn="1"]').children.length,0);
});
test('existing POSTS editor retains editing; approval requires saved exact words and separate confirmation',async()=>{
  const f=fixture();f.root.ACCMarketingPosts.installEditor();const host=element();
  f.root.ACCPosts.mountEditor({host,draft:f.draft,request:f.request});
  const panel=host.children[0];await panel.querySelector('[data-approval-save]').fire('click');
  assert.equal(f.calls.filter(c=>c.path==='/api/founder-posts/approve').length,0);
  panel.querySelector('[data-approval-consent]').checked=true;
  host.querySelector('[data-writing-body]').value='Unsaved edit';
  await panel.querySelector('[data-approval-save]').fire('click');
  assert.equal(f.calls.filter(c=>c.path==='/api/founder-posts/approve').length,0);
  assert.match(panel.querySelector('[data-approval-status]').textContent,/Save your edits/);
  host.querySelector('[data-writing-body]').value=f.draft.text;
  await panel.querySelector('[data-approval-save]').fire('click');
  const sent=JSON.parse(f.calls.find(c=>c.path==='/api/founder-posts/approve').options.body);
  assert.equal(sent.revision,1);assert.equal(sent.confirmed,true);assert.equal(sent.text_sha256.length,64);
  f.root.ACCShortPosts.mountProvenance({host,draft:f.draft,request:f.request});
  assert.match(host.querySelector('[data-writing-generation-info]').textContent,/Local selected-message confirmation/);
});
test('daily conversation decorator accepts arbitrary question without activating pending research',async()=>{
  const root={ACCDailyMarketing:true,ACCStorageOwners:{current:()=>'synthetic-owner'}};
  vm.runInNewContext(fs.readFileSync(require.resolve('../tools/founder_onboarding/static/conversation-request.js'),'utf8'),{window:root});
  const options={method:'POST',body:JSON.stringify({text:'My own marketing question',client_request_id:'genuine',input_method:'text'})};
  let captured;
  const request=root.ACCResearchConversation.decorate(async(path,value)=>{captured=value;},()=>({owner:'synthetic-owner',journey:{}}),()=>null);
  await request('/api/brain-dump/threads/thread/ai/prepare',options);
  assert.equal(captured,options);assert.equal(JSON.parse(captured.body).research_selection,undefined);
});
