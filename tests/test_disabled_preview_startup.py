"""Startup-only regressions: synthetic review files, no owner DB or credentials."""
import copy
import hashlib
import json
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tools.hosted_runtime import bootstrap

with bootstrap():
    from tools.founder_onboarding import daily_marketing as daily
    from src.native_ai import stamp
    from src.owner_config import digest
    from src.private_storage import code_hashes


class DisabledStartupTests(unittest.TestCase):
    def setUp(self):
        # Path-only contract uses the existing .tmp parent; no live fixture is read.
        self.temp = tempfile.TemporaryDirectory(prefix='disabled-startup-', dir=daily.ROOT / '.test-tmp')
        self.addCleanup(self.temp.cleanup)
        self.folder = daily.ROOT / '.tmp' / ('founder-onboarding-' + 'f' * 32)
        self.review_path = self.folder / 'daily-marketing-synthetic.review.json'
        self.startup_path = self.folder / 'paid-ai-disabled-synthetic.review.json'
        expiry = (stamp() - timedelta(days=1)).isoformat()
        self.record = {'version': 1, 'mode': 'founder-daily-marketing', 'enabled': True,
            'pricing_valid_until': expiry,
            'policy': {'version': 1, 'allowance_id': 'daily-marketing-synthetic',
                'manifest_sha256': 'a' * 64, 'owners': ['founder-test'], 'model': 'gpt-6.1-sol',
                'max_attempts': 4, 'max_request_bytes': 32000, 'max_output_tokens': 1200,
                'max_total_estimate_usd': .8, 'expires_at': expiry,
                'ledger': str(self.folder / 'daily-marketing-synthetic.allowance.json'),
                'key_file': str(self.folder / daily.security.FILENAME)},
            'key_metadata': {'synthetic': True}, 'source_identity': ['1', '2'],
            'receipt_file_sha256': hashlib.sha256(b'synthetic receipt').hexdigest(),
            'code_dependencies': {'old-reviewed-code': 'b' * 64},
            'production_code_map_sha256': digest(code_hashes())}
        self.startup = {'version': 1, 'mode': 'preview-startup-paid-ai-disabled',
            'daily_review_sha256': digest(self.record), 'code_dependencies': daily.dependency_hashes()}
        def load(path):
            return copy.deepcopy(self.record if path == self.review_path else self.startup)
        p = patch.object(daily, 'load_json', side_effect=load); p.start(); self.addCleanup(p.stop)
        p = patch.object(daily.security, 'key_metadata', return_value={'synthetic': True}); p.start(); self.addCleanup(p.stop)
        original = Path.read_bytes
        def read(path):
            if path == self.folder / 'founder-test-access.json':
                return b'synthetic receipt'
            if path.suffix in {'.key', '.dpapi'}:
                self.fail('Credential content read')
            return original(path)
        p = patch.object(Path, 'read_bytes', read); p.start(); self.addCleanup(p.stop)

    def load_disabled(self, **overrides):
        return daily.load_review(self.folder, self.review_path, digest(self.record),
            **{'disabled_startup_path': self.startup_path, 'disabled_startup_sha256': digest(self.startup), **overrides})

    def test_expired_original_cannot_start_paid_mode(self):
        with self.assertRaisesRegex(PermissionError, 'expired'):
            daily.load_review(self.folder, self.review_path, digest(self.record))

    def test_disabled_startup_preserves_original_policy_terms(self):
        original = daily.DailyPolicy(self.record, self.folder, approval_sha256=digest(self.record))
        policy = self.load_disabled()
        self.assertEqual(policy.record, self.record)
        self.assertEqual(policy.terms(), original.terms())
        self.assertEqual(policy.value['max_attempts'], 4)
        self.assertEqual(policy.value['max_total_estimate_usd'], .8)
        with self.assertRaises(PermissionError): policy.active()
        with self.assertRaises(PermissionError): policy.bindings()

    def test_wrong_review_digest_or_missing_approval_refused(self):
        for value in ('0' * 64, None):
            with self.subTest(value=value), self.assertRaises(PermissionError):
                self.load_disabled(disabled_startup_sha256=value)

    def test_changed_startup_code_refused(self):
        self.startup['code_dependencies']['unknown'] = '0' * 64
        with self.assertRaisesRegex(PermissionError, 'code changed'): self.load_disabled()

    def test_different_original_review_refused(self):
        self.startup['daily_review_sha256'] = '0' * 64
        with self.assertRaises(PermissionError): self.load_disabled()

    def test_wrong_owner_identity_refused(self):
        policy = self.load_disabled()
        owner = SimpleNamespace(id='wrong-owner', role='native', permissions={'native_write'})
        with self.assertRaises(PermissionError): policy.startup_bindings(owner)

    def test_disabled_controller_cannot_prepare_send_read_key_or_connect(self):
        policy = self.load_disabled()
        owner = SimpleNamespace(id='founder-test', role='native', permissions={'native_write'},
            db=SimpleNamespace(path=self.folder / 'founder-test.sqlite3', _identity=['1', '2']))
        registry = SimpleNamespace(owners={'founder-test': owner}, catalog=lambda: {'manifest_sha256': 'a' * 64})
        ledger = Mock()
        with patch.object(daily, 'AllowanceLedger', return_value=ledger), \
                patch.object(daily, 'Context'), patch.object(daily, 'JourneyMarketing', return_value=SimpleNamespace(owner=owner)), \
                patch.object(daily, 'SourceContext'), patch.object(daily, 'Intelligence'):
            ai = daily.controller_for(registry, policy, None)
        self.assertFalse(ai.real_armed)
        with self.assertRaises(PermissionError): ai.prepare(owner, 'synthetic-thread', {'text': 'Not sent'})
        with self.assertRaises(PermissionError): ai.send(owner, 'synthetic-thread', {})
        for operation in (ai.key_reader, ai.transport, ai.network_scope):
            with self.assertRaises(PermissionError): operation()
        ledger.assert_not_called()
        self.assertFalse(ledger.mock_calls)


if __name__ == '__main__':
    unittest.main()
