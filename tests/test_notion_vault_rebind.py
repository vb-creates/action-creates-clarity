"""Windows DPAPI and interruption tests with disposable synthetic credentials."""

import copy
import io
import os
import unittest
from contextlib import redirect_stdout
from datetime import datetime, timedelta, timezone
from unittest.mock import Mock, patch

from src.notion_context import protect
from tools.founder_onboarding import notion_vault_rebind as rebind
from tools.founder_onboarding.install_evaluation_key import Windows, check_acl
from tools.founder_onboarding.runtime import private_directory


@unittest.skipUnless(os.name == 'nt', 'Windows DPAPI required')
class VaultTransactionTests(unittest.TestCase):
    def setUp(self):
        self.folder = private_directory(rebind.ROOT / '.tmp')
        self.addCleanup(self.remove_fixture)
        windows = Windows()
        self.sid = check_acl(windows.sddl(self.folder))
        self.files = rebind.WindowsFiles(self.folder, self.sid, windows)
        self.payload = {'binding': 'a' * 64, 'access_token': 'synthetic-access-only',
            'refresh_token': 'synthetic-refresh-only', 'client_id': 'synthetic-client', 'expires_at': 2100000000}
        self.ciphertext = protect(rebind.canonical(self.payload))
        self.files.create(rebind.VAULT, self.ciphertext)
        self.codec = Mock(side_effect=protect)

    def remove_fixture(self):
        assert self.folder.parent == rebind.ROOT / '.tmp' and self.folder != rebind.FOLDER
        assert self.folder.resolve() == self.folder
        for path in self.folder.iterdir():
            assert path.is_file() and not path.is_symlink() and path.resolve().parent == self.folder
            path.unlink()
        self.folder.rmdir()

    def run_transition(self, action='apply', guard=lambda: None, old_binding='a' * 64):
        return rebind.transition(action, self.files, guard, 'c' * 64, old_binding, 'b' * 64, self.codec)

    def test_dpapi_round_trip_changes_only_binding_and_keeps_encrypted_backup(self):
        self.assertEqual(self.run_transition(), 'rebound')
        self.assertEqual(self.files.read(rebind.BACKUP), self.ciphertext)
        self.assertEqual(rebind.parse(protect(self.files.read(rebind.VAULT), decrypt=True)),
            {**self.payload, 'binding': 'b' * 64})
        for path in self.folder.iterdir():
            raw = path.read_bytes()
            self.assertNotIn(b'synthetic-access-only', raw)
            self.assertNotIn(b'synthetic-refresh-only', raw)
            self.assertTrue(rebind.private_file_acl(self.files.windows.sddl(path), self.sid))
        self.assertEqual(self.codec.call_count, 2)
        with self.assertRaisesRegex(rebind.Refused, 'cannot be repeated'):
            self.run_transition()
        self.assertEqual(self.codec.call_count, 2)

    def test_preflight_failure_never_reads_or_stages_a_vault(self):
        guard = Mock(side_effect=rebind.Refused('expired or changed grant'))
        with patch.object(self.files, 'read', side_effect=AssertionError('vault read refused')):
            with self.assertRaisesRegex(rebind.Refused, 'expired'):
                self.run_transition(guard=guard)
        self.assertFalse(self.files.exists(rebind.ATTEMPT))
        self.codec.assert_not_called()

    def test_wrong_binding_preserves_original_and_refuses_repeat(self):
        with self.assertRaisesRegex(rebind.Refused, 'Old vault binding'):
            self.run_transition(old_binding='d' * 64)
        self.assertEqual(self.files.read(rebind.VAULT), self.ciphertext)
        self.assertFalse(self.files.exists(rebind.BACKUP))
        self.assertFalse(self.files.exists(rebind.JOURNAL))
        with self.assertRaisesRegex(rebind.Refused, 'cannot be repeated'):
            self.run_transition()

    def test_wrong_windows_owner_acl_refuses_credential_access(self):
        other = rebind.WindowsFiles(self.folder, 'S-1-5-21-1-2-3-1001', self.files.windows)
        with self.assertRaisesRegex(rebind.Refused, 'ACL'):
            other.read(rebind.VAULT)
        self.assertEqual(self.files.read(rebind.VAULT), self.ciphertext)

    def test_failed_journal_creation_leaves_original_and_blocks_retry(self):
        create = self.files.create

        def interrupted(name, value):
            if name == rebind.JOURNAL:
                raise KeyboardInterrupt
            create(name, value)

        with patch.object(self.files, 'create', side_effect=interrupted):
            with self.assertRaises(KeyboardInterrupt):
                self.run_transition()
        self.assertEqual(self.files.read(rebind.VAULT), self.ciphertext)
        with self.assertRaisesRegex(rebind.Refused, 'No complete journal'):
            self.run_transition('rollback')
        with self.assertRaisesRegex(rebind.Refused, 'cannot be repeated'):
            self.run_transition()

    def test_interruption_before_atomic_swap_recognizes_original(self):
        with patch.object(self.files, 'replace_vault', side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                self.run_transition()
        self.assertEqual(self.run_transition('rollback'), 'original-already-installed')
        self.assertEqual(self.files.read(rebind.VAULT), self.ciphertext)
        self.assertEqual(self.codec.call_count, 2)

    def test_interruption_after_swap_recovers_original_without_decrypting_again(self):
        replace = self.files.replace_vault

        def interrupted(name):
            replace(name)
            raise KeyboardInterrupt

        with patch.object(self.files, 'replace_vault', side_effect=interrupted):
            with self.assertRaises(KeyboardInterrupt):
                self.run_transition()
        self.assertNotEqual(self.files.read(rebind.VAULT), self.ciphertext)
        self.assertEqual(self.run_transition('rollback'), 'rolled-back')
        self.assertEqual(self.files.read(rebind.VAULT), self.ciphertext)
        self.assertEqual(self.run_transition('rollback'), 'original-already-installed')
        self.assertEqual(self.codec.call_count, 2)

    def test_interrupted_rollback_reuses_the_exact_staged_ciphertext(self):
        self.run_transition()
        with patch.object(self.files, 'replace_vault', side_effect=KeyboardInterrupt):
            with self.assertRaises(KeyboardInterrupt):
                self.run_transition('rollback')
        self.assertEqual(self.files.read(rebind.RESTORE), self.ciphertext)
        self.assertEqual(self.run_transition('rollback'), 'rolled-back')

    def test_rollback_refuses_vault_changed_after_rebind(self):
        self.run_transition()
        changed = protect(rebind.canonical({**self.payload, 'binding': 'b' * 64, 'expires_at': 2100000100}))
        self.files.create(rebind.CANDIDATE, changed)
        self.files.replace_vault(rebind.CANDIDATE)
        with self.assertRaisesRegex(rebind.Refused, 'Vault changed after rebind'):
            self.run_transition('rollback')
        self.assertEqual(self.files.read(rebind.VAULT), changed)

    def test_rollback_refuses_tampered_encrypted_backup(self):
        self.run_transition()
        rebound = self.files.read(rebind.VAULT)
        self.files.path(rebind.BACKUP).write_bytes(b'synthetic damaged ciphertext')
        with self.assertRaisesRegex(rebind.Refused, 'rollback copy changed'):
            self.run_transition('rollback')
        self.assertEqual(self.files.read(rebind.VAULT), rebound)

    def test_revalidation_refuses_changed_protected_state_before_swap(self):
        guard = Mock(side_effect=[None, None, rebind.Refused('Protected file changed')])
        with self.assertRaisesRegex(rebind.Refused, 'Protected file changed'):
            self.run_transition(guard=guard)
        self.assertEqual(self.files.read(rebind.VAULT), self.ciphertext)
        self.assertEqual(self.run_transition('rollback'), 'original-already-installed')

    def test_protected_handle_blocks_writes_and_allows_fingerprint(self):
        path = self.folder / 'synthetic-control.json'
        path.write_bytes(b'{"fixture":true}')
        before = rebind.fingerprint(path)
        with rebind.pin_protected(self.folder, {path.name}, self.files.windows):
            self.assertEqual(rebind.fingerprint(path), before)
            with self.assertRaises(PermissionError):
                path.open('r+b')
        with path.open('r+b'):
            pass


class ReviewTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 11, 7, 2, 30, tzinfo=timezone.utc)
        self.pages = {f'00000000-0000-0000-0000-00000000000{i}': kind for i, kind in
            enumerate(('research_registry', 'method_cards', 'product_decision'), 1)}
        scope = {'version': 1, 'id': 'synthetic-grant', 'revision': 1, 'enabled': True, 'owner': 'founder-test',
            'workspace_id': '10000000-0000-0000-0000-000000000001',
            'expires_at': (self.now + timedelta(days=1)).isoformat(),
            'pages': [{'id': page, 'kind': kind} for page, kind in self.pages.items()],
            'discover_records': True, 'max_age_seconds': 300, 'max_page_bytes': 524288}
        source = {'source_revision': 'synthetic-reviewed-revision', 'sha256': 'e' * 64}
        self.old = {'owner': scope['owner'], 'purpose': 'founder_shared_intelligence_only', 'pages': list(self.pages),
            'expires_at': (self.now + timedelta(days=2)).isoformat(), 'code_dependencies': {'a.py': '1' * 64}}
        self.new = {**self.old, 'code_dependencies': {'a.py': '2' * 64}}
        self.snapshot = {'owner': scope['owner'], 'revision': 4, 'scope_sha256': rebind.digest(scope),
            'notion_connection_state': 'connected', 'sources': {page: {**source, 'status': 'fresh'} for page in self.pages},
            'notion_permission': {'scope': scope, 'sha256': rebind.digest(scope), 'purpose': self.old['purpose']}}
        self.package = {'owner': scope['owner'], 'workspace_id': scope['workspace_id'], 'grant_revision': scope['revision'],
            'grant_expires_at': scope['expires_at'], 'grant_sha256': rebind.digest(scope), 'cache_revision': 4,
            'old_deployment_sha256': rebind.digest(self.old), 'new_deployment_sha256': rebind.digest(self.new),
            'notion_code_pins': self.new['code_dependencies'], 'sources': {page: source for page in self.pages}}

    def verify(self):
        return rebind.verify_reviews(self.package, self.old, self.new, self.snapshot,
            clock=lambda: self.now, page_kinds=self.pages)

    def test_exact_reviews_produce_distinct_vault_bindings(self):
        old, new = self.verify()
        self.assertNotEqual(old, new)

    def test_expired_grant_fails_before_a_binding_is_returned(self):
        self.now += timedelta(days=1)
        with self.assertRaises(PermissionError):
            self.verify()

    def test_wrong_digest_or_changed_authorization_is_refused(self):
        self.new['purpose'] = 'broader-purpose'
        with self.assertRaisesRegex(rebind.Refused, 'Deployment digest mismatch'):
            self.verify()
        self.package['new_deployment_sha256'] = rebind.digest(self.new)
        with self.assertRaisesRegex(rebind.Refused, 'beyond reviewed code pins'):
            self.verify()

    def test_grant_workspace_owner_and_allowlist_mismatches_are_refused(self):
        original = copy.deepcopy(self.snapshot)
        for name, value in (('workspace_id', '20000000-0000-0000-0000-000000000001'),
                ('revision', 2), ('owner', 'different-owner'), ('pages', original['notion_permission']['scope']['pages'][:2]),
                ('enabled', False)):
            with self.subTest(field=name):
                self.snapshot = copy.deepcopy(original)
                grant = self.snapshot['notion_permission']
                grant['scope'][name] = value
                grant['sha256'] = self.snapshot['scope_sha256'] = rebind.digest(grant['scope'])
                with self.assertRaises((rebind.Refused, PermissionError)):
                    self.verify()

    def test_changed_approved_source_is_refused(self):
        self.snapshot['sources'][next(iter(self.pages))]['source_revision'] = 'later-edit'
        with self.assertRaisesRegex(rebind.Refused, 'Approved source revision'):
            self.verify()

    def test_rollback_delta_requires_all_changed_prior_pins(self):
        old_notion = {'notion.py': 'a', 'shared.py': 'b'}
        old_startup = {'daily.py': 'c', 'shared.py': 'b'}
        self.assertEqual(rebind.rollback_pin_delta(old_notion, old_startup, {'notion.py': 'd', 'daily.py': 'e', 'shared.py': 'b'}),
            {'notion.py': 'a', 'daily.py': 'c'})
        old_startup['shared.py'] = 'f'
        with self.assertRaisesRegex(rebind.Refused, 'Prior reviews disagree'):
            rebind.rollback_pin_delta(old_notion, old_startup, {})

    def test_cli_rejects_unexpected_arguments_without_echoing_them(self):
        output = io.StringIO()
        with patch('sys.argv', ['operator', 'apply', '--approve-package', 'synthetic-secret-input']), redirect_stdout(output):
            self.assertEqual(rebind.main(), 2)
        self.assertNotIn('synthetic-secret-input', output.getvalue())


if __name__ == '__main__':
    unittest.main()
