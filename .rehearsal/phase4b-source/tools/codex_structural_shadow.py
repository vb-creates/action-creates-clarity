"""Opt-in, one-journal diagnostic; NOT an ingestion adapter or a CLI.

No import from production, discovery, database initialization, writes, endpoints
or automatic invocation. A trusted, separately authorized in-process caller must
supply an existing database accessor, one stored diagnostic target and a bounded
local result sink. See README before any real use. Tests use disposable files.
"""

import hashlib
import os
import sys
import threading
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from src import codex_activity_adapter as metadata
from src import codex_activity_ingestion as ingestion
from src.git_response_guard import git_authorization_fence

# Deliberately reuse the reviewed test-only grammar, not a new production parser.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tests"))
import codex_large_frame_prototype as prototype


MAX_BYTES = 1024 * 1024  # ALL journal fetches, including prefix/framing bytes.
MAX_PREFIX_FRAMES = 127
_CATEGORIES = {
    "approval_required", "already_attempted", "invalid_target", "not_previously_identified",
    "authorization_changed", "unsafe_path", "source_changed", "io_error", "repository_boundary",
    "unknown_frame", "not_oversized", "frame_budget", "byte_budget", "work_budget", "wall_budget",
    "cpu_budget", "thread_mismatch", "malformed", "duplicate_key", "shape_or_depth", "token_budget",
    "key_budget", "truncated", "not_excluded", "unsupported_shape", "inspection_failed",
} | prototype.STRUCTURAL_DIAGNOSTIC_CATEGORIES


class ShadowRejected(ValueError):
    def __init__(self, category):
        self.category = category if category in _CATEGORIES else "inspection_failed"
        super().__init__(self.category)  # Never messages, paths or payloads.


class _AuthorizationChanged(PermissionError):
    pass


@dataclass(frozen=True, repr=False)
class ShadowTarget:
    journal_path: str
    source_ref: str
    line_number: int
    byte_offset: int
    authorization_revision: int


def _signature(value):
    # Match production's portable path/fd contract. Windows lstat/fstat ctime
    # semantics differ on supported Python versions, so ctime is not comparable.
    return (*metadata._identity(value), value.st_size, value.st_mtime_ns)


class _Frame:
    """One pinned fd, no OS/user-space prefetch past the first LF.

    Byte-sized OS reads are intentional: larger ordinary reads can fetch another
    unapproved frame. Work/time checks bound the loop; blocking local I/O cannot
    be preempted. The structural scanner still consumes bounded 8 KiB chunks.
    """
    def __init__(self, fd):
        self.fd = fd
        self.limit = self.fetched = 0
        self.capture = None

    def tell(self):
        return os.lseek(self.fd, 0, os.SEEK_CUR)

    def begin(self, limit, *, capture=False):
        self.limit, self.fetched = limit, 0
        self.capture = bytearray() if capture else None


class _FileBudget(prototype.SyntheticBudget):
    """Shadow-only read override; the reviewed synthetic API remains unchanged."""
    def __init__(self, frame, database_path, guard):
        self.frame, self.database_path = frame, database_path
        super().__init__(guard, max_bytes=MAX_BYTES)

    def read(self, stream, size, *, line=False):
        self._check_thread()
        if stream is not self.frame or line or type(size) is not int or size <= 0:
            raise ShadowRejected("invalid_target")
        with git_authorization_fence(self.database_path):
            self.check(authorize=True)
            allowance = min(size, prototype.CHUNK, self.max_bytes - self.bytes_read,
                            stream.limit - stream.fetched)
            if allowance <= 0:
                self.reject("byte_budget" if self.bytes_read >= self.max_bytes else "frame_budget")
            chunk = bytearray()
            for index in range(allowance):
                if index % 256 == 0:
                    self.check(force=True)
                # The allowance is computed BEFORE every actual one-byte read;
                # there is no buffered or sentinel read beyond the cap or LF.
                if self.bytes_read >= self.max_bytes or stream.fetched >= stream.limit:
                    self.reject("byte_budget")
                raw = os.read(stream.fd, 1)
                self.bytes_read += len(raw)
                stream.fetched += len(raw)
                if not raw:
                    break
                chunk.extend(raw)
                if raw == b"\n":
                    break
            self.check(authorize=True)
            if stream.capture is not None:
                stream.capture.extend(chunk)
            return bytes(chunk)


class OneJournalShadow:
    """One attempt per object, with no I/O until run(approved=True, ...).

    db must already exist; it is never constructed or initialized here. Only
    get_project_codex_connection/check_codex_authorization are called. Consent
    mutations must use ACC's SAME-PROCESS database-keyed fence. This interface is
    not a safe standalone multi-process live runner. Result sinks are trusted,
    bounded local callbacks, never providers or evidence persistence callbacks.
    """
    def __init__(self, db, project_id, target):
        self.db, self.project_id, self.target = db, project_id, target
        self.attempted = False
        self._attempt_lock = threading.Lock()

    def _guard(self):
        try:
            self.db.check_codex_authorization(self.project_id, self.source_id, self.revision)
        except PermissionError:
            raise _AuthorizationChanged from None
        current = self.db.get_project_codex_connection(self.project_id)
        if (not current or current["authorization_revision"] != self.revision
                or current["source_id"] != self.source_id or current["source_status"] != "active"
                or current["source_kind"] != "codex" or current["permissions"] != self.permissions
                or current["source_root"] != self.source_root
                or current["repository_path"] != self.repository_path):
            raise _AuthorizationChanged

    def _select(self):
        target = self.target
        if (type(target) is not ShadowTarget or not isinstance(target.journal_path, str)
                or not isinstance(target.source_ref, str) or len(target.source_ref) != 16
                or any(char not in "0123456789abcdef" for char in target.source_ref)
                or type(target.line_number) is not int or not 2 <= target.line_number <= MAX_PREFIX_FRAMES + 1
                or type(target.byte_offset) is not int or not 0 < target.byte_offset < MAX_BYTES
                or type(target.authorization_revision) is not int):
            raise ShadowRejected("invalid_target")
        connection = self.db.get_project_codex_connection(self.project_id)
        if (not connection or connection["authorization_revision"] != target.authorization_revision
                or connection["source_status"] != "active" or connection["source_kind"] != "codex"
                or connection["permissions"] != {"read_only": True, "scopes": ingestion.SCOPES}):
            raise ShadowRejected("authorization_changed")
        self.source_id, self.revision = connection["source_id"], target.authorization_revision
        self.source_root, self.repository_path = connection["source_root"], connection["repository_path"]
        self.permissions = connection["permissions"]
        self._guard()
        journal = metadata.canonical_path(target.journal_path)
        source = metadata.canonical_path(self.source_root)
        relative = journal.relative_to(source / "sessions")
        if len(relative.parts) != 4:
            raise ShadowRejected("unsafe_path")
        match = metadata._JOURNAL.fullmatch(relative.parts[-1])
        if (not match or match[1] != "-".join(relative.parts[:3])
                or not ingestion.valid_segment_id(match[2].lower())):
            raise ShadowRejected("unsafe_path")
        date.fromisoformat(match[1])
        self.thread_id = match[2].lower()
        reference = hashlib.sha256((self.source_id + ":" + self.thread_id).encode()).hexdigest()[:16]
        diagnostics = (connection.get("ingestion") or {}).get("summary", {}).get("diagnostics")
        if diagnostics is None:
            raise ShadowRejected("not_previously_identified")
        ingestion.validate_ingestion_diagnostics(diagnostics)
        if reference != target.source_ref or not any(
                entry["source_ref"] == reference and entry["stage"] == "frame_read"
                and entry["category"] == "oversized" and entry["line_number"] == target.line_number
                and entry["byte_offset"] == target.byte_offset for entry in diagnostics["entries"]):
            raise ShadowRejected("not_previously_identified")
        return journal

    def _stable(self, journal, first, fd):
        for path, identity in self.directories:
            self.budget.check(force=True)
            if metadata._identity(metadata._safe_stat(path, directory=True)) != identity:
                raise ShadowRejected("source_changed")
        if (_signature(metadata._safe_stat(journal)) != _signature(first)
                or _signature(os.fstat(fd)) != _signature(first)):
            raise ShadowRejected("source_changed")
        self.budget.check(force=True)

    def run(self, *, approved=False, publish=None):
        if approved is not True:
            raise ShadowRejected("approval_required")
        with self._attempt_lock:
            if self.attempted:
                raise ShadowRejected("already_attempted")
            self.attempted = True  # Failures also consume the one-shot attempt.
        if not callable(publish):
            raise ShadowRejected("invalid_target")
        fd = None
        try:
            frame = _Frame(-1)
            budget = _FileBudget(frame, self.db.path, self._guard)
            self.budget = budget
            with git_authorization_fence(self.db.path):
                budget.check(force=True)
                journal = self._select()
            # One thread owns the whole budget, including path checks, parsing,
            # consent callbacks and publication. No SQL write transaction held.
            budget.check(authorize=True)
            repository = metadata.canonical_path(self.repository_path)
            source = metadata.canonical_path(self.source_root)
            if repository == repository.parent or source == source.parent:
                raise ShadowRejected("unsafe_path")
            directories = set(journal.parents) | set((repository, repository / ".git", *repository.parents))
            self.directories = []
            # Parent-first checks preserve safe_directory's alias boundary while
            # checking the shared deadline between every controllable stat.
            for path in sorted(directories, key=lambda item: len(item.parts)):
                budget.check(force=True)
                self.directories.append((path, metadata._identity(metadata._safe_stat(path, directory=True))))
                budget.check(force=True)
            first = metadata._safe_stat(journal)
            if (not 0 < first.st_size <= metadata.MAX_JOURNAL_BYTES
                    or first.st_dev != metadata._safe_stat(source, directory=True).st_dev):
                raise ShadowRejected("unsafe_path")
            with git_authorization_fence(self.db.path):
                budget.check(authorize=True)
                fd = os.open(journal, os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0))
                frame.fd = fd
                self._stable(journal, first, fd)
                budget.check(authorize=True)
            for line in range(1, self.target.line_number):
                start = frame.tell()
                if start >= self.target.byte_offset:
                    raise ShadowRejected("invalid_target")
                prefix_limit = min(ingestion.MAX_LINE, self.target.byte_offset - start)
                frame.begin(prefix_limit, capture=True)
                prototype._Scanner(frame, budget, prefix_limit).scan(excluded=False)
                raw = bytes(frame.capture)
                kind, payload = ingestion.classify_frame(raw)
                if line == 1 or kind == "session_meta":
                    segment = ingestion.segment_header(raw, self.repository_path, line, start)
                    if line == 1 and segment["segment_id"] != self.thread_id:
                        raise ShadowRejected("repository_boundary")
                elif kind == "turn_context" and metadata.canonical_path(
                        ingestion._leaf(payload, "cwd", 4096)) != metadata.canonical_path(self.repository_path):
                    raise ShadowRejected("repository_boundary")
                budget.check(authorize=True)
            if frame.tell() != self.target.byte_offset:
                raise ShadowRejected("invalid_target")
            frame.begin(MAX_BYTES)  # No capture of the selected private frame.
            receipt = prototype._Scanner(frame, budget, MAX_BYTES).scan()
            length = receipt.end - receipt.start
            if length <= ingestion.MAX_LINE:
                raise ShadowRejected("not_oversized")
            self._stable(journal, first, fd)
            budget.check(authorize=True)
            os.close(fd)
            fd = None
            result = {"outcome": "classified_excluded", "frame_type": receipt.frame_type,
                      "excluded_type": receipt.excluded_type, "frame_bytes": length,
                      "total_journal_bytes": budget.bytes_read,
                      "prefix_frames_checked": self.target.line_number - 1, "persisted": False}
            with git_authorization_fence(self.db.path):
                budget.check(authorize=True)
                publish(result)  # Only fixed labels/counts; not an evidence sink.
            return None
        except ShadowRejected:
            raise
        except prototype.PrototypeRejected as error:
            raise ShadowRejected(str(error)) from None
        except _AuthorizationChanged:
            raise ShadowRejected("authorization_changed") from None
        except metadata.CodexDiscoveryError:
            raise ShadowRejected("unsafe_path") from None
        except OSError:
            raise ShadowRejected("io_error") from None
        except Exception:
            raise ShadowRejected("unknown_frame") from None
        finally:
            if fd is not None:
                try:
                    os.close(fd)
                except OSError:
                    raise ShadowRejected("io_error") from None
