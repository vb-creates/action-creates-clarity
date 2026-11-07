"""Focused regressions for the founder's first daily-use failure; synthetic only."""
import unittest
from src.owner_config import digest
from src.project_history import HistoryPolicy, ProjectHistory, CODEX_PROJECT
from src.project_history_evidence import ProjectHistoryEvidence
from src.notion_context import Unavailable
from tools.acc_context_hook import publish_event, ROOT
import test_daily_shared_context as fixtures
from test_daily_shared_context import PAGE


class DailyContextReliabilityTests(unittest.TestCase):
    def setUp(self):
        self.fixture=fixtures.DailyContextTests();self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.source=self.fixture.source;self.client=self.fixture.client;self.owner=self.fixture.f.owner

    def pages(self,text='ACC source page. '*100):
        original=self.client.call
        ids=[PAGE,'33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444']
        def call(name,args):
            if name=='search':return {'results':[{'id':identity,'title':'ACC'} for identity in ids]}
            if name=='fetch':return {'id':args['id'],'title':'ACC','text':text}
            return original(name,args)
        self.client.call=call
        return ids,call

    def test_later_page_timeout_keeps_fresh_pages_and_explicit_partial_coverage(self):
        ids,original=self.pages()
        def call(name,args):
            if name=='fetch' and args['id']==ids[-1]:raise Unavailable('request_timeout')
            return original(name,args)
        self.client.call=call
        result=self.source.for_request(self.owner,{'id':'partial','text':'ACC'})
        self.assertEqual(len(result['entries']),2)
        self.assertTrue(any('Partial retrieval' in item for item in result['missing_connections']))
        self.assertTrue(self.source.option(self.owner)['connected'])

    def test_retrieval_failure_does_not_invent_a_lost_sign_in_or_leak_raw_error(self):
        self.source.last={'available':True,'connected':True}
        self.client.open=lambda:(_ for _ in ()).throw(Unavailable('request_timeout'))
        result=self.source.for_request(self.owner,{'id':'timeout','text':'ACC'})
        self.assertEqual(result['failure_code'],'request_timeout')
        self.assertTrue(result['connected']);self.assertFalse(result['available'])
        self.assertNotIn('connect under',result['notice'])
        self.client.open=lambda:(_ for _ in ()).throw(RuntimeError('PRIVATE_UPSTREAM_PAYLOAD'))
        result=self.source.for_request(self.owner,{'id':'unknown','text':'ACC'})
        self.assertNotIn('PRIVATE_UPSTREAM',str(result))
        self.assertEqual(result['failure_code'],'local_validation_failed')

    def test_actual_sign_in_failure_is_distinguished(self):
        self.source.last={'available':True,'connected':True}
        self.client.open=lambda:(_ for _ in ()).throw(Unavailable('sign_in_required'))
        result=self.source.for_request(self.owner,{'id':'signed-out','text':'ACC'})
        self.assertFalse(result['connected']);self.assertIn('needs sign-in',result['notice'])

    def test_verified_workspace_remains_connected_when_the_later_search_times_out(self):
        original=self.client.call
        self.client.call=lambda name,args:(_ for _ in ()).throw(Unavailable('request_timeout')) if name=='search' else original(name,args)
        result=self.source.for_request(self.owner,{'id':'search-timeout','text':'ACC'})
        self.assertTrue(result['connected']);self.assertFalse(result['available'])

    def test_unicode_envelope_budget_omits_optional_pages_instead_of_all_context(self):
        self.pages('\U0001f680'*1500)
        result=self.source.for_request(self.owner,{'id':'unicode','text':'ACC'})
        self.assertEqual(result['kind'],'project_context_envelope')
        self.assertGreater(len(result['entries']),0)
        self.assertTrue(any('context_byte_bound' in item for item in result['missing_connections']))

    def test_latest_delivered_codex_report_survives_older_keyword_dominance(self):
        value={**self.fixture.fixture.value,'source_id':'codex-reliability','source_kind':'codex_project',
            'source_project_id':CODEX_PROJECT,'worktree':str(ROOT)}
        history=ProjectHistory(self.owner,HistoryPolicy(value,digest(value),'a'*64,reader=lambda:value))
        def publish(turn,text):
            publish_event(history,{'hook_event_name':'Stop','cwd':str(ROOT),'session_id':'actual-session',
                'turn_id':turn,'last_assistant_message':text})
        for index in range(5):publish('old-'+str(index),'ACC implementation status '*30)
        publish('new','Notion retrieval is connected; the first daily-use correction is still pending activation.')
        result=ProjectHistoryEvidence(history).for_request(self.owner,{'id':'latest','text':'ACC implementation status','created_at':self.fixture.fixture.updated})
        self.assertIn('Notion retrieval',result['entries'][0]['text'])
        self.assertEqual(result['entries'][0]['data']['capture_mode'],'captured_event')
        self.assertEqual(result['entries'][0]['data']['verification'],'source_transcript')
        self.assertLessEqual(len(result['entries']),4)

    def test_protocol_metadata_reuse_does_not_read_credentials_or_pages_on_open(self):
        from src.notion_context import NotionMCP, READ_TOOLS
        from unittest.mock import Mock
        store=Mock();transport=Mock()
        client=NotionMCP(store,transport=transport)
        client.tools={name:{'name':'notion-'+name.replace('_','-')} for name in READ_TOOLS}
        client.session='synthetic-session'
        client.open()
        store.load.assert_not_called();transport.assert_not_called()
        self.assertIsNotNone(client.deadline)


class SubscriptionUsageReliabilityTests(unittest.TestCase):
    def test_repeated_preparation_connect_skips_duplicate_metadata_but_before_send_refreshes(self):
        from test_subscription_ai import SubscriptionTests
        fixture=SubscriptionTests();fixture.setUp();self.addCleanup(fixture.doCleanups)
        fixture.connect();before=len(fixture.runtime.rpc.calls)
        fixture.runtime.connect()
        self.assertEqual(len(fixture.runtime.rpc.calls),before)
        fixture.service.before_send()
        self.assertGreater(len(fixture.runtime.rpc.calls),before)
        self.assertFalse(any(name=='turn/start' for name,_ in fixture.runtime.rpc.calls))

    def test_supported_last_turn_token_usage_is_persisted_without_inference(self):
        from test_subscription_ai import SubscriptionTests
        fixture=SubscriptionTests();fixture.setUp();self.addCleanup(fixture.doCleanups)
        fixture.connect()
        fixture.runtime.rpc.injected={'method':'thread/tokenUsage/updated','params':{'threadId':'thread','turnId':'turn',
            'tokenUsage':{'last':{'inputTokens':1200,'outputTokens':80,'totalTokens':1280}}}}
        preview=fixture.service.prepare(fixture.owner,'one',{'client_request_id':'usage','text':'ACC','input_method':'text'})
        result=fixture.service.send(fixture.owner,'one',{'ticket_id':preview['ticket']['id'],
            'request_sha256':preview['ticket']['request_sha256'],'consent':True})
        self.assertEqual(result['conversation']['turns'][-1]['api_usage']['input_tokens'],1200)
        self.assertEqual(result['conversation']['turns'][-1]['api_usage']['total_tokens'],1280)
