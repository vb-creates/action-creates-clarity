"""Bounded, read-only ingestion of visible Codex records, never AI context.

The journal format is undocumented. A byte-span reader skips private payloads
without JSON-decoding them. Only explicitly allowlisted visible leaves decode.
Recorded actions/outcomes are reports, never independently verified results.
"""

import hashlib
import io
import json
import os
import re
import sqlite3
import time
import threading
import uuid
from datetime import datetime

from .codex_activity_adapter import (
    CodexDiscoveryError, DISCOVERY_FAILURES, SKIP_REASONS, LocalCodexMetadataAdapter,
    _identity, _safe_stat, canonical_path, safe_directory,
)
from .git_response_guard import git_authorization_fence
from .connected_context_security import normalized_metadata_key, validate_connected_text

MAX_LINE = 64 * 1024
READ_BUFFER = 8192
MAX_READ = 2 * 1024 * 1024
MAX_LINES = 128
MAX_FILES = 8
MAX_TEXT = 4000
KINDS = {"user_request", "assistant_report", "action_report"}
REASONS = {"malformed", "unsupported", "sensitive", "oversized", "partial_write", "journal_changed", "unavailable", "isolation_boundary"}
ISOLATION_VERSION = 1
SCOPES = ["codex_activity_ingestion", "codex_activity_metadata"]
_ACTIONS = {"exec_command", "apply_patch", "functions.exec_command", "functions.apply_patch"}
_RESPONSE_TYPES = {"message", "reasoning", "function_call", "function_call_output", "custom_tool_call", "custom_tool_call_output", "web_search_call", "local_shell_call"}
_EVENT_TYPES = {"user_message", "agent_message", "agent_reasoning", "token_count", "task_started", "task_complete", "turn_aborted"}
_JSON_PRIMITIVE = re.compile(rb"(?:null|true|false|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?)")
_SERIALIZED_SECRET = re.compile(
    r"\b(?:[a-z][a-z0-9_]*_)?(?:api[_ -]?key|access[_ -]?token|refresh[_ -]?token|"
    r"auth[_ -]?token|bearer[_ -]?token|token|password|private[_ -]?key|authorization|credentials?)"
    r"[\"']?\s*[:=]\s*\S+", re.I,
)
_LOCKS = {}
_LOCKS_GUARD = threading.Lock()
_SEGMENT_KEYS = {"segment_id", "segment_header_line", "segment_header_offset", "segment_header_hash"}
MAX_DIAGNOSTICS = 16
_DIAGNOSTIC_STAGES = {
    "source_validation", "index_access", "index_query", "journal_metadata", "journal_dispatch",
    "checkpoint_load", "journal_access", "journal_header", "checkpoint_resume", "frame_read",
    "frame_classification", "repository_check", "segment_validation", "record_extraction",
    "journal_integrity", "batch_persistence", "status_persistence", "startup_selection", "startup_ingestion",
    "authorization_check",
}
_DIAGNOSTIC_CATEGORIES = REASONS | DISCOVERY_FAILURES | SKIP_REASONS | {"timeout", "io_error", "parser_error", "persistence_error"}
_FRAME_TYPES = {"session_meta", "turn_context", "response_item", "event_msg", "unknown"}


class CodexActivityAuthorizationError(PermissionError):
    """Internal marker issued only by the pinned-consent guard, never file I/O."""


_EXCEPTION_TYPES = {kind: kind.__name__ for kind in (
    OSError, FileNotFoundError, PermissionError, TimeoutError, ValueError, TypeError, KeyError,
    RuntimeError, RecursionError, IndexError, AttributeError, AssertionError, OverflowError,
    MemoryError, NotImplementedError, SystemError, UnicodeError, UnicodeDecodeError, UnicodeEncodeError,
    json.JSONDecodeError, sqlite3.Error, sqlite3.OperationalError, sqlite3.IntegrityError,
    sqlite3.DatabaseError, sqlite3.ProgrammingError, sqlite3.DataError, sqlite3.InterfaceError,
    sqlite3.NotSupportedError, CodexDiscoveryError, BlockingIOError, CodexActivityAuthorizationError,
)}


def validate_ingestion_diagnostics(value):
    """Strict, payload-free contract shared by persistence and terminal logging."""
    if (not isinstance(value, dict) or set(value) != {"version", "entries", "omitted"}
            or type(value["version"]) is not int or value["version"] != 1
            or type(value["omitted"]) is not int or not 0 <= value["omitted"] <= 100000
            or not isinstance(value["entries"], list) or len(value["entries"]) > MAX_DIAGNOSTICS):
        raise ValueError("Invalid ingestion diagnostics.")
    for entry in value["entries"]:
        if (not isinstance(entry, dict) or set(entry) != {
                "stage", "category", "exception_class", "cause_class", "source_ref",
                "line_number", "byte_offset", "observed_bytes", "size_kind", "frame_type"}
                or any(not isinstance(entry[key], str) for key in (
                    "stage", "category", "exception_class", "cause_class", "frame_type", "size_kind"))
                or entry["stage"] not in _DIAGNOSTIC_STAGES
                or entry["category"] not in _DIAGNOSTIC_CATEGORIES
                or entry["exception_class"] not in set(_EXCEPTION_TYPES.values()) | {"none", "OtherError"}
                or entry["cause_class"] not in set(_EXCEPTION_TYPES.values()) | {"none", "OtherError"}
                or entry["frame_type"] not in _FRAME_TYPES
                or entry["size_kind"] not in {"unknown", "exact", "at_least"}
                or (entry["source_ref"] is not None and (not isinstance(entry["source_ref"], str)
                    or not re.fullmatch(r"[0-9a-f]{16}", entry["source_ref"])))
                or any(entry[key] is not None and (type(entry[key]) is not int or not 0 <= entry[key] <= 256 * 1024 * 1024 + MAX_LINE + 1)
                       for key in ("line_number", "byte_offset", "observed_bytes"))):
            raise ValueError("Invalid ingestion diagnostic entry.")


class IngestionDiagnostics:
    def __init__(self, source_id):
        self.source_id = source_id
        self.value = {"version": 1, "entries": [], "omitted": 0}
        self.at("source_validation")

    def at(self, stage, thread_id=None, *, line_number=None, byte_offset=None, raw=None):
        # No arbitrary identifiers or class names reach storage or logs.
        reference = hashlib.sha256((self.source_id + ":" + thread_id).encode()).hexdigest()[:16] if valid_segment_id(thread_id) else None
        frame_type = "unknown"
        if raw is not None and len(raw) <= MAX_LINE and raw.endswith(b"\n"):
            # A prefix cannot establish an unambiguous type: a later duplicate
            # may conflict with it. Only complete, bounded, validated envelopes
            # get a label. Private values stay opaque, irrespective of ordering.
            try:
                frame_type = classify_frame(raw)[0]
            except (ValueError, TypeError, UnicodeError, RecursionError):
                pass
        self.current = {"stage": stage, "source_ref": reference, "line_number": line_number,
                        "byte_offset": byte_offset, "observed_bytes": len(raw) if raw is not None else None,
                        "size_kind": "at_least" if raw is not None and len(raw) > MAX_LINE else "exact" if raw is not None else "unknown",
                        "frame_type": frame_type}

    def record(self, category, error=None):
        cause = (error.__cause__ or error.__context__) if error is not None else None
        entry = {**self.current, "category": category,
                 "exception_class": _EXCEPTION_TYPES.get(type(error), "OtherError") if error is not None else "none",
                 "cause_class": _EXCEPTION_TYPES.get(type(cause), "OtherError") if cause is not None else "none"}
        if len(self.value["entries"]) < MAX_DIAGNOSTICS:
            self.value["entries"].append(entry)
        else:
            # Preserve the latest failure, including fatal/status-write failures.
            self.value["entries"][-1] = entry
            self.value["omitted"] = min(100000, self.value["omitted"] + 1)

    def emit(self):
        validate_ingestion_diagnostics(self.value)
        for entry in self.value["entries"]:
            print("BUILD Codex ingestion diagnostic: " + json.dumps(entry, sort_keys=True), flush=True)
        if self.value["omitted"]:
            print(f"BUILD Codex ingestion diagnostic: omitted={self.value['omitted']}", flush=True)


def diagnostic_category(error, default):
    if type(error) is CodexDiscoveryError:
        return error.category if error.category in DISCOVERY_FAILURES else default
    if isinstance(error, TimeoutError):
        return "timeout"
    if isinstance(error, OSError):
        return "io_error"
    return default


def valid_segment_id(value):
    try:
        return isinstance(value, str) and len(value) == 36 and str(uuid.UUID(value)) == value and uuid.UUID(value).int != 0
    except (ValueError, AttributeError):
        return False


def segment_header(raw, repository, line_number, byte_offset):
    """A source-declared interval, not proof of session ownership or ancestry."""
    kind, payload = classify_frame(raw)
    if kind != "session_meta":
        raise ValueError("Invalid segment header type.")
    identifier = _leaf(payload, "id")
    if (not valid_segment_id(identifier)
            or canonical_path(_leaf(payload, "cwd", 4096)) != canonical_path(repository)):
        raise ValueError("Invalid segment association.")
    return {"segment_id": identifier, "segment_header_line": line_number,
            "segment_header_offset": byte_offset, "segment_header_hash": hashlib.sha256(raw).hexdigest(),
            "repository_path": str(canonical_path(repository))}


def checkpoint_segment(checkpoint, thread_id, header_hash, repository):
    initial = {"segment_id": thread_id, "segment_header_line": 1, "segment_header_offset": 0,
               "segment_header_hash": header_hash, "repository_path": str(canonical_path(repository))}
    if not checkpoint or checkpoint["byte_offset"] == 0:
        return initial
    state_version = checkpoint.get("segment_state_version", 0)
    if type(state_version) is int and state_version == 0 and all(checkpoint.get(key) is None for key in _SEGMENT_KEYS):
        # Isolation-v1 checkpoints could never pass a second session header.
        # Derive their initial segment without changing their offsets or rows.
        if checkpoint.get("isolation_version") != ISOLATION_VERSION:
            raise ValueError("Untrusted legacy segment state.")
        return initial
    if type(state_version) is not int or state_version != 1 or any(checkpoint.get(key) is None for key in _SEGMENT_KEYS):
        raise ValueError("Ambiguous segment checkpoint.")
    return {**{key: checkpoint[key] for key in _SEGMENT_KEYS}, "repository_path": initial["repository_path"]}


def validate_segment_batch(batch, checkpoint, thread_id, repository):
    """Validate bounded segment provenance again at the persistence boundary."""
    segments = batch.get("segments")
    if not isinstance(segments, list) or not 1 <= len(segments) <= MAX_LINES + 1:
        raise ValueError("Invalid segment descriptors.")
    previous_line, previous_offset = 0, -1
    for segment in segments:
        if (not isinstance(segment, dict) or set(segment) != _SEGMENT_KEYS | {"repository_path"}
                or not valid_segment_id(segment["segment_id"])
                or type(segment["segment_header_line"]) is not int
                or not previous_line < segment["segment_header_line"] <= batch["line_number"]
                or type(segment["segment_header_offset"]) is not int
                or not previous_offset < segment["segment_header_offset"] < batch["byte_offset"]
                or not isinstance(segment["segment_header_hash"], str)
                or not re.fullmatch(r"[0-9a-f]{64}", segment["segment_header_hash"])
                or canonical_path(segment["repository_path"]) != canonical_path(repository)):
            raise ValueError("Invalid segment provenance.")
        if (segment["segment_header_line"] == 1) != (segment["segment_header_offset"] == 0):
            raise ValueError("Ambiguous segment header position.")
        if segment["segment_header_line"] == 1 and segment["segment_id"] != thread_id:
            raise ValueError("Initial segment must match the indexed journal.")
        if previous_line and checkpoint and (segment["segment_header_line"] <= checkpoint["line_number"]
                                             or segment["segment_header_offset"] < checkpoint["byte_offset"]):
            raise ValueError("A new segment must follow the checkpoint.")
        previous_line, previous_offset = segment["segment_header_line"], segment["segment_header_offset"]
    if segments[0] != checkpoint_segment(checkpoint, thread_id, batch["header_hash"], repository):
        raise ValueError("Segment checkpoint does not match the batch.")
    if (type(batch.get("segment_state_version")) is not int or batch["segment_state_version"] != 1
            or any(type(batch.get(key)) is not type(segments[-1][key]) or batch[key] != segments[-1][key] for key in _SEGMENT_KEYS)):
        raise ValueError("Invalid final segment state.")
    active = 0
    for event in batch["events"]:
        while active + 1 < len(segments) and segments[active + 1]["segment_header_line"] <= event["line_number"]:
            active += 1
        current = segments[active]
        if (type(event["segment_header_line"]) is not int
                or event["line_number"] <= current["segment_header_line"]
                or any(event[key] != current[key] for key in ("segment_id", "segment_header_line", "segment_header_hash"))):
            raise ValueError("Activity does not match its declared segment.")


class PrivateActivity(ValueError):
    pass


def metadata_permission(permissions):
    return permissions in (
        {"read_only": True, "scopes": ["codex_activity_metadata"]},
        {"read_only": True, "scopes": SCOPES},
    )


def _end(raw, start, depth=0):
    """Locate a JSON value without decoding its strings (including reasoning).

    Validate full grammar, including opaque containers and duplicate keys.
    String values are scanned as bytes, never JSON-decoded. Only bounded keys
    decode, so escaped spellings cannot hide duplicate discriminators.
    """
    if start >= len(raw):
        raise ValueError
    if raw[start] == 34:
        index = start + 1
        while index < len(raw):
            value = raw[index]
            if value == 34:
                return index + 1
            if value < 32:
                raise ValueError
            if value == 92:
                index += 1
                if index >= len(raw) or raw[index] not in b'"\\/bfnrtu':
                    raise ValueError
                if raw[index] == 117:
                    if not re.fullmatch(b"[0-9a-fA-F]{4}", raw[index + 1:index + 5]):
                        raise ValueError
                    index += 4
            elif value >= 128:
                # Validate raw UTF-8 without decoding a private string value.
                if 0xC2 <= value <= 0xDF:
                    width, lower, upper = 2, 0x80, 0xBF
                elif 0xE0 <= value <= 0xEF:
                    width = 3
                    lower, upper = (0xA0, 0xBF) if value == 0xE0 else (0x80, 0x9F) if value == 0xED else (0x80, 0xBF)
                elif 0xF0 <= value <= 0xF4:
                    width = 4
                    lower, upper = (0x90, 0xBF) if value == 0xF0 else (0x80, 0x8F) if value == 0xF4 else (0x80, 0xBF)
                else:
                    raise ValueError
                if (index + width > len(raw) or not lower <= raw[index + 1] <= upper
                        or any(not 0x80 <= byte <= 0xBF for byte in raw[index + 2:index + width])):
                    raise ValueError
                index += width - 1
            index += 1
        raise ValueError
    if raw[start] in (123, 91):
        if depth >= 24:
            raise ValueError
        is_object = raw[start] == 123
        closing = 125 if is_object else 93
        keys = set()
        index = start + 1
        while index < len(raw) and raw[index] in b" \r\n\t":
            index += 1
        if index < len(raw) and raw[index] == closing:
            return index + 1
        while index < len(raw):
            if is_object:
                if raw[index] != 34:
                    raise ValueError
                end = _end(raw, index)
                if end - index > 128:
                    raise ValueError
                key = json.loads(raw[index:end])
                if key in keys:
                    raise ValueError
                keys.add(key)
                index = end
                while index < len(raw) and raw[index] in b" \r\n\t":
                    index += 1
                if index >= len(raw) or raw[index] != 58:
                    raise ValueError
                index += 1
                while index < len(raw) and raw[index] in b" \r\n\t":
                    index += 1
            index = _end(raw, index, depth + 1)
            while index < len(raw) and raw[index] in b" \r\n\t":
                index += 1
            if index < len(raw) and raw[index] == closing:
                return index + 1
            if index >= len(raw) or raw[index] != 44:
                raise ValueError
            index += 1
            while index < len(raw) and raw[index] in b" \r\n\t":
                index += 1
        raise ValueError
    match = _JSON_PRIMITIVE.match(raw, start)
    if not match:
        raise ValueError
    return match.end()


class _FrameRaw(io.RawIOBase):
    """Cap buffered prefetch at the current logical frame's overflow sentinel."""
    def __init__(self, stream):
        self.stream = stream
        self.ceiling = stream.tell()

    def readable(self):
        return True

    def tell(self):
        return self.stream.tell()

    def readinto(self, target):
        remaining = self.ceiling - self.tell()
        if remaining <= 0:
            return 0
        return self.stream.readinto(memoryview(target)[:remaining])

    def close(self):
        try:
            self.stream.close()
        finally:
            super().close()


def _journal_buffer(fd):
    raw = os.fdopen(os.dup(fd), "rb", buffering=0)
    try:
        return io.BufferedReader(_FrameRaw(raw), buffer_size=READ_BUFFER)
    except BaseException:
        raw.close()
        raise


def _read_frame(stream, guard):
    """Bounded buffered framing, with consent/deadline checks between chunks.

    The existing 64 KiB frame ceiling plus one overflow sentinel is unchanged.
    No draining/skipping an oversized tail and no private-value decoding. A
    buffered stream may prefetch, but its raw read ceiling also stops at the
    sentinel. Checkpoints use logical offsets, never the prefetched cursor.
    """
    stream.raw.ceiling = stream.tell() + MAX_LINE + 1
    chunks, size = [], 0
    while size <= MAX_LINE:
        guard()
        chunk = stream.readline(min(READ_BUFFER, MAX_LINE + 1 - size))
        if not chunk:
            break
        chunks.append(chunk)
        size += len(chunk)
        if chunk.endswith(b"\n"):
            break
    return b"".join(chunks)


def _members(raw, array=False):
    raw = raw.strip(b" \t\r\n")  # JSON whitespace excludes vertical tab/form feed.
    opening, closing = (91, 93) if array else (123, 125)
    if not raw or raw[0] != opening or raw[-1] != closing:
        raise ValueError
    index, result = 1, [] if array else {}
    while True:
        while index < len(raw) and raw[index] in b" \r\n\t":
            index += 1
        if index == len(raw) - 1:
            return result
        if not array:
            end = _end(raw, index)
            if raw[index] != 34 or end - index > 128:
                raise ValueError
            key = json.loads(raw[index:end])
            if key in result:
                raise ValueError
            index = end
            while index < len(raw) and raw[index] in b" \r\n\t":
                index += 1
            if index >= len(raw) or raw[index] != 58:
                raise ValueError
            index += 1
            while index < len(raw) and raw[index] in b" \r\n\t":
                index += 1
        end = _end(raw, index)
        if array:
            result.append(raw[index:end])
        else:
            result[key] = raw[index:end]
        index = end
        while index < len(raw) and raw[index] in b" \r\n\t":
            index += 1
        if index == len(raw) - 1:
            return result
        if index >= len(raw) or raw[index] != 44:
            raise ValueError
        index += 1
        while index < len(raw) and raw[index] in b" \r\n\t":
            index += 1
        if index < len(raw) and raw[index] == closing:
            raise ValueError


def _leaf(fields, key, maximum=160):
    value = fields.get(key, b"null")
    if len(value) > maximum * 6 + 2:
        raise ValueError
    decoded = json.loads(value)
    if decoded is not None and (not isinstance(decoded, str) or len(decoded) > maximum):
        raise ValueError
    return decoded


def classify_frame(raw):
    """Prove a supported frame's kind before allowing a cursor past it.

    An unreadable frame might change repository context. Never skip one and
    assume the previous repository still applies. Inspect discriminators only;
    private reasoning and tool-output leaves remain opaque.
    """
    envelope = _members(raw)
    kind = _leaf(envelope, "type")
    payload = _members(envelope.get("payload", b"null"))
    if kind == "response_item":
        if _leaf(payload, "type") not in _RESPONSE_TYPES:
            raise ValueError
    elif kind == "event_msg":
        if _leaf(payload, "type") not in _EVENT_TYPES:
            raise ValueError
    elif kind not in {"session_meta", "turn_context"}:
        raise ValueError
    return kind, payload


def extract_record(raw):
    envelope = _members(raw)
    # Check the event type before even inspecting the payload's fields.
    if _leaf(envelope, "type") != "response_item":
        return None
    payload = _members(envelope.get("payload", b"null"))
    kind = _leaf(payload, "type")
    if kind == "function_call":
        name = _leaf(payload, "name")
        if name not in _ACTIONS:
            return None
        event_kind, text = "action_report", "Recorded tool invocation: " + name
    elif kind == "message":
        role, channel = _leaf(payload, "role"), _leaf(payload, "channel")
        if role not in {"user", "assistant"} or channel not in {None, "final", "commentary"}:
            return None
        fragments = []
        for part in _members(payload.get("content", b"[]"), array=True):
            fields = _members(part)
            if _leaf(fields, "type") not in {"input_text", "output_text"}:
                return None  # mixed images/attachments/unknown content: omit
            fragments.append(_leaf(fields, "text", MAX_TEXT) or "")
        text = "\n".join(fragments)
        event_kind = "user_request" if role == "user" else "assistant_report"
    else:
        return None  # reasoning, encrypted reasoning, tool output etc.
    if not text.strip() or len(text) > MAX_TEXT:
        raise ValueError
    validate_activity_text(text)
    timestamp = _leaf(envelope, "timestamp", 64)
    parsed = datetime.fromisoformat((timestamp or "").replace("Z", "+00:00"))
    if parsed.tzinfo is None or not 2000 <= parsed.year <= 2100:
        raise ValueError
    return {"kind": event_kind, "text": text, "observed_at": timestamp, "verification": "reported"}


def validate_activity_text(text):
    # Python's JSON decoder accepts escaped lone surrogates; SQLite/UTF-8 do
    # not. Reject at extraction and at the database's shared ingestion boundary.
    try:
        text.encode("utf-8", errors="strict")
    except UnicodeError:
        raise ValueError("Malformed activity text omitted.") from None
    try:
        validate_connected_text(text)
    except ValueError:
        raise PrivateActivity("Activity record omitted by privacy filtering.") from None
    if _SERIALIZED_SECRET.search(normalized_metadata_key(text)):
        raise PrivateActivity("Activity record omitted by privacy filtering.")
    # Never retain absolute local paths, links with embedded credentials,
    # email addresses, control characters or high-entropy credential-like runs.
    if (re.search(r"[A-Za-z]:[\\/]|\\\\|(?:^|\s)/(?:[^\s/]+/)|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|"
                  r"https?://[^\s/]*@|[A-Za-z0-9_+/=-]{48,}", text)
            or any(ord(c) < 32 and c not in "\n\r\t" for c in text)):
        raise PrivateActivity("Activity record omitted by privacy filtering.")


def read_journal(path, thread_id, repository, checkpoint, guard, diagnostics=None):
    """Read one stable, complete prefix. No partial frame is checkpointed."""
    def mark(stage, **details):
        if diagnostics is not None:
            diagnostics.at(stage, thread_id, **details)

    def reject(reason, error=None):
        if diagnostics is not None:
            diagnostics.record(reason, error)
        return None, reason

    mark("journal_access")
    guard()
    safe_directory(str(path.parent))
    first = _safe_stat(path)
    identity = hashlib.sha256(repr(_identity(first)).encode()).hexdigest()
    if checkpoint and checkpoint.get("isolation_version") != ISOLATION_VERSION:
        # Do not trust cursors produced by the earlier skip-on-error reader.
        checkpoint = {**checkpoint, "byte_offset": 0, "line_number": 0, "file_identity": None}
    offset = checkpoint["byte_offset"] if checkpoint else 0
    line_number = checkpoint["line_number"] if checkpoint else 0
    if checkpoint and checkpoint["file_identity"] and (checkpoint["file_identity"] != identity or offset > first.st_size):
        return reject("journal_changed")
    fd = os.open(path, os.O_RDONLY | getattr(os, "O_BINARY", 0) | getattr(os, "O_NOFOLLOW", 0))
    events, skipped, read = [], {reason: 0 for reason in REASONS}, 0
    try:
        if _identity(os.fstat(fd)) != _identity(first):
            return reject("journal_changed")
        # The journal must independently confirm the index's thread/repo match.
        with _journal_buffer(fd) as stream:
            header = _read_frame(stream, guard)
        mark("journal_header", line_number=1, byte_offset=0, raw=header)
        if len(header) > MAX_LINE:
            return reject("oversized")
        if not header.endswith(b"\n"):
            return reject("partial_write")
        try:
            initial = segment_header(header, repository, 1, 0)
        except (ValueError, TypeError, UnicodeError, RecursionError) as error:
            return reject("unsupported", error)
        if initial["segment_id"] != thread_id:
            return reject("unsupported")
        header_hash = hashlib.sha256(header).hexdigest()
        os.lseek(fd, max(0, offset - 256), os.SEEK_SET)
        anchor = hashlib.sha256(os.read(fd, min(offset, 256))).hexdigest()
        if checkpoint and checkpoint["file_identity"] and (checkpoint["anchor_hash"] != anchor or checkpoint["header_hash"] != header_hash):
            return reject("journal_changed")
        mark("checkpoint_resume", line_number=line_number, byte_offset=offset)
        try:
            current = checkpoint_segment(checkpoint, thread_id, header_hash, repository)
            if offset:
                position, number = current["segment_header_offset"], current["segment_header_line"]
                if (type(position) is not int or not 0 <= position < offset or type(number) is not int
                        or not 1 <= number <= line_number or (position == 0) != (number == 1)):
                    raise ValueError
                if position:
                    os.lseek(fd, position - 1, os.SEEK_SET)
                    if os.read(fd, 1) != b"\n":
                        raise ValueError
                os.lseek(fd, position, os.SEEK_SET)
                with _journal_buffer(fd) as stream:
                    active_header = _read_frame(stream, guard)
                if (len(active_header) > MAX_LINE or not active_header.endswith(b"\n")
                        or position + len(active_header) > offset
                        or segment_header(active_header, repository, number, position) != current):
                    raise ValueError
        except (ValueError, TypeError, UnicodeError, RecursionError) as error:
            return reject("isolation_boundary", error)
        segments = [current]
        os.lseek(fd, offset, os.SEEK_SET)
        with _journal_buffer(fd) as stream:
            for _ in range(MAX_LINES):
                mark("frame_read", line_number=line_number + 1, byte_offset=offset)
                guard()
                if read + MAX_LINE + 1 > MAX_READ:
                    break
                row = _read_frame(stream, guard)
                read += len(row)
                if not row:
                    break
                mark("frame_read", line_number=line_number + 1, byte_offset=offset, raw=row)
                if len(row) > MAX_LINE:
                    # Its unseen portion may contain a repository transition.
                    # Discard this batch; never checkpoint beyond the boundary.
                    return reject("oversized")
                if not row.endswith(b"\n"):
                    skipped["partial_write"] += 1
                    if diagnostics is not None:
                        diagnostics.record("partial_write")
                    break  # preserve offset; never resume mid-record
                mark("frame_classification", line_number=line_number + 1, byte_offset=offset, raw=row)
                try:
                    kind, context = classify_frame(row)
                except (ValueError, TypeError, UnicodeError, RecursionError) as error:
                    return reject("isolation_boundary", error)
                if kind == "turn_context":
                    mark("repository_check", line_number=line_number + 1, byte_offset=offset, raw=row)
                    try:
                        matches = canonical_path(_leaf(context, "cwd", 4096)) == canonical_path(repository)
                    except (ValueError, TypeError, UnicodeError):
                        matches = False
                    if not matches:
                        return reject("isolation_boundary")
                if kind == "session_meta":
                    mark("segment_validation", line_number=line_number + 1, byte_offset=offset, raw=row)
                    try:
                        declared = segment_header(row, repository, line_number + 1, offset)
                    except (ValueError, TypeError, UnicodeError, RecursionError) as error:
                        return reject("isolation_boundary", error)
                    if declared != current:
                        segments.append(declared)
                    current = declared
                line_number += 1
                offset += len(row)
                mark("record_extraction", line_number=line_number, byte_offset=offset - len(row), raw=row)
                try:
                    event = extract_record(row)
                    if event:
                        event.update(thread_id=thread_id, line_number=line_number,
                                     **{key: current[key] for key in ("segment_id", "segment_header_line", "segment_header_hash")})
                        events.append(event)
                    else:
                        skipped["unsupported"] += 1
                except PrivateActivity:
                    skipped["sensitive"] += 1
                    if diagnostics is not None:
                        diagnostics.record("sensitive")
                except (ValueError, TypeError, UnicodeError, RecursionError) as error:
                    # Do not store error messages or any rejected leaf/payload.
                    skipped["malformed"] += 1
                    if diagnostics is not None:
                        diagnostics.record("malformed", error)
        mark("journal_integrity", line_number=line_number, byte_offset=offset)
        os.lseek(fd, max(0, offset - 256), os.SEEK_SET)
        anchor = hashlib.sha256(os.read(fd, min(offset, 256))).hexdigest()
        last = os.fstat(fd)
        after = _safe_stat(path)
        if (_identity(first) != _identity(after) or _identity(last) != _identity(first)
                or (first.st_size, first.st_mtime_ns) != (after.st_size, after.st_mtime_ns)
                or (last.st_size, last.st_mtime_ns) != (first.st_size, first.st_mtime_ns)):
            return reject("partial_write")
        guard()
        return {"events": events, "skipped": skipped, "byte_offset": offset, "line_number": line_number,
                "file_identity": identity, "anchor_hash": anchor, "header_hash": header_hash,
                "pending": offset < first.st_size, "segments": segments, "segment_state_version": 1,
                **{key: current[key] for key in _SEGMENT_KEYS}}, None
    finally:
        os.close(fd)


def ingest_project_codex(db, project_id):
    revision = db.get_project_codex_authorization_revision(project_id)
    key = (os.path.normcase(os.path.abspath(db.path)), project_id, revision)
    with _LOCKS_GUARD:
        lock = _LOCKS.setdefault(key, threading.Lock())
    if not lock.acquire(blocking=False):
        raise BlockingIOError("Activity ingestion is already running.")
    try:
        return _ingest_project_codex(db, project_id, revision)
    finally:
        lock.release()


def _ingest_project_codex(db, project_id, pinned_revision):
    connection = db.get_project_codex_connection(project_id)
    if not connection or connection["permissions"] != {"read_only": True, "scopes": SCOPES}:
        raise ValueError("Explicit activity ingestion consent is required.")
    source_id, revision = connection["source_id"], connection["authorization_revision"]
    if revision != pinned_revision:
        raise BlockingIOError("Codex access changed; ingestion stopped.")
    deadline = time.monotonic() + 5
    summary = {"files": 0, "events": 0, "pending": False, "skipped": {reason: 0 for reason in REASONS}}
    diagnostics = IngestionDiagnostics(source_id)
    summary["diagnostics"] = diagnostics.value

    def guard():
        previous = diagnostics.current
        diagnostics.current = {**previous, "stage": "authorization_check"}
        try:
            db.check_codex_authorization(project_id, source_id, revision)
        except PermissionError:
            raise CodexActivityAuthorizationError("Codex authorization changed.") from None
        diagnostics.current = previous
        if time.monotonic() >= deadline:
            raise TimeoutError

    def rejected_metadata(category, thread_id, error):
        # Preserve the fixed structural reason without paths, raw IDs or payloads.
        diagnostics.at("journal_metadata", thread_id)
        diagnostics.record(category, error)
        counter = {"missing_file": "unavailable", "unsafe_path": "unavailable",
                   "invalid_metadata": "malformed", "unsupported_format": "unsupported",
                   "oversized": "oversized", "partial_write": "partial_write"}[category]
        summary["skipped"][counter] += 1
        summary["pending"] = True

    def visit(path, thread_id):
        guard()
        if summary["files"] >= MAX_FILES:
            summary["pending"] = True
            return
        diagnostics.at("checkpoint_load", thread_id)
        checkpoint = db.get_codex_checkpoint(project_id, source_id, revision, thread_id)
        diagnostics.at("journal_access", thread_id)
        try:
            result, reason = read_journal(path, thread_id, connection["repository_path"], checkpoint, guard, diagnostics)
        except CodexActivityAuthorizationError:
            raise
        except (OSError, ValueError, TypeError, UnicodeError, RecursionError) as error:
            diagnostics.record(diagnostic_category(error, "parser_error"), error)
            result, reason = None, "unavailable"
        if reason:
            summary["skipped"][reason] += 1
            summary["pending"] = True
            return
        if checkpoint and result["byte_offset"] == checkpoint["byte_offset"]:
            for key, count in result["skipped"].items():
                summary["skipped"][key] += count
            summary["pending"] |= result["pending"]
            return
        diagnostics.at("batch_persistence", thread_id)
        db.persist_codex_batch(project_id, source_id, revision, thread_id, checkpoint, result)
        summary["files"] += 1
        summary["events"] += len(result["events"])
        summary["pending"] |= result["pending"]
        for key, count in result["skipped"].items():
            summary["skipped"][key] += count

    try:
        structural = LocalCodexMetadataAdapter().discover(connection["source_root"], connection["repository_path"], guard,
                                                        journal_visitor=visit, stage_callback=diagnostics.at,
                                                        rejection_callback=rejected_metadata)
        summary["pending"] |= structural["bounded"] or structural["index_may_lag"] or any(structural["skipped"].values())
    except PermissionError:
        raise BlockingIOError("Codex access changed; ingestion stopped.") from None
    except Exception as error:
        default = "persistence_error" if diagnostics.current["stage"] in {
            "checkpoint_load", "batch_persistence", "authorization_check"} else "discovery_failed"
        category = "timeout" if isinstance(error, TimeoutError) else default if default == "persistence_error" else diagnostic_category(error, default)
        diagnostics.record(category, error)
        summary["skipped"]["unavailable"] += 1
        summary["pending"] = True
        print("BUILD Codex ingestion incomplete: category=source_unavailable", flush=True)
    try:
        diagnostics.at("status_persistence")
        db.record_codex_ingestion_status(project_id, source_id, revision, summary)
    except PermissionError:
        raise BlockingIOError("Codex access changed; ingestion stopped.") from None
    except Exception as error:
        diagnostics.record("persistence_error", error)
        # If status storage itself fails, retain safe diagnostics in the terminal.
        # Never emit after a concurrent revoke has won the authorization fence.
        with git_authorization_fence(db.path):
            db.check_codex_authorization(project_id, source_id, revision)
            diagnostics.emit()
        raise
    with git_authorization_fence(db.path):
        db.check_codex_authorization(project_id, source_id, revision)
        diagnostics.emit()
    return summary


def catch_up_codex(db):
    """One bounded startup sweep; only sources with fresh ingestion consent."""
    deadline = time.monotonic() + 30
    try:
        projects = db.codex_ingestion_projects()
    except Exception as error:
        diagnostics = IngestionDiagnostics("startup")
        diagnostics.at("startup_selection")
        diagnostics.record(diagnostic_category(error, "discovery_failed"), error)
        diagnostics.emit()
        print("BUILD Codex catch-up skipped: category=source_unavailable", flush=True)
        return
    for project_id in projects:
        if time.monotonic() >= deadline:
            break
        try:
            ingest_project_codex(db, project_id)
        except Exception as error:
            # No source payload is available here. Retain only safe wrapper/
            # cause classes when failure happens before status can be written.
            diagnostics = IngestionDiagnostics("startup")
            diagnostics.at("startup_ingestion", project_id)
            diagnostics.record(diagnostic_category(error, "discovery_failed"), error)
            diagnostics.emit()
            print("BUILD Codex catch-up skipped: category=source_unavailable", flush=True)
            continue


def refresh_codex_activity(db, project_id):
    """Bounded project-entry catch-up; no scan without activity consent."""
    connection = db.get_project_codex_connection(project_id)
    if (not connection or connection["source_status"] != "active"
            or connection["permissions"] != {"read_only": True, "scopes": SCOPES}):
        return
    checked = connection["ingestion"]
    if checked:
        age = (datetime.now().astimezone() - datetime.fromisoformat(checked["checked_at"]).astimezone()).total_seconds()
        if age < 15:
            return
    try:
        ingest_project_codex(db, project_id)
    except (ValueError, BlockingIOError, PermissionError):
        pass
