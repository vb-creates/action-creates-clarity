"""Only disposable owner stores, actual selector, synthetic transport; no paid calls."""
import hashlib
import io
import json
import subprocess
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace

from tools.hosted_runtime import bootstrap
with bootstrap():
    from tools.founder_onboarding.runtime import create_owners, make_handler
    from tools.founder_onboarding.growth import Context, ManualFlow, GOALS, PACES
    from tools.founder_onboarding.conversation_ai import fixture_controller, ResearchConversationAI
    from src.native_ai import Policy, stamp

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / '.test-tmp/research-conversation-tests'
WORK.mkdir(parents=True, exist_ok=True)
SELECT = """
const fs=require('node:fs');globalThis.crypto=require('node:crypto').webcrypto;
const input=JSON.parse(fs.readFileSync(0,'utf8'));globalThis.ACCStorageOwners={current:()=>input.view.owner};
require('./tools/founder_onboarding/static/method-selector.js');
const adapter=require('./tools/founder_onboarding/static/conversation-request.js');
adapter.decorate(async(path,options)=>console.log(options.body),()=>input.view,()=>input.question)
('/api/brain-dump/threads/test/ai/prepare',{method:'POST',body:JSON.stringify({client_request_id:input.id,text:input.question,input_method:'text'})});
"""


class ResearchConversationTests(unittest.TestCase):
    def setUp(self):
        self.scope = bootstrap(); self.scope.__enter__(); self.addCleanup(self.scope.__exit__, None, None, None)
        self.temp = tempfile.TemporaryDirectory(dir=WORK); self.addCleanup(self.temp.cleanup)
        self.folder = Path(self.temp.name); self.registry = create_owners(self.folder)
        self.addCleanup(self.close_owners)
        self.owner = self.registry.owners['founder-test']; self.context = Context(self.owner)
        self.flow = ManualFlow(self.context); a = self.flow.public()['answers']
        a.update(name='Synthetic founder', goals=[GOALS[1], GOALS[2]], interests=['Design','Learning'], inspirations=[], resources=[])
        a['growth'] = {'days':60,'pace':'Modest','targets':PACES['Modest'].copy()}
        self.flow.update({'answers':a,'revision':0,'request_id':'draft'})
        self.flow.confirm({'confirmed':True,'revision':1,'request_id':'confirm'})
        self.ai = fixture_controller(self.registry, self.folder); self.ai.journey.start({'start':True})
        self.cid = 'founder-onboarding-confirmation'; self.counter = 0

    def close_owners(self):
        for owner in self.registry.owners.values():
            pin = getattr(owner.db, '_readonly_pin', None)
            if pin: pin.close()

    def selection(self, question):
        self.counter += 1
        return json.loads(subprocess.check_output(['node','-e',SELECT],cwd=ROOT,input=json.dumps({
            'view':self.ai.journey.view(),'question':question,'id':'request-'+str(self.counter)}).encode()))

    def prepare(self, question): return self.ai.prepare(self.owner,self.cid,self.selection(question))
    def send(self, preview):
        return self.ai.send(self.owner,self.cid,{'ticket_id':preview['ticket']['id'],
            'request_sha256':preview['ticket']['request_sha256'],'consent':True})
    def exposure(self, preview): return json.loads(json.loads(preview['request_json'])['input'][1]['content'])

    def test_returning_request_uses_actual_pending_and_confirmed_state(self):
        view = self.ai.journey.view(); task = view['priorities'][0]
        self.ai.journey.complete({'task_id':task['id'],'task':task['text'],'confirmed':True,'context_sha256':view['context_sha256']})
        preview = self.prepare('What should I work on today?')
        context = self.exposure(preview)
        self.assertEqual(len(context['confirmed_outcomes']),1)
        self.assertEqual(context['confirmed_outcomes'][0]['task'],task['text'])
        self.assertTrue(context['pending_activities']); self.assertLessEqual(len(context['research_approaches']),3)
        self.assertTrue(context['research_approaches'])
        result = self.send(preview)
        self.assertEqual(result['model'],'synthetic-fixture-not-ai')
        self.assertTrue(result['conversation']['turns'][-1]['text'].startswith('Synthetic provider fixture'))
        self.assertEqual(len(self.ai.journey.view()['completed']),1)
        self.assertIn('research_trace',result['conversation']['turns'][-1]['response_diagnostic'])

    def test_authentic_post_request_uses_actual_observation_and_source_limits(self):
        question = 'Help me write an authentic post from my own experience and notes. I fixed a confusing booking form for a volunteer group and learned to ask what people actually need.'
        preview = self.prepare(question); context = self.exposure(preview)
        self.assertEqual(context['recent_turns'][-1]['text'],question)
        self.assertTrue(context['research_approaches'][0]['evidence_quality'])
        self.assertTrue(all(a['status'].startswith('research evaluation') for a in context['research_approaches']))
        self.assertNotIn('DK-',preview['request_json']); self.assertNotIn('Dan Koe',preview['request_json'])
        self.assertFalse(json.loads(preview['request_json'])['store'])
        self.assertLessEqual(preview['request_bytes'],32000)
        self.send(preview)

    def test_networking_uses_supplied_reference_without_fetching_x(self):
        preview = self.prepare('I want to meet relevant people through a useful public reply and networking. Here is the public post I supplied: https://x.com/example/status/123456789 .')
        context = self.exposure(preview)
        trace = self.ai._trace.get(); self.assertIn('M64',[m['method_id'] for m in trace['methods']])
        self.assertIn('X activity',context['unknown']); self.assertEqual(context['runtime_facts']['tools'],[])
        self.send(preview); self.assertEqual(len(self.ai.transport.calls),1)

    def test_multiple_unconfirmed_tasks_are_not_marked_done_by_reply(self):
        before = self.ai.journey.view()['journey']['activities']
        preview = self.prepare('I have several unfinished project tasks. Help me choose focused work and feedback before adding more.')
        context = self.exposure(preview)
        self.assertEqual(len(context['pending_activities']),3)
        self.send(preview)
        self.assertEqual(self.ai.journey.view()['journey']['activities'],before)
        self.assertFalse(self.ai.journey.view()['completed'])

    def test_user_correction_is_durable_and_controls_the_following_turn(self):
        first = self.prepare('Actually, switch my marketing sprint to 90 days instead.')
        self.send(first)
        second = self.prepare('What should I work on today?')
        context = self.exposure(second)
        self.assertEqual(context['effective_objective']['days'],90)
        self.assertEqual(context['confirmed_profile']['saved_plan_baseline']['days'],60)
        self.assertTrue(any('switch my marketing sprint to 90 days' in t['text'] for t in context['recent_turns']))
        result = self.send(second)
        self.assertIn('90 days',result['conversation']['turns'][-1]['text'])

    def test_unverified_method_rejected_and_no_source_falls_back_honestly(self):
        data = self.selection('What should I work on today?'); data['research_selection']['method_ids']=['M01']
        with self.assertRaises(PermissionError):self.ai.prepare(self.owner,self.cid,data)
        self.assertFalse(self.ai.transport.calls)
        self.assertEqual(self.owner.native.get_brain_dump_thread(self.cid)['turns'][-1]['text'],data['text'])
        # Fresh independent conversation after the deliberately failed request.
        self.cid = 'synthetic-no-evidence';self.owner.native.create_brain_dump_thread({'id':self.cid,'date':'2026-11-05','title':'Synthetic absence'})
        preview=self.prepare('qzxw');self.assertEqual(self.exposure(preview)['research_approaches'],[])
        result=self.send(preview);self.assertIn('not enough eligible research evidence',result['conversation']['turns'][-1]['text'])

    def test_wrong_owner_missing_consent_and_stale_context_refused(self):
        data=self.selection('What should I work on today?')
        with self.assertRaises(PermissionError):self.ai.prepare(self.registry.owners['preview-native-two'],self.cid,data)
        preview=self.ai.prepare(self.owner,self.cid,data)
        with self.assertRaises(PermissionError):self.ai.send(self.owner,self.cid,{'ticket_id':preview['ticket']['id'],'request_sha256':preview['ticket']['request_sha256'],'consent':False})
        self.ai.journey.note({'text':'Synthetic changed decision after review.','kind':'decision','request_id':'change'})
        with self.assertRaises(BlockingIOError):self.send(preview)
        self.assertFalse(self.ai.transport.calls)

    def test_exact_ticket_survives_controller_reopen_and_cannot_be_sent_twice(self):
        data=self.selection('What should I work on today?')
        preview=self.ai.prepare(self.owner,self.cid,data)
        self.ai=fixture_controller(self.registry,self.folder)
        reopened=self.ai.prepare(self.owner,self.cid,data)
        self.assertEqual(reopened['ticket']['id'],preview['ticket']['id'])
        self.assertEqual(reopened['request_json'],preview['request_json'])
        self.send(preview)
        with self.assertRaises(BlockingIOError):self.send(preview)
        self.assertEqual(len(self.ai.transport.calls),1)

    def test_fixture_cannot_enable_real_sender_or_read_credentials(self):
        class DisabledPolicy:
            value=self.ai.policy.value;key_file=None
        real=ResearchConversationAI(DisabledPolicy(),self.ai.ledger,journey=self.ai.journey,fixture=False,
            key_reader=lambda:(_ for _ in ()).throw(AssertionError('Credential read')),
            transport=lambda *args:(_ for _ in ()).throw(AssertionError('Real transport')))
        with self.assertRaises(PermissionError):real.send(self.owner,self.cid,{})

    def test_provider_failure_spends_attempt_and_preserves_raw_words(self):
        question='What should I work on today?';preview=self.prepare(question)
        calls=[]
        def fail(*args):calls.append(True);raise RuntimeError('Synthetic provider interruption')
        self.ai.transport=fail
        with self.assertRaises(RuntimeError):self.send(preview)
        with self.assertRaises(BlockingIOError):self.send(preview)
        self.assertEqual(len(calls),1)
        self.assertEqual(self.owner.native.get_brain_dump_thread(self.cid)['turns'][-1]['text'],question)

    def test_paused_conversation_refuses_new_turn_without_transport(self):
        self.owner.native.set_brain_dump_paused(self.cid,True)
        before=self.owner.native.get_brain_dump_thread(self.cid)['turns']
        with self.assertRaises((ValueError,BlockingIOError,PermissionError)):
            self.prepare('What should I work on today?')
        self.assertEqual(self.owner.native.get_brain_dump_thread(self.cid)['turns'],before)
        self.assertFalse(self.ai.transport.calls)

    def test_oversized_context_preserves_user_words_without_transport(self):
        question='What should I work on today? '+('界'*9950)
        with self.assertRaises(ValueError):self.prepare(question)
        self.assertEqual(self.owner.native.get_brain_dump_thread(self.cid)['turns'][-1]['text'],question)
        self.assertFalse(self.ai.transport.calls)

    def test_revocation_and_invalid_provider_output_are_not_saved(self):
        preview=self.prepare('What should I work on today?')
        self.ai.revoke(self.owner,self.cid,{'ticket_id':preview['ticket']['id']})
        with self.assertRaises(BlockingIOError):self.send(preview)
        self.assertFalse(self.ai.transport.calls)
        self.cid='invalid-research-reply'
        self.owner.native.create_brain_dump_thread({'id':self.cid,'date':'2026-11-05','title':'Synthetic validation'})
        preview=self.prepare('What should I work on today?');provider=self.ai.transport
        def bad(wire,fence):
            result=provider(wire,fence)
            value=json.loads(result['output'][0]['content'][0]['text']);value['used_approaches']=['invented-reference']
            result['output'][0]['content'][0]['text']=json.dumps(value)
            return result
        self.ai.transport=bad
        with self.assertRaises(ValueError):self.send(preview)
        self.assertEqual(self.owner.native.get_brain_dump_thread(self.cid)['turns'][-1]['speaker'],'user')

    def test_existing_http_routes_and_private_browser_gate(self):
        Handler=make_handler(self.registry,self.flow,journey=self.ai.journey,conversation_ai=self.ai)
        class Connection:
            def __init__(self,raw):self.raw,self.output=io.BytesIO(raw),bytearray()
            def makefile(self,*args):return self.raw
            def sendall(self,value):self.output.extend(value)
        cookie=''
        def request(path,method='GET',body=None,origin='http://127.0.0.1:8023',owner=True):
            data=json.dumps(body).encode() if body is not None else b''
            headers={'Host':'127.0.0.1:8023','Connection':'close','Origin':origin}
            if cookie:headers['Cookie']=cookie
            if owner:headers.update({'X-ACC-Storage-Owner':self.owner.id,'X-ACC-Ownership-Manifest':self.registry.catalog()['manifest_sha256']})
            if data:headers.update({'Content-Type':'application/json','Content-Length':str(len(data))})
            raw=(method+' '+path+' HTTP/1.1\r\n'+''.join(k+': '+v+'\r\n' for k,v in headers.items())+'\r\n').encode()+data
            con=Connection(raw);Handler(con,('127.0.0.1',1),SimpleNamespace(server_address=('127.0.0.1',8023)))
            output=bytes(con.output);return int(output.split(b' ',2)[1]),output
        self.assertEqual(request('/research-conversation.js')[0],403)
        status,raw=request('/onboarding');self.assertEqual(status,200)
        cookie=next(line.decode().split(': ',1)[1].split(';')[0] for line in raw.split(b'\r\n') if line.startswith(b'Set-Cookie:'))
        status,raw=request('/workspace');self.assertEqual(status,200);self.assertIn(b'/research-conversation.js',raw)
        status,raw=request('/native-brain-dump.js');self.assertEqual(status,200)
        self.assertIn(b'the synthetic fixture (not AI)',raw)
        base='/api/brain-dump/threads/'+self.cid+'/ai'
        self.assertEqual(request(base)[0],200)
        self.assertEqual(request(base,owner=False)[0],403)
        data=self.selection('What should I work on today?')
        self.assertEqual(request(base+'/prepare','POST',data,origin='https://evil.invalid')[0],403)
        status,raw=request(base+'/prepare','POST',data);self.assertEqual(status,200,raw[:500])
        preview=json.loads(raw.split(b'\r\n\r\n',1)[1])
        send={'ticket_id':preview['ticket']['id'],'request_sha256':preview['ticket']['request_sha256'],'consent':True}
        status,raw=request(base+'/send','POST',send);self.assertEqual(status,200,raw[:500])
        reply=json.loads(raw.split(b'\r\n\r\n',1)[1]);self.assertEqual(reply['mode'],'synthetic_fixture')
        self.assertEqual(request(base+'/send','POST',send)[0],409)


if __name__=='__main__':unittest.main()
