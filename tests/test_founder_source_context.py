"""Explicit file review -> owner storage -> same TODAY context, entirely synthetic."""
import copy
import hashlib
import io
import json
import re
import shutil
import subprocess
import unittest
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from tools.hosted_runtime import bootstrap
with bootstrap():
    from tools.founder_onboarding.runtime import private_directory,create_owners,make_handler
    from tools.founder_onboarding.growth import Context,ManualFlow,GOALS,PACES
    from tools.founder_onboarding.conversation_ai import fixture_controller
    from tools.founder_onboarding.source_context import SourceContext,parse_file,now
from tests.test_research_conversation import SELECT

ROOT=Path(__file__).resolve().parents[1]
TEXT='# Marketing decision\nWe choose useful public customer conversations before an offer.\n\n# Historical report\nA synthetic draft was proposed, not published.\n'


class FounderSourceContextTests(unittest.TestCase):
    def setUp(self):
        scope=bootstrap();scope.__enter__();self.addCleanup(scope.__exit__,None,None,None)
        self.folder=private_directory(ROOT/'.tmp');self.addCleanup(self.cleanup_fixture)
        self.registry=create_owners(self.folder);self.owner=self.registry.owners['founder-test']
        self.source=SourceContext(self.owner);self.cid='founder-onboarding-confirmation'
        self.flow=ManualFlow(Context(self.owner));a=self.flow.public()['answers']
        a.update(name='Synthetic source test',goals=[GOALS[1],GOALS[2]],interests=['Design','Learning'])
        a['growth']={'days':90,'pace':'Modest','targets':copy.deepcopy(PACES['Modest'])}
        self.flow.update({'answers':a,'revision':0,'request_id':'draft'})
        self.flow.confirm({'confirmed':True,'revision':1,'request_id':'confirm'})
        self.ai=fixture_controller(self.registry,self.folder,source_context=self.source)
        self.ai.journey.start({'start':True})
        self.question='What should I work on today for my marketing?'
        self.turns_before=self.owner.native.get_brain_dump_thread(self.cid)['turns']

    def cleanup_fixture(self):
        for owner in self.registry.owners.values():
            pin=getattr(owner.db,'_readonly_pin',None)
            if pin:pin.close()
        assert self.folder.parent==ROOT/'.tmp' and re.fullmatch(r'founder-onboarding-[0-9a-f]{32}',self.folder.name)
        shutil.rmtree(self.folder)

    def review(self,**kwargs):
        return self.source.review(self.owner,{'filename':'marketing.md','text':TEXT,'kind':'project_file',
            'original_url':'','source_id':None,'expected_revision':0,**kwargs})
    def approve(self,review=None,role='approved_decision',identity='approve'):
        r=review or self.review()
        command={'review_token':r['review_token'],'sections':[{'id':r['sections'][0]['id'],'role':role}],
            'valid_days':1,'confirmed':True,'request_id':identity}
        return self.source.approve(self.owner,command),command
    def prepare(self):
        data=json.loads(subprocess.check_output(['node','-e',SELECT],cwd=ROOT,input=json.dumps({
            'view':self.ai.journey.view(),'question':self.question,'id':'source-aware-turn'}).encode()))
        return self.ai.prepare(self.owner,self.cid,data),data

    def test_review_is_ephemeral_and_no_message_or_schema_is_created(self):
        events=Context(self.owner).events()
        with self.owner.db.connect(readonly=True) as con:tables=list(con.execute("SELECT name FROM sqlite_master WHERE type='table'"))
        r=self.review();self.assertEqual(r['file_sha256'],hashlib.sha256(TEXT.encode()).hexdigest())
        self.assertEqual(Context(self.owner).events(),events)
        self.assertEqual(self.source.list(self.owner)['sources'],[])
        self.assertEqual(self.owner.native.get_brain_dump_thread(self.cid)['turns'],self.turns_before)
        with self.owner.db.connect(readonly=True) as con:self.assertEqual(list(con.execute("SELECT name FROM sqlite_master WHERE type='table'")),tables)

    def test_exact_excerpt_approval_survives_reopen_without_unselected_text(self):
        result,command=self.approve();entry=result['sources'][0]
        self.assertEqual(entry['sections'][0]['role'],'approved_decision')
        self.assertEqual(entry['sections'][0]['approval_basis'],'owner_confirmed_classification_not_independently_verified')
        self.assertNotIn('synthetic draft',json.dumps(Context(self.owner).events()))
        reopened=SourceContext(self.owner);self.assertEqual(reopened.list(self.owner),result)
        self.assertEqual(reopened.approve(self.owner,command),result)

    def test_missing_consent_changed_selection_and_expired_review_refuse(self):
        r=self.review();base={'review_token':r['review_token'],'sections':[{'id':r['sections'][0]['id'],'role':'plan'}],
            'valid_days':1,'confirmed':True,'request_id':'approve'}
        for delta in [{'confirmed':False},{'sections':[{'id':'invented','role':'approved_decision'}]},{'valid_days':8}]:
            with self.subTest(delta=delta),self.assertRaises(ValueError):self.source.approve(self.owner,{**base,**delta})
        with patch('tools.founder_onboarding.source_context.now',return_value=now()+timedelta(minutes=11)):
            with self.assertRaises(ValueError):self.source.approve(self.owner,base)
        self.assertEqual(self.source.list(self.owner)['sources'],[])

    def test_correction_preserves_history_and_revocation_excludes_future_context(self):
        initial,_=self.approve(role='plan');s=initial['sources'][0]
        r=self.review(source_id=s['source_id'],expected_revision=s['revision'],text='# Marketing decision\nCustomer questions before marketing offers, corrected.\n')
        result,_=self.approve(r,role='approved_decision',identity='correct')
        s=result['sources'][0];self.assertEqual(s['revision'],2)
        self.assertEqual(len(self.source._events()),2)
        self.assertIn('corrected',self.source.for_question(self.owner,self.question)['entries'][0]['text'])
        self.source.withdraw(self.owner,{'source_id':s['source_id'],'expected_revision':2,'status':'revoked','confirmed':True,'request_id':'revoke'})
        current=self.source.for_question(self.owner,self.question)
        self.assertEqual(current['entries'],[]);self.assertIn('revoked',' '.join(current['limitations']))
        self.assertEqual(len(self.source._events()),3)

    def test_competing_corrections_are_checked_inside_the_existing_writer_transaction(self):
        result,_=self.approve();s=result['sources'][0];other=SourceContext(self.owner)
        a=self.review(source_id=s['source_id'],expected_revision=1,text='# Marketing\nFirst proposed correction.')
        b=other.review(self.owner,{'filename':'marketing.md','text':'# Marketing\nSecond correction wins.',
            'kind':'project_file','original_url':'','source_id':s['source_id'],'expected_revision':1})
        command={'review_token':b['review_token'],'sections':[{'id':b['sections'][0]['id'],'role':'plan'}],
            'valid_days':1,'confirmed':True,'request_id':'competing'}
        original=self.source.context.append
        def competing(*args,**kwargs):
            other.approve(self.owner,command)
            return original(*args,**kwargs)
        with patch.object(self.source.context,'append',side_effect=competing),self.assertRaises(ValueError):
            self.approve(a,identity='losing')
        self.assertEqual(len(self.source._events()),2)
        self.assertIn('Second correction wins',self.source.list(self.owner)['sources'][0]['sections'][0]['text'])

    def test_stale_and_user_marked_missing_sources_remain_visible_but_not_retrieved(self):
        result,_=self.approve();s=result['sources'][0]
        with patch('tools.founder_onboarding.source_context.now',return_value=now()+timedelta(days=2)):
            self.assertEqual(self.source.list(self.owner)['sources'][0]['status'],'stale')
            self.assertEqual(self.source.for_question(self.owner,self.question)['entries'],[])
        self.source.withdraw(self.owner,{'source_id':s['source_id'],'expected_revision':1,'status':'missing','confirmed':True,'request_id':'missing'})
        self.assertEqual(self.source.list(self.owner)['sources'][0]['status'],'missing')
        self.assertEqual(self.source.for_question(self.owner,self.question)['entries'],[])

    def test_other_owner_cannot_review_read_query_or_revoke_this_library(self):
        self.approve();other=self.registry.owners['preview-native-two']
        for method,args in [(self.source.list,()),(self.source.review,({},)),(self.source.for_question,(self.question,)),(self.source.withdraw,({},)),(self.source.usage,(self.cid,))]:
            with self.subTest(method=method),self.assertRaises(PermissionError):method(other,*args)
        self.assertEqual(SourceContext(other).list(other)['sources'],[])

    def test_bad_files_secrets_binary_urls_and_oversized_content_refuse_without_path_reads(self):
        for name,text in [('../private.md',TEXT),('secret.key',TEXT),('notes.txt','\x00binary'),('large.md','x'*65537),('notes.txt','OPENAI_API_KEY=sk-proj-'+'x'*80)]:
            with self.subTest(name=name),self.assertRaises(ValueError):parse_file(name,text)
        for url in ['http://x.com/user/status/1','https://user:secret@x.com/user/status/1','https://x.com/user/status/1?token=secret','https://example.com/private']:
            with self.subTest(url=url),self.assertRaises(ValueError):self.review(original_url=url)
        with self.assertRaises(ValueError):self.review(kind='notion_export')
        with self.assertRaises(ValueError):self.review(original_url='https://app.notion.com/p/sk-proj-'+'x'*80)

    def test_manual_notion_export_and_x_post_are_not_connected_or_verified_activity(self):
        r=self.review(kind='notion_export',original_url='https://app.notion.com/p/4108dd86df1b81ca883ce64851c54eee')
        result,_=self.approve(r,role='historical_report');self.assertFalse(result['notion_connected'])
        r=self.review(kind='public_post_text',original_url='https://x.com/synthetic/status/123',text='# Marketing question\nHow do people understand customer problems?')
        self.approve(r,role='unverified_claim',identity='public')
        view=self.source.for_question(self.owner,'customer marketing')
        self.assertEqual({s['kind'] for s in view['entries']},{'notion_export','public_post_text'})
        self.assertIn('does not prove an X connection',' '.join(view['limitations']))

    def test_same_today_request_contains_only_permitted_relevant_excerpts_and_saves_trace(self):
        self.approve();prepared,_=self.prepare()
        context=json.loads(json.loads(prepared['request_json'])['input'][1]['content'])
        selected=context['authorized_source_context'];self.assertEqual(len(selected['entries']),1)
        self.assertNotIn('synthetic draft',json.dumps(selected))
        result=self.ai.send(self.owner,self.cid,{'ticket_id':prepared['ticket']['id'],'request_sha256':prepared['ticket']['request_sha256'],'consent':True})
        self.assertEqual(result['conversation']['id'],self.cid)
        self.assertEqual(len(result['conversation']['turns']),len(self.turns_before)+2)
        trace=SourceContext(self.owner).usage(self.owner,self.cid)['records'][-1]
        self.assertEqual(trace['source_context'],selected)
        self.assertEqual(trace['declared_used_sources'],[selected['entries'][0]['ref']])
        self.assertTrue(trace['model'].startswith('synthetic'))
        self.assertEqual(self.ai.journey.view()['completed'],[])

    def test_revocation_after_exact_preview_blocks_send_without_spending(self):
        result,_=self.approve();prepared,_=self.prepare();s=result['sources'][0]
        self.source.withdraw(self.owner,{'source_id':s['source_id'],'expected_revision':1,'status':'revoked','confirmed':True,'request_id':'withdraw'})
        with self.assertRaises(BlockingIOError):self.ai.send(self.owner,self.cid,{'ticket_id':prepared['ticket']['id'],'request_sha256':prepared['ticket']['request_sha256'],'consent':True})
        self.assertEqual(self.ai.transport.calls,[])
        with self.ai.ledger.locked() as state:self.assertFalse(state['tickets'][prepared['ticket']['id']]['spent'])

    def test_source_expiry_after_preview_and_invented_response_citations_are_rejected(self):
        self.approve();prepared,_=self.prepare()
        with patch('tools.founder_onboarding.source_context.now',return_value=now()+timedelta(days=2)):
            with self.assertRaises(BlockingIOError):self.ai.send(self.owner,self.cid,{'ticket_id':prepared['ticket']['id'],'request_sha256':prepared['ticket']['request_sha256'],'consent':True})
        with self.ai.ledger.locked() as state:self.assertFalse(state['tickets'][prepared['ticket']['id']]['spent'])
        original=self.ai.transport
        def forged(wire,fence):
            result=original(wire,fence)
            text=result['output'][0]['content'][0]
            value=json.loads(text['text']);value['used_sources']=['invented-source-ref'];text['text']=json.dumps(value)
            return result
        self.ai.transport=forged
        with self.assertRaises(RuntimeError):self.ai.send(self.owner,self.cid,{'ticket_id':prepared['ticket']['id'],'request_sha256':prepared['ticket']['request_sha256'],'consent':True})
        self.assertEqual(len(self.owner.native.get_brain_dump_thread(self.cid)['turns']),len(self.turns_before)+1)
        self.assertEqual(self.source.usage(self.owner,self.cid)['records'],[])

    def test_irrelevant_or_unreviewed_source_never_fills_missing_context(self):
        self.review();self.assertEqual(self.source.for_question(self.owner,'marketing')['entries'],[])
        self.approve();result=self.source.for_question(self.owner,'astronomy telescope nebula')
        self.assertEqual(result['entries'],[])
        self.assertIn('No relevant currently permitted',' '.join(result['limitations']))

    def handler(self,enabled=True):
        Handler=make_handler(self.registry,self.flow,journey=self.ai.journey,conversation_ai=self.ai,source_context=self.source if enabled else None);cookie=''
        def request(path,body=None,origin='http://127.0.0.1:8023',owner=None,use_cookie=True):
            nonlocal cookie
            raw_body=json.dumps(body).encode() if body is not None else b''
            h={'Host':'127.0.0.1:8023','Origin':origin,'Connection':'close','X-ACC-Storage-Owner':owner or self.owner.id,
                'X-ACC-Ownership-Manifest':self.registry.catalog()['manifest_sha256']}
            if cookie and use_cookie:h['Cookie']=cookie
            if body is not None:h.update({'Content-Type':'application/json','Content-Length':str(len(raw_body))})
            raw=(('POST' if body is not None else 'GET')+' '+path+' HTTP/1.1\r\n'+''.join(k+': '+v+'\r\n' for k,v in h.items())+'\r\n').encode()+raw_body
            class Connection:
                def __init__(self):self.input,self.output=io.BytesIO(raw),bytearray()
                def makefile(self,*args):return self.input
                def sendall(self,v):self.output.extend(v)
            con=Connection();Handler(con,('127.0.0.1',1),SimpleNamespace(server_address=('127.0.0.1',8023)))
            out=bytes(con.output)
            if path=='/onboarding':cookie=next(l.decode().split(': ',1)[1].split(';')[0] for l in out.split(b'\r\n') if l.startswith(b'Set-Cookie:'))
            return int(out.split(b' ',2)[1]),out.split(b'\r\n\r\n',1)[1]
        return request

    def test_source_intake_is_explicit_and_cannot_attach_to_frozen_r2(self):
        request=self.handler(enabled=False)
        status,page=request('/onboarding');self.assertEqual(status,200)
        self.assertNotIn(b'/founder-sources.js',page)
        self.assertFalse(json.loads(request('/api/founder-onboarding')[1])['source_context_available'])
        from tools.founder_onboarding.runtime import main
        with patch('sys.argv',['preview','--source-context-preview','--resume',str(self.folder),
                '--research-real-review',str(self.folder/'uninstalled.json'),'--approve-research-real','a'*64]):
            with self.assertRaises(RuntimeError):main()
        self.assertFalse((self.folder/'uninstalled.json').exists())

    def test_authenticated_http_review_permission_and_trace_routes(self):
        request=self.handler();self.assertEqual(request('/onboarding')[0],200)
        self.assertEqual(request('/api/founder-sources',use_cookie=False)[0],403)
        body={'filename':'marketing.md','text':TEXT,'kind':'project_file','original_url':'','source_id':None,'expected_revision':0}
        self.assertEqual(request('/api/founder-sources/review',body,origin='https://evil.example')[0],403)
        self.assertEqual(request('/api/founder-sources/review',body,owner='preview-native-two')[0],403)
        status,value=request('/api/founder-sources/review',body);self.assertEqual(status,200);r=json.loads(value)
        command={'review_token':r['review_token'],'sections':[{'id':r['sections'][0]['id'],'role':'plan'}],'valid_days':1,'confirmed':True,'request_id':'http-approval'}
        self.assertEqual(request('/api/founder-sources/approve',command)[0],200)
        self.assertEqual(request('/api/founder-sources')[0],200)
        self.assertEqual(request('/api/founder-sources/usage?conversation_id='+self.cid)[0],200)
        self.assertEqual(self.owner.native.get_brain_dump_thread(self.cid)['turns'],self.turns_before)

    def test_browser_file_reader_and_html_escaping(self):
        js=r"""
const assert=require('node:assert/strict'),s=require('./tools/founder_onboarding/static/source-context.js');
(async()=>{let reads=0;const f={name:'notes.md',size:4,arrayBuffer:async()=>{reads++;return new TextEncoder().encode('test').buffer;}};
assert.deepEqual(await s.selectedFile(f),{filename:'notes.md',text:'test'});assert.equal(reads,1);
await assert.rejects(s.selectedFile({...f,name:'private.key'}));await assert.rejects(s.selectedFile({...f,size:70000}));assert.equal(reads,1);
await assert.rejects(s.selectedFile({...f,arrayBuffer:async()=>new Uint8Array([255]).buffer}));
assert.equal((await s.selectedFile({...f,arrayBuffer:async()=>new Uint8Array([239,187,191,116]).buffer})).text,'\ufefft');
assert.equal(s.esc('<script>'), '&lt;script&gt;');})();
"""
        subprocess.run(['node','-e',js],cwd=ROOT,check=True,capture_output=True)


if __name__=='__main__':unittest.main()
