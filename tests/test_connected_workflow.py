"""Connected owner workflow using existing evaluator and synthetic HTTP fixtures only."""
import copy,json,hashlib,unittest
from datetime import datetime,timedelta,timezone
from pathlib import Path
from unittest.mock import Mock
import test_owner_routing as fixtures
from test_writing_evaluation import FakeConnection
from test_native_writing import output
from src.owner_routes import make_owner_handler
from src.owner_writing import OwnerShortPosts,PostsActivation,OwnerEvaluation
from src.writing_evaluation import EvaluationGeneration,AttemptLedger,Policy
from src.writing_native import prepare


class ConnectedWritingTests(unittest.TestCase):
    def setUp(self):
        self.f=fixtures.OwnerRoutingTests();self.f.setUp();self.addCleanup(self.f.doCleanups)
        self.db=self.f.registry.owners['early'].db
        self.passages=['I tested the additive migration before changing the real store.',
            'I checked which words were mine before selecting material for writing.',
            'I kept the original draft and duplicated it so I could try another version.']
        with self.db.connect() as con:
            for index,text in enumerate(self.passages,3):
                con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at) VALUES(?, 'shared-native-id',?,'user',?,'text','2026-10-28T00:00:00Z')",('idea-'+str(index),index,text))
        self.credential=Mock(return_value='synthetic-not-real-key')
        self.ledger=AttemptLedger(self.f.folder/'short-allowance.sqlite3',Policy())
        self.connection=FakeConnection({})
        self.service=EvaluationGeneration(self.db,self.ledger,armed=True,credentials=self.credential,connection_factory=lambda:self.connection)
        self.f.host.RequestHandlerClass=make_owner_handler(self.f.registry,short_evaluations={'early':self.service})

    def request(self,path,method='GET',data=None,owner='early',expected=200):
        code,body,_=self.f.request(path,owner,method,data)
        self.assertEqual(code,expected,body);return body

    def approved(self):
        review=self.request('/api/brain-dump/threads/shared-native-id')
        source=self.request('/api/posts/brain-dumps/shared-native-id/permission','POST',{'revision':0,'allow_content':True,'reviewed_source_hash':review['posts_source_review']['source_hash']})
        selected=[t for t in source['turns'] if t['id'].startswith('idea-')]
        return {'source':{'type':'brain_dump_conversation','conversation_id':source['id'],'authorization_revision':source['permission']['revision'],
            'preference_revision':None,'selections':[{'turn_id':t['id'],'start':0,'end':len(t['text']),'expected_text_sha256':hashlib.sha256(t['text'].encode()).hexdigest()} for t in selected]},
            'guidance':'Keep my own language and uncertainty.'}

    def prepared(self):
        data=self.approved();listing=self.request('/api/posts/brain-dumps/shared-native-id/writing-generations');self.assertTrue(listing['availability']['available']);context=self.request('/api/posts/brain-dumps/shared-native-id/prepare-writing','POST',data)
        result=output(context['source'],context['guidance'])
        self.connection.reply={'status':'completed','model':'gpt-6.1-sol','usage':{'input_tokens':500,'output_tokens':400,'total_tokens':900},
            'output':[{'type':'message','content':[{'type':'output_text','text':json.dumps(result)}]}]}
        return {**data,'request_id':'batch','allow_external':True,'context_sha256':context['context_sha256']},context

    def test_actual_owner_route_real_adapter_reaches_durable_editor_without_copying_conversations(self):
        before=self.f.state();data,context=self.prepared()
        batch=self.request('/api/writing-generation','POST',data)
        self.assertEqual(batch['status'],'complete');self.assertEqual(batch['provider'],'ai');self.assertEqual(len(batch['items']),3)
        wire=json.loads(self.connection.requests[0][2]);exposed=json.loads(wire['input'][1]['content'])
        self.assertEqual([m['quote'] for m in exposed['selected_user_messages']],self.passages)
        self.assertNotIn('LATER_ONLY_WORDS',json.dumps(wire));self.assertNotIn('assistant',json.dumps(exposed))
        path='/api/writing/'+batch['items'][0]['draft_id'];draft=self.request(path);original=copy.deepcopy(draft['source_snapshot'])
        saved=self.request(path,'PATCH',{'revision':draft['revision'],'text':'My founder-edited synthetic post.'})
        self.request(path,'PATCH',{'revision':draft['revision'],'text':'A stale edit'},expected=409)
        duplicate=self.request(path+'/duplicate','POST',{'revision':saved['revision']},expected=201)
        self.assertEqual(self.request('/api/writing/'+duplicate['id'])['text'],saved['text'])
        self.assertEqual(self.request(path)['source_snapshot'],original)
        self.assertEqual(self.request('/api/writing-generation','POST',data)['id'],batch['id']);self.assertEqual(len(self.connection.requests),1)
        # A fresh handler retains source, drafts, revisions and allowance evidence.
        self.f.host.RequestHandlerClass=make_owner_handler(self.f.registry,short_evaluations={'early':self.service})
        self.assertEqual(self.request(path)['text'],saved['text']);self.assertEqual(self.ledger.used(),1)
        after=self.f.state()
        for owner in ('history','later','writing'):self.assertEqual(after[owner],before[owner])
        for table in ('conversation_sessions','conversation_turns','daily_sessions'):
            self.assertEqual(after['early']['tables'][table],before['early']['tables'][table])

    def test_no_adapter_is_default_denied_even_when_storage_is_present(self):
        self.f.host.RequestHandlerClass=make_owner_handler(self.f.registry)
        self.request('/api/writing-generation','POST',{},expected=403)
        self.credential.assert_not_called();self.assertEqual(self.ledger.used(),0)

    def test_consent_revocation_prevents_dispatch_through_integrated_route(self):
        data,_=self.prepared()
        self.request('/api/posts/brain-dumps/shared-native-id/permission','POST',{'revision':1,'allow_content':False})
        self.request('/api/writing-generation','POST',data,expected=400)
        self.credential.assert_not_called();self.assertEqual(self.connection.requests,[])

    def test_cross_owner_and_wrong_database_adapters_are_rejected(self):
        data,_=self.prepared();self.request('/api/writing-generation','POST',data,owner='later',expected=403)
        with self.assertRaises(ValueError):OwnerShortPosts(self.f.registry,evaluations={'later':self.service})
        with self.assertRaises(ValueError):OwnerShortPosts(self.f.registry,mock_provider=lambda *_:None,evaluations={'early':self.service})
        self.credential.assert_not_called()

    def test_launcher_evaluator_binds_activation_and_expiry_to_exact_request(self):
        from src.owner_config import digest
        value={'version':1,'owner':'native-later','manifest_sha256':digest(self.f.manifest),
            'expires_at':(datetime.now(timezone.utc)+timedelta(hours=1)).isoformat(),
            'ledger':str(self.ledger.path),'key_file':str(self.f.folder/'unused-credential.txt'),'policy':Policy().terms()}
        activation=PostsActivation(value,digest(self.f.manifest))
        service=OwnerEvaluation(self.db,self.ledger,activation,credentials=self.credential,connection_factory=lambda:self.connection)
        with self.assertRaises(PermissionError):OwnerShortPosts(self.f.registry,evaluations={'early':service})
        inputs=self.approved();context=service.prepare_native(inputs)
        self.assertEqual(context['owner_activation']['owner'],'native-later')
        self.assertNotIn('unused-credential',json.dumps(context['evaluation']['provider_request']))
        self.connection.reply={'status':'completed','model':'gpt-6.1-sol','usage':{'input_tokens':500,'output_tokens':400},
            'output':[{'type':'message','content':[{'type':'output_text','text':json.dumps(output(context['source'],context['guidance']))}]}]}
        batch=service.generate({**inputs,'request_id':'bounded-owner','allow_external':True,'context_sha256':context['context_sha256']})
        self.assertEqual(batch['status'],'complete');self.assertEqual(self.ledger.used(),1)
        activation.expiry=datetime.now(timezone.utc)-timedelta(seconds=1)
        self.assertFalse(service.availability()['available'])
        with self.assertRaises(PermissionError):service.prepare_native(inputs)

    def test_explicit_plan_binds_manifest_owner_expiry_and_existing_policy(self):
        value={'version':1,'owner':'native-later','manifest_sha256':'a'*64,'expires_at':(datetime.now(timezone.utc)+timedelta(hours=1)).isoformat(),
            'ledger':str(self.f.folder/'plan-ledger.sqlite3'),'key_file':str(self.f.folder/'unused-key.txt'),'policy':Policy().terms()}
        plan=PostsActivation(value,'a'*64);self.assertEqual(plan.terms()['maximum_estimate_usd'],.124)
        self.assertFalse(plan.ledger.exists());self.assertFalse(plan.key_file.exists())
        with self.assertRaises(ValueError):PostsActivation(value,'b'*64)
        with self.assertRaises(ValueError):PostsActivation({**value,'owner':'history'},'a'*64)
        with self.assertRaises(ValueError):PostsActivation({**value,'policy':{**value['policy'],'max_attempts':2}},'a'*64)


class CurrentLearnPolicyTests(unittest.TestCase):
    def test_supported_model_one_attempt_policy_and_complete_cost_categories(self):
        import tempfile
        from src.learn_ai import LearnPolicy,MODEL,wire_for
        with tempfile.TemporaryDirectory() as folder:
            data={'version':1,'allowance_id':'one-learn','manifest_sha256':'a'*64,'owners':['native-later'],'model':MODEL,'max_attempts':1,
                'max_request_bytes':40000,'max_output_tokens':2400,'max_tool_calls':1,'max_total_estimate_usd':.10,
                'expires_at':(datetime.now(timezone.utc)+timedelta(hours=1)).isoformat(),'ledger':str(Path(folder)/'not-created.json'),'key_file':str(Path(folder)/'not-read.txt')}
            policy=LearnPolicy(data);self.assertEqual(MODEL,'gpt-6-luna');self.assertEqual(policy.maximum(),.071434)
            self.assertEqual(policy.terms()['cache_write_ceiling_per_million'],.25)
            self.assertEqual(policy.terms()['search_input_tokens_estimate_ceiling'],128000)
            self.assertFalse(policy.ledger.exists());self.assertFalse(policy.key_file.exists())
            with self.assertRaises(ValueError):LearnPolicy({**data,'max_attempts':4})
            wire=json.loads(wire_for({'question':'A synthetic question'}));self.assertEqual(wire['reasoning'],{'effort':'low'})
            self.assertEqual(wire['max_tool_calls'],1);self.assertFalse(wire['store'])

    def test_response_retains_real_same_family_snapshot_and_rejects_model_substitution(self):
        from src.learn_ai import parse_answer
        from test_learn_value import response
        data=response();data['model']='gpt-6-luna-2026-10-01'
        parsed=parse_answer(data);self.assertEqual(parsed['model'],data['model']);self.assertEqual(parsed['requested_model'],'gpt-6-luna')
        data['model']='gpt-6.1-sol'
        with self.assertRaises(ValueError):parse_answer(data)

    def test_usage_preserves_billable_cache_reasoning_counts_without_private_payloads(self):
        from src.learn_ai import usage_counts
        counts=usage_counts({'input_tokens':1000,'output_tokens':400,'secret':'must not persist',
            'input_tokens_details':{'cached_tokens':100,'cache_write_tokens':500,'cache_write_tokens_details':{'ttl_30m_tokens':200,'ttl_12h_tokens':300}},
            'output_tokens_details':{'reasoning_tokens':150}})
        self.assertEqual(counts['cache_write_12h_tokens'],300);self.assertEqual(counts['reasoning_tokens'],150)
        self.assertNotIn('secret',counts);self.assertIsNone(usage_counts({})['input_tokens'])

    def test_allowance_metadata_bootstrap_cannot_load_dotenv_or_inherited_credentials(self):
        import subprocess,sys
        script="""import os
from pathlib import Path
from unittest.mock import patch
from tools import private_acc
os.environ['OPENAI_API_KEY']='synthetic-do-not-use'
os.environ['ACC_AI_MODE']='ai'
original=Path.exists
with patch.object(Path,'exists',lambda p:True if p.name=='.env' else original(p)):
 def inspect(_):
  assert not (private_acc.ROOT/'.env').exists()
  assert os.environ['OPENAI_API_KEY']=='' and os.environ['ACC_AI_MODE']=='offline'
  import src.owner_writing
  print('metadata import is credential-free')
 with patch.object(private_acc,'_main_owners_impl',inspect):private_acc.main_owners(None)
assert os.environ['OPENAI_API_KEY']=='synthetic-do-not-use'
"""
        result=subprocess.run([sys.executable,'-B','-c',script],cwd=Path(__file__).resolve().parent.parent,capture_output=True,text=True,timeout=20)
        self.assertEqual(result.returncode,0,result.stderr);self.assertIn('credential-free',result.stdout)

    def test_guard_allows_only_declared_metadata_ledger_and_no_external_network(self):
        import subprocess,sys,tempfile
        script="""import sqlite3,sys,socket
from pathlib import Path
from tools.private_owners_runtime import offline_runtime
root=Path(sys.argv[1]);sources=[root/(str(i)+'.sqlite3') for i in range(4)];backups=[root/('backup'+str(i)+'.sqlite3') for i in range(4)]
ledger=root/'approved-ledger.sqlite3'
with offline_runtime(sources,backups=backups,writing_ledgers=(ledger,)):
 with sqlite3.connect(ledger) as con:con.execute('CREATE TABLE synthetic_metadata(id TEXT)')
 try:sqlite3.connect(root/'unapproved.sqlite3');raise AssertionError('undeclared DB allowed')
 except RuntimeError:pass
 try:socket.getaddrinfo('example.invalid',443);raise AssertionError('external DNS allowed')
 except RuntimeError:pass
print('exact ledger only; network denied')
"""
        with tempfile.TemporaryDirectory() as folder:
            result=subprocess.run([sys.executable,'-B','-c',script,folder],cwd=Path(__file__).resolve().parent.parent,capture_output=True,text=True,timeout=20)
            self.assertEqual(result.returncode,0,result.stderr);self.assertIn('network denied',result.stdout)


if __name__=='__main__':unittest.main()
