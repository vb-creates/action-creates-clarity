"""Focused r2 binding checks: disposable owners, no credentials or OS egress."""
import copy
import hashlib
import io
import json
import re
import shutil
import subprocess
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import Mock, patch
from types import SimpleNamespace

from tools.hosted_runtime import bootstrap
with bootstrap():
    from tools.founder_onboarding import real_evaluation as real, r2_evaluation as r2
    from tools.founder_onboarding.runtime import private_directory, create_owners, make_handler
    from tools.founder_onboarding.growth import Context, ManualFlow, JourneyMarketing, GOALS, PACES
    from tools.founder_onboarding.conversation_ai import catalog, public_text, PROMPT, SCHEMA
    from src.native_ai import canonical, AllowanceLedger
    from src.owner_config import digest
    from src.private_storage import code_hashes

ROOT = Path(__file__).resolve().parents[1]


class R2BindingTests(unittest.TestCase):
    def setUp(self):
        scope=bootstrap();scope.__enter__();self.addCleanup(scope.__exit__,None,None,None)
        for name in ('src.native_ai.stamp','tools.founder_onboarding.real_evaluation.stamp'):
            clock=patch(name,return_value=datetime(2026,11,6,4,tzinfo=timezone.utc));clock.start();self.addCleanup(clock.stop)
        self.folder=private_directory(ROOT/'.tmp');self.addCleanup(self.cleanup_fixture)
        self.registry=create_owners(self.folder)
        self.owner=self.registry.owners['founder-test'];self.cid=r2.CID
        flow=ManualFlow(Context(self.owner));self.flow=flow;answers=flow.public()['answers']
        answers.update(name='Synthetic founder',goals=[GOALS[2]],interests=['Design','Learning'])
        answers['growth']={'days':90,'pace':'Modest','targets':copy.deepcopy(PACES['Modest'])}
        flow.update({'answers':answers,'revision':0,'request_id':'draft'})
        flow.confirm({'confirmed':True,'revision':1,'request_id':'confirm'})
        self.journey=JourneyMarketing(self.owner,Context(self.owner));self.journey.start({'start':True})
        b=r2.capture_baseline(self.owner,self.journey,self.cid)
        knowledge=catalog();methods={m['id']:m for m in knowledge['methods']};sources={s['id']:s for s in knowledge['sources']}
        refs=[];approaches=[]
        for i,identity in enumerate(('M66','M85')):
            m=methods[identity];supported=[sources[s] for s in m['source_ids'] if sources[s]['evidence']['usable_for_preview']]
            ref='approach-'+str(i+1)
            refs.append({'ref':ref,'method_id':identity,'card_sha256':m['card_sha256'],'review_status':m['review_status'],
                'sources':[{'id':s['id'],'url':s['notion_url'],'attribution':s['attribution'],'metadata_sha256':s['metadata_sha256'],'evidence':s['evidence']} for s in supported]})
            approaches.append({'ref':ref,'principle':public_text(m['principle'],550),'application':public_text(m['acc_adaptation'],550),
                'applicability':public_text(m['applicability'],300),'limitations':[public_text(v,250) for v in m['limitations'][:2]],
                'evidence_quality':[s['evidence']['basis'] for s in supported],'status':'research evaluation proposal, not authoritative production policy'})
        self.question='What should I work on today to market my synthetic product?'
        context={k:v for k,v in b['personal_state'].items() if not k.startswith('all_') and k!='review_epoch'}
        context.update(context_limits={'discovery_review_epoch':b['personal_state']['review_epoch']},
            evaluation_question={'text':self.question,'status':'proposed at review'},research_approaches=approaches)
        payload={'model':'gpt-6.1-sol','store':False,'max_output_tokens':1200,'reasoning':{'effort':'low'},
            'service_tier':'default','truncation':'disabled','input':[{'role':'system','content':PROMPT},{'role':'user','content':canonical(context)}],
            'text':{'format':{'type':'json_schema','name':'acc_research_turn','strict':True,'schema':SCHEMA}}}
        self.wire=canonical(payload).encode();self.sha=hashlib.sha256(self.wire).hexdigest()
        for name,value in [('REQUEST_SHA256',self.sha),('REQUEST_BYTES',len(self.wire))]:
            p=patch.object(r2,name,value);p.start();self.addCleanup(p.stop)
        (self.folder/r2.REQUEST_NAME).write_bytes(self.wire)
        self.metadata={'identity':['synthetic','only'],'mtime_ns':1,'size':80}
        p=patch.object(real,'key_metadata',return_value=self.metadata);p.start();self.addCleanup(p.stop)
        self.record={'version':2,'enabled':True,'pricing_revision':r2.PRICING_REVISION,
            'policy':{'version':1,'allowance_id':'synthetic-r2-evaluation','manifest_sha256':self.registry.catalog()['manifest_sha256'],
                'owners':['founder-test'],'model':'gpt-6.1-sol','max_attempts':1,'max_request_bytes':32000,
                'max_output_tokens':1200,'max_total_estimate_usd':.20,'expires_at':r2.PRICING_EXPIRY.isoformat(),
                'ledger':str(self.folder/r2.LEDGER_NAME),'key_file':str(self.folder/real.FILENAME)},
            'request_sha256':self.sha,'request_bytes':len(self.wire),'ticket':None,'key_metadata':self.metadata,
            'source_identity':self.owner.db._identity,'receipt_file_sha256':hashlib.sha256((self.folder/'founder-test-access.json').read_bytes()).hexdigest(),
            'code_dependencies':real.dependency_hashes(),'production_code_map_sha256':digest(code_hashes()),
            'baseline':b,'research_trace':{'catalog_sha256':knowledge['catalog_sha256'],'methods':refs}}
        self.policy=r2.R2EvaluationPolicy(self.record,self.folder,approval_sha256=digest(self.record))
        self.ledger=real.prepare_allowance(self.policy,self.owner,self.journey)
        response={'reply':'Review one marketing hypothesis and draft a useful question in your own words.',
            'follow_up_question':None,'insight_proposal':None,'business_action':None,'used_approaches':['approach-1']}
        self.transport=Mock(return_value={'id':'resp_synthetic','model':'gpt-6.1-sol','status':'completed',
            'usage':{'input_tokens':20,'output_tokens':20},'output':[{'content':[{'type':'output_text','text':json.dumps(response)}]}]})
        self.ai=r2.R2Evaluation(self.policy,self.ledger,journey=self.journey,armed=True,transport=self.transport)
        self.ai.key_reader=Mock(side_effect=AssertionError('A binding test must not read any credential'))
        self.data={'client_request_id':'one-r2-turn','text':self.question,'input_method':'text','research_selection':copy.deepcopy(self.policy.choice)}
        self.before=self.owner.native.get_brain_dump_thread(self.cid)

    def cleanup_fixture(self):
        for owner in getattr(self,'registry',{}).owners.values():
            pin=getattr(owner.db,'_readonly_pin',None)
            if pin:pin.close()
        assert self.folder.parent==ROOT/'.tmp' and re.fullmatch(r'founder-onboarding-[0-9a-f]{32}',self.folder.name)
        shutil.rmtree(self.folder)

    def prepare(self):return self.ai.prepare(self.owner,self.cid,self.data)
    def send(self,consent=True):return self.ai.send(self.owner,self.cid,{'ticket_id':self.data['client_request_id'],'request_sha256':self.sha,'consent':consent})
    def turns(self):return self.owner.native.get_brain_dump_thread(self.cid)['turns']

    def test_disabled_record_cannot_arm_create_allowance_or_prepare_turn(self):
        draft=copy.deepcopy(self.record);draft['enabled']=False
        policy=r2.R2EvaluationPolicy(draft,self.folder)
        with self.assertRaises(PermissionError):policy.active()
        with self.assertRaises(PermissionError):r2.R2EvaluationPolicy(draft,self.folder,approval_sha256=digest(draft))
        with self.assertRaises(PermissionError):real.prepare_allowance(policy,self.owner,self.journey)
        with self.assertRaises(PermissionError):r2.R2Evaluation(policy,self.ledger,journey=self.journey).prepare(self.owner,self.cid,self.data)
        self.assertEqual(self.turns(),self.before['turns']);self.transport.assert_not_called()

    def test_real_submitted_prepare_binds_one_turn_and_exact_bytes_then_existing_send_saves_once(self):
        prepared=self.prepare()
        self.assertEqual(prepared['request_json'].encode(),self.wire)
        self.assertEqual(len(self.turns()),len(self.before['turns'])+1)
        self.assertEqual(self.turns()[-1]['text'],self.question)
        self.assertEqual(self.prepare()['ticket'],prepared['ticket'])
        self.assertEqual(len(self.turns()),len(self.before['turns'])+1)
        self.send();self.transport.assert_called_once();self.ai.key_reader.assert_not_called()
        self.assertEqual(len(self.turns()),len(self.before['turns'])+2)
        with self.assertRaises(BlockingIOError):self.send()
        self.assertEqual(self.journey.view()['completed'],[])

    def test_missing_pending_turn_cannot_be_fabricated_by_snapshot(self):
        with self.assertRaises(BlockingIOError):self.ai.snapshot(self.owner,self.cid)
        self.assertEqual(self.turns(),self.before['turns'])

    def test_changed_question_research_retry_and_owner_refuse_before_saving(self):
        for change in ({'text':self.question+' '},{'retry':True},{'research_selection':{**self.policy.choice,'method_ids':['M95']}},{'input_method':'voice'}):
            with self.subTest(change=change),self.assertRaises(PermissionError):
                self.ai.prepare(self.owner,self.cid,{**self.data,**change})
        with self.assertRaises(PermissionError):self.ai.prepare(self.registry.owners['preview-native-two'],self.cid,self.data)
        with self.assertRaises(PermissionError):self.ai.prepare(self.owner,'different-thread',self.data)
        self.assertEqual(self.turns(),self.before['turns'])

    def test_paused_conversation_refuses_without_inserting_messages(self):
        self.owner.native.set_brain_dump_paused(self.cid,True)
        with self.assertRaises(BlockingIOError):self.prepare()
        self.assertEqual(self.turns(),self.before['turns'])

    def test_changed_context_fails_before_preparation_and_after_pending(self):
        self.prepare()
        self.journey.context.append('note',{'kind':'note','text':'Synthetic updated evidence'},'new-note')
        with self.assertRaises(BlockingIOError):self.send()
        self.transport.assert_not_called()
        with self.ledger.locked() as state:self.assertFalse(state['tickets'][self.data['client_request_id']]['spent'])

    def test_changed_context_before_preparation_does_not_insert_a_turn(self):
        self.journey.context.append('note',{'kind':'note','text':'Synthetic correction'},'updated-note')
        with self.assertRaises(BlockingIOError):self.prepare()
        self.assertEqual(self.turns(),self.before['turns'])
        with self.ledger.locked() as state:self.assertEqual(state['tickets'],{})

    def test_missing_consent_expiry_and_revoke_refuse_before_transport(self):
        self.prepare()
        with self.assertRaises(PermissionError):self.send(False)
        with patch.object(real,'stamp',return_value=r2.PRICING_EXPIRY),self.assertRaises(PermissionError):self.send()
        self.ai.revoke(self.owner,self.cid,{'ticket_id':self.data['client_request_id']})
        with self.assertRaises(BlockingIOError):self.send()
        self.transport.assert_not_called()

    def test_changed_history_and_uncertain_preparation_cannot_duplicate_messages(self):
        with patch.object(self.ai,'snapshot',side_effect=BlockingIOError('Synthetic interrupted snapshot')):
            with self.assertRaises(BlockingIOError):self.prepare()
        n=len(self.turns());self.assertEqual(n,len(self.before['turns'])+1)
        with self.assertRaises(BlockingIOError):self.prepare()
        self.data['client_request_id']='another-id'
        with self.assertRaises(BlockingIOError):self.prepare()
        self.assertEqual(len(self.turns()),n)
        self.transport.assert_not_called()

    def test_changed_request_code_receipt_and_research_refuse_without_spending(self):
        self.prepare()
        for target,value in [('dependency_hashes',{}),('key_metadata',{})]:
            with patch.object(real,target,return_value=value),self.assertRaises(PermissionError):self.send()
        changed=copy.deepcopy(catalog());next(m for m in changed['methods'] if m['id']=='M66')['review_status']='revoked'
        with patch.object(r2,'catalog',return_value=changed),self.assertRaises(PermissionError):self.send()
        receipt=self.folder/'founder-test-access.json';old=receipt.read_bytes();receipt.write_bytes(old+b' ')
        with self.assertRaises(PermissionError):self.send()
        receipt.write_bytes(old)  # Disposable synthetic fixture only.
        path=self.folder/r2.REQUEST_NAME;path.write_bytes(self.wire+b' ')
        with self.assertRaises(PermissionError):self.send()
        self.transport.assert_not_called()

    def test_failed_r2_send_stays_spent_after_controller_reopen(self):
        self.prepare();self.transport.side_effect=RuntimeError('Synthetic failure only')
        with self.assertRaises(RuntimeError):self.send()
        again=real.controller_for(self.registry,self.policy,real.EvaluationEgress(self.policy))
        with self.assertRaises(BlockingIOError):again.send(self.owner,self.cid,{'ticket_id':self.data['client_request_id'],'request_sha256':self.sha,'consent':True})
        self.transport.assert_called_once()
        self.assertEqual(len(self.turns()),len(self.before['turns'])+1)

    def test_actual_prepare_and_send_routes_keep_review_and_consent_boundary(self):
        Handler=make_handler(self.registry,self.flow,journey=self.journey,conversation_ai=self.ai)
        cookie=''
        def request(path,body=None):
            nonlocal cookie
            payload=json.dumps(body).encode() if body is not None else b''
            headers={'Host':'127.0.0.1:8023','Connection':'close','Origin':'http://127.0.0.1:8023',
                'X-ACC-Storage-Owner':self.owner.id,'X-ACC-Ownership-Manifest':self.registry.catalog()['manifest_sha256']}
            if cookie:headers['Cookie']=cookie
            if body is not None:headers.update({'Content-Type':'application/json','Content-Length':str(len(payload))})
            raw=(('POST' if body is not None else 'GET')+' '+path+' HTTP/1.1\r\n'+''.join(k+': '+v+'\r\n' for k,v in headers.items())+'\r\n').encode()+payload
            class Connection:
                def __init__(self):self.input,self.output=io.BytesIO(raw),bytearray()
                def makefile(self,*args):return self.input
                def sendall(self,value):self.output.extend(value)
            con=Connection();Handler(con,('127.0.0.1',1),SimpleNamespace(server_address=('127.0.0.1',8023)))
            result=bytes(con.output)
            if path=='/onboarding':cookie=next(l.decode().split(': ',1)[1].split(';')[0] for l in result.split(b'\r\n') if l.startswith(b'Set-Cookie:'))
            return int(result.split(b' ',2)[1]),result.split(b'\r\n\r\n',1)[1]
        self.assertEqual(request('/onboarding')[0],200)
        status,script=request('/research-conversation.js');self.assertEqual(status,200)
        self.assertIn(b'globalThis.ACCReviewedEvaluation=',script)
        base='/api/brain-dump/threads/'+self.cid+'/ai'
        status,body=request(base+'/prepare',self.data);self.assertEqual(status,200)
        self.assertEqual(json.loads(body)['request_json'].encode(),self.wire)
        self.assertEqual(request(base+'/prepare',self.data)[0],200)
        self.assertEqual(len(self.turns()),len(self.before['turns'])+1)
        send={'ticket_id':self.data['client_request_id'],'request_sha256':self.sha,'consent':False}
        self.assertEqual(request(base+'/send',send)[0],403);self.transport.assert_not_called()
        send['consent']=True
        self.assertEqual(request(base+'/send',send)[0],200)
        self.assertEqual(request(base+'/send',send)[0],409)
        self.assertEqual(len(self.turns()),len(self.before['turns'])+2)

    def test_no_old_ledger_key_request_or_broader_limits_are_accepted(self):
        for key,value in [('ledger',str(self.folder/real.LEDGER_NAME)),('key_file',str(self.folder/'openai-today.key')),('max_attempts',2),('expires_at','2026-11-07T23:59:00+05:30')]:
            draft=copy.deepcopy(self.record);draft['policy'][key]=value
            with self.subTest(key=key),self.assertRaises((PermissionError,ValueError)):r2.R2EvaluationPolicy(draft,self.folder)
        for key,value in [('request_sha256',real.REQUEST_SHA256),('ticket',{'id':'invented'})]:
            draft=copy.deepcopy(self.record);draft[key]=value
            with self.assertRaises((PermissionError,ValueError)):r2.R2EvaluationPolicy(draft,self.folder)

    def test_client_decorator_uses_reviewed_selection_and_keeps_different_draft(self):
        js=r"""
const assert=require('node:assert/strict');
globalThis.ACCStorageOwners={current:()=> 'founder-test'};
globalThis.ACCReviewedEvaluation=JSON.parse(process.argv[1]);
require('./tools/founder_onboarding/static/conversation-request.js');
let sent=[];const view={owner:'founder-test',journey:{}};
const wrapped=ACCResearchConversation.decorate(async(p,o)=>{sent.push(JSON.parse(o.body));return {};},()=>view,()=> 'old');
(async()=>{const b=ACCReviewedEvaluation,path='/api/brain-dump/threads/'+b.conversation_id+'/ai/prepare';
await assert.rejects(wrapped(path,{method:'POST',body:JSON.stringify({text:b.question+' extra'})}));
assert.equal(sent.length,0);
await wrapped(path,{method:'POST',body:JSON.stringify({text:b.question})});
assert.deepEqual(sent[0].research_selection,b.research_selection);assert.equal(sent.length,1);
})();
"""
        subprocess.run(['node','-e',js,json.dumps(self.ai.client_binding())],cwd=ROOT,check=True,capture_output=True)


if __name__=='__main__':unittest.main()
