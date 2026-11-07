"""One-request runtime contract, synthetic keys/transport and fresh owners only."""
import copy
import hashlib
import io
import json
import re
import shutil
import subprocess
import sys
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from tools.hosted_runtime import bootstrap
with bootstrap():
    from tools.founder_onboarding import real_evaluation as real
    from tools.founder_onboarding.runtime import private_directory, create_owners, make_handler
    from tools.founder_onboarding.growth import Context, ManualFlow, GOALS, PACES
    from tools.founder_onboarding.conversation_ai import fixture_controller
    from tools.founder_onboarding.install_evaluation_key import Windows, check_acl
    from src.native_ai import Policy, canonical
    from src.owner_config import digest
    from src.private_storage import code_hashes
from tests.test_research_conversation import SELECT

ROOT = Path(__file__).resolve().parents[1]
FAKE_KEY = bytearray(b'sk-proj-SYNTHETIC-NOT-A-REAL-CREDENTIAL-' + b'x' * 60)
NOW = datetime(2026, 11, 5, 6, tzinfo=timezone.utc)


class RealAdvisoryTests(unittest.TestCase):
    def setUp(self):
        self.scope = bootstrap(); self.scope.__enter__(); self.addCleanup(self.scope.__exit__, None, None, None)
        for target in ('src.native_ai.stamp', 'tools.founder_onboarding.real_evaluation.stamp'):
            clock = patch(target, return_value=NOW); clock.start(); self.addCleanup(clock.stop)
        self.folder = private_directory(ROOT / '.tmp'); self.addCleanup(self.remove_fixture)
        self.registry = create_owners(self.folder); self.addCleanup(self.close_owners)
        self.owner = self.registry.owners['founder-test']; self.cid = 'founder-onboarding-confirmation'
        context = Context(self.owner); flow = ManualFlow(context); self.flow=flow; answers = flow.public()['answers']
        answers.update(name='Synthetic evaluation', goals=[GOALS[1], GOALS[2]], interests=['Design','Learning'], inspirations=[], resources=[])
        answers['growth'] = {'days':60,'pace':'Modest','targets':PACES['Modest'].copy()}
        flow.update({'answers':answers,'revision':0,'request_id':'draft'})
        flow.confirm({'confirmed':True,'revision':1,'request_id':'confirm'})
        fixture = fixture_controller(self.registry, self.folder); fixture.journey.start({'start':True})
        self.journey = fixture.journey
        self.data = json.loads(subprocess.check_output(['node','-e',SELECT],cwd=ROOT,input=json.dumps({
            'view':self.journey.view(),'question':'What should I work on today?','id':'one-synthetic-request'}).encode()))
        prepared = fixture.prepare(self.owner,self.cid,self.data)
        payload = json.loads(prepared['request_json']); state = json.loads(payload['input'][1]['content'])
        state['runtime_facts']['fixture'] = False; payload['input'][1]['content'] = canonical(state)
        self.wire = canonical(payload).encode()
        for name, value in (('REQUEST_SHA256',hashlib.sha256(self.wire).hexdigest()),('REQUEST_BYTES',len(self.wire))):
            item = patch.object(real,name,value); item.start(); self.addCleanup(item.stop)
        (self.folder / real.REQUEST_NAME).write_bytes(self.wire)
        windows = Windows(); sid = check_acl(windows.sddl(self.folder))
        windows.write_new(self.folder / real.FILENAME, bytearray(FAKE_KEY), sid)
        ticket = copy.deepcopy(prepared['ticket']); ticket['request_sha256'] = real.REQUEST_SHA256
        self.record = {'version':1,'enabled':True,'pricing_revision':real.PRICING_REVISION,
            'policy':{'version':1,'allowance_id':'one-synthetic-evaluation','manifest_sha256':self.registry.catalog()['manifest_sha256'],
                'owners':['founder-test'],'model':'gpt-6.1-sol','max_attempts':1,'max_request_bytes':32000,
                'max_output_tokens':1200,'max_total_estimate_usd':.20,'expires_at':real.PRICING_EXPIRY.isoformat(),
                'ledger':str(self.folder/real.LEDGER_NAME),'key_file':str(self.folder/real.FILENAME)},
            'request_sha256':real.REQUEST_SHA256,'request_bytes':real.REQUEST_BYTES,'ticket':ticket,
            'key_metadata':real.key_metadata(self.folder),'source_identity':self.owner.db._identity,
            'receipt_file_sha256':hashlib.sha256((self.folder/'founder-test-access.json').read_bytes()).hexdigest(),
            'code_dependencies':real.dependency_hashes(),'production_code_map_sha256':digest(code_hashes())}
        self.policy = self.policy_for(self.record)
        self.calls = []; self.egress = real.EvaluationEgress(self.policy)
        self.ledger = real.prepare_allowance(self.policy,self.owner,self.journey)
        self.ai = real.FrozenEvaluation(self.policy,self.ledger,journey=self.journey,armed=True,egress=self.egress,transport=self.transport)

    def policy_for(self, record):
        return real.EvaluationPolicy(record,self.folder,approval_sha256=digest(record))

    def close_owners(self):
        for owner in self.registry.owners.values():
            pin = getattr(owner.db,'_readonly_pin',None)
            if pin:pin.close()

    def remove_fixture(self):
        if self.folder.parent != ROOT/'.tmp' or not re.fullmatch(r'founder-onboarding-[0-9a-f]{32}',self.folder.name):
            raise AssertionError('Only this newly created synthetic folder may be removed')
        shutil.rmtree(self.folder)

    def send(self, **overrides):
        return self.ai.send(self.owner,self.cid,{'ticket_id':self.record['ticket']['id'],
            'request_sha256':real.REQUEST_SHA256,'consent':True,**overrides})

    def transport(self, wire, fence):
        self.assertEqual(wire,self.wire)
        with self.ledger.locked() as state:
            self.assertTrue(state['tickets'][self.record['ticket']['id']]['spent'])
        self.egress.resolved([(2,1,0,'',('203.0.113.1',443))])
        self.assertTrue(self.egress.permits_connect(('203.0.113.1',443)))
        with fence() as key:self.assertEqual(key.encode(),FAKE_KEY)
        self.calls.append(wire)
        context=json.loads(json.loads(wire)['input'][1]['content'])
        response={'reply':'Choose one attainable artifact from your recorded commitments and review what happens.',
            'follow_up_question':None,'insight_proposal':None,'business_action':None,
            'used_approaches':[context['research_approaches'][0]['ref']]}
        return {'model':'gpt-6.1-sol','status':'completed','output':[{'type':'message','content':[{'type':'output_text','text':canonical(response)}]}]}

    def test_valid_existing_preparation_and_one_reply_preserve_turn_and_completion_state(self):
        before=self.owner.native.get_brain_dump_thread(self.cid)
        result=self.ai.prepare(self.owner,self.cid,self.data)
        self.assertEqual(result['request_json'].encode(),self.wire)
        self.assertEqual(len(result['conversation']['turns']),len(before['turns']))
        self.assertEqual(self.ai.status(self.owner)['billing'],'research_api_evaluation')
        saved=self.send();self.assertEqual(saved['mode'],'ai');self.assertEqual(len(self.calls),1)
        self.assertEqual(saved['conversation']['turns'][-1]['model'],'gpt-6.1-sol')
        self.assertEqual(self.journey.view()['completed'],[])
        with self.assertRaises(BlockingIOError):self.send()

    def test_missing_consent_or_wrong_hash_never_reads_key_or_calls_transport(self):
        with patch.object(self.egress,'read_key',side_effect=AssertionError('No key read')):
            with self.assertRaises(PermissionError):self.send(consent=False)
            with self.assertRaises(PermissionError):self.send(request_sha256='0'*64)
        self.assertEqual(self.calls,[])
        with self.ledger.locked() as state:self.assertFalse(state['tickets'][self.record['ticket']['id']]['spent'])

    def test_changed_context_refuses_before_spend(self):
        self.journey.note({'text':'Synthetic corrected decision.','kind':'decision','request_id':'correction'})
        with self.assertRaises((BlockingIOError,PermissionError)):self.send()
        self.assertEqual(self.calls,[])
        with self.ledger.locked() as state:self.assertFalse(state['tickets'][self.record['ticket']['id']]['spent'])

    def test_paused_turn_refuses_without_assistant_insertion(self):
        self.owner.native.set_brain_dump_paused(self.cid,True)
        before=self.owner.native.get_brain_dump_thread(self.cid)['turns']
        with self.assertRaises((BlockingIOError,PermissionError)):self.send()
        self.assertEqual(self.calls,[])
        self.assertEqual(self.owner.native.get_brain_dump_thread(self.cid)['turns'],before)

    def test_failed_request_remains_spent_after_reopen_and_no_retry(self):
        attempts=[]
        def failed(wire,fence):attempts.append(True);raise RuntimeError('Synthetic transport failure')
        self.ai.transport=failed
        with self.assertRaises(RuntimeError):self.send()
        self.ai=real.FrozenEvaluation(self.policy,real.AllowanceLedger(self.policy),journey=self.journey,armed=True,transport=self.transport,egress=self.egress)
        with self.assertRaises(BlockingIOError):self.send()
        with self.assertRaises(PermissionError):real.prepare_allowance(self.policy,self.owner,self.journey)
        self.assertEqual(len(attempts),1)
        self.assertEqual(self.owner.native.get_brain_dump_thread(self.cid)['turns'][-1]['speaker'],'user')

    def test_expired_or_unarmed_policy_cannot_send(self):
        with patch.object(real,'stamp',return_value=real.PRICING_EXPIRY):
            with self.assertRaises(PermissionError):self.send()
        self.ai.real_armed=False
        with self.assertRaises(PermissionError):self.send()
        draft=copy.deepcopy(self.record);draft['enabled']=False
        disabled=real.EvaluationPolicy(draft,self.folder)
        with self.assertRaises(PermissionError):disabled.active()
        with self.assertRaises(PermissionError):real.EvaluationPolicy(draft,self.folder,approval_sha256=digest(draft))
        self.assertEqual(self.calls,[])

    def test_other_owner_or_legacy_key_is_refused(self):
        with self.assertRaises(PermissionError):self.ai.send(self.registry.owners['preview-native-two'],self.cid,{})
        bad=copy.deepcopy(self.record);bad['policy']['key_file']=str(self.folder/'openai-today.key')
        with self.assertRaises(PermissionError):self.policy_for(bad)
        self.assertEqual(self.calls,[])

    def test_changed_credential_metadata_or_frozen_bytes_is_refused(self):
        with patch.object(real,'key_metadata',return_value={**self.record['key_metadata'],'mtime_ns':0}):
            with self.assertRaises(PermissionError):self.send()
        (self.folder/real.REQUEST_NAME).write_bytes(self.wire+b' ')
        with self.assertRaises(PermissionError):self.send()
        self.assertEqual(self.calls,[])

    def test_egress_and_key_read_are_closed_without_consented_scope(self):
        self.assertFalse(self.egress.permits_dns('api.openai.com',443))
        self.assertFalse(self.egress.permits_connect(('203.0.113.1',443)))
        with self.assertRaises(PermissionError):self.egress.read_key()
        with self.egress.scope():
            self.assertFalse(self.egress.permits_dns('api.x.com',443))
            self.assertFalse(self.egress.permits_connect(('203.0.113.2',443)))
            self.egress.resolved([(2,1,0,'',('203.0.113.1',443))])
            self.assertTrue(self.egress.permits_connect(('203.0.113.1',443)))
            self.assertFalse(self.egress.permits_connect(('203.0.113.1',443)))

    def test_fresh_pricing_does_not_renew_production_policy(self):
        self.policy.active()
        with self.assertRaises(PermissionError):Policy(self.record['policy']).active()
        self.assertEqual(self.policy.maximum(),.19248)
        self.assertEqual(self.policy.terms()['pricing_revision'],real.PRICING_REVISION)

    def test_review_digest_limits_and_request_pins_cannot_be_broadened(self):
        with self.assertRaises(PermissionError):real.EvaluationPolicy(self.record,self.folder,approval_sha256='0'*64)
        disabled=real.EvaluationPolicy(self.record,self.folder)
        with self.assertRaises(PermissionError):disabled.active()
        for field,value in (('max_attempts',2),('max_total_estimate_usd',.30),('max_request_bytes',33000),('max_output_tokens',1300)):
            bad=copy.deepcopy(self.record);bad['policy'][field]=value
            with self.subTest(field=field),self.assertRaises((ValueError,PermissionError)):self.policy_for(bad)
        bad=copy.deepcopy(self.record);bad['request_sha256']='0'*64
        with self.assertRaises(PermissionError):self.policy_for(bad)

    def test_revoke_and_changed_code_fail_before_transport(self):
        with patch.object(real,'dependency_hashes',return_value={}):
            with self.assertRaises(PermissionError):self.send()
        self.ai.revoke(self.owner,self.cid,{'ticket_id':self.record['ticket']['id']})
        with self.assertRaises(BlockingIOError):self.send()
        self.assertEqual(self.calls,[])

    def test_concurrent_sends_and_restart_admit_only_one_attempt(self):
        def attempt():
            try:self.send();return 'saved'
            except BlockingIOError:return 'refused'
        with ThreadPoolExecutor(max_workers=2) as pool:results=list(pool.map(lambda _:attempt(),range(2)))
        self.assertEqual(sorted(results),['refused','saved']);self.assertEqual(len(self.calls),1)
        reopened=real.controller_for(self.registry,self.policy,real.EvaluationEgress(self.policy))
        self.assertFalse(reopened.status(self.owner)['available'])

    def test_startup_refuses_missing_allowance_without_recreating_it(self):
        self.policy.ledger.rename(self.folder/'interrupted-synthetic-allowance.json')
        with self.assertRaises(ValueError):real.controller_for(self.registry,self.policy,self.egress)
        self.assertFalse(self.policy.ledger.exists())
        self.assertEqual(self.calls,[])

    def test_default_runtime_audit_blocks_synthetic_network_and_key_open_events(self):
        # sys.audit simulates the event BEFORE any OS network/file operation.
        # Child lifetime confines the irreversible process audit hook.
        code="""
import sys
from tools.founder_onboarding.runtime import install_isolation
from pathlib import Path
install_isolation(Path(sys.argv[1]),[])
events=[('socket.getaddrinfo',('api.openai.com',443,0,0,0)),
 ('socket.gethostbyname',('api.openai.com',)),('socket.gethostbyaddr',('203.0.113.1',)),
 ('socket.getnameinfo',(('203.0.113.1',443),0)),('socket.connect',(None,('203.0.113.1',443))),
 ('open',(str(Path(sys.argv[1])/'old.key'),'r',0))]
for event,args in events:
 try:sys.audit(event,*args)
 except RuntimeError:pass
 else:raise AssertionError('Unarmed event was admitted')
print('six synthetic audit events refused; no OS network or key operation')
"""
        result=subprocess.check_output([sys.executable,'-B','-c',code,str(self.folder)],cwd=ROOT,text=True)
        self.assertIn('six synthetic audit events refused',result)

    def test_http_review_never_sends_and_requires_consent_for_the_exact_ticket(self):
        Handler=make_handler(self.registry,self.flow,journey=self.journey,conversation_ai=self.ai)
        class Connection:
            def __init__(self,raw):self.raw,self.output=io.BytesIO(raw),bytearray()
            def makefile(self,*args):return self.raw
            def sendall(self,value):self.output.extend(value)
        cookie=''
        def request(path,body=None):
            data=json.dumps(body).encode() if body is not None else b''
            headers={'Host':'127.0.0.1:8023','Connection':'close','Origin':'http://127.0.0.1:8023',
                'X-ACC-Storage-Owner':self.owner.id,'X-ACC-Ownership-Manifest':self.registry.catalog()['manifest_sha256']}
            if cookie:headers['Cookie']=cookie
            if body is not None:headers.update({'Content-Type':'application/json','Content-Length':str(len(data))})
            raw=(('POST' if body is not None else 'GET')+' '+path+' HTTP/1.1\r\n'+''.join(k+': '+v+'\r\n' for k,v in headers.items())+'\r\n').encode()+data
            con=Connection(raw);Handler(con,('127.0.0.1',1),SimpleNamespace(server_address=('127.0.0.1',8023)))
            output=bytes(con.output);return int(output.split(b' ',2)[1]),output
        status,raw=request('/onboarding');self.assertEqual(status,200)
        cookie=next(line.decode().split(': ',1)[1].split(';')[0] for line in raw.split(b'\r\n') if line.startswith(b'Set-Cookie:'))
        base='/api/brain-dump/threads/'+self.cid+'/ai'
        status,raw=request(base);self.assertEqual(status,200)
        review=json.loads(raw.split(b'\r\n\r\n',1)[1]);self.assertEqual(review['preview']['request_json'].encode(),self.wire)
        self.assertEqual(self.calls,[])
        value={'ticket_id':self.record['ticket']['id'],'request_sha256':real.REQUEST_SHA256,'consent':False}
        self.assertEqual(request(base+'/send',value)[0],403)
        value['consent']=True
        self.assertEqual(request(base+'/send',value)[0],200)
        self.assertEqual(request(base+'/send',value)[0],409)
        self.assertEqual(len(self.calls),1)


if __name__=='__main__':unittest.main()
