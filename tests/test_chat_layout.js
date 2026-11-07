"use strict";
const test=require('node:test'),assert=require('node:assert/strict');
const core=require('../src/static/brain-dump.js'),scroll=require('../src/static/conversation-scroll.js');
const view={id:'synthetic',title:'My conversation',status:'active',brain_dump:{version:2},turns:[
  {id:'one',speaker:'user',text:'<script>not executable</script>'},{id:'two',speaker:'assistant',text:'A complete reply.'}]};
test('chat keeps messages in one feed and the composer outside that scroller',()=>{
  const html=core.conversationHtml(view,{chatLayout:true,draft:'  Preserve this draft.\nExactly.'});
  assert.match(html,/acc-chat-feed/);assert.match(html,/acc-chat-dock/);
  assert.equal((html.match(/id="brain-dump-feed"/g)||[]).length,1);
  assert.equal((html.match(/id="conversation-text"/g)||[]).length,1);
  assert.ok(html.indexOf('acc-chat-dock')>html.indexOf('</section>'));
  assert.match(html,/&lt;script&gt;not executable/);
  assert.match(html,/  Preserve this draft\.\nExactly\./);
  assert.doesNotMatch(html,/<script>not executable/);
});
test('chat scroll follows new replies at the bottom and preserves intentional older reading',()=>{
  const feed={scrollHeight:1200,clientHeight:400,scrollTop:800};
  const bottom=scroll.captureChatScroll(feed);feed.scrollHeight=1600;
  scroll.restoreChatScroll(feed,bottom);assert.equal(feed.scrollTop,1200);
  feed.scrollTop=230;const reading=scroll.captureChatScroll(feed);feed.scrollHeight=1900;
  scroll.restoreChatScroll(feed,reading);assert.equal(feed.scrollTop,230);
  scroll.restoreChatScroll(feed,reading,true);assert.equal(feed.scrollTop,1500);
});
test('legacy conversation rendering is unchanged unless the native chat layout is requested',()=>{
  const html=core.conversationHtml(view,{});
  assert.doesNotMatch(html,/acc-chat-dock/);assert.match(html,/conversation-card/);
});
