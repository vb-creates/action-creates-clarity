"""Synthetic combined ACC memory/Codex/Notion flow; no provider or credentials."""
import copy
import hashlib
import json
import threading
import unittest
from urllib.parse import parse_qs, urlencode, urlsplit
from unittest.mock import Mock, patch

import test_project_history as fixtures
from src.owner_config import digest
from src.project_history import HistoryPolicy,ProjectHistory,CODEX_PROJECT
from src.project_history_evidence import ProjectHistoryEvidence
from src.notion_context import NotionContext,NotionMCP,Unavailable,page_id,ENDPOINT
from src.notion_context import protect,request
from src.subscription_ai import SubscriptionPolicy
from src.subscription_ai import SubscriptionAI
from src.codex_plan_runtime import CodexPlanRuntime
from test_subscription_ai import policy_value,FakeRPC
from src.native_ai import AllowanceLedger,canonical
from tools.acc_context_hook import publish_event,native_context,ROOT

WORKSPACE="11111111-1111-4111-8111-111111111111"
PAGE="22222222-2222-4222-8222-222222222222"


class FakeNotion:
    def __init__(self):
        self.lock=threading.RLock();self.calls=[];self.workspace=WORKSPACE
        self.text="ACC launch priority: invite five builders before adding more features."
        self.access="available";self.fail=False
    def open(self):
        self.calls.append("open")
        if self.fail:raise Unavailable("synthetic_disconnect")
    def call(self,name,args):
        self.calls.append(name)
        if name=="get_self":return {"workspace":{"id":self.workspace}}
        if name=="get_tool_access":return {"current_tool_access":{key:{"status":self.access} for key in ("search","fetch")}}
        if name=="search":return {"results":[{"id":PAGE,"title":"ACC launch"}]}
        if name=="fetch":return {"id":PAGE,"title":"ACC launch","text":self.text,"page_last_edited_at":"2026-10-20T00:00:00Z"}
        raise AssertionError("No write tools")


class DailyContextTests(unittest.TestCase):
    def setUp(self):
        self.fixture=fixtures.ProjectHistoryTests();self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.f=self.fixture.f
        self.value={**self.fixture.value,"source_kind":"notion_workspace","source_id":"notion-current",
            "source_project_id":WORKSPACE,"credential_store":r"C:\Private\ACC\notion.dpapi",
            "expires_at":"2099-01-01T00:00:00Z"}
        self.policy=HistoryPolicy(self.value,digest(self.value),"a"*64,reader=lambda:self.value)
        self.history=ProjectHistory(self.f.owner,self.policy)
        self.client=FakeNotion();self.clock=[100.0]
        self.source=NotionContext(self.history,self.client,clock=lambda:self.clock[0])
        self.f.service.notion_context=self.source

    def enable_memory(self):
        value={**policy_value(self.f.folder),"version":3,"experience":"daily","remember_native_history":True,
               "ledger":str(self.f.folder/'memory-allowance.json')}
        policy=SubscriptionPolicy(value);AllowanceLedger.create(policy)
        runtime=CodexPlanRuntime(policy,rpc_factory=FakeRPC)
        self.f.service=SubscriptionAI(policy,AllowanceLedger(policy),runtime,notion_context=self.source)
        self.f.service.connection_action(self.f.owner,{'action':'connect'})

    def test_one_prepare_fetches_current_pages_and_preview_send_reuse_exact_snapshot(self):
        self.assertFalse(self.source.option(self.f.owner)["available"])
        self.assertEqual(self.client.calls,[])
        preview=self.f.prepare()
        self.assertIn("invite five builders",canonical(preview['context']['authorized_notion_context']))
        calls=list(self.client.calls)
        self.f.service.preview(self.f.owner,preview['ticket'])
        result=self.f.send(preview)
        self.assertEqual(self.client.calls,calls)
        self.assertEqual(calls,["open","get_self","get_tool_access","search","fetch"])
        diagnostic=result['conversation']['turns'][-1]['response_diagnostic']
        self.assertEqual(diagnostic['request_sha256'],preview['ticket']['request_sha256'])
        self.assertIn('invite five builders',canonical(diagnostic['notion_context']))

    def test_next_send_fetches_edits_and_failed_source_never_silently_reuses_old_page(self):
        first=self.f.prepare();self.f.send(first)
        self.client.text='Updated ACC priority: interview existing builders.'
        second=self.f.service.prepare(self.f.owner,'one',{'client_request_id':'second','text':'ACC priorities today?','input_method':'text'})
        self.assertIn('interview existing builders',canonical(second['context']))
        self.assertNotIn('invite five builders',canonical(second['context']['authorized_notion_context']))
        self.assertEqual(self.client.calls.count('fetch'),2)

    def test_revocation_invalidates_prepared_request_without_spending_or_deleting_words(self):
        preview=self.f.prepare();self.history.revoke(self.f.owner)
        with self.assertRaises(BlockingIOError):self.f.send(preview)
        self.assertEqual(self.f.calls,[])
        self.assertEqual(len(self.f.native.get_conversation('one')['turns']),1)
        self.assertFalse(self.source.for_request(self.f.owner,{'id':'new','response_attempt_id':'new','text':'ACC'})['available'])

    def test_wrong_workspace_and_upgrade_only_access_never_search(self):
        self.client.workspace='33333333-3333-4333-8333-333333333333'
        value=self.source.for_request(self.f.owner,{'id':'first','text':'ACC'})
        self.assertFalse(value['available']);self.assertNotIn('search',self.client.calls)
        self.client.workspace=WORKSPACE;self.client.access='available_with_limit';self.client.calls=[]
        value=self.source.for_request(self.f.owner,{'id':'second','text':'ACC'})
        self.assertFalse(value['available']);self.assertNotIn('search',self.client.calls)

    def test_missing_snapshot_on_review_and_expired_snapshot_do_not_fetch_or_send(self):
        with self.assertRaises(BlockingIOError):
            self.source.for_request(self.f.owner,{'id':'none','text':'ACC'},review_only=True)
        self.assertEqual(self.client.calls,[])
        preview=self.f.prepare();calls=list(self.client.calls);self.clock[0]+=301
        with self.assertRaises(BlockingIOError):self.f.send(preview)
        self.assertEqual(self.client.calls,calls);self.assertEqual(self.f.calls,[])

    def test_missing_prepared_snapshot_cannot_refetch_during_send(self):
        preview=self.f.prepare();calls=list(self.client.calls);self.source.cache.clear()
        with self.assertRaises(BlockingIOError):self.f.send(preview)
        self.assertEqual(self.client.calls,calls);self.assertEqual(self.f.calls,[])

    def test_source_failure_keeps_words_and_labels_unavailable_instead_of_claiming_freshness(self):
        self.client.fail=True
        preview=self.f.prepare()
        self.assertFalse(preview['context']['authorized_notion_context']['available'])
        self.assertEqual(self.f.calls,[])
        self.assertTrue(self.f.native.get_conversation('one')['turns'])

    def test_daily_memory_and_codex_event_join_notion_in_same_hash_bound_request(self):
        # The flag is installed only by reviewed SubscriptionPolicy v3 in live
        # use. Synthetic transport remains the fixture's never-network mock.
        self.enable_memory()
        value={k:v for k,v in self.fixture.value.items()}
        value.update(source_id='codex-current',source_kind='codex_project',source_project_id=CODEX_PROJECT,worktree=str(ROOT))
        policy=HistoryPolicy(value,digest(value),'a'*64,reader=lambda:value)
        codex=ProjectHistory(self.f.owner,policy)
        publish_event(codex,{'hook_event_name':'Stop','cwd':str(ROOT),'session_id':'session','turn_id':'turn',
            'last_assistant_message':'ACC private reflection memory was implemented and tested synthetically.'})
        self.f.service.codex_history=ProjectHistoryEvidence(codex)
        preview=self.f.prepare()
        self.assertTrue(preview['context']['context_limits']['cross_session_memory'])
        self.assertIn('implemented',canonical(preview['context']['authorized_codex_history']))
        self.assertIn('invite five builders',canonical(preview['context']['authorized_notion_context']))
        self.assertLess(preview['request_bytes'],40000)
        self.f.send(preview)
        shared=native_context(self.f.owner,'private reflection ACC')
        self.assertTrue(shared['entries']);self.assertEqual(shared['owner'],self.f.owner.id)
        self.assertNotIn('gita',canonical(shared).lower())

    def test_overview_recalls_recent_same_owner_words_without_keyword_coincidence(self):
        self.enable_memory()
        preview=self.f.service.prepare(self.f.owner,'one',{'client_request_id':'overview','text':'Where were we?','input_method':'text'})
        self.assertTrue(preview['context']['context_limits']['cross_session_memory'])
        self.assertTrue(any(item['conversation_id']=='other' for item in preview['context']['historical_user_statements']))

    def test_one_request_budget_keeps_latest_words_and_source_hash_while_bounding_native_memory(self):
        self.enable_memory()
        preview=self.f.prepare()
        expected=preview['context']['authorized_notion_context']['sha256']
        self.f.service.policy.value['max_request_bytes']=preview['request_bytes']-100
        view,context,wire=self.f.service.snapshot(self.f.owner,'one')
        self.assertLessEqual(len(wire),self.f.service.policy.value['max_request_bytes'])
        self.assertGreater(context['context_limits']['request_budget_omissions'],0)
        self.assertEqual(context['recent_turns'][-1]['text'],view['turns'][-1]['text'])
        self.assertEqual(context['authorized_notion_context']['sha256'],expected)
        self.assertEqual(wire,self.f.service.snapshot(self.f.owner,'one')[2])

    def test_page_urls_are_canonicalized_but_unrelated_hosts_are_refused(self):
        self.assertEqual(page_id('https://app.notion.com/p/'+PAGE.replace('-','')+'?pvs=204'),PAGE)
        with self.assertRaises(Unavailable):page_id('https://unrelated.example/'+PAGE)

    def test_identity_mismatch_in_fetch_cannot_enter_the_envelope(self):
        original=self.client.call
        self.client.call=lambda name,args:({"id":WORKSPACE,"text":"Wrong page"} if name=='fetch' else original(name,args))
        value=self.source.for_request(self.f.owner,{'id':'mismatch','text':'ACC'})
        self.assertFalse(value['available'])

    def test_revoked_grant_never_fetches_and_another_owner_cannot_use_it(self):
        self.history.revoke(self.f.owner)
        value=self.source.for_request(self.f.owner,{'id':'revoked','text':'ACC'})
        self.assertFalse(value['available']);self.assertEqual(self.client.calls,[])
        with self.assertRaises(PermissionError):self.source.for_request(object(),{'id':'other','text':'ACC'})

    def test_native_memory_requires_the_explicit_new_policy_version(self):
        value={**policy_value(self.f.folder),'version':3,'experience':'daily','remember_native_history':True}
        self.assertTrue(SubscriptionPolicy(value).terms()['remember_native_history'])
        for changed in ({'version':2},{'remember_native_history':False}):
            with self.assertRaises(ValueError):SubscriptionPolicy({**value,**changed})

    def test_oauth_completion_verifies_workspace_and_existing_read_access_without_page_collection(self):
        self.client.callback=Mock(return_value={'connected':True})
        self.assertTrue(self.source.callback('synthetic_callback')['connected'])
        self.assertEqual(self.client.calls,['open','get_self','get_tool_access'])
        self.assertTrue(self.source.option(self.f.owner)['available'])
        self.client.workspace=PAGE
        with self.assertRaises(Unavailable):self.source.callback('wrong_workspace')


class MemoryStore:
    def __init__(self):self.value=None;self.saves=[]
    def load(self):
        if self.value is None:raise Unavailable('sign_in_required')
        return copy.deepcopy(self.value)
    def save(self,value):self.value=copy.deepcopy(value);self.saves.append(copy.deepcopy(value))


class NotionOAuthTests(unittest.TestCase):
    def setUp(self):
        self.store=MemoryStore();self.clock=[100.0];self.calls=[]
        self.client=NotionMCP(self.store,transport=self.transport,clock=lambda:self.clock[0])
    def transport(self,url,body,headers):
        self.calls.append((url,body,headers))
        if url.endswith('/register'):return {'client_id':'synthetic-public-client'},{}
        if url.endswith('/token'):return {'access_token':'synthetic-access','refresh_token':'synthetic-rotated','token_type':'Bearer','expires_in':3600},{}
        request=json.loads(body)
        return {'jsonrpc':'2.0','id':request.get('id'),'result':{}},{}
    def test_pkce_state_is_single_use_and_wrong_state_never_exchanges_or_stores(self):
        result=self.client.sign_in();query=parse_qs(urlsplit(result['auth_url']).query)
        self.assertEqual(query['code_challenge_method'],['S256'])
        with self.assertRaises(Unavailable):self.client.callback(urlencode({'state':'wrong','code':'synthetic-code'}))
        self.assertEqual(len(self.calls),1);self.assertIsNone(self.store.value)
        with self.assertRaises(Unavailable):self.client.callback(urlencode({'state':query['state'][0],'code':'synthetic-code'}))
    def test_successful_callback_stores_and_refresh_rotates_without_any_model_request(self):
        result=self.client.sign_in();query=parse_qs(urlsplit(result['auth_url']).query)
        self.client.callback(urlencode({'state':query['state'][0],'code':'synthetic-code'}))
        self.assertEqual(self.store.value['access_token'],'synthetic-access')
        self.clock[0]+=3601;self.client._credentials()
        self.assertEqual(len(self.store.saves),2)
        self.assertTrue(all(url.startswith('https://mcp.notion.com/') for url,_,_ in self.calls))
        self.assertFalse(any(url==ENDPOINT for url,_,_ in self.calls))
    def test_write_tool_is_rejected_locally(self):
        with self.assertRaises(Unavailable):self.client.call('update_page',{'id':PAGE})
        self.assertEqual(self.calls,[])
    def test_stale_sign_in_never_exchanges_code(self):
        result=self.client.sign_in();query=parse_qs(urlsplit(result['auth_url']).query);self.clock[0]+=601
        with self.assertRaises(Unavailable):self.client.callback(urlencode({'state':query['state'][0],'code':'synthetic-code'}))
        self.assertEqual(len(self.calls),1)

    def test_windows_dpapi_roundtrip_uses_only_synthetic_bytes(self):
        import os
        if os.name!='nt':self.skipTest('Windows DPAPI only')
        raw=b'not-a-credential-synthetic-regression'
        encrypted=protect(raw)
        self.assertNotIn(raw,encrypted)
        self.assertEqual(protect(encrypted,decrypt=True),raw)

    def test_transport_rejects_redirect_targets_and_unapproved_hosts_before_io(self):
        for url in ('http://mcp.notion.com/mcp','https://api.openai.com/v1/responses','https://mcp.notion.com@unrelated.example/mcp'):
            with self.assertRaises(Unavailable):request(url)


class SourceLauncherTests(unittest.TestCase):
    def test_notion_launcher_constructs_source_without_oauth_token_reads_collection_or_children(self):
        import io
        from types import SimpleNamespace
        from contextlib import redirect_stdout
        from test_subscription_ai import SubscriptionLauncherTests
        from src.storage_owners import OwnerRegistry
        from src.owner_routes import make_owner_handler
        from tools import private_acc
        f=SubscriptionLauncherTests();f.setUp();self.addCleanup(f.doCleanups)
        value={'version':1,'source_id':'notion-launch','owner':'early','manifest_sha256':digest(f.fixture.manifest),
            'project_owner':'history','project_id':'acc-business','source_project_id':WORKSPACE,'authorization_revision':1,
            'purpose':'today_project_context','enabled':True,'expires_at':f.value['expires_at'],'automatic_use':True,
            'refresh_mode':'on_demand','source_kind':'notion_workspace','worktree':None,'credential_store':r'C:\Synthetic\notion.dpapi',
            'credential_binding_sha256':'c'*64}
        source=f.fixture.folder/'notion-policy.json';source.write_text(json.dumps(value))
        f.args.port=8012;f.args.notion_context_policy=str(source);f.args.approve_notion_context=digest(value)
        with patch.object(private_acc,'ROOT',f.fixture.folder/'synthetic-repository'), \
                patch.object(private_acc,'PrivateServer') as server,patch.object(OwnerRegistry,'open_approved',return_value=f.fixture.registry), \
                patch('src.project_history.ProjectHistory',side_effect=lambda owner,policy:SimpleNamespace(owner=owner,policy=policy)), \
                patch('src.owner_routes.make_owner_handler',wraps=make_owner_handler) as handler, \
                patch('src.notion_context.NotionMCP.rpc',side_effect=AssertionError('No startup collection')), \
                patch('src.notion_context.CredentialStore.load',side_effect=AssertionError('No startup credential reads')), \
                patch('src.codex_plan_runtime.subprocess.Popen',side_effect=AssertionError('No startup child')),redirect_stdout(io.StringIO()):
            private_acc.main_owners(f.args)
            service=handler.call_args.kwargs['native_ai']
            self.assertIsInstance(service.notion_context,NotionContext)
            self.assertEqual(service.notion_context.client.store.binding,'c'*64)
            self.assertIsNone(service.runtime.rpc)
            server.return_value.serve_forever.assert_called_once_with()


class LivePublisherTests(unittest.TestCase):
    def test_pinned_publisher_strips_journal_fields_and_never_reopens_database_receipts(self):
        from pathlib import Path
        from types import SimpleNamespace
        from tools import acc_live_context_hook as hook
        args=SimpleNamespace(publisher_sha256=hashlib.sha256(Path(hook.__file__).read_bytes()).hexdigest(),
            manifest_sha256='a'*64,source_sha256='b'*64,owner='native',worktree=str(ROOT))
        event={'cwd':str(ROOT),'hook_event_name':'UserPromptSubmit','session_id':'session','turn_id':'turn',
            'prompt':'My real work','transcript_path':'PRIVATE_JOURNAL_NEVER_FORWARD','unrelated':'NEVER_FORWARD'}
        response=Mock();response.status=200;response.headers={'X-ACC-Storage-Owner':'native'}
        response.read.return_value=json.dumps({'published':True,'acc_memory':{'entries':[{'text':'Saved business decision'}]}}).encode()
        opener=Mock();opener.open.return_value.__enter__=Mock(return_value=response);opener.open.return_value.__exit__=Mock(return_value=False)
        with patch('src.owner_database.ApprovedOwnerDatabase',side_effect=AssertionError('No DB reopening')):
            result=hook.deliver(args,event,opener=opener)
        request=opener.open.call_args.args[0]
        self.assertEqual(request.full_url,hook.ENDPOINT)
        self.assertNotIn('NEVER_FORWARD',request.data.decode())
        self.assertIn('Saved business decision',result['hookSpecificOutput']['additionalContext'])
        opener.reset_mock()
        self.assertEqual(hook.deliver(args,{**event,'cwd':str(ROOT.parent/'acc-posts-v1')},opener=opener),{})
        opener.open.assert_not_called()
        with self.assertRaises(RuntimeError):hook.deliver(SimpleNamespace(**{**vars(args),'publisher_sha256':'0'*64}),event,opener=opener)


class LivePublisherHTTPTests(unittest.TestCase):
    def test_live_event_route_uses_running_owner_even_when_worktree_code_no_longer_matches_startup_pins(self):
        import sqlite3
        from test_owner_routing import OwnerRoutingTests
        from src.owner_routes import make_owner_handler
        from src.project_history import install_schema
        from src.codex_plan_runtime import CodexPlanRuntime
        f=OwnerRoutingTests();f.setUp();self.addCleanup(f.doCleanups)
        owner=f.registry.owners['early']
        with sqlite3.connect(owner.db.path) as con:install_schema(con)
        owner.db.permissions=owner.db.permissions|{'project_history_write'}
        manifest=digest(f.manifest)
        value={'version':1,'source_id':'codex-live','owner':'early','manifest_sha256':manifest,'project_owner':'history',
            'project_id':'acc-business','source_project_id':CODEX_PROJECT,'authorization_revision':1,'purpose':'today_project_context',
            'enabled':True,'expires_at':None,'automatic_use':True,'refresh_mode':'on_demand','source_kind':'codex_project','worktree':str(ROOT)}
        source=HistoryPolicy(value,digest(value),manifest,reader=lambda:value)
        history=ProjectHistory(owner,source)
        subscription={**policy_value(f.folder,'early',manifest),'version':3,'experience':'daily','remember_native_history':True}
        policy=SubscriptionPolicy(subscription);AllowanceLedger.create(policy)
        service=SubscriptionAI(policy,AllowanceLedger(policy),CodexPlanRuntime(policy,rpc_factory=FakeRPC),codex_history=ProjectHistoryEvidence(history))
        f.host.RequestHandlerClass=make_owner_handler(f.registry,native_ai=service)
        event={'cwd':str(ROOT),'hook_event_name':'UserPromptSubmit','session_id':'real-local-session','turn_id':'actual-turn','prompt':'ACC daily building progress'}
        data={'event':event,'source_sha256':source.sha256,'read_native_memory':True}
        with patch('src.owner_database.code_hashes',side_effect=AssertionError('No receipt reopening during development')):
            status,result,_=f.request('/api/project-context/codex/event','early','POST',data)
            self.assertEqual(status,200);self.assertTrue(result['published']);self.assertEqual(result['acc_memory']['owner'],'early')
            self.assertEqual(f.request('/api/project-context/codex/event','early','POST',data)[1]['duplicate'],True)
            self.assertEqual(f.request('/api/project-context/codex/event','later','POST',data)[0],403)
            self.assertEqual(f.request('/api/project-context/codex/event','early','POST',{**data,'source_sha256':'0'*64})[0],403)
        self.assertIsNone(service.runtime.rpc)
