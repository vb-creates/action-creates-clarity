"""Only Windows expected-byte regression checks; no live files, SQL or network."""
import hashlib
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

from tools.founder_onboarding import activation_checkpoint as guard

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('final_verifier_serialization', ROOT/'.test-tmp/verify-daily-sidecars-20261106.py')
verifier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(verifier)


class FinalVerifierSerializationTests(unittest.TestCase):
    def setUp(self):
        self.value = {'name': 'caf\u00e9', 'enabled': True, 'text': 'line one\nline two', 'limits': [4, .8]}
        self.expected = (b'{\r\n  "name": "caf\\u00e9",\r\n  "enabled": true,\r\n'
            b'  "text": "line one\\nline two",\r\n  "limits": [\r\n    4,\r\n    0.8\r\n  ]\r\n}')

    def test_original_windows_crlf_encoding_format_and_hash_pass_without_rewriting(self):
        self.assertEqual(verifier.windows_saved_bytes(self.value), self.expected)
        with tempfile.TemporaryDirectory(dir=ROOT/'.test-tmp') as directory:
            path = Path(directory)/'synthetic-review.json'; path.write_bytes(self.expected)
            before = path.read_bytes()
            self.assertEqual(verifier.sha(path), verifier.raw_saved_hash(self.value))
            self.assertEqual(path.read_bytes(), before)
        self.assertFalse(self.expected.startswith(b'\xef\xbb\xbf'))
        self.assertFalse(self.expected.endswith(b'\r\n'))

    def test_changed_json_content_is_rejected_even_with_correct_crlf(self):
        changed = {**self.value, 'enabled': False}
        actual = verifier.windows_saved_bytes(changed)
        self.assertNotEqual(hashlib.sha256(actual).hexdigest(), verifier.raw_saved_hash(self.value))

    def test_lf_mixed_endings_bom_whitespace_and_key_reordering_are_not_normalized(self):
        variants = [self.expected.replace(b'\r\n', b'\n'), self.expected.replace(b'\r\n', b'\n', 1),
            b'\xef\xbb\xbf'+self.expected, self.expected+b'\r\n',
            json.dumps(self.value, indent=4).replace('\n','\r\n').encode(),
            json.dumps(self.value, indent=2, sort_keys=True).replace('\n','\r\n').encode()]
        expected = verifier.raw_saved_hash(self.value)
        for actual in variants:
            with self.subTest(bytes=actual):
                self.assertEqual(json.loads(actual), self.value)
                self.assertNotEqual(hashlib.sha256(actual).hexdigest(), expected)

    def test_preservation_guard_still_rejects_changed_database_and_control_digest(self):
        files = {name: '1'*64 for name in guard.FILES}
        with self.assertRaises(guard.PreservationMismatch):
            guard.assert_preserved(files, {**files, 'founder-test.sqlite3': '9'*64}, 'serialization-regression')
        state = {'owner_identities': {name: ['100', str(i+1)] for i,name in enumerate(guard.NAMES)},
            'permissions_sha256': {name: '2'*64 for name in guard.NAMES}, 'privacy_sha256': '3'*64,
            'controls_sha256': verifier.raw_saved_hash(self.value), 'code_sha256': '5'*64, 'launch_sha256': '6'*64,
            'runtime_identity': {'pid': 123, 'created': 456, 'image': r'c:\python314\python.exe'}}
        lf_hash = hashlib.sha256(self.expected.replace(b'\r\n',b'\n')).hexdigest()
        with self.assertRaises(guard.PreservationMismatch) as failure:
            guard.assert_post_browser_preserved(files, files, expected_state=state,
                actual_state={**state, 'controls_sha256': lf_hash})
        self.assertEqual(failure.exception.report['changes'][0]['state'], 'controls_sha256')


if __name__ == '__main__': unittest.main()
