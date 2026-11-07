"""Pure synthetic guard snapshots only; no database/network/process operations."""
import copy
import unittest

from tools.founder_onboarding import activation_checkpoint as guard


class PostBrowserSidecarsTests(unittest.TestCase):
    def setUp(self):
        self.before = {name: '1'*64 for name in guard.FILES}
        self.before.update({'founder-test.sqlite3-wal': guard.EMPTY_SHA256,
            'founder-test.sqlite3-shm': guard.CLEAN_FOUNDER_SHM_SHA256, 'founder-test.sqlite3-journal': None})
        self.after = {**self.before, 'founder-test.sqlite3-wal': None, 'founder-test.sqlite3-shm': None}
        self.state = {'owner_identities': {name: ['100', str(i+1)] for i, name in enumerate(guard.NAMES)},
            'permissions_sha256': {name: '2'*64 for name in guard.NAMES}, 'privacy_sha256': '3'*64,
            'controls_sha256': '4'*64, 'code_sha256': '5'*64, 'launch_sha256': '6'*64,
            'runtime_identity': {'pid': 123, 'created': 456, 'image': r'c:\python314\python.exe'}}

    def check(self, before=None, after=None, state=None):
        return guard.assert_post_browser_preserved(self.before if before is None else before,
            self.after if after is None else after, expected_state=self.state, actual_state=self.state if state is None else state)

    def test_exact_clean_pair_accepted_separately_without_mutating_baseline(self):
        original = copy.deepcopy((self.before, self.after, self.state))
        receipt = self.check()
        self.assertEqual(receipt['status'], 'VERIFIED_EMPTY_SIDECAR_REMOVAL')
        self.assertEqual(receipt['phase'], 'daily-after-browser')
        self.assertEqual((self.before, self.after, self.state), original)
        with self.assertRaises(guard.PreservationMismatch): guard.assert_preserved(self.before, self.after, 'other-phase')

    def test_identical_files_need_no_transition_but_still_require_state_proof(self):
        self.assertIsNone(self.check(after=self.before))
        with self.assertRaises(guard.PreservationMismatch): self.check(after=self.before, state={})

    def test_nonempty_or_unknown_original_sidecars_refused(self):
        for key, value in (('founder-test.sqlite3-wal', 'a'*64), ('founder-test.sqlite3-wal', None),
                ('founder-test.sqlite3-shm', 'b'*64), ('founder-test.sqlite3-shm', None)):
            with self.subTest(key=key, value=value), self.assertRaises(guard.PreservationMismatch):
                self.check(before={**self.before, key: value})

    def test_partial_removal_recreation_or_other_owner_sidecars_refused(self):
        cases = [{**self.before, 'founder-test.sqlite3-wal': None}, {**self.before, 'founder-test.sqlite3-shm': None},
            {**self.after, 'founder-test.sqlite3-wal': 'b'*64}, {**self.after, 'preview-native-two.sqlite3-wal': None},
            {**self.after, 'founder-test.sqlite3-journal': 'c'*64}]
        for after in cases:
            with self.subTest(after=after), self.assertRaises(guard.PreservationMismatch): self.check(after=after)

    def test_any_main_backup_receipt_fixture_or_unknown_file_change_refused(self):
        protected = [n for n in guard.FILES if n.endswith(('.sqlite3', '-access.json')) or n.startswith('research-fixture')]
        for name in protected:
            for changed in ('f'*64, None):
                with self.subTest(file=name, changed=changed), self.assertRaises(guard.PreservationMismatch):
                    self.check(after={**self.after, name: changed})
        with self.assertRaises(guard.PreservationMismatch): self.check(after={**self.after, 'unknown.sqlite3-wal': None})

    def test_identity_permissions_privacy_controls_code_runtime_and_launch_refused(self):
        for field in self.state:
            changed = copy.deepcopy(self.state)
            if field == 'owner_identities': changed[field]['founder-test'][1] = '999'
            elif field == 'permissions_sha256': changed[field]['founder-test'] = '9'*64
            elif field == 'runtime_identity': changed[field]['created'] += 1
            else: changed[field] = '9'*64
            with self.subTest(field=field), self.assertRaises(guard.PreservationMismatch): self.check(state=changed)

    def test_missing_or_malformed_proof_refused(self):
        for field in self.state:
            changed = copy.deepcopy(self.state); changed.pop(field)
            with self.subTest(field=field), self.assertRaises(guard.PreservationMismatch): self.check(state=changed)
        for field, value in (('owner_identities', {}), ('permissions_sha256', {}), ('controls_sha256', None)):
            with self.subTest(field=field), self.assertRaises(guard.PreservationMismatch): self.check(state={**self.state, field: value})


if __name__ == '__main__': unittest.main()
