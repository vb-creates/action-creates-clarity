"""Launch-contract-only checks: synthetic argv and fake Windows metadata."""
import copy
import ctypes
import unittest
from unittest.mock import Mock, patch

import test_service_identity as fixture
from tools import service_identity as s


def integrated_launch(marketing=False):
    argv = [fixture.IMAGE, '-I', '-B', fixture.ROOT + r'\tools\private_acc.py',
            'serve-owners', '--manifest', fixture.MANIFEST, '--approve-manifest', 'a' * 64,
            '--port', '8012', '--approve-private-use']
    for index, (policy, approval) in enumerate((
            ('subscription', 'subscription'), ('codex-history', 'codex-history'),
            ('notion-context', 'notion-context'), ('workspace-context', 'workspace-context'),
            ('project-bridge', 'project-bridge-policy'), ('development-handoff', 'development-handoff'))):
        argv.extend(['--' + policy + '-policy', fixture.ROOT + '\\synthetic-' + policy + '.json',
                     '--approve-' + approval, str(index + 1) * 64])
    return argv + (['--today-marketing'] if marketing else [])


class MarketingLaunchContractTests(unittest.TestCase):
    def setUp(self):
        self.expected = s.expected_launch(fixture.record(), fixture.ROOT)
        self.expected['argv'] = integrated_launch(True)
        self.assertEqual(len(self.expected['argv']), 37)
        self.fingerprint = Mock(return_value={'sha256': 'b' * 64})

    def api(self, arguments):
        api = fixture.FakeAPI()
        api.argv = arguments
        return api

    def native_arguments(self, arguments):
        libs = fixture.fake_libraries()
        text = ' '.join(arguments)
        payload = text.encode('utf-16-le') + b'\0\0'
        needed = ctypes.sizeof(s.UnicodeResult) + len(payload)
        def query(handle, group, buffer, capacity, size):
            self.assertEqual((handle, group), (77, 60))
            size._obj.value = needed
            if buffer is None:
                return ctypes.c_int32(0xc0000004).value
            self.assertLessEqual(needed, capacity)
            header = s.UnicodeResult(len(payload) - 2, len(payload), ctypes.addressof(buffer) + ctypes.sizeof(s.UnicodeResult))
            ctypes.memmove(buffer, ctypes.byref(header), ctypes.sizeof(header))
            ctypes.memmove(header.buffer, payload, len(payload))
            return 0
        libs[3].NtQueryInformationProcess.fn = query
        argv = (ctypes.c_wchar_p * len(arguments))(*arguments)
        def split(value, count):
            self.assertEqual(value, text)
            count._obj.value = len(arguments)
            return ctypes.cast(argv, ctypes.POINTER(ctypes.c_wchar_p))
        libs[2].CommandLineToArgvW.fn = split
        api = fixture.native_with(libs)
        try:
            return api.command_arguments(77)
        finally:
            self.assertEqual(len(libs[0].LocalFree.calls), 1)
            self.assertEqual(len(libs[3].NtQueryInformationProcess.calls), 2)

    def test_explicit_marketing_launch_passes_native_decode_and_full_identity_verification(self):
        arguments = self.native_arguments(self.expected['argv'])
        api = self.api(arguments)
        result = s.verify_service(self.expected, api=api, fingerprint=self.fingerprint)
        self.assertEqual(result['status'], 'VERIFIED')
        self.assertTrue(result['launch_arguments_match'])
        self.assertFalse(result['activation_resumed'])
        self.assertFalse(result['manifest']['contents_checked'])
        self.assertEqual(result['process_access'], '0x00101000')
        self.assertEqual(api.closed, [4242])
        self.assertEqual(api.calls.count(('table', 2)), 2)
        self.assertEqual(api.calls.count(('table', 23)), 2)
        self.assertEqual(self.fingerprint.call_count, 2)

    def test_flag_is_not_authorized_by_existing_approval_and_cannot_be_silently_omitted(self):
        previous = copy.deepcopy(self.expected)
        previous['argv'] = integrated_launch()
        for expected, actual in ((previous, self.expected['argv']), (self.expected, previous['argv'])):
            api = self.api(actual)
            with self.subTest(length=len(actual)), self.assertRaises(s.IdentityError) as error:
                s.verify_service(expected, api=api, fingerprint=self.fingerprint)
            self.assertEqual(error.exception.stage, 'launch_match')
            self.assertEqual(api.closed, [4242])
        self.fingerprint.assert_not_called()

    def test_every_argument_including_owner_manifest_source_policy_digests_and_flag_stays_exact(self):
        for index in range(37):
            actual = list(self.expected['argv'])
            actual[index] = 'UNAUTHORIZED_VALUE_DO_NOT_PRINT'
            api = self.api(actual)
            with self.subTest(index=index), self.assertRaises(s.IdentityError) as error:
                s.verify_service(self.expected, api=api, fingerprint=self.fingerprint)
            self.assertEqual(error.exception.stage, 'launch_match')
            self.assertNotIn('UNAUTHORIZED_VALUE', str(error.exception))
            self.assertEqual(api.closed, [4242])
        self.fingerprint.assert_not_called()

    def test_extra_slot_cannot_decode_unknown_duplicate_reordered_or_valued_flags(self):
        approved = self.expected['argv']
        misplaced = [*approved[:-2], approved[-1], approved[-2]]
        duplicate = list(approved)
        duplicate[12] = '--today-marketing'
        variants = [approved[:-1] + ['--unknown'], misplaced, duplicate,
                    approved[:-1] + ['--today-marketing=true'], approved + ['--unknown'],
                    approved + ['--today-marketing']]
        for arguments in variants:
            with self.subTest(length=len(arguments), suffix=arguments[-1]), self.assertRaises(s.IdentityError) as error:
                self.native_arguments(arguments)
            self.assertEqual(error.exception.stage, 'command_line_parse')

    def test_existing_36_argument_and_legacy_launches_keep_their_original_contract(self):
        for arguments in (integrated_launch(), fixture.record()['command']):
            expected = copy.deepcopy(self.expected)
            expected['argv'] = arguments
            decoded = self.native_arguments(arguments)
            result = s.verify_service(expected, api=self.api(decoded), fingerprint=self.fingerprint)
            self.assertEqual(result['status'], 'VERIFIED')
        legacy = fixture.record()
        legacy['command'].append('--today-marketing')
        # The old standalone offline record builder is intentionally unchanged;
        # it cannot turn a flag in metadata into a new activation authorization.
        with self.assertRaises(s.IdentityError):
            s.expected_launch(legacy, fixture.ROOT)

    def test_existing_launcher_parses_flag_without_changing_source_approval_arguments(self):
        from tools import private_acc
        for marketing in (False, True):
            with patch.object(private_acc, 'main_owners') as dispatch:
                private_acc.main(integrated_launch(marketing)[4:])
            args = dispatch.call_args.args[0]
            self.assertIs(args.today_marketing, marketing)
            self.assertEqual(args.approve_manifest, 'a' * 64)
            self.assertEqual(args.project_bridge_policy, fixture.ROOT + r'\synthetic-project-bridge.json')
            self.assertEqual(args.approve_project_bridge_policy, '5' * 64)
            self.assertEqual(args.approve_subscription, '1' * 64)
