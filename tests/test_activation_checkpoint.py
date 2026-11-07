"""Focused preservation regression; disposable owners and mocked process stops."""
import copy
import gc
import hashlib
import importlib.util
import io
import json
import sqlite3
import tempfile
import unittest
from contextlib import ExitStack, closing, redirect_stderr, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tools.founder_onboarding import activation_checkpoint as checks
from tests import test_real_advisory_evaluation as fixtures

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('evaluation_operator_guard', ROOT / '.test-tmp/real-evaluation-activation-20261105.py')
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


def hashes():
    return {name: '0' * 64 for name in checks.FILES}


def point():
    return {'owner':'founder-test','owner_count':4,'manifest_sha256':'1'*64,
        'conversation_id':'synthetic-conversation','turn_count':4,'attempt_id':'synthetic-attempt',
        'request_bytes':100,'request_sha256':'2'*64,'pending':{'founder-test':1}}


class CheckpointIntegrationTests(unittest.TestCase):
    def setUp(self):
        # Reuse only fixture creation, not any accepted test or live configuration.
        self.fixture = fixtures.RealAdvisoryTests('runTest')
        self.addCleanup(self.fixture.doCleanups)
        self.fixture.setUp()
        binding = patch.object(guard, 'FOLDER', self.fixture.folder)
        binding.start(); self.addCleanup(binding.stop)
        self.real = fixtures.real
        self.api = guard.service.WindowsMetadata()  # File-pin API only; no process or TCP query.

    def idle_read(self):
        # A real SQLite read-only SQL operation on a read/write connection,
        # matching the existing NativeBrainDumpStore getter's default mode.
        gc.collect()
        with closing(sqlite3.connect(self.fixture.owner.db.path.as_uri()+'?mode=rw',uri=True)) as con:
            con.execute('SELECT COUNT(*) FROM conversation_sessions').fetchone()

    def test_reproduces_legacy_transient_failure_and_fixed_reads_preserve_absent_sidecars(self):
        with ExitStack() as stack:
            guard.pin_databases(self.api,stack)
            baseline_point = guard._checkpoint(self.real,self.fixture.policy)
            baseline = guard.preserved()
        self.idle_read()
        idle = guard.preserved()
        self.assertIsNone(idle['founder-test.sqlite3-wal'])
        self.assertIsNone(idle['founder-test.sqlite3-shm'])
        with ExitStack() as stack:
            guard.pin_databases(self.api,stack)
            before=guard.preserved()
            guard._checkpoint(self.real,self.fixture.policy)
            after=guard.preserved()
        self.assertEqual({k for k in before if before[k]!=after[k]},
            {'founder-test.sqlite3-wal','founder-test.sqlite3-shm'})
        self.assertEqual(after,baseline)  # The exact confusing follow-up pattern.
        self.assertTrue(all(idle[n+'.sqlite3']==after[n+'.sqlite3'] for n in guard.NAMES))
        self.idle_read()
        with ExitStack() as stack:
            guard.pin_databases(self.api,stack)
            before=guard.preserved()
            observed,current_point=guard.checked_checkpoint(self.real,self.fixture.policy)
            self.assertEqual(observed,before)
            self.assertEqual(guard.preserved(),before)
            self.assertEqual(current_point,baseline_point)
            self.assertIsNone(before['founder-test.sqlite3-wal'])
            self.assertIsNone(before['founder-test.sqlite3-shm'])

    def test_existing_sidecars_and_owner_permissions_stay_unchanged_and_writes_are_denied(self):
        with ExitStack() as stack:
            guard.pin_databases(self.api,stack)
            guard._checkpoint(self.real,self.fixture.policy)
        before=guard.preserved()
        permissions=self.fixture.owner.permissions
        from src.owner_database import ApprovedOwnerDatabase
        connect_before=ApprovedOwnerDatabase.connect
        with checks.immutable_owner_reads(self.fixture.folder):
            with self.fixture.owner.db.connect() as con:
                with self.assertRaises(sqlite3.DatabaseError):
                    con.execute("UPDATE conversation_sessions SET status='active'")
            self.assertEqual(self.fixture.owner.permissions,permissions)
        self.assertIs(ApprovedOwnerDatabase.connect,connect_before)
        with ExitStack() as stack:
            guard.pin_databases(self.api,stack)
            _,saved=guard.checked_checkpoint(self.real,self.fixture.policy)
        self.assertEqual(saved['request_sha256'],self.real.REQUEST_SHA256)
        self.assertEqual(guard.preserved(),before)

    def test_nonempty_wal_and_other_paths_refuse_before_sqlite_open(self):
        from src import owner_database
        path=self.fixture.owner.db.path
        wal=Path(str(path)+'-wal')
        wal.write_bytes(b'SYNTHETIC nonempty WAL: must never be ignored')
        with checks.immutable_owner_reads(self.fixture.folder), patch.object(owner_database.sqlite3,'connect') as open_sqlite:
            with self.assertRaises(checks.PreservationMismatch) as failed:
                with self.fixture.owner.db.connect():
                    self.fail('Must not yield a connection')
            open_sqlite.assert_not_called()
        self.assertEqual(failed.exception.report['changes'][0]['file'],path.name)
        with checks.immutable_owner_reads(self.fixture.folder.parent):
            with self.assertRaises(PermissionError):
                with self.fixture.owner.db.connect():
                    self.fail('Must not cross the explicit fixture folder')

    def test_verified_clean_pair_removal_passes_full_immutable_checkpoint_without_rewriting_baseline(self):
        with ExitStack() as stack:
            guard.pin_databases(self.api,stack)
            saved_point=guard._checkpoint(self.real,self.fixture.policy)
            saved_files=guard.preserved()
        self.assertEqual(saved_files['founder-test.sqlite3-wal'],checks.EMPTY_SHA256)
        self.assertEqual(saved_files['founder-test.sqlite3-shm'],checks.CLEAN_FOUNDER_SHM_SHA256)
        baseline={'preserved_sha256':saved_files,'checkpoint':saved_point}
        original=copy.deepcopy(baseline)
        self.idle_read()  # SQLite itself removes the now-unused sidecars.
        idle=guard.preserved()
        with ExitStack() as stack,redirect_stdout(io.StringIO()) as output:
            guard.pin_databases(self.api,stack)
            actual,current_point=guard.checked_checkpoint(self.real,self.fixture.policy,baseline)
            self.assertEqual(guard.preserved(),idle)
        self.assertEqual(actual,idle)
        self.assertEqual(current_point,saved_point)
        self.assertEqual(baseline,original)
        self.assertEqual({k for k in saved_files if saved_files[k]!=actual[k]},
            {'founder-test.sqlite3-wal','founder-test.sqlite3-shm'})
        self.assertIsNone(actual['founder-test.sqlite3-wal'])
        self.assertIsNone(actual['founder-test.sqlite3-shm'])
        self.assertEqual(json.loads(output.getvalue())['status'],'VERIFIED_EMPTY_SIDECAR_REMOVAL')
        self.assertEqual(current_point['request_sha256'],self.real.REQUEST_SHA256)


class ComparisonAndStopTests(unittest.TestCase):
    def setUp(self):
        folder=tempfile.TemporaryDirectory(prefix='checkpoint-check-',dir=ROOT/'.test-tmp')
        self.addCleanup(folder.cleanup);self.folder=Path(folder.name)
        binding=patch.object(guard,'FOLDER',self.folder);binding.start();self.addCleanup(binding.stop)
        self.before=hashes()
        self.identity={'pid':guard.OLD_PID,'created':123,'image':r'c:\python314\python.exe'}
        self.api=SimpleNamespace(identity=Mock(return_value=self.identity),command_arguments=Mock(return_value=guard.OLD_ARGV),
            kernel=SimpleNamespace(OpenProcess=Mock(return_value=22),CloseHandle=Mock(),
                TerminateProcess=Mock(return_value=1),WaitForSingleObject=Mock(return_value=0)))
        listener=patch.object(guard,'listeners',return_value=[('127.0.0.1',8023,guard.OLD_PID)])
        listener.start();self.addCleanup(listener.stop)

    def stop(self):
        with ExitStack() as stack:
            guard.stop_exact_preview(self.api,stack,11,self.identity,self.before)

    def test_all_preservation_categories_including_shm_remain_strict_and_attributed(self):
        for name in ('founder-test.sqlite3','founder-test.sqlite3-wal','founder-test.sqlite3-shm',
                'founder-test-access.json','founder-test-backup.sqlite3','research-fixture-ledger-r1.json',
                'research-fixture-policy-r1.json'):
            changed={**self.before,name:None}
            with self.subTest(file=name),self.assertRaises(checks.PreservationMismatch) as failed:
                checks.assert_preserved(self.before,changed,'synthetic-phase')
            self.assertEqual(failed.exception.report['changes'],[{'file':name,'before_sha256':'0'*64,'after_sha256':None}])
        with self.assertRaises(checks.PreservationMismatch):
            checks.assert_preserved(self.before,{},'missing-file-set')

    def test_drift_is_checked_before_context_reads_and_cannot_self_repair_baseline(self):
        changed={**self.before,'founder-test.sqlite3-shm':None}
        baseline={'preserved_sha256':self.before,'checkpoint':point()}
        original=copy.deepcopy(baseline)
        with patch.object(guard,'preserved',return_value=changed),patch.object(guard,'checkpoint') as read:
            with self.assertRaises(checks.PreservationMismatch) as failed:
                guard.checked_checkpoint(None,None,baseline)
            read.assert_not_called()
        self.assertEqual(failed.exception.report['phase'],'baseline-before-checkpoint')
        self.assertEqual(baseline,original)

    def test_context_change_reports_only_field_name_and_refuses(self):
        expected=point();actual={**expected,'pending':{'private-text-must-not-be-logged':1}}
        with self.assertRaises(checks.PreservationMismatch) as failed:
            checks.assert_checkpoint(expected,actual,'saved-checkpoint')
        report=json.dumps(failed.exception.report)
        self.assertIn('pending',report)
        self.assertNotIn('private-text-must-not-be-logged',report)

    def test_in_check_file_change_is_attributed_and_blocks_checkpoint(self):
        changed={**self.before,'research-fixture-ledger-r1.json':'1'*64}
        with patch.object(guard,'preserved',side_effect=[self.before,changed]),patch.object(guard,'checkpoint',return_value=point()):
            with self.assertRaises(checks.PreservationMismatch) as failed:
                guard.checked_checkpoint(None,None)
        self.assertEqual(failed.exception.report['phase'],'checkpoint-read')
        self.assertEqual(failed.exception.report['changes'][0]['file'],'research-fixture-ledger-r1.json')

    def test_failed_preservation_never_opens_stop_handle_and_records_new_diagnostic(self):
        changed={**self.before,'founder-test-access.json':'1'*64}
        error_output=io.StringIO()
        with patch.object(guard,'preserved',return_value=changed),patch.object(guard,'main',side_effect=self.stop),redirect_stderr(error_output):
            result=guard.run()
        self.assertEqual(result,1)
        self.api.kernel.OpenProcess.assert_not_called()
        self.api.kernel.TerminateProcess.assert_not_called()
        self.assertFalse((self.folder/'real-advisory-20261105-r3.stopped.json').exists())
        files=list(self.folder.glob('*preservation-refused-*.json'));self.assertEqual(len(files),1)
        report=json.loads(files[0].read_text())
        self.assertEqual(report['changes'][0]['file'],'founder-test-access.json')
        self.assertIn('immediately-before-stop',error_output.getvalue())

    def test_uncertain_process_identity_never_stops(self):
        self.api.identity.return_value={**self.identity,'created':456}
        with self.assertRaisesRegex(RuntimeError,'identity changed'):
            self.stop()
        self.api.kernel.OpenProcess.assert_not_called()
        self.api.kernel.TerminateProcess.assert_not_called()

    def test_post_stop_mismatch_returns_failure_and_creates_no_success_record(self):
        changed={**self.before,'founder-test.sqlite3':'1'*64}
        with patch.object(guard,'preserved',side_effect=[self.before,changed]),patch.object(guard,'main',side_effect=self.stop),redirect_stderr(io.StringIO()):
            result=guard.run()
        self.assertEqual(result,1)
        self.api.kernel.TerminateProcess.assert_called_once()
        self.assertFalse((self.folder/'real-advisory-20261105-r3.stopped.json').exists())
        report=json.loads(next(self.folder.glob('*preservation-refused-*.json')).read_text())
        self.assertEqual(report['phase'],'after-stop-before-start')

    def test_valid_mock_stop_is_single_and_preservation_checked_both_sides(self):
        with patch.object(guard,'preserved',side_effect=[self.before,self.before]) as snapshots,redirect_stdout(io.StringIO()):
            self.stop()
        self.api.kernel.TerminateProcess.assert_called_once_with(22,0)
        self.assertEqual(snapshots.call_count,2)
        self.assertEqual(json.loads((self.folder/'real-advisory-20261105-r3.stopped.json').read_text())['preserved_sha256'],self.before)

    def test_snapshot_detects_mid_read_mutation_and_never_opens_credentials(self):
        path=self.folder/'founder-test-access.json';path.write_bytes(b'SYNTHETIC PRIVATE VALUE')
        self.assertEqual(checks.file_digest(path),hashlib.sha256(path.read_bytes()).hexdigest())
        current=path.stat()
        changed=SimpleNamespace(st_dev=current.st_dev,st_ino=current.st_ino,st_size=current.st_size+1,st_mtime_ns=current.st_mtime_ns)
        with patch.object(checks.os,'fstat',return_value=changed),self.assertRaises(checks.PreservationMismatch) as failed:
            checks.file_digest(path)
        self.assertNotIn('SYNTHETIC PRIVATE VALUE',json.dumps(failed.exception.report))
        with patch.object(Path,'open') as open_file:
            with self.assertRaises(PermissionError):checks.file_digest(self.folder/'openai-founder-evaluation.key')
            open_file.assert_not_called()


class SidecarLifecycleTests(unittest.TestCase):
    def setUp(self):
        self.expected=hashes()
        self.expected.update({'founder-test.sqlite3-wal':checks.EMPTY_SHA256,
            'founder-test.sqlite3-shm':checks.CLEAN_FOUNDER_SHM_SHA256,'founder-test.sqlite3-journal':None})
        self.actual={**self.expected,'founder-test.sqlite3-wal':None,'founder-test.sqlite3-shm':None}

    def refuse(self,expected=None,actual=None):
        with self.assertRaises(checks.PreservationMismatch):
            checks.assert_baseline_preserved(self.expected if expected is None else expected,
                self.actual if actual is None else actual)

    def test_exact_clean_pair_is_classified_without_mutating_either_snapshot(self):
        before=(copy.deepcopy(self.expected),copy.deepcopy(self.actual))
        result=checks.assert_baseline_preserved(self.expected,self.actual)
        self.assertEqual(result['status'],'VERIFIED_EMPTY_SIDECAR_REMOVAL')
        self.assertEqual(set(result['files']),{'founder-test.sqlite3-wal','founder-test.sqlite3-shm'})
        self.assertEqual((self.expected,self.actual),before)

    def test_unchanged_sidecars_pass_with_no_exception_or_lifecycle_claim(self):
        self.assertIsNone(checks.assert_baseline_preserved(self.expected,copy.deepcopy(self.expected)))

    def test_missing_nonempty_wal_or_unknown_wal_never_qualifies(self):
        for wal in (hashlib.sha256(b'synthetic uncheckpointed transaction').hexdigest(),None,'unknown'):
            with self.subTest(wal=wal):
                self.refuse(expected={**self.expected,'founder-test.sqlite3-wal':wal})

    def test_partial_removal_changed_shm_or_reappearance_never_qualifies(self):
        for actual in ({**self.actual,'founder-test.sqlite3-wal':checks.EMPTY_SHA256},
                {**self.actual,'founder-test.sqlite3-shm':checks.CLEAN_FOUNDER_SHM_SHA256},
                {**self.actual,'founder-test.sqlite3-shm':'1'*64},
                {**self.actual,'founder-test.sqlite3-wal':'1'*64}):
            with self.subTest(actual=actual):self.refuse(actual=actual)
        self.refuse(expected=self.actual,actual=self.expected)  # No blanket absence/presence equivalence.

    def test_every_additional_persistent_or_other_owner_mutation_is_rejected(self):
        for name in checks.FILES-{'founder-test.sqlite3-wal','founder-test.sqlite3-shm'}:
            with self.subTest(file=name):
                self.refuse(actual={**self.actual,name:'1'*64})
        self.refuse(actual={**self.actual,'unknown.sqlite3':None})
        self.refuse(actual={k:v for k,v in self.actual.items() if k!='founder-test-access.json'})

    def test_uncertain_baseline_identity_of_content_is_rejected(self):
        for change in ({'founder-test.sqlite3-shm':'1'*64},
                {'founder-test.sqlite3-shm':None},{'founder-test.sqlite3-journal':checks.EMPTY_SHA256},
                {'founder-test.sqlite3':None},{'founder-test-backup.sqlite3':None},
                {'founder-test-access.json':None},{'research-fixture-ledger-r1.json':None},
                {'research-fixture-policy-r1.json':'not-a-sha256'}):
            with self.subTest(change=change):
                expected={**self.expected,**change}
                actual={**expected,'founder-test.sqlite3-wal':None,'founder-test.sqlite3-shm':None}
                self.refuse(expected,actual)

    def test_checkpoint_and_stop_window_comparisons_remain_byte_strict(self):
        for phase in ('checkpoint-read','immediately-before-stop','after-stop-before-start'):
            with self.subTest(phase=phase),self.assertRaises(checks.PreservationMismatch):
                checks.assert_preserved(self.expected,self.actual,phase)

    def test_changed_context_prevents_lifecycle_success_log(self):
        saved=point();fresh={**saved,'attempt_id':'another-attempt'}
        baseline={'preserved_sha256':self.expected,'checkpoint':saved}
        with patch.object(guard,'preserved',side_effect=[self.actual,self.actual]),patch.object(guard,'checkpoint',return_value=fresh),redirect_stdout(io.StringIO()) as output:
            with self.assertRaises(checks.PreservationMismatch):guard.checked_checkpoint(None,None,baseline)
        self.assertEqual(output.getvalue(),'')

    def test_new_wal_during_checkpoint_is_rejected_after_clean_entry(self):
        changed={**self.actual,'founder-test.sqlite3-wal':'1'*64}
        baseline={'preserved_sha256':self.expected,'checkpoint':point()}
        with patch.object(guard,'preserved',side_effect=[self.actual,changed]),patch.object(guard,'checkpoint',return_value=point()),redirect_stdout(io.StringIO()) as output:
            with self.assertRaises(checks.PreservationMismatch) as failed:
                guard.checked_checkpoint(None,None,baseline)
        self.assertEqual(failed.exception.report['phase'],'checkpoint-read')
        self.assertEqual(failed.exception.report['changes'][0]['file'],'founder-test.sqlite3-wal')
        self.assertEqual(output.getvalue(),'')


if __name__=='__main__':unittest.main()
