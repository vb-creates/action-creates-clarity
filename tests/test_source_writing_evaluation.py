"""Only new writing-binding cases; disposable synthetic stores, no transport/key."""
import copy
import hashlib
import json
import unittest
from datetime import timedelta
from unittest.mock import Mock,patch

from tests import test_r2_evaluation_binding as fixtures
from tools.founder_onboarding import writing_evaluation as writing,real_evaluation as real
from tools.founder_onboarding.r2_evaluation import capture_baseline
from tools.founder_onboarding.source_context import SourceContext,now
from tools.founder_onboarding.conversation_ai import serialize_context,catalog
from src.owner_config import digest


class SourceWritingBindingTests(unittest.TestCase):
    def setUp(self):
        self.f=fixtures.R2BindingTests('runTest');self.addCleanup(self.f.doCleanups);self.f.setUp()
        self.owner,self.journey,self.folder,self.cid=self.f.owner,self.f.journey,self.f.folder,self.f.cid
        self.sources=SourceContext(self.owner)
        text='\n'*15+'## Writing principle\n\nA real marketing source import is useful writing material.\n\nOne short post, no invented events.\n\n'
        review=self.sources.review(self.owner,{'filename':'synthetic-writing.md','text':text,'kind':'project_file',
            'original_url':'','source_id':None,'expected_revision':0})
        self.sources.approve(self.owner,{'review_token':review['review_token'],
            'sections':[{'id':review['sections'][0]['id'],'role':'approved_decision'}],
            'valid_days':1,'confirmed':True,'request_id':'synthetic-source'})
        self.question='Help me write one short X post from this real marketing source import.'
        selected=self.sources.for_question(self.owner,self.question);self.entry=selected['entries'][0]
        baseline=capture_baseline(self.owner,self.journey,self.cid);state=baseline['personal_state']
        context={'confirmed_profile':state['confirmed_profile'],'effective_objective':state['effective_objective'],
            'personal_discoveries':state['personal_discoveries'],'confirmed_outcomes':state['confirmed_outcomes'],
            'completion_corrections':state['completion_corrections'],'pending_activities':[],'recorded_notes':[],
            'context_limits':{'discovery_review_epoch':state['review_epoch']},'research_approaches':[],
            'evaluation_question':{'text':self.question,'provenance':'Synthetic fixture only, not real founder context'},
            'authorized_source_context':selected}
        self.wire=serialize_context(context,1200);self.sha=hashlib.sha256(self.wire).hexdigest()
        for name,value in [('REQUEST_SHA256',self.sha),('REQUEST_BYTES',len(self.wire)),
                ('SOURCE_ID',self.entry['source_id']),('EXCERPT_SHA256',self.entry['section_sha256'])]:
            p=patch.object(writing,name,value);p.start();self.addCleanup(p.stop)
        (self.folder/writing.REQUEST_NAME).write_bytes(self.wire)
        self.record=copy.deepcopy(self.f.record)
        self.record.update(version=3,enabled=True,pricing_revision=writing.PRICING_REVISION,
            request_sha256=self.sha,request_bytes=len(self.wire),baseline=baseline,
            research_trace={'catalog_sha256':catalog()['catalog_sha256'],'methods':[]},
            code_dependencies=real.dependency_hashes())
        self.record['policy'].update(allowance_id='synthetic-writing-only',ledger=str(self.folder/writing.LEDGER_NAME))
        self.policy=writing.WritingEvaluationPolicy(self.record,self.folder,approval_sha256=digest(self.record))
        self.ledger=real.prepare_allowance(self.policy,self.owner,self.journey)
        self.transport=Mock(side_effect=AssertionError('No response or provider calls in binding preparation tests'))
        self.ai=writing.WritingEvaluation(self.policy,self.ledger,journey=self.journey,armed=True,transport=self.transport)
        self.ai.key_reader=Mock(side_effect=AssertionError('No credential read'))
        self.data={'client_request_id':'one-source-writing-question','text':self.question,'input_method':'text',
            'research_selection':copy.deepcopy(self.policy.choice)}
        self.old_r2=self.f.policy.ledger.read_bytes()
        self.before=self.owner.native.get_brain_dump_thread(self.cid)['turns']

    def prepare(self):return self.ai.prepare(self.owner,self.cid,self.data)
    def send(self,**kwargs):return self.ai.send(self.owner,self.cid,{'ticket_id':self.data['client_request_id'],'request_sha256':self.sha,'consent':True,**kwargs})
    def assert_no_use(self):
        self.transport.assert_not_called();self.ai.key_reader.assert_not_called()
        with self.ledger.locked() as state:self.assertEqual(self.ledger.used(state),0)
        self.assertEqual(self.f.policy.ledger.read_bytes(),self.old_r2)

    def test_disabled_record_and_wrong_approval_cannot_activate(self):
        draft=copy.deepcopy(self.record);draft['enabled']=False
        policy=writing.WritingEvaluationPolicy(draft,self.folder)
        with self.assertRaises(PermissionError):policy.active()
        with self.assertRaises(PermissionError):writing.WritingEvaluationPolicy(draft,self.folder,approval_sha256=digest(draft))
        with self.assertRaises(PermissionError):writing.WritingEvaluationPolicy(self.record,self.folder,approval_sha256='0'*64)
        self.assertEqual(self.owner.native.get_brain_dump_thread(self.cid)['turns'],self.before)
        self.assert_no_use()

    def test_exact_genuine_fixture_turn_binds_source_aware_wire_without_sending(self):
        result=self.prepare();self.assertEqual(result['request_json'].encode(),self.wire)
        self.assertEqual(result['context']['authorized_source_context']['entries'],[self.entry])
        self.assertEqual(self.prepare()['ticket'],result['ticket'])
        self.assertEqual(len(self.owner.native.get_brain_dump_thread(self.cid)['turns']),len(self.before)+1)
        self.assert_no_use()

    def test_source_revocation_after_preview_refuses_before_spend(self):
        self.prepare()
        self.sources.withdraw(self.owner,{'source_id':self.entry['source_id'],'expected_revision':1,
            'status':'revoked','confirmed':True,'request_id':'withdraw'})
        with self.assertRaises(BlockingIOError):self.send()
        self.assert_no_use()

    def test_source_expiry_and_policy_expiry_refuse_before_spend(self):
        self.prepare()
        with patch('tools.founder_onboarding.source_context.now',return_value=now()+timedelta(days=2)),self.assertRaises(BlockingIOError):self.send()
        with patch.object(real,'stamp',return_value=writing.PRICING_EXPIRY),self.assertRaises(PermissionError):self.send()
        self.assert_no_use()

    def test_changed_owner_question_source_choice_or_context_refuses(self):
        for delta in ({'text':self.question+' '},{'research_selection':{**self.policy.choice,'method_ids':['M66']}}):
            with self.assertRaises(PermissionError):self.ai.prepare(self.owner,self.cid,{**self.data,**delta})
        with self.assertRaises(PermissionError):self.ai.prepare(self.f.registry.owners['preview-native-two'],self.cid,self.data)
        self.journey.context.append('note',{'kind':'note','text':'Changed synthetic confirmed context'},'new-note')
        with self.assertRaises(BlockingIOError):self.prepare()
        self.assertEqual(self.owner.native.get_brain_dump_thread(self.cid)['turns'],self.before)
        self.assert_no_use()

    def test_pending_turn_identity_and_missing_consent_refuse(self):
        prepared=self.prepare()
        for key in ('attempt_id','user_turn_id'):
            with self.assertRaises(BlockingIOError):self.ai.matches({**prepared['ticket'],key:'changed'},self.owner,self.cid)
        with self.assertRaises(PermissionError):self.send(consent=False)
        self.assert_no_use()

    def test_changed_source_text_or_request_body_refuses(self):
        self.prepare()
        current=copy.deepcopy(self.policy.context['authorized_source_context']);current['entries'][0]['text']='Changed source text'
        with patch.object(self.ai.source_context,'for_question',return_value=current),self.assertRaises(BlockingIOError):self.send()
        (self.folder/writing.REQUEST_NAME).write_bytes(self.wire+b' ')
        with self.assertRaises(PermissionError):self.send()
        self.assert_no_use()


if __name__=='__main__':unittest.main()
