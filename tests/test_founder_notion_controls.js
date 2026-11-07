"use strict";
const {test}=require('node:test');
const assert=require('node:assert/strict');
const controls=require('../tools/founder_onboarding/static/notion-intelligence.js');

function fixture({authorizationURL='https://mcp.notion.com/authorize?state=synthetic'}={}){
  const elements=new Map(),calls=[],locations=[];
  const host={innerHTML:'',querySelector(selector){if(!elements.has(selector))elements.set(selector,{innerHTML:'',textContent:'',value:'',checked:false});return elements.get(selector);}};
  const status={owner:'founder-test',cache_revision:0,csrf:'synthetic-csrf',purpose:'founder_shared_intelligence_only',
    pages:[{id:'synthetic-page',title:'<script>quoted data</script>',url:'https://app.notion.com/p/synthetic-page'}],
    sync:{state:'disconnected',notice:'No live connection.'},connection_state:'disconnected',notice:'exact-page scope',new_research_records:0,
    sources:[{page_id:'synthetic-page',source_revision:'<revision>',sha256:'synthetic-source-hash',status:'partial',failure_code:'read_bound'}]};
  const request=async(path,options={})=>{
    calls.push({path,options,data:options.body?JSON.parse(options.body):null});
    if(path.endsWith('/connect'))return {auth_url:authorizationURL};
    if(path.endsWith('/review'))return {review_sha256:'synthetic-reviewed-hash',cache_revision:2,notice:'Review unchanged texts.',entries:[{text:'Use <real> material.',kind:'method_application',authorities:[{url:'https://app.notion.com/p/synthetic-page',source_revision:'synthetic revision',source_sha256:'hash'}]}]};
    return status;
  };
  const previousLocation=globalThis.location,previousConfirm=globalThis.confirm;
  globalThis.location={assign:value=>locations.push(value)};
  globalThis.confirm=()=>true;
  controls.mount({host,request});
  return {elements,calls,locations,q:s=>host.querySelector(s),async flush(){await new Promise(resolve=>setImmediate(resolve));},
    cleanup(){globalThis.location=previousLocation;globalThis.confirm=previousConfirm;}};
}

test('opening controls/status never authorizes, reads pages, reads credentials or sends a model request',async()=>{
  const f=fixture();try{
    await f.flush();assert.equal(f.calls.length,1);assert.equal(f.calls[0].path,'/api/founder-intelligence/notion');
    assert.equal(f.locations.length,0);assert(f.q('[data-pages]').innerHTML.includes('&lt;script&gt;'));
    assert(f.q('[data-source-status]').innerHTML.includes('synthetic-source-hash'));
    assert(f.q('[data-source-status]').innerHTML.includes('read_bound'));
    assert(f.q('[data-source-status]').innerHTML.includes('&lt;revision&gt;'));
    await f.q('[data-status]').onclick();assert.equal(f.calls.length,2);assert(f.calls.every(c=>!c.options.method));
  }finally{f.cleanup();}
});

test('Connect requires explicit scope consent and forwards only bounded purpose/workspace data',async()=>{
  const f=fixture();try{
    await f.flush();await f.q('[data-connect]').onclick();assert.equal(f.calls.length,1);
    f.q('[data-consent]').checked=true;f.q('[data-workspace]').value='11111111-1111-4111-8111-111111111111';f.q('[data-days]').value='1';
    await f.q('[data-connect]').onclick();const call=f.calls.at(-1);
    assert.equal(call.path,'/api/founder-intelligence/notion/connect');assert.equal(call.data.csrf,'synthetic-csrf');
    assert.equal(call.data.purpose,'founder_shared_intelligence_only');assert.equal(call.data.confirmed,true);
    assert.equal(call.data.pages,undefined);assert.equal(f.locations.length,1);
  }finally{f.cleanup();}
});

test('Sync and disconnect are separate explicit actions, never automatic on status refresh',async()=>{
  const f=fixture();try{
    await f.flush();await f.q('[data-sync]').onclick();assert.equal(f.calls.at(-1).path,'/api/founder-intelligence/notion/refresh');
    assert.deepEqual(f.calls.at(-1).data,{confirmed:true,csrf:'synthetic-csrf'});
    await f.q('[data-disconnect]').onclick();assert.equal(f.calls.at(-1).path,'/api/founder-intelligence/notion/disconnect');
    assert.equal(f.locations.length,0);assert(!f.calls.some(c=>/send|prepare/.test(c.path)));
  }finally{f.cleanup();}
});

test('application review escapes text and requires confirmation of exact hash/revision',async()=>{
  const f=fixture();try{
    await f.flush();await f.q('[data-review]').onclick();assert(f.q('[data-review-panel]').innerHTML.includes('&lt;real&gt;'));
    const before=f.calls.length;await f.q('[data-binding-approve]').onclick();assert.equal(f.calls.length,before);
    f.q('[data-binding-consent]').checked=true;await f.q('[data-binding-approve]').onclick();
    assert.deepEqual(f.calls.at(-1).data,{review_sha256:'synthetic-reviewed-hash',cache_revision:2,confirmed:true,csrf:'synthetic-csrf'});
    assert.equal(f.calls.at(-1).path,'/api/founder-intelligence/notion/approve');
  }finally{f.cleanup();}
});

test('unexpected authorization destination is refused without browser navigation',async()=>{
  const f=fixture({authorizationURL:'https://evil.example/authorize'});try{
    await f.flush();f.q('[data-consent]').checked=true;f.q('[data-workspace]').value='11111111-1111-4111-8111-111111111111';f.q('[data-days]').value='1';
    await f.q('[data-connect]').onclick();assert.equal(f.locations.length,0);
    assert(f.q('[data-notice]').textContent.includes('Unexpected authorization destination'));
  }finally{f.cleanup();}
});
