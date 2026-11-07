"""Replaceable, metadata-only discovery with an internal authorized visitor.

The undocumented state_5 index is read immutable/read-only (never its WAL).
Journal access is limited to stat and ONE final framing byte, not JSON parsing.
This identifies candidate files, not verified tasks or implementation evidence.
Only the separately consented Phase 4B reader supplies a journal visitor;
ordinary structural discovery still reads no journal bodies.
"""

import os
import re
import sqlite3
import stat
import time
import uuid
from contextlib import closing
from datetime import date
from pathlib import Path
from typing import Protocol


class CodexDiscoveryError(Exception):
    """Fixed categories only; underlying SQLite/path errors are never exposed."""

    def __init__(self, category):
        self.category = category if isinstance(category, str) and category in SKIP_REASONS | DISCOVERY_FAILURES else "discovery_failed"
        super().__init__("Local Codex metadata discovery could not complete.")


class CodexMetadataAdapter(Protocol):
    def discover(self, source_root, repository_path, check_authorization): ...


SKIP_REASONS = frozenset({"unsafe_path", "missing_file", "oversized", "partial_write", "unsupported_format", "invalid_metadata"})
DISCOVERY_FAILURES = frozenset({"unsafe_path", "oversized_index", "unsupported_index", "index_unavailable", "partial_index", "discovery_timeout", "discovery_failed"})
MAX_INDEX_BYTES = 64 * 1024 * 1024
MAX_JOURNAL_BYTES = 256 * 1024 * 1024
MAX_RECORDS = 200
DISCOVERY_SECONDS = 5
_JOURNAL = re.compile(r"rollout-(\d{4}-\d{2}-\d{2})T\d{2}-\d{2}-\d{2}-([a-fA-F0-9-]{36})\.jsonl", re.I)


def canonical_path(value):
    """Accept local absolute paths only, including Codex's Windows extended prefix."""
    if not isinstance(value, str) or not value or len(value) > 4096 or any(ord(c) < 32 for c in value):
        raise ValueError("Provide an absolute local path.")
    if value.startswith("\\\\?\\"):
        value = value[4:]
    if value.startswith(("\\\\", "//")) or (os.name == "nt" and ":" in value[2:]):
        raise ValueError("Provide an absolute local path without aliases or alternate streams.")
    path = Path(value)
    if not path.is_absolute() or ".." in path.parts:
        raise ValueError("Provide an absolute local path without traversal.")
    if os.name == "nt" and any(part.endswith((".", " ")) or re.search(r"~\d", part) for part in path.parts[1:]):
        raise ValueError("Use full local paths without Windows name aliases.")
    return Path(os.path.normcase(os.path.abspath(path)))


def _identity(value):
    return (value.st_dev, value.st_ino, value.st_mode, value.st_nlink)


def _windows_drive_type(anchor):
    """Read the OS drive classification without opening a file or loading a DLL
    from the repository/current directory. An unavailable result fails closed.
    """
    import ctypes
    from ctypes import wintypes
    kernel = ctypes.WinDLL("kernel32.dll", use_last_error=True, winmode=0x800)
    get_drive_type = kernel.GetDriveTypeW
    get_drive_type.argtypes = [wintypes.LPCWSTR]
    get_drive_type.restype = wintypes.UINT
    return get_drive_type(anchor)


def _require_local_volume(path):
    if os.name != "nt":
        return
    try:
        # DRIVE_REMOVABLE, DRIVE_FIXED and DRIVE_RAMDISK are local. Remote,
        # optical, missing and unknown volumes are unsupported, never guessed.
        eligible = _windows_drive_type(path.anchor) in {2, 3, 6}
    except (OSError, AttributeError):
        eligible = False
    if not eligible:
        raise ValueError("Select a verifiable local filesystem volume.")


def _safe_stat(path, *, directory=False):
    # Check before lstat/open: a mapped drive must not trigger network file I/O.
    _require_local_volume(path)
    value = path.lstat()
    if (stat.S_ISLNK(value.st_mode) or getattr(value, "st_file_attributes", 0) & 0x400
            or not value.st_ino or not value.st_dev
            or not (stat.S_ISDIR(value.st_mode) if directory else stat.S_ISREG(value.st_mode))
            or (not directory and value.st_nlink != 1)):
        raise CodexDiscoveryError("unsafe_path")
    return value


def safe_directory(value):
    path = canonical_path(value)
    if path == path.parent:
        raise ValueError("Authorize a specific directory, not a filesystem root.")
    try:
        for parent in reversed((path, *path.parents)):
            _safe_stat(parent, directory=True)
    except (OSError, CodexDiscoveryError):
        raise ValueError("The authorized directory must exist without filesystem aliases.") from None
    return path


def validate_connection_paths(source_root, repository_path):
    source, repository = safe_directory(source_root), safe_directory(repository_path)
    # A repository association is explicit and structural; this executes no Git.
    try:
        _safe_stat(repository / ".git", directory=True)
    except (OSError, CodexDiscoveryError):
        raise ValueError("Select a local repository with a real .git directory.") from None
    return str(source), str(repository)


class LocalCodexMetadataAdapter:
    def discover(self, source_root, repository_path, check_authorization, *, journal_visitor=None,
                 stage_callback=None, rejection_callback=None):
        deadline = time.monotonic() + DISCOVERY_SECONDS
        authorization_error = None

        def stage(name, identifier=None):
            if stage_callback is not None:
                stage_callback(name, identifier)

        def guard():
            nonlocal authorization_error
            try:
                check_authorization()
            except Exception as error:
                authorization_error = error
                raise
            if time.monotonic() >= deadline:
                raise CodexDiscoveryError("discovery_timeout")

        stage("source_validation")
        guard()
        journals = []
        source, repository = safe_directory(source_root), safe_directory(repository_path)
        source_identity = _identity(_safe_stat(source, directory=True))
        index = source / "state_5.sqlite"
        try:
            stage("index_access")
            before = _safe_stat(index)
            if before.st_size > MAX_INDEX_BYTES:
                raise CodexDiscoveryError("oversized_index")
            # Never follow/read SQLite's live WAL or create a lock/journal file.
            # Its existence means the metadata checkpoint may lag live activity.
            wal = index.with_name(index.name + "-wal")
            may_lag = wal.exists()
            summary = {"matched_records": 0, "available_files": 0, "skipped": {key: 0 for key in sorted(SKIP_REASONS)},
                       "bounded": False, "index_may_lag": may_lag, "adapter_version": 1}

            def rejected(category, identifier, error):
                category = category if category in SKIP_REASONS else "invalid_metadata"
                summary["skipped"][category] += 1
                if rejection_callback is not None:
                    rejection_callback(category, identifier, error)

            with closing(sqlite3.connect(index.as_uri() + "?mode=ro&immutable=1", uri=True, timeout=1)) as connection:
                connection.execute("PRAGMA query_only=ON")
                connection.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, 16384)
                connection.set_progress_handler(lambda: int(time.monotonic() >= deadline), 1000)
                schema = connection.execute("SELECT type,sql FROM sqlite_master WHERE name='threads'").fetchone()
                if not schema or schema[0] != "table" or not re.match(r"CREATE\s+TABLE\s", schema[1] or "", re.I):
                    raise CodexDiscoveryError("unsupported_index")
                columns = {row[1]: row[2].upper() for row in connection.execute("PRAGMA table_info(threads)")}
                if any(columns.get(key) != kind for key, kind in {
                    "id": "TEXT", "cwd": "TEXT", "rollout_path": "TEXT", "created_at": "INTEGER", "updated_at": "INTEGER",
                }.items()):
                    raise CodexDiscoveryError("unsupported_index")

                def matches(value):
                    try:
                        return int(canonical_path(value) == repository)
                    except ValueError:
                        return 0

                # Only fixed structural columns. Never SELECT titles, prompts,
                # reasoning, commands, tool outputs, auth/config or attachments.
                connection.create_function("acc_repo_match", 1, matches, deterministic=True)
                def allow_metadata(action, table, column, _database, _trigger):
                    if action == sqlite3.SQLITE_READ:
                        return sqlite3.SQLITE_OK if table == "threads" and column in {"id", "cwd", "rollout_path", "created_at", "updated_at"} else sqlite3.SQLITE_DENY
                    if action == sqlite3.SQLITE_SELECT or (action == sqlite3.SQLITE_FUNCTION and column == "acc_repo_match"):
                        return sqlite3.SQLITE_OK
                    return sqlite3.SQLITE_DENY
                connection.set_authorizer(allow_metadata)
                stage("index_query")
                rows = connection.execute(
                    "SELECT id,rollout_path,created_at,updated_at FROM threads "
                    "WHERE acc_repo_match(cwd)=1 ORDER BY updated_at DESC LIMIT ?", (MAX_RECORDS + 1,),
                ).fetchall()
                summary["bounded"] = len(rows) > MAX_RECORDS
                for record_id, journal_path, created, updated in rows[:MAX_RECORDS]:
                    stage("journal_metadata", record_id)
                    guard()
                    summary["matched_records"] += 1
                    try:
                        if (not isinstance(record_id, str) or str(uuid.UUID(record_id)) != record_id.lower()
                                or not all(isinstance(t, int) and 0 <= t <= 4102444800 for t in (created, updated))):
                            raise CodexDiscoveryError("invalid_metadata")
                        journal = canonical_path(journal_path)
                        relative = journal.relative_to(source / "sessions")
                        parts = relative.parts
                        if len(parts) != 4:
                            raise CodexDiscoveryError("unsupported_format")
                        match = _JOURNAL.fullmatch(parts[-1])
                        if not match or match[2].lower() != record_id.lower():
                            raise CodexDiscoveryError("unsupported_format")
                        if not re.fullmatch(r"\d{4}/\d{2}/\d{2}", "/".join(parts[:3])):
                            raise CodexDiscoveryError("unsupported_format")
                        date(int(parts[0]), int(parts[1]), int(parts[2]))
                        date.fromisoformat(match[1])
                        for parent in reversed(journal.parents):
                            _safe_stat(parent, directory=True)
                        first = _safe_stat(journal)
                        if first.st_dev != before.st_dev:
                            raise CodexDiscoveryError("unsafe_path")
                        if first.st_size > MAX_JOURNAL_BYTES:
                            raise CodexDiscoveryError("oversized")
                        if not first.st_size:
                            raise CodexDiscoveryError("partial_write")
                        fd = os.open(journal, os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0))
                        try:
                            if _identity(os.fstat(fd)) != _identity(first):
                                raise CodexDiscoveryError("unsafe_path")
                            # Unbuffered framing check: read precisely ONE byte.
                            os.lseek(fd, -1, os.SEEK_END)
                            complete_frame = os.read(fd, 1) == b"\n"
                            last = os.fstat(fd)
                        finally:
                            os.close(fd)
                        after = _safe_stat(journal)
                        if (_identity(first) != _identity(after) or _identity(last) != _identity(first)
                                or (first.st_size, first.st_mtime_ns) != (after.st_size, after.st_mtime_ns)
                                or (last.st_size, last.st_mtime_ns) != (first.st_size, first.st_mtime_ns)
                                or (not complete_frame and journal_visitor is None)):
                            raise CodexDiscoveryError("partial_write")
                        summary["available_files"] += 1
                        journals.append((journal, record_id))
                    except FileNotFoundError as error:
                        rejected("missing_file", record_id, error)
                    except (ValueError, TypeError, AttributeError) as error:
                        rejected("invalid_metadata", record_id, error)
                    except OSError as error:
                        rejected("unsafe_path", record_id, error)
                    except CodexDiscoveryError as error:
                        rejected(error.category, record_id, error)
            stage("index_access")
            guard()
            after_index = _safe_stat(index)
            if (_identity(before) != _identity(after_index)
                    or (before.st_size, before.st_mtime_ns) != (after_index.st_size, after_index.st_mtime_ns)
                    or source_identity != _identity(_safe_stat(safe_directory(str(source)), directory=True))):
                raise CodexDiscoveryError("partial_index")
        except CodexDiscoveryError:
            raise
        except TimeoutError:
            raise
        except PermissionError as error:
            # Preserve an authorization failure rather than hiding it as an
            # index error; filesystem permission errors remain sanitized.
            if error is authorization_error:
                raise
            check_authorization()
            raise CodexDiscoveryError("index_unavailable") from None
        except (OSError, sqlite3.Error) as error:
            if error is authorization_error:
                raise
            raise CodexDiscoveryError("index_unavailable") from None
        # Dispatch and ACC database work are not index operations. Exceptions
        # must retain their original type/category for the caller's diagnostics.
        # The index/root identity checks above still precede all journal reads.
        if journal_visitor is not None:
            for journal, record_id in reversed(journals):
                stage("journal_dispatch", record_id)
                guard()
                journal_visitor(journal, record_id)
        return summary
