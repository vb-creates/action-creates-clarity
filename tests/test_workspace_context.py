"""Synthetic exact-file source, request fencing and disconnect regressions."""
import copy
import hashlib
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import test_daily_shared_context as fixtures
from src.owner_config import digest
from src.project_history import HistoryPolicy, ProjectHistory, CODEX_PROJECT
from src.workspace_context import WorkspaceContext
from tools.acc_context_hook import ROOT


class WorkspaceContextTests(unittest.TestCase):
    def setUp(self):
        self.fixture=fixtures.DailyContextTests();self.fixture.setUp();self.addCleanup(self.fixture.doCleanups)
        self.f=self.fixture.f
        self.value={**self.fixture.fixture.value,'source_id':'workspace-approved','source_kind':'worktree_files',
            'source_project_id':CODEX_PROJECT,'worktree':str(ROOT),'expires_at':'2099-01-01T00:00:00Z',
            'files':['docs/approved-status.md','src/approved.py','src/other.py'],'overview_document':'docs/approved-status.md'}
        self.policy=HistoryPolicy(self.value,digest(self.value),'a'*64,reader=lambda:self.value)
        self.history=ProjectHistory(self.f.owner,self.policy)
        with patch.object(Path,'open',side_effect=AssertionError('No constructor source reads')):
            self.source=WorkspaceContext(self.history)
        texts={'docs/approved-status.md':'ACC development report: synthetic tests passed at the reported date, not live verification.',
            'src/approved.py':'def save_brain_dump(text):\n    """Save ACC words before creating a reply."""\n    return text\n',
            'src/other.py':'def unrelated():\n    return None\n'}
        self.reader=Mock(side_effect=lambda ref:(texts[ref],hashlib.sha256(texts[ref].encode()).hexdigest(),'2026-10-01T00:00:00Z'))
        self.source._read=self.reader
        self.f.service.workspace_context=self.source

    def request(self,identity='source',text='ACC code brain dump save'):
        return self.source.for_request(self.f.owner,{'id':identity,'text':text})

    def test_capture_is_current_exact_file_evidence_with_line_hash_provenance(self):
        result=self.request()
        self.assertEqual(result['kind'],'project_context_envelope')
        self.assertTrue(any(item['origin']['source_ref']=='src/approved.py' for item in result['entries']))
        self.assertEqual(result['entries'][0]['data']['content_role'],'dated_development_report')
        for item in result['entries']:
            self.assertEqual(item['data']['verification'],'captured_file_text_not_verified_completion')
            self.assertEqual(len(item['origin']['file_sha256']),64)
            self.assertGreaterEqual(item['origin']['line_start'],1)
        self.assertTrue(any('not successful runtime behavior' in text for text in result['missing_connections']))

    def test_opening_status_review_or_unrelated_question_performs_no_collection(self):
        self.assertTrue(self.source.option(self.f.owner)['available'])
        self.reader.assert_not_called()
        with self.assertRaises(BlockingIOError):
            self.source.for_request(self.f.owner,{'id':'missing','text':'ACC code'},review_only=True)
        self.assertEqual(self.request('personal','I enjoyed my walk today')['entries'],[])
        self.reader.assert_not_called()

    def test_real_ticket_includes_source_and_send_reuses_frozen_snapshot(self):
        preview=self.f.service.prepare(self.f.owner,'one',{'client_request_id':'project-view','text':'Inspect ACC code','input_method':'text'})
        self.assertTrue(preview['context']['authorized_workspace_context']['entries'])
        calls=self.reader.call_count
        self.f.send(preview)
        self.assertEqual(self.reader.call_count,calls)
        saved=self.f.native.get_conversation('one')['turns'][-1]['response_diagnostic']
        self.assertEqual(saved['workspace_context']['sha256'],preview['context']['authorized_workspace_context']['sha256'])

    def test_short_followup_keeps_current_project_view_from_recent_same_conversation_topic(self):
        first=self.f.service.prepare(self.f.owner,'one',{'client_request_id':'initial','text':'Inspect ACC code','input_method':'text'})
        self.f.send(first);before=self.reader.call_count
        second=self.f.service.prepare(self.f.owner,'one',{'client_request_id':'followup','text':'What should we do next?','input_method':'text'})
        self.assertTrue(second['context']['authorized_workspace_context']['entries'])
        self.assertGreater(self.reader.call_count,before)

    def test_missing_frozen_context_cannot_collect_during_send(self):
        preview=self.f.service.prepare(self.f.owner,'one',{'client_request_id':'project-view','text':'Inspect ACC code','input_method':'text'})
        self.source.cache.clear();calls=self.reader.call_count
        with self.assertRaises(BlockingIOError):self.f.send(preview)
        self.assertEqual(self.reader.call_count,calls);self.assertEqual(self.f.calls,[])

    def test_sources_share_one_budget_and_repeated_frozen_checks_keep_exact_bytes(self):
        preview=self.f.service.prepare(self.f.owner,'one',{'client_request_id':'project-budget','text':'Inspect ACC code save brain dump','input_method':'text'})
        original=preview['request_bytes'];calls=self.reader.call_count
        self.f.service.policy.value['max_request_bytes']=original-1200
        _,context,wire=self.f.service.snapshot(self.f.owner,'one')
        self.assertLessEqual(len(wire),original-1200)
        self.assertEqual(wire,self.f.service.snapshot(self.f.owner,'one',frozen_sources=True)[2])
        self.assertEqual(self.reader.call_count,calls)
        self.assertEqual(context['recent_turns'][-1]['text'],'Inspect ACC code save brain dump')
        self.assertTrue(context['authorized_workspace_context']['entries'])

    def test_revocation_and_wrong_owner_refuse_access_without_losing_words(self):
        preview=self.f.service.prepare(self.f.owner,'one',{'client_request_id':'project-view','text':'Inspect ACC code','input_method':'text'})
        self.source.disconnect(self.f.owner);calls=self.reader.call_count
        with self.assertRaises((PermissionError,BlockingIOError)):self.f.send(preview)
        self.assertEqual(self.reader.call_count,calls);self.assertEqual(self.f.calls,[])
        self.assertEqual(self.f.native.get_conversation('one')['turns'][-1]['text'],'Inspect ACC code')
        with self.assertRaises(PermissionError):self.source.for_request(object(),{'id':'other','text':'ACC'})

    def test_file_policy_rejects_private_paths_traversal_links_scope_and_no_expiry(self):
        for ref in ('../private.py','.codex/config.toml','src/../private.py','data/private.sqlite3','src/.env','src/./approved.py','C:/private.py'):
            value={**self.value,'files':[ref],'overview_document':ref}
            with self.assertRaises(PermissionError):HistoryPolicy(value,digest(value),'a'*64,reader=lambda:value)
        value={**self.value,'expires_at':None}
        with self.assertRaises(PermissionError):HistoryPolicy(value,digest(value),'a'*64,reader=lambda:value)

    def test_bounded_reader_rejects_unlisted_files_and_withholds_credential_literals(self):
        reader=WorkspaceContext(self.history)
        reader.root=self.f.folder/'synthetic-repository';(reader.root/'src').mkdir(parents=True)
        target=reader.root/'src/approved.py';target.write_text('def safe():\n    return 1\n')
        text,checksum,_=reader._read('src/approved.py')
        self.assertEqual(checksum,hashlib.sha256(target.read_bytes()).hexdigest())
        with self.assertRaises(PermissionError):reader._read('src/unlisted.py')
        target.write_text('api_key = "sk-'+('x'*50)+'"')
        with self.assertRaises(ValueError):reader._read('src/approved.py')

    def test_changed_source_policy_invalidates_prepared_evidence(self):
        self.request();self.value['enabled']=False
        result=self.request()
        self.assertFalse(result['available'])

    def test_next_question_reads_new_file_text_while_existing_request_stays_frozen(self):
        first=self.request('first');calls=self.reader.call_count
        original=self.reader.side_effect
        self.reader.side_effect=lambda ref:(('Updated ACC code and current development report.',hashlib.sha256(b'new-source').hexdigest(),'2026-10-31T00:00:00Z') if ref=='docs/approved-status.md' else original(ref))
        self.assertEqual(self.request('first')['sha256'],first['sha256'])
        self.assertEqual(self.reader.call_count,calls)
        second=self.request('second')
        self.assertNotEqual(first['sha256'],second['sha256'])
        self.assertIn('Updated ACC code',second['entries'][0]['text'])

    def test_expired_file_snapshot_blocks_send_without_rereading_or_spending(self):
        from datetime import timedelta
        preview=self.f.service.prepare(self.f.owner,'one',{'client_request_id':'expires','text':'Inspect ACC code','input_method':'text'})
        envelope=next(iter(self.source.cache.values()))
        envelope.clock=lambda:envelope.created+timedelta(seconds=301)
        calls=self.reader.call_count
        with self.assertRaises(BlockingIOError):self.f.send(preview)
        self.assertEqual(self.reader.call_count,calls);self.assertEqual(self.f.calls,[])

    def test_reviewed_manifest_rebinding_does_not_clear_an_existing_source_revocation(self):
        self.history.revoke(self.f.owner)
        rebound={**self.value,'manifest_sha256':'b'*64,'revocation_policy_sha256s':[self.policy.sha256]}
        policy=HistoryPolicy(rebound,digest(rebound),'b'*64,reader=lambda:rebound)
        replacement=ProjectHistory(self.f.owner,policy)
        with self.assertRaises(PermissionError):replacement.require()

    def test_reader_refuses_linked_paths_and_oversized_files_before_exposure(self):
        from src.workspace_context import MAX_FILE_BYTES
        reader=WorkspaceContext(self.history)
        reader.root=self.f.folder/'bounded-worktree';(reader.root/'src').mkdir(parents=True)
        target=reader.root/'src/approved.py';target.write_bytes(b'x'*(MAX_FILE_BYTES+1))
        with self.assertRaises(ValueError):reader._read('src/approved.py')
        with patch.object(Path,'is_symlink',return_value=True):
            with self.assertRaises(PermissionError):reader._read('src/approved.py')


class WorkspaceLauncherTests(unittest.TestCase):
    def test_guarded_launcher_binds_source_without_reading_any_project_file_or_starting_ai(self):
        import io
        import json
        from contextlib import redirect_stdout
        from types import SimpleNamespace
        from test_subscription_ai import SubscriptionLauncherTests
        from src.storage_owners import OwnerRegistry
        from src.owner_routes import make_owner_handler
        from tools import private_acc
        fixture=SubscriptionLauncherTests();fixture.setUp();self.addCleanup(fixture.doCleanups)
        value={'version':1,'source_id':'workspace-launch','owner':'early','manifest_sha256':digest(fixture.fixture.manifest),
            'project_owner':'history','project_id':'acc-business','source_project_id':CODEX_PROJECT,'authorization_revision':1,
            'purpose':'today_project_context','enabled':True,'expires_at':fixture.value['expires_at'],'automatic_use':True,
            'refresh_mode':'on_demand','source_kind':'worktree_files','worktree':str(ROOT),
            'files':['docs/approved-status.md'],'overview_document':'docs/approved-status.md'}
        source=fixture.fixture.folder/'workspace-policy.json';source.write_text(json.dumps(value))
        fixture.args.workspace_context_policy=str(source);fixture.args.approve_workspace_context=digest(value)
        with patch.object(private_acc,'ROOT',fixture.fixture.folder/'synthetic-repository'), \
                patch.object(private_acc,'PrivateServer') as server, \
                patch.object(OwnerRegistry,'open_approved',return_value=fixture.fixture.registry), \
                patch('src.project_history.ProjectHistory',side_effect=lambda owner,policy:SimpleNamespace(owner=owner,policy=policy)), \
                patch('src.workspace_context.WorkspaceContext._read',side_effect=AssertionError('No startup source reads')), \
                patch('src.owner_routes.make_owner_handler',wraps=make_owner_handler) as handler, \
                patch('src.codex_plan_runtime.subprocess.Popen',side_effect=AssertionError('No startup AI process')),redirect_stdout(io.StringIO()):
            private_acc.main_owners(fixture.args)
            self.assertIsInstance(handler.call_args.kwargs['native_ai'].workspace_context,WorkspaceContext)
            server.return_value.serve_forever.assert_called_once_with()
