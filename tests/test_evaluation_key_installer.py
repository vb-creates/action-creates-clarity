"""Focused local installer checks; fake key values and disposable folders only."""
import io
import os
import re
import shutil
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from tools.founder_onboarding import install_evaluation_key as installer
from tools.founder_onboarding.runtime import private_directory

ROOT = Path(__file__).resolve().parents[1]
SYNTHETIC = b'sk-proj-SYNTHETIC-ONLY-NOT-A-REAL-KEY-' + b'x' * 60


@unittest.skipUnless(os.name == 'nt', 'Windows credential installer')
class EvaluationKeyInstallerTests(unittest.TestCase):
    def setUp(self):
        self.base = private_directory(ROOT / '.tmp')
        self.addCleanup(self.remove_fixture)
        self.folder = self.base
        item = patch.object(installer, 'FOLDER', self.folder)
        item.start(); self.addCleanup(item.stop)
        self.windows = installer.Windows()

    def remove_fixture(self):
        if self.base.parent != ROOT / '.tmp' or not re.fullmatch(r'founder-onboarding-[0-9a-f]{32}', self.base.name):
            raise AssertionError('Only this newly created disposable fixture may be removed')
        shutil.rmtree(self.base)

    def test_exclusive_install_has_private_acl_exact_synthetic_bytes_and_wipes_buffer(self):
        supplied = bytearray(SYNTHETIC)
        result = installer.install(self.windows, reader=lambda _: supplied)
        self.assertTrue(result['present']); self.assertFalse(result['bound'])
        self.assertEqual((self.folder / installer.FILENAME).read_bytes(), SYNTHETIC)
        self.assertEqual(supplied, bytearray(len(SYNTHETIC)))
        self.assertEqual(installer.check_acl(self.windows.sddl(self.folder / installer.FILENAME), file=True),
            installer.check_acl(self.windows.sddl(self.folder)))

    def test_existing_file_is_refused_before_prompt_and_never_overwritten(self):
        installer.install(self.windows, reader=lambda _: bytearray(SYNTHETIC))
        reader = Mock(side_effect=AssertionError('Must not request a key'))
        with self.assertRaises(installer.Refused): installer.install(self.windows, reader=reader)
        reader.assert_not_called()
        self.assertEqual((self.folder / installer.FILENAME).read_bytes(), SYNTHETIC)

    def test_metadata_check_does_not_read_file_contents(self):
        installer.install(self.windows, reader=lambda _: bytearray(SYNTHETIC))
        with patch.object(Path, 'read_bytes', side_effect=AssertionError('Read-back forbidden')), \
                patch.object(Path, 'read_text', side_effect=AssertionError('Read-back forbidden')), \
                patch.object(Path, 'open', side_effect=AssertionError('Content open forbidden')):
            result = installer.metadata(self.windows)
        self.assertTrue(result['present']); self.assertFalse(result['contents_read_back'])

    def test_invalid_input_and_cancellation_create_nothing(self):
        value = bytearray(b'not-a-provider-credential')
        with self.assertRaises(installer.Refused): installer.install(self.windows, reader=lambda _: value)
        self.assertFalse((self.folder / installer.FILENAME).exists())
        self.assertEqual(value, bytearray(len(value)))
        with self.assertRaises(KeyboardInterrupt):
            installer.install(self.windows, reader=Mock(side_effect=KeyboardInterrupt))
        self.assertFalse((self.folder / installer.FILENAME).exists())

    def test_redirected_console_is_refused_before_reading(self):
        with patch('msvcrt.getwch', side_effect=AssertionError('No input may be accepted')) as reader, \
                patch('sys.stdin', io.StringIO()), patch('sys.stdout', io.StringIO()), patch('sys.stderr', io.StringIO()):
            with self.assertRaises(installer.Refused): installer.masked_input(self.windows)
        reader.assert_not_called()

    def test_masked_input_never_echoes_value_and_flushes_queued_input(self):
        fake = Mock()
        text = SYNTHETIC.decode('ascii')
        out = io.StringIO()
        with patch('msvcrt.getwch', side_effect=list(text + '\r')), patch('sys.stdout', out):
            value = installer.masked_input(fake)
        self.assertEqual(value, SYNTHETIC)
        self.assertNotIn(text, out.getvalue()); self.assertIn('*' * len(text), out.getvalue())
        fake.console.assert_called_once(); fake.flush_input.assert_called_once()
        value[:] = b'\x00' * len(value)

    def test_creation_race_cannot_replace_existing_file(self):
        path, sid = installer.private_target(self.windows)
        self.windows.write_new(path, bytearray(SYNTHETIC), sid)
        with self.assertRaises(installer.Refused):
            self.windows.write_new(path, bytearray(b'sk-proj-different-synthetic-' + b'z' * 60), sid)
        self.assertEqual(path.read_bytes(), SYNTHETIC)

    def test_unexpected_acl_is_rejected(self):
        for sddl in ('D:(A;;FA;;;SY)(A;;FA;;;S-1-5-21-123)',
                'D:P(A;;FA;;;WD)(A;;FA;;;S-1-5-21-123)',
                'D:P(A;;FA;;;SY)(A;;FR;;;S-1-5-21-123)',
                'D:P(A;;FA;;;SY)(A;;FA;;;S-1-5-21-123)(A;;FA;;;BA)'):
            with self.subTest(sddl=sddl), self.assertRaises(installer.Refused): installer.check_acl(sddl)


if __name__ == '__main__': unittest.main()
