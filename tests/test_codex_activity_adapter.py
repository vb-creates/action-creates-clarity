"""Synthetic metadata index/journal fixtures; no real Codex files are accessed."""

import json
import os
import sqlite3
import stat
import tempfile
import unittest
import uuid
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from src.codex_activity_adapter import (
    CodexDiscoveryError, LocalCodexMetadataAdapter, canonical_path, safe_directory,
)


@contextmanager
def fixture_index(path):
    connection = sqlite3.connect(path)
    try:
        yield connection
        connection.commit()
    finally:
        connection.close()


def create_codex_fixture(root, repository):
    source = root / "synthetic-codex"
    source.mkdir()
    (repository / ".git").mkdir(parents=True)
    with fixture_index(source / "state_5.sqlite") as con:
        con.execute("CREATE TABLE threads(id TEXT PRIMARY KEY,cwd TEXT,rollout_path TEXT,created_at INTEGER,updated_at INTEGER,title TEXT,first_user_message TEXT)")
    # Unrelated private source files must never be opened.
    (source / "auth.json").write_text('{"private":"SYNTHETIC_PRIVATE_MARKER"}', encoding="utf-8")
    (source / "config.toml").write_text("SYNTHETIC_PRIVATE_MARKER", encoding="utf-8")
    return source


def add_journal(source, repository, *, content=b'{"private":"SYNTHETIC_PRIVATE_MARKER"}\n', record_id=None, path=None):
    record_id = record_id or str(uuid.uuid4())
    path = path or source / "sessions" / "2026" / "10" / "14" / f"rollout-2026-10-14T10-00-00-{record_id}.jsonl"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content)
    with fixture_index(source / "state_5.sqlite") as con:
        con.execute("INSERT INTO threads VALUES(?,?,?,?,?,?,?)", (record_id, str(repository), str(path), 1791972000, 1791972001, "SYNTHETIC_PRIVATE_MARKER", "SYNTHETIC_PRIVATE_MARKER"))
    return path


class CodexActivityAdapterTests(unittest.TestCase):
    def setUp(self):
        parent = Path(__file__).resolve().parents[1] / ".test-tmp"
        parent.mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(prefix="codex-metadata-", dir=parent)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.repo = self.root / "repository"
        self.source = create_codex_fixture(self.root, self.repo)
        self.adapter = LocalCodexMetadataAdapter()

    def discover(self):
        return self.adapter.discover(str(self.source), str(self.repo), lambda: None)

    def test_discovery_reads_only_one_framing_byte_never_transcript_or_credentials(self):
        journal = add_journal(self.source, self.repo)
        real_read = os.read
        reads = []
        def read(fd, amount):
            reads.append(amount)
            return real_read(fd, amount)
        with patch("src.codex_activity_adapter.os.read", side_effect=read), patch.object(Path, "read_text", side_effect=AssertionError("No text files")), patch.object(Path, "read_bytes", side_effect=AssertionError("No transcript bodies")):
            summary = self.discover()
        self.assertEqual(reads, [1])
        self.assertEqual(summary["available_files"], 1)
        self.assertNotIn("SYNTHETIC_PRIVATE_MARKER", json.dumps(summary))
        self.assertNotIn(str(journal), json.dumps(summary))
        self.assertNotIn(str(self.repo), json.dumps(summary))

    def test_only_repository_scoped_index_rows_are_discovered(self):
        add_journal(self.source, self.repo)
        other = self.root / "unapproved"
        add_journal(self.source, other)
        self.assertEqual(self.discover()["matched_records"], 1)

    def test_sqlite_authorizer_reads_only_allowlisted_metadata_columns(self):
        add_journal(self.source, self.repo)
        original = sqlite3.connect
        reads = []
        class Wrapped:
            def __init__(wrapped, *args, **kwargs):
                wrapped.connection = original(*args, **kwargs)
            def __getattr__(wrapped, key):
                return getattr(wrapped.connection, key)
            def set_authorizer(wrapped, callback):
                def audit(*args):
                    if args[0] == sqlite3.SQLITE_READ:
                        reads.append((args[1], args[2]))
                    return callback(*args)
                wrapped.connection.set_authorizer(audit)
        with patch("src.codex_activity_adapter.sqlite3.connect", side_effect=Wrapped):
            result = self.discover()
        self.assertEqual(result["available_files"], 1)
        self.assertTrue(reads)
        self.assertTrue(all(table == "threads" and column in {"id", "cwd", "rollout_path", "created_at", "updated_at"} for table, column in reads))

    def test_discovery_is_bounded_and_oversized_index_is_not_opened(self):
        for _ in range(3):
            add_journal(self.source, self.repo)
        with patch("src.codex_activity_adapter.MAX_RECORDS", 2):
            result = self.discover()
        self.assertEqual(result["matched_records"], 2)
        self.assertTrue(result["bounded"])
        with patch("src.codex_activity_adapter.MAX_INDEX_BYTES", 1), patch("src.codex_activity_adapter.sqlite3.connect", side_effect=AssertionError("No oversized index access")):
            with self.assertRaises(CodexDiscoveryError) as failure:
                self.discover()
        self.assertEqual(failure.exception.category, "oversized_index")

    def test_journal_changed_during_framing_check_is_skipped(self):
        journal = add_journal(self.source, self.repo)
        original = os.read
        def read(fd, amount):
            value = original(fd, amount)
            with journal.open("ab") as file:
                file.write(b"unfinished")
            return value
        with patch("src.codex_activity_adapter.os.read", side_effect=read):
            result = self.discover()
        self.assertEqual(result["available_files"], 0)
        self.assertEqual(result["skipped"]["partial_write"], 1)

    def test_deadline_expiration_fails_before_source_access(self):
        with patch("src.codex_activity_adapter.time.monotonic", side_effect=[0, 6]), patch("src.codex_activity_adapter.safe_directory", side_effect=AssertionError("No source access after deadline")):
            with self.assertRaises(CodexDiscoveryError) as failure:
                self.discover()
        self.assertEqual(failure.exception.category, "discovery_timeout")

    def test_partial_writes_empty_files_and_oversized_files_are_skipped(self):
        add_journal(self.source, self.repo, content=b"unfinished")
        add_journal(self.source, self.repo, content=b"")
        large = add_journal(self.source, self.repo, content=b"x" * 100 + b"\n")
        with patch("src.codex_activity_adapter.MAX_JOURNAL_BYTES", 90):
            result = self.discover()
        self.assertEqual(result["available_files"], 0)
        self.assertEqual(result["skipped"]["partial_write"], 2)
        self.assertEqual(result["skipped"]["oversized"], 1)
        self.assertTrue(large.exists())

    def test_unapproved_paths_and_unsupported_layouts_are_never_opened(self):
        add_journal(self.source, self.repo, path=self.root / "private.jsonl")
        add_journal(self.source, self.repo, path=self.source / "sessions" / "2026" / "10" / "14" / "unsupported.csv")
        with patch("src.codex_activity_adapter.os.open", side_effect=AssertionError("Unsafe file must never be opened")):
            result = self.discover()
        self.assertEqual(result["available_files"], 0)
        self.assertEqual(sum(result["skipped"].values()), 2)

    def test_sessions_directory_path_is_skipped_and_valid_neighbor_survives(self):
        valid = add_journal(self.source, self.repo)
        record_id = str(uuid.uuid4())
        with fixture_index(self.source / "state_5.sqlite") as con:
            con.execute("INSERT INTO threads VALUES(?,?,?,?,?,?,?)",
                        (record_id, str(self.repo), str(self.source / "sessions"), 1791972000, 1791972002, "Synthetic title", "Synthetic thought"))
        result = self.discover()
        self.assertEqual(result["matched_records"], 2)
        self.assertEqual(result["available_files"], 1)
        self.assertEqual(result["skipped"]["unsupported_format"], 1)
        self.assertTrue(valid.exists())

    @unittest.skipUnless(os.name == "nt", "Windows local-volume eligibility")
    def test_remote_unknown_and_unavailable_volumes_fail_before_filesystem_access(self):
        for kind in (0, 1, 4, 5, 99):
            with self.subTest(kind=kind), patch("src.codex_activity_adapter._windows_drive_type", return_value=kind) as drive, patch.object(Path, "lstat", side_effect=AssertionError("No network filesystem access")):
                with self.assertRaises(ValueError):
                    safe_directory("Z:\\synthetic\\codex")
                drive.assert_called_once_with("z:\\")
        with patch("src.codex_activity_adapter._windows_drive_type", side_effect=OSError("Synthetic unavailable API")), patch.object(Path, "lstat", side_effect=AssertionError("No access when classification fails")):
            with self.assertRaises(ValueError):
                safe_directory("Z:\\synthetic\\codex")

    @unittest.skipUnless(os.name == "nt", "Windows local-volume eligibility")
    def test_known_local_volume_types_remain_eligible(self):
        for kind in (2, 3, 6):
            with self.subTest(kind=kind), patch("src.codex_activity_adapter._windows_drive_type", return_value=kind):
                self.assertEqual(safe_directory(str(self.source)), canonical_path(str(self.source)))

    @unittest.skipUnless(os.name == "nt", "Windows local-volume eligibility")
    def test_volume_api_uses_only_system_dll_and_fixed_signature(self):
        from src.codex_activity_adapter import _windows_drive_type
        with patch("ctypes.WinDLL") as dll:
            dll.return_value.GetDriveTypeW.return_value = 3
            self.assertEqual(_windows_drive_type("C:\\"), 3)
        dll.assert_called_once_with("kernel32.dll", use_last_error=True, winmode=0x800)
        dll.return_value.GetDriveTypeW.assert_called_once_with("C:\\")

    def test_missing_index_unknown_schema_and_invalid_sqlite_fail_closed(self):
        index = self.source / "state_5.sqlite"
        index.unlink()
        with self.assertRaises(CodexDiscoveryError):
            self.discover()
        with fixture_index(index) as con:
            con.execute("CREATE TABLE threads(title TEXT)")
        with self.assertRaises(CodexDiscoveryError) as failure:
            self.discover()
        self.assertEqual(failure.exception.category, "unsupported_index")
        index.write_bytes(b"Not a metadata index")
        with self.assertRaises(CodexDiscoveryError) as failure:
            self.discover()
        self.assertEqual(failure.exception.category, "index_unavailable")

    def test_views_are_not_accepted_as_supported_metadata_tables(self):
        with fixture_index(self.source / "state_5.sqlite") as con:
            con.execute("DROP TABLE threads")
            con.execute("CREATE VIEW threads AS SELECT 'private' AS id")
        with self.assertRaises(CodexDiscoveryError):
            self.discover()

    def test_aliases_hardlinks_and_reparse_points_are_rejected_before_read(self):
        journal = add_journal(self.source, self.repo)
        original = Path.lstat
        for field, value in (("st_nlink", 2), ("st_file_attributes", 0x400), ("st_ino", 0), ("st_mode", stat.S_IFLNK | 0o777)):
            with self.subTest(field=field):
                def fake(path, *args, **kwargs):
                    result = original(path, *args, **kwargs)
                    if path == journal:
                        values = {key: getattr(result, key) for key in dir(result) if key.startswith("st_")}
                        values[field] = value
                        return SimpleNamespace(**values)
                    return result
                with patch.object(Path, "lstat", fake), patch("src.codex_activity_adapter.os.open", side_effect=AssertionError("Alias must never be opened")):
                    result = self.discover()
                self.assertEqual(result["skipped"]["unsafe_path"], 1)

    def test_index_alias_is_rejected_before_sqlite_opens(self):
        original = Path.lstat
        def fake(path, *args, **kwargs):
            result = original(path, *args, **kwargs)
            if path.name == "state_5.sqlite":
                values = {key: getattr(result, key) for key in dir(result) if key.startswith("st_")}
                values["st_nlink"] = 2
                return SimpleNamespace(**values)
            return result
        with patch.object(Path, "lstat", fake), patch("src.codex_activity_adapter.sqlite3.connect", side_effect=AssertionError("No unsafe DB open")):
            with self.assertRaises(CodexDiscoveryError) as failure:
                self.discover()
        self.assertEqual(failure.exception.category, "unsafe_path")

    def test_partial_index_replacement_or_append_is_rejected(self):
        add_journal(self.source, self.repo)
        original = Path.lstat
        count = 0
        def fake(path, *args, **kwargs):
            nonlocal count
            result = original(path, *args, **kwargs)
            if path.name == "state_5.sqlite":
                count += 1
                if count > 1:
                    values = {key: getattr(result, key) for key in dir(result) if key.startswith("st_")}
                    values["st_mtime_ns"] += 1
                    return SimpleNamespace(**values)
            return result
        with patch.object(Path, "lstat", fake):
            with self.assertRaises(CodexDiscoveryError) as failure:
                self.discover()
        self.assertEqual(failure.exception.category, "partial_index")

    def test_live_wal_is_not_read_and_checkpoint_lag_is_disclosed(self):
        add_journal(self.source, self.repo)
        (self.source / "state_5.sqlite-wal").write_bytes(b"SYNTHETIC_PRIVATE_MARKER")
        result = self.discover()
        self.assertTrue(result["index_may_lag"])
        self.assertEqual(result["available_files"], 1)

    def test_absolute_paths_traversal_unc_and_missing_roots(self):
        for value in ("relative", str(self.source / ".." / "elsewhere"), "\\\\server\\share", str(self.root / "missing")):
            with self.subTest(value=value), self.assertRaises(ValueError):
                safe_directory(value)
        if os.name == "nt":
            self.assertEqual(canonical_path("\\\\?\\" + str(self.repo)), canonical_path(str(self.repo)))
            with self.assertRaises(ValueError):
                canonical_path(str(self.repo) + ":stream")
            for alias in (str(self.repo) + ".", str(self.repo) + " ", str(self.root / "SHORT~1")):
                with self.assertRaises(ValueError):
                    canonical_path(alias)

    def test_discovery_checks_authorization_before_any_source_access(self):
        with patch("src.codex_activity_adapter.safe_directory", side_effect=AssertionError("No access")):
            with self.assertRaises(PermissionError):
                self.adapter.discover(str(self.source), str(self.repo), lambda: (_ for _ in ()).throw(PermissionError("Revoked")))

    def test_native_symlink_boundary_when_supported(self):
        link = self.root / "alias"
        try:
            link.symlink_to(self.source, target_is_directory=True)
        except OSError:
            self.skipTest("Native symlink creation is unavailable without additional Windows privileges; reparse behavior is mocked above.")
        with self.assertRaises(ValueError):
            safe_directory(str(link))
