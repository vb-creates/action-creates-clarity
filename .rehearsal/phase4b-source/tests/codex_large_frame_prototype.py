"""DISABLED, SYNTHETIC-ONLY experiment; never imported by ACC.

No paths, files, environment switches, source discovery or persistence. Only an
explicitly opted-in io.BytesIO may be scanned. A receipt proves JSON exclusion,
not repository ownership or authorization to write a checkpoint. The test harness
must retain production consent, segment and atomic-write validation separately.
"""

import hashlib
import io
import json
import re
import threading
import time
from dataclasses import dataclass


NORMAL_LIMIT = 64 * 1024
PROVISIONAL_LIMIT = 1024 * 1024
CHUNK = 8192
_SPACE = re.compile(rb"[ \t\r]+")  # LF terminates a journal frame.
_ASCII = re.compile(rb'[\x20-\x21\x23-\x5b\x5d-\x7f]+')
_DIGITS = re.compile(rb"[0-9]+")
_HEX = frozenset(b"0123456789abcdefABCDEF")
_SHAPES = {
    ("response_item", "reasoning"): ({"type", "id", "summary", "content", "encrypted_content"}, {"summary", "content", "encrypted_content"}),
    ("response_item", "function_call_output"): ({"type", "call_id", "output"}, {"output"}),
    ("response_item", "custom_tool_call_output"): ({"type", "call_id", "output"}, {"output"}),
    ("event_msg", "agent_reasoning"): ({"type", "text"}, {"text"}),
    ("event_msg", "token_count"): ({"type", "info", "rate_limits"}, {"info"}),
}
_PAYLOAD_KEYS = set().union(*(shape[0] for shape in _SHAPES.values()))
# Rejection hints only. Never include an unexpected key, value or discriminator.
# A hint may precede an unread malformed suffix; it is not a frame classification.
STRUCTURAL_DIAGNOSTIC_CATEGORIES = frozenset({
    "unsupported_envelope_field", "unsupported_payload_field", "unsupported_container_shape",
})


class PrototypeRejected(ValueError):
    """Fixed categories only: no payload, unknown labels or source identifiers."""


@dataclass(frozen=True)
class ExcludedReceipt:
    start: int
    end: int
    frame_type: str
    excluded_type: str


class SyntheticBudget:
    """Thread-affine pass limits; clocks may be replaced by test clocks."""
    def __init__(self, guard, *, wall_seconds=5, cpu_seconds=2,
                 max_bytes=2 * 1024 * 1024, max_work=4 * 1024 * 1024,
                 max_tokens=8192, max_keys=1024,
                 clock=time.monotonic, cpu_clock=time.thread_time):
        if (not callable(guard) or not 0 < wall_seconds <= 5 or not 0 < cpu_seconds <= 2
                or any(type(value) is not int or not 0 < value <= ceiling for value, ceiling in (
                    (max_bytes, 2 * 1024 * 1024), (max_work, 4 * 1024 * 1024),
                    (max_tokens, 8192), (max_keys, 1024)))):
            raise PrototypeRejected("invalid_budget")
        # thread_time has an independent epoch per thread. Retain the Thread
        # object rather than an identifier, which Python may recycle after exit.
        self._owner_thread = threading.current_thread()
        self.guard, self.clock, self.cpu_clock = guard, clock, cpu_clock
        self.deadline = clock() + wall_seconds
        self.cpu_deadline = cpu_clock() + cpu_seconds
        self.max_bytes, self.max_work = max_bytes, max_work
        self.max_tokens, self.max_keys = max_tokens, max_keys
        self.bytes_read = self.work = self.tokens = self.keys = 0
        self._next_work_check = self._next_token_check = 0
        self.failure = None

    def _check_thread(self):
        if threading.current_thread() is not self._owner_thread:
            # Do not mutate another thread's budget or invoke its callbacks.
            raise PrototypeRejected("thread_mismatch")

    def reject(self, category):
        self._check_thread()
        # A detected pass breach is terminal, even if a caller catches it.
        self.failure = self.failure or category
        raise PrototypeRejected(self.failure)

    def _time_check(self):
        self._check_thread()
        if self.clock() >= self.deadline:
            self.reject("wall_budget")
        if self.cpu_clock() >= self.cpu_deadline:
            self.reject("cpu_budget")

    def check(self, *, authorize=False, force=False, work=0, tokens=0, keys=0):
        self._check_thread()
        if self.failure:
            raise PrototypeRejected(self.failure)
        self.work += work
        self.tokens += tokens
        self.keys += keys
        if (self.work > self.max_work or self.tokens > self.max_tokens or self.keys > self.max_keys):
            self.reject("work_budget")
        # Bound unchecked CPU work without invoking OS clocks for every byte.
        # ASCII runs are at most CHUNK bytes; escape paths check every 256 bytes.
        if force or authorize or self.work >= self._next_work_check or self.tokens >= self._next_token_check:
            self._time_check()
            self._next_work_check = self.work + 256
            self._next_token_check = self.tokens + 64
        if authorize:
            self.guard()  # Never receives transcript data.
            # An authorization lookup can itself consume the remaining budget.
            self._time_check()

    def read(self, stream, size, *, line=False):
        """Charge every actual fetch, including probes, validation and rereads.

        Test memory streams only. Cap the request BEFORE calling either read API.
        A short result caused by allowance exhaustion is never a complete frame.
        """
        if type(stream) is not io.BytesIO or type(size) is not int or size <= 0:
            raise PrototypeRejected("invalid_read")
        self.check(authorize=True)
        remaining = self.max_bytes - self.bytes_read
        if remaining <= 0:
            self.reject("byte_budget")
        result = (stream.readline if line else stream.read)(min(size, remaining))
        self.bytes_read += len(result)
        self.check(force=True)
        return result


class _Scanner:
    def __init__(self, stream, budget, limit):
        self.stream, self.budget, self.limit = stream, budget, limit
        self.start = stream.tell()
        self.buffer, self.index, self.consumed = b"", 0, 0
        self.kind = self.subtype = None
        self.payload_keys = set()

    def peek(self):
        if self.index == len(self.buffer):
            self.budget.check(authorize=True)
            remaining = min(self.limit - self.consumed,
                            self.budget.max_bytes - self.budget.bytes_read)
            if remaining <= 0:
                if self.consumed >= self.limit:
                    raise PrototypeRejected("frame_budget")
                self.budget.reject("byte_budget")
            self.buffer = self.budget.read(self.stream, min(CHUNK, remaining))
            self.index = 0
            if not self.buffer:
                raise PrototypeRejected("truncated")
        return self.buffer[self.index]

    def advance(self, size):
        self.budget.check(work=size)
        self.index += size
        self.consumed += size

    def take(self, expected=None):
        value = self.peek()
        if expected is not None and value != expected:
            raise PrototypeRejected("malformed")
        self.advance(1)
        return value

    def space(self):
        while self.peek() in b" \t\r":
            end = _SPACE.match(self.buffer, self.index).end()
            self.advance(end - self.index)

    def string(self, capture=False):
        # Only bounded keys/discriminators capture. Private values never do.
        self.take(34)
        captured = bytearray(b'"') if capture else None
        while True:
            value = self.peek()
            if value == 34:
                self.advance(1)
                if capture:
                    if len(captured) >= 128:
                        raise PrototypeRejected("token_budget")
                    captured.append(34)
                    return bytes(captured)
                return None
            if value < 32:
                raise PrototypeRejected("malformed")
            begin = self.index
            if value == 92:
                # Escapes may cross chunk boundaries; capture only tiny tokens.
                escape = bytearray([self.take()])
                escaped = self.take()
                escape.append(escaped)
                if escaped == 117:
                    digits = bytes(self.take() for _ in range(4))
                    if any(byte not in _HEX for byte in digits):
                        raise PrototypeRejected("malformed")
                    escape.extend(digits)
                    unit = int(digits, 16)
                    if 0xD800 <= unit <= 0xDBFF:
                        escape.extend([self.take(92), self.take(117)])
                        low = bytes(self.take() for _ in range(4))
                        if any(byte not in _HEX for byte in low) or not 0xDC00 <= int(low, 16) <= 0xDFFF:
                            raise PrototypeRejected("malformed")
                        escape.extend(low)
                    elif 0xDC00 <= unit <= 0xDFFF:
                        raise PrototypeRejected("malformed")
                elif escaped not in b'"\\/bfnrt':
                    raise PrototypeRejected("malformed")
                if capture:
                    captured.extend(escape)
            elif value >= 128:
                # UTF-8 framing checks only; no Unicode value is constructed.
                if 0xC2 <= value <= 0xDF:
                    width, lower, upper = 2, 0x80, 0xBF
                elif 0xE0 <= value <= 0xEF:
                    width = 3
                    lower, upper = (0xA0, 0xBF) if value == 0xE0 else (0x80, 0x9F) if value == 0xED else (0x80, 0xBF)
                elif 0xF0 <= value <= 0xF4:
                    width = 4
                    lower, upper = (0x90, 0xBF) if value == 0xF0 else (0x80, 0x8F) if value == 0xF4 else (0x80, 0xBF)
                else:
                    raise PrototypeRejected("malformed")
                encoded = bytes(self.take() for _ in range(width))
                if not lower <= encoded[1] <= upper or any(not 0x80 <= byte <= 0xBF for byte in encoded[2:]):
                    raise PrototypeRejected("malformed")
                if capture:
                    captured.extend(encoded)
            else:
                end = _ASCII.match(self.buffer, self.index).end()
                if capture:
                    # Check before copying, not after a large allocation.
                    if len(captured) + end - begin > 128:
                        raise PrototypeRejected("token_budget")
                    captured.extend(self.buffer[begin:end])
                self.advance(end - begin)
            if capture and len(captured) > 128:
                raise PrototypeRejected("token_budget")

    def label(self):
        return json.loads(self.string(capture=True))

    def digits(self, required=True):
        found = False
        while 48 <= self.peek() <= 57:
            end = _DIGITS.match(self.buffer, self.index).end()
            self.advance(end - self.index)
            found = True
        if required and not found:
            raise PrototypeRejected("malformed")

    def value(self, depth=0, scope=None):
        self.budget.check(tokens=1)
        self.space()
        value = self.peek()
        if value == 123:
            self.object(depth, scope)
        elif value == 91:
            if depth >= 24:
                raise PrototypeRejected("shape_or_depth")
            if scope:
                raise PrototypeRejected("unsupported_container_shape")
            self.take(91)
            self.space()
            if self.peek() == 93:
                self.take()
                return
            while True:
                self.value(depth + 1)
                self.space()
                separator = self.take()
                if separator == 93:
                    return
                if separator != 44:
                    raise PrototypeRejected("malformed")
        elif scope:
            raise PrototypeRejected("unsupported_container_shape")
        elif value == 34:
            self.string()
        elif value in (116, 102, 110):
            for byte in {116: b"true", 102: b"false", 110: b"null"}[value]:
                self.take(byte)
        else:
            if value == 45:
                self.take()
                value = self.peek()
            if value == 48:
                self.take()
            elif 49 <= value <= 57:
                self.digits()
            else:
                raise PrototypeRejected("malformed")
            if self.peek() == 46:
                self.take()
                self.digits()
            if self.peek() in (69, 101):
                self.take()
                if self.peek() in (43, 45):
                    self.take()
                self.digits()

    def object(self, depth, scope):
        if depth >= 24:
            raise PrototypeRejected("shape_or_depth")
        self.take(123)
        keys = set()
        self.space()
        if self.peek() == 125:
            self.take()
            return
        while True:
            self.budget.check(keys=1)
            key = self.label()
            fingerprint = hashlib.sha256(key.encode("utf-8", errors="strict")).digest()
            if fingerprint in keys:
                raise PrototypeRejected("duplicate_key")
            if len(keys) >= 128:
                raise PrototypeRejected("key_budget")
            keys.add(fingerprint)
            self.space()
            self.take(58)
            self.space()
            if scope == "envelope":
                if key == "type":
                    self.kind = self.label()
                    if self.kind not in {"response_item", "event_msg"}:
                        raise PrototypeRejected("not_excluded")
                elif key == "payload":
                    self.value(depth + 1, "payload")
                elif key == "timestamp":
                    self.string()
                else:
                    raise PrototypeRejected("unsupported_envelope_field")
            elif scope == "payload":
                if key not in _PAYLOAD_KEYS:
                    raise PrototypeRejected("unsupported_payload_field")
                self.payload_keys.add(key)
                if key == "type":
                    self.subtype = self.label()
                else:
                    self.value(depth + 1)
            else:
                self.value(depth + 1)
            self.space()
            separator = self.take()
            if separator == 125:
                return
            if separator != 44:
                raise PrototypeRejected("malformed")
            self.space()

    def scan(self, *, excluded=True):
        self.budget.check(authorize=True)
        self.value(scope="envelope" if excluded else None)
        self.space()
        self.take(10)
        if excluded:
            shape = _SHAPES.get((self.kind, self.subtype))
            if shape is None:
                raise PrototypeRejected("not_excluded")
            if not self.payload_keys <= shape[0]:
                raise PrototypeRejected("unsupported_payload_field")
            if not self.payload_keys & shape[1]:
                raise PrototypeRejected("not_excluded")
        self.budget.check(authorize=True)
        return ExcludedReceipt(self.start, self.start + self.consumed, self.kind, self.subtype)


def scan_synthetic_excluded(stream, guard, *, synthetic_only=False,
                            frame_limit=NORMAL_LIMIT, budget=None):
    """Opt-in test experiment. No JSON payload/tree or arbitrary text returned."""
    return _scan_synthetic(stream, guard, synthetic_only, frame_limit, budget, excluded=True)


def validate_synthetic_frame(stream, guard, *, synthetic_only=False, budget=None):
    """Budget and validate ordinary JSON syntax; not an exclusion/ownership proof.

    All values remain opaque. Production must still validate allowed frame types,
    session identity and repository transitions. This API never raises the 64 KiB
    ordinary/control-frame limit and remains disabled without explicit test opt-in.
    """
    return _scan_synthetic(stream, guard, synthetic_only, NORMAL_LIMIT, budget, excluded=False).end


def _scan_synthetic(stream, guard, synthetic_only, frame_limit, budget, *, excluded):
    if synthetic_only is not True:
        raise PrototypeRejected("disabled")
    if type(stream) is not io.BytesIO:
        raise PrototypeRejected("synthetic_memory_only")
    if type(frame_limit) is not int or not 0 < frame_limit <= PROVISIONAL_LIMIT:
        raise PrototypeRejected("invalid_limit")
    start = stream.tell()
    try:
        budget = budget if budget is not None else SyntheticBudget(guard)
        if type(budget) is not SyntheticBudget or budget.guard is not guard:
            raise PrototypeRejected("guard_mismatch")
        receipt = _Scanner(stream, budget, frame_limit).scan(excluded=excluded)
        stream.seek(receipt.end)  # Discard bounded lookahead into a later frame.
        return receipt
    except PrototypeRejected:
        stream.seek(start)
        raise
    except PermissionError:
        stream.seek(start)
        raise PrototypeRejected("authorization_changed") from None
    except Exception:
        stream.seek(start)
        raise PrototypeRejected("structural_error") from None
