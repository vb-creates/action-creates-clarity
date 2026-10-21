"""All data is fictional; the prototype cannot open paths or run in ACC."""

import contextlib
import hashlib
import io
import json
import sqlite3
import threading
import time
import tracemalloc
import unittest
from dataclasses import asdict
from pathlib import Path
from unittest.mock import patch

import codex_large_frame_prototype as prototype
import test_codex_activity_ingestion as existing_tests
from src import codex_activity_ingestion as production
from src.build_codex_context import revoke_project_codex


def excluded(size=prototype.PROVISIONAL_LIMIT, *, subtype="function_call_output", payload_first=True):
    value = 'FICTIONAL_PRIVATE_VALUE password="fictional-only" {"type":"turn_context","payload":{"cwd":"unrelated"}} '
    payload = {"output": value, "type": subtype} if payload_first else {"type": subtype, "output": value}
    frame = {"payload": payload, "type": "response_item"} if payload_first else {"type": "response_item", "payload": payload}
    payload["output"] += "x" * (size - len(json.dumps(frame).encode()) - 1)
    raw = json.dumps(frame).encode() + b"\n"
    assert len(raw) == size
    return raw


def scan(data, guard=None, **options):
    guard = guard or (lambda: None)
    stream = io.BytesIO(data)
    receipt = prototype.scan_synthetic_excluded(stream, guard, synthetic_only=True,
                                               frame_limit=prototype.PROVISIONAL_LIMIT, **options)
    return receipt, stream


class LargeFramePrototypeTests(unittest.TestCase):
    def test_disabled_default_does_not_read_or_check_consent(self):
        stream = io.BytesIO(excluded(100000))
        with patch("builtins.open", side_effect=AssertionError("No file access")), patch("os.open", side_effect=AssertionError("No file access")):
            with self.assertRaisesRegex(prototype.PrototypeRejected, "^disabled$"):
                prototype.scan_synthetic_excluded(stream, lambda: self.fail("Disabled guard called"))
        self.assertEqual(stream.tell(), 0)

    def test_only_in_memory_input_and_bounded_limits_are_supported(self):
        for source in ("fictional.jsonl", Path("fictional.jsonl"), io.StringIO("fictional")):
            with self.assertRaisesRegex(prototype.PrototypeRejected, "^synthetic_memory_only$"):
                prototype.scan_synthetic_excluded(source, lambda: None, synthetic_only=True)
        for limit in (True, 0, prototype.PROVISIONAL_LIMIT + 1):
            with self.assertRaisesRegex(prototype.PrototypeRejected, "^invalid_limit$"):
                prototype.scan_synthetic_excluded(io.BytesIO(b""), lambda: None, synthetic_only=True, frame_limit=limit)

    def test_explicit_opt_in_still_defaults_to_64k(self):
        stream = io.BytesIO(excluded(100000))
        with self.assertRaisesRegex(prototype.PrototypeRejected, "^frame_budget$"):
            prototype.scan_synthetic_excluded(stream, lambda: None, synthetic_only=True)
        self.assertEqual(stream.tell(), 0)
        self.assertEqual(production.MAX_LINE, 64 * 1024)

    def test_runtime_has_no_prototype_import_or_selector(self):
        root = Path(__file__).resolve().parents[1]
        for path in (root / "src").rglob("*.py"):
            source = path.read_text(encoding="utf-8-sig")
            self.assertNotIn("codex_large_frame_prototype", source)
            self.assertNotIn("scan_synthetic_excluded", source)

    def test_sizes_below_at_and_above_provisional_limit(self):
        for size in (prototype.PROVISIONAL_LIMIT - 1, prototype.PROVISIONAL_LIMIT):
            with self.subTest(size=size):
                raw = excluded(size)
                receipt, stream = scan(raw + b"UNREAD_FICTIONAL_NEXT_FRAME")
                self.assertEqual(receipt.end, size)
                self.assertEqual(stream.tell(), size)
        stream = io.BytesIO(excluded(prototype.PROVISIONAL_LIMIT + 1))
        guard = lambda: None
        budget = prototype.SyntheticBudget(guard)
        with self.assertRaisesRegex(prototype.PrototypeRejected, "^frame_budget$"):
            prototype.scan_synthetic_excluded(stream, guard, synthetic_only=True,
                                             frame_limit=prototype.PROVISIONAL_LIMIT, budget=budget)
        self.assertEqual(budget.bytes_read, prototype.PROVISIONAL_LIMIT)
        self.assertEqual(stream.tell(), 0)

    def test_no_prefetch_past_bound_and_replay_has_identical_receipt(self):
        guard = lambda: None
        budget = prototype.SyntheticBudget(guard, max_bytes=prototype.PROVISIONAL_LIMIT)
        raw = excluded() + b"MUST_NOT_READ"
        receipt, stream = scan(raw, guard, budget=budget)
        self.assertEqual(budget.bytes_read, prototype.PROVISIONAL_LIMIT)
        stream.seek(0)
        replay = prototype.scan_synthetic_excluded(stream, guard, synthetic_only=True, frame_limit=prototype.PROVISIONAL_LIMIT)
        self.assertEqual(receipt, replay)

    def test_permitted_field_order_and_explicit_excluded_types(self):
        for first in (True, False):
            receipt, _ = scan(excluded(100000, payload_first=first))
            self.assertEqual(receipt.excluded_type, "function_call_output")
        for frame in (
            {"type": "response_item", "payload": {"type": "reasoning", "summary": [{"text": "x" * 100000}]}},
            {"type": "response_item", "payload": {"type": "custom_tool_call_output", "output": "x" * 100000}},
            {"type": "event_msg", "payload": {"text": "x" * 100000, "type": "agent_reasoning"}},
            {"payload": {"info": {"count": 123}, "type": "token_count"}, "type": "event_msg"},
        ):
            self.assertIn(scan(json.dumps(frame).encode() + b"\n")[0].excluded_type,
                          {"reasoning", "custom_tool_call_output", "agent_reasoning", "token_count"})

    def test_payload_values_never_enter_json_decoder_logs_or_receipt(self):
        raw = excluded()
        original = json.loads
        decoded = []

        def decoder(value, *args, **kwargs):
            decoded.append(value)
            return original(value, *args, **kwargs)

        output = io.StringIO()
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output), patch.object(prototype.json, "loads", side_effect=decoder):
            receipt, _ = scan(raw)
        self.assertLess(max(map(len, decoded)), 129)
        self.assertFalse(any(b"FICTIONAL_PRIVATE_VALUE" in value for value in decoded))
        self.assertNotIn("FICTIONAL_PRIVATE_VALUE", json.dumps(asdict(receipt)) + output.getvalue())
        self.assertEqual(output.getvalue(), "")

    def test_unknown_control_cross_repository_and_non_excluded_frames_rejected(self):
        frames = [
            {"type": "unknown", "payload": {}},
            {"type": "turn_context", "payload": {"cwd": "other-repository"}},
            {"payload": {"cwd": "other-repository", "id": "fictional"}, "type": "session_meta"},
            {"type": "response_item", "payload": {"type": "message", "output": "x" * 100000}},
            {"type": "response_item", "payload": {"type": "function_call_output", "output": "x", "cwd": "other-repository"}},
            {"type": "event_msg", "payload": {"type": "function_call_output", "output": "x"}},
        ]
        for frame in frames:
            with self.subTest(kind=frame["type"]):
                stream = io.BytesIO(json.dumps(frame).encode() + b"\n")
                with self.assertRaises(prototype.PrototypeRejected):
                    prototype.scan_synthetic_excluded(stream, lambda: None, synthetic_only=True, frame_limit=prototype.PROVISIONAL_LIMIT)
                self.assertEqual(stream.tell(), 0)

    def test_duplicate_ambiguous_and_malformed_json_are_rejected(self):
        prefix = b'{"type":"response_item","payload":'
        bad = [
            b'{"type":"response_item","ty\\u0070e":"event_msg","payload":{"type":"reasoning","summary":[]}}\n',
            prefix + b'{"type":"reasoning","type":"function_call_output","summary":[]}}\n',
            prefix + b'{"type":"reasoning","summary":{"a":1,"\\u0061":2}}}\n',
            prefix + b'{"type":"reasoning","summary":[1,]}}\n',
            prefix + b'{"type":"reasoning","summary":{"a":1 "b":2}}}\n',
            prefix + b'{"type":"reasoning","summary":[01]}}\n',
            prefix + b'{"type":"reasoning","summary":[1e+]}}\n',
            prefix + b'{"type":"reasoning","summary":[NaN]}}\n',
            prefix + b'{"type":"reasoning","summary":"\\q"}}\n',
            prefix + b'{"type":"reasoning","summary":"\xff"}}\n',
            prefix + b'{"type":"reasoning","summary":"\\ud800"}}\n',
            b'\x0b' + prefix + b'{"type":"reasoning","summary":[]}}\n',
            prefix + b'{"type":"reasoning","summary":[]}}\x0c\n',
            prefix + b'{"type":"reasoning","summary":[]}}extra\n',
        ]
        for index, raw in enumerate(bad):
            with self.subTest(index=index):
                with self.assertRaises(prototype.PrototypeRejected):
                    scan(raw)

    def test_late_malformed_suffix_and_late_duplicate_cannot_be_skipped(self):
        raw = excluded(200000).rstrip(b"\n")
        for broken in (raw + b' garbage\n', raw[:-1] + b',"type":"event_msg"}\n'):
            stream = io.BytesIO(broken)
            with self.assertRaises(prototype.PrototypeRejected):
                prototype.scan_synthetic_excluded(stream, lambda: None, synthetic_only=True, frame_limit=prototype.PROVISIONAL_LIMIT)
            self.assertEqual(stream.tell(), 0)

    def test_truncation_and_unterminated_frame_are_not_progress(self):
        raw = excluded(150000)
        for count in (1, 9000, len(raw) - 2, len(raw) - 1):
            with self.subTest(count=count):
                stream = io.BytesIO(raw[:count])
                with self.assertRaises(prototype.PrototypeRejected):
                    prototype.scan_synthetic_excluded(stream, lambda: None, synthetic_only=True, frame_limit=prototype.PROVISIONAL_LIMIT)
                self.assertEqual(stream.tell(), 0)

    def test_nesting_key_token_and_work_budgets(self):
        frames = [
            b'{"type":"response_item","payload":{"type":"reasoning","summary":' + b'[' * 25 + b'0' + b']' * 25 + b'}}\n',
            json.dumps({"type": "response_item", "payload": {"type": "reasoning", "summary": {str(i): i for i in range(129)}}}).encode() + b"\n",
            json.dumps({"type": "response_item", "payload": {"type": "reasoning", "summary": {"x" * 200: 0}}}).encode() + b"\n",
        ]
        for raw in frames:
            with self.assertRaises(prototype.PrototypeRejected):
                scan(raw)
        for settings in ({"max_tokens": 2}, {"max_keys": 2}, {"max_work": 100}):
            guard = lambda: None
            with self.assertRaisesRegex(prototype.PrototypeRejected, "^work_budget$"):
                scan(excluded(100000), guard, budget=prototype.SyntheticBudget(guard, **settings))

    def test_shared_pass_byte_budget_and_clock_budgets(self):
        guard = lambda: None
        budget = prototype.SyntheticBudget(guard, max_bytes=100000)
        stream = io.BytesIO(excluded(80000) + excluded(80000))
        prototype.scan_synthetic_excluded(stream, guard, synthetic_only=True, frame_limit=prototype.PROVISIONAL_LIMIT, budget=budget)
        with self.assertRaisesRegex(prototype.PrototypeRejected, "^byte_budget$"):
            prototype.scan_synthetic_excluded(stream, guard, synthetic_only=True, frame_limit=prototype.PROVISIONAL_LIMIT, budget=budget)
        self.assertEqual(stream.tell(), 80000)
        self.assertEqual(budget.bytes_read, 100000)
        for category, clock_key in (("wall_budget", "clock"), ("cpu_budget", "cpu_clock")):
            clock = [0.0]
            budget = prototype.SyntheticBudget(guard, **{clock_key: lambda: clock[0]})
            clock[0] = 6.0
            with self.assertRaisesRegex(prototype.PrototypeRejected, "^" + category + "$"):
                scan(excluded(100000), guard, budget=budget)
            self.assertEqual(budget.bytes_read, 0)

    def test_cross_thread_cpu_epoch_cannot_bypass_the_budget(self):
        owner = threading.current_thread()
        calls, results, errors = [], [], []
        # Deterministic per-thread epochs: the worker has already consumed more
        # than two CPU seconds, but the owner's deadline would be 102 seconds.
        def cpu_clock():
            return 100.0 if threading.current_thread() is owner else 2.156

        guard = lambda: calls.append(True)
        budget = prototype.SyntheticBudget(guard, clock=lambda: 0.0, cpu_clock=cpu_clock)
        stream = io.BytesIO(b"prefix" + excluded(100000))
        stream.seek(6)

        def run():
            try:
                results.append(prototype.scan_synthetic_excluded(
                    stream, guard, synthetic_only=True,
                    frame_limit=prototype.PROVISIONAL_LIMIT, budget=budget))
            except Exception as error:
                errors.append(error)

        worker = threading.Thread(target=run)
        worker.start()
        worker.join(3)
        self.assertFalse(worker.is_alive())
        self.assertEqual(results, [])
        self.assertEqual(len(errors), 1)
        self.assertIsInstance(errors[0], prototype.PrototypeRejected)
        self.assertEqual(str(errors[0]), "thread_mismatch")
        self.assertEqual(calls, [])
        self.assertEqual((stream.tell(), budget.bytes_read, budget.work), (6, 0, 0))
        # An invalid handoff must not corrupt the owner's legitimate budget.
        receipt = prototype.scan_synthetic_excluded(stream, guard, synthetic_only=True,
                                                    frame_limit=prototype.PROVISIONAL_LIMIT, budget=budget)
        self.assertEqual(receipt.end, 100006)

    def test_cross_thread_budget_entrypoints_reject_without_side_effects(self):
        calls, errors = [], []
        guard = lambda: calls.append(True)
        budget = prototype.SyntheticBudget(guard)
        stream = io.BytesIO(b'{"type":"event_msg","payload":{"type":"token_count","info":{}}}\n')
        operations = (
            lambda: budget.check(work=1, tokens=1, keys=1),
            lambda: budget.check(authorize=True),
            lambda: budget._time_check(),
            lambda: budget.reject("byte_budget"),
            lambda: budget.read(stream, 10),
            lambda: budget.read(stream, 10, line=True),
            lambda: prototype.validate_synthetic_frame(stream, guard, synthetic_only=True, budget=budget),
        )

        def run():
            for operation in operations:
                try:
                    operation()
                except Exception as error:
                    errors.append(error)

        worker = threading.Thread(target=run)
        worker.start()
        worker.join(3)
        self.assertFalse(worker.is_alive())
        self.assertEqual(len(errors), len(operations))
        self.assertTrue(all(isinstance(error, prototype.PrototypeRejected) and
                            str(error) == "thread_mismatch" for error in errors))
        self.assertEqual(calls, [])
        self.assertEqual((stream.tell(), budget.bytes_read, budget.work, budget.tokens, budget.keys), (0, 0, 0, 0, 0))
        self.assertIsNone(budget.failure)
        budget.check(authorize=True)
        self.assertEqual(calls, [True])

    def test_worker_created_budget_succeeds_and_enforces_its_own_cpu_deadline(self):
        results, errors = [], []

        def run():
            now = [2.156]
            guard = lambda: None
            budget = prototype.SyntheticBudget(guard, clock=lambda: 0, cpu_clock=lambda: now[0])
            stream = io.BytesIO(excluded(100000) * 2)
            try:
                receipt = prototype.scan_synthetic_excluded(stream, guard, synthetic_only=True,
                                                          frame_limit=prototype.PROVISIONAL_LIMIT, budget=budget)
                results.append(receipt.end)
                now[0] += 2.1
                try:
                    prototype.scan_synthetic_excluded(stream, guard, synthetic_only=True,
                                                     frame_limit=prototype.PROVISIONAL_LIMIT, budget=budget)
                finally:
                    results.append(stream.tell())
            except Exception as error:
                errors.append(error)

        worker = threading.Thread(target=run)
        worker.start()
        worker.join(3)
        self.assertFalse(worker.is_alive())
        self.assertEqual(results, [100000, 100000])
        self.assertEqual(len(errors), 1)
        self.assertIsInstance(errors[0], prototype.PrototypeRejected)
        self.assertEqual(str(errors[0]), "cpu_budget")

    def test_revocation_during_streaming_returns_no_receipt_or_payload(self):
        calls = []

        def guard():
            calls.append(True)
            if len(calls) == 5:
                raise PermissionError("FICTIONAL_PRIVATE_ERROR")

        stream = io.BytesIO(excluded())
        with self.assertRaisesRegex(prototype.PrototypeRejected, "^authorization_changed$") as caught:
            prototype.scan_synthetic_excluded(stream, guard, synthetic_only=True, frame_limit=prototype.PROVISIONAL_LIMIT)
        self.assertEqual(stream.tell(), 0)
        self.assertNotIn("FICTIONAL_PRIVATE", str(caught.exception))

    def test_expired_budget_after_slow_authorization_or_mid_scan_blocks_progress(self):
        for kind in ("clock", "cpu_clock"):
            now = [0.0]
            calls = []

            def guard():
                calls.append(True)
                if len(calls) == 4:
                    now[0] = 6.0

            budget = prototype.SyntheticBudget(guard, **{kind: lambda: now[0]})
            stream = io.BytesIO(excluded())
            with self.assertRaisesRegex(prototype.PrototypeRejected, "^(wall_budget|cpu_budget)$"):
                prototype.scan_synthetic_excluded(stream, guard, synthetic_only=True,
                                                 frame_limit=prototype.PROVISIONAL_LIMIT, budget=budget)
            self.assertGreater(budget.bytes_read, 0)
            self.assertLess(budget.bytes_read, prototype.PROVISIONAL_LIMIT)
            self.assertEqual(stream.tell(), 0)

    def test_blocking_authorization_is_cooperative_and_rejected_after_return(self):
        entered, release, finished = threading.Event(), threading.Event(), threading.Event()
        now, errors = [0.0], []
        stream = io.BytesIO(excluded(100000))

        def guard():
            entered.set()
            if not release.wait(2):
                raise AssertionError("Synthetic guard was not released")

        budgets = []

        def run():
            try:
                # The worker must create its own CPU budget; this test checks
                # blocking I/O, not an unsupported transfer between threads.
                budget = prototype.SyntheticBudget(guard, clock=lambda: now[0])
                budgets.append(budget)
                prototype.scan_synthetic_excluded(stream, guard, synthetic_only=True,
                                                 frame_limit=prototype.PROVISIONAL_LIMIT, budget=budget)
            except Exception as error:
                errors.append(error)
            finally:
                finished.set()

        worker = threading.Thread(target=run)
        worker.start()
        try:
            self.assertTrue(entered.wait(1))
            now[0] = 6.0
            # There is no preemptive cancellation of the blocked callback.
            self.assertFalse(finished.is_set())
        finally:
            release.set()
            worker.join(3)
        self.assertFalse(worker.is_alive())
        self.assertEqual(len(errors), 1)
        self.assertIsInstance(errors[0], prototype.PrototypeRejected)
        self.assertEqual(str(errors[0]), "wall_budget")
        self.assertEqual((stream.tell(), budgets[0].bytes_read), (0, 0))

    def test_detected_pass_breach_remains_terminal_if_caught(self):
        now = [0.0]
        guard = lambda: None
        budget = prototype.SyntheticBudget(guard, clock=lambda: now[0])
        now[0] = 6.0
        with self.assertRaisesRegex(prototype.PrototypeRejected, "^wall_budget$"):
            budget.check(force=True)
        now[0] = 0.0
        with self.assertRaisesRegex(prototype.PrototypeRejected, "^wall_budget$"):
            budget.check(authorize=True)
        budget = prototype.SyntheticBudget(guard, max_bytes=1)
        stream = io.BytesIO(b"xx")
        self.assertEqual(budget.read(stream, 100), b"x")
        with self.assertRaisesRegex(prototype.PrototypeRejected, "^byte_budget$"):
            budget.read(stream, 100)
        with self.assertRaisesRegex(prototype.PrototypeRejected, "^byte_budget$"):
            budget.check(authorize=True)
        self.assertEqual((stream.tell(), budget.bytes_read), (1, 1))

    def test_escape_and_utf8_sequences_split_across_chunks_stay_opaque(self):
        prefix = b'{"type":"response_item","payload":{"type":"function_call_output","output":"'
        for token in (b'\\u0061', b'\\ud83d\\ude00', b'\\"', b'\\\\', b'\xf0\x9f\x98\x80'):
            for shift in range(len(token)):
                padding = b"x" * (prototype.CHUNK - len(prefix) - shift - 1)
                raw = prefix + padding + token + b'"}}\n'
                receipt, _ = scan(raw)
                self.assertEqual(receipt.end, len(raw))

    def test_escape_heavy_1mib_frame_reports_success_or_explicit_budget_rejection(self):
        prefix = b'{"type":"response_item","payload":{"type":"function_call_output","output":"'
        suffix = b'"}}\n'
        count, remainder = divmod(prototype.PROVISIONAL_LIMIT - len(prefix) - len(suffix), 6)
        stream = io.BytesIO(prefix + b'\\u0061' * count + b'x' * remainder + suffix)
        guard = lambda: None
        budget = prototype.SyntheticBudget(guard)
        start, cpu = time.monotonic(), time.thread_time()
        try:
            receipt = prototype.scan_synthetic_excluded(stream, guard, synthetic_only=True,
                                                      frame_limit=prototype.PROVISIONAL_LIMIT, budget=budget)
            self.assertEqual(receipt.end, prototype.PROVISIONAL_LIMIT)
            outcome = "complete"
        except prototype.PrototypeRejected as error:
            self.assertIn(str(error), {"cpu_budget", "wall_budget"})
            self.assertEqual(stream.tell(), 0)
            outcome = str(error)
        print(f"SYNTHETIC escaped prototype: outcome={outcome} read_bytes={budget.bytes_read} wall_ms={(time.monotonic() - start) * 1000:.2f} cpu_ms={(time.thread_time() - cpu) * 1000:.2f}")

    def test_synthetic_1mib_memory_and_timing_measurement(self):
        stream = io.BytesIO(excluded())  # Fixture allocation is outside the scanner measurement.
        guard = lambda: None
        start, cpu = time.monotonic(), time.thread_time()
        tracemalloc.start()
        try:
            receipt = prototype.scan_synthetic_excluded(stream, guard, synthetic_only=True, frame_limit=prototype.PROVISIONAL_LIMIT)
            _, peak = tracemalloc.get_traced_memory()
        finally:
            tracemalloc.stop()
        wall, used_cpu = time.monotonic() - start, time.thread_time() - cpu
        self.assertEqual(receipt.end, prototype.PROVISIONAL_LIMIT)
        self.assertLess(peak, 512 * 1024)
        print(f"SYNTHETIC prototype: bytes={receipt.end} wall_ms={wall * 1000:.2f} cpu_ms={used_cpu * 1000:.2f} peak_bytes={peak}")


class StructuralDiagnosticTests(unittest.TestCase):
    """Category hints never substitute for a validated exclusion receipt."""

    def reject(self, raw, expected):
        stream, output = io.BytesIO(raw), io.StringIO()
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            with self.assertRaises(prototype.PrototypeRejected) as caught:
                prototype.scan_synthetic_excluded(stream, lambda: None, synthetic_only=True,
                                                  frame_limit=prototype.PROVISIONAL_LIMIT)
        self.assertEqual(str(caught.exception), expected)
        self.assertEqual(caught.exception.args, (expected,))
        self.assertEqual(stream.tell(), 0)
        self.assertEqual(output.getvalue(), "")

    def test_refined_categories_are_exactly_fixed_and_allowlisted(self):
        self.assertEqual(prototype.STRUCTURAL_DIAGNOSTIC_CATEGORIES, frozenset({
            "unsupported_envelope_field", "unsupported_payload_field", "unsupported_container_shape",
        }))

    def test_unexpected_outer_fields_never_return_names_or_values(self):
        for name in ("FICTIONAL_PRIVATE_FIELD", "C:/fictional/private", "fictional@example.invalid"):
            for first in (True, False):
                frame = {name: {"value": "FICTIONAL_PRIVATE_VALUE"}, "type": "response_item",
                         "payload": {"type": "function_call_output", "output": "opaque"}}
                if not first:
                    frame[name] = frame.pop(name)
                with self.subTest(first=first):
                    self.reject(json.dumps(frame).encode() + b"\n", "unsupported_envelope_field")

    def test_unexpected_payload_fields_are_independent_of_label_order(self):
        for first in (True, False):
            payload = {"FICTIONAL_PRIVATE_FIELD": "FICTIONAL_PRIVATE_VALUE", "type": "reasoning", "summary": []}
            if not first:
                payload["FICTIONAL_PRIVATE_FIELD"] = payload.pop("FICTIONAL_PRIVATE_FIELD")
            self.reject(json.dumps({"type": "response_item", "payload": payload}).encode() + b"\n",
                        "unsupported_payload_field")

    def test_envelope_and_payload_require_objects(self):
        for raw in (b"[]\n", b"null\n", b'"FICTIONAL_PRIVATE_VALUE"\n', b"12\n", b"true\n"):
            self.reject(raw, "unsupported_container_shape")
        for value in ([], None, "FICTIONAL_PRIVATE_VALUE", 12, False):
            self.reject(json.dumps({"type": "response_item", "payload": value}).encode() + b"\n",
                        "unsupported_container_shape")

    def test_known_payload_fields_invalid_for_the_subtype_are_rejected(self):
        for first in (True, False):
            payload = {"summary": [], "output": "opaque", "type": "function_call_output"}
            if not first:
                payload["summary"] = payload.pop("summary")
            self.reject(json.dumps({"type": "response_item", "payload": payload}).encode() + b"\n",
                        "unsupported_payload_field")

    def test_unknown_pairs_and_missing_required_fields_remain_not_excluded(self):
        for frame in ({"type": "response_item", "payload": {"type": "message", "summary": []}},
                      {"type": "response_item", "payload": {"type": "function_call_output"}},
                      {"type": "event_msg", "payload": {"type": "reasoning", "summary": []}}):
            self.reject(json.dumps(frame).encode() + b"\n", "not_excluded")

    def test_syntax_and_duplicates_encountered_first_keep_existing_categories(self):
        for raw, expected in (
            (b'{"FICTIONAL_PRIVATE_FIELD" []}\n', "malformed"),
            (b'{"type":"response_item","type":"event_msg","FICTIONAL_PRIVATE_FIELD":0}\n', "duplicate_key"),
            (b'{"type":"response_item","payload":{"type":"reasoning","summary":[1,]}}\n', "malformed"),
            (b'{"type":"response_item","payload":', "truncated"),
        ):
            self.reject(raw, expected)

    def test_multiple_faults_report_first_rejection_without_validity_claim(self):
        for raw, expected in (
            (b'{"FICTIONAL_PRIVATE_FIELD":0,"payload":{"FICTIONAL_PRIVATE_OTHER":0}}\n', "unsupported_envelope_field"),
            (b'{"payload":{"FICTIONAL_PRIVATE_OTHER":0},"FICTIONAL_PRIVATE_FIELD":0}\n', "unsupported_payload_field"),
            (b'{"payload":[],"FICTIONAL_PRIVATE_FIELD":0}\n', "unsupported_container_shape"),
            (b'{"FICTIONAL_PRIVATE_FIELD":not-json', "unsupported_envelope_field"),
            (b'{"payload":{"FICTIONAL_PRIVATE_FIELD":"\\q"}}\n', "unsupported_payload_field"),
            (b'{"FICTIONAL_PRIVATE_FIELD":0,"type":"a","type":"b"}\n', "unsupported_envelope_field"),
        ):
            self.reject(raw, expected)

    def test_nested_opaque_containers_keep_the_existing_accepted_grammar(self):
        for value in ({"FICTIONAL_PRIVATE_FIELD": [None, {"nested": "FICTIONAL_PRIVATE_VALUE"}]},
                      [[], {}, 1, True, "FICTIONAL_PRIVATE_VALUE"]):
            raw = json.dumps({"type": "response_item", "payload": {
                "type": "function_call_output", "output": value}}).encode() + b"\n"
            receipt, stream = scan(raw)
            self.assertEqual(receipt.excluded_type, "function_call_output")
            self.assertEqual(stream.tell(), len(raw))
            self.assertNotIn("FICTIONAL_PRIVATE", json.dumps(asdict(receipt)))

    def test_nested_duplicate_malformed_and_depth_limits_are_not_relabeled(self):
        prefix = b'{"type":"response_item","payload":{"type":"function_call_output","output":'
        for value, expected in ((b'{"k":1,"\\u006b":2}', "duplicate_key"),
                                (b'{"k":[1,]}', "malformed"),
                                (b"[" * 25 + b"0" + b"]" * 25, "shape_or_depth")):
            self.reject(prefix + value + b"}}\n", expected)

    def test_private_values_do_not_enter_decoder_logs_or_rejection(self):
        original, decoded, output = json.loads, [], io.StringIO()
        def decoder(value, *args, **kwargs):
            decoded.append(value)
            self.assertNotIn(b"FICTIONAL_PRIVATE_VALUE", value)
            return original(value, *args, **kwargs)
        raw = b'{"type":"response_item","payload":{"type":"function_call_output","output":"' + b"FICTIONAL_PRIVATE_VALUE" * 4000 + b'","FICTIONAL_PRIVATE_FIELD":null}}\n'
        with patch.object(prototype.json, "loads", side_effect=decoder), contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            self.reject(raw, "unsupported_payload_field")
        self.assertTrue(decoded)
        self.assertEqual(output.getvalue(), "")

    def test_late_subtype_field_mismatch_does_not_hide_malformed_suffix(self):
        raw = b'{"type":"response_item","payload":{"type":"function_call_output","output":"' + b"x" * 70000 + b'","summary":[]}}'
        self.reject(raw + b" garbage\n", "malformed")
        self.reject(raw + b"\n", "unsupported_payload_field")

    def test_byte_budget_and_authorization_still_precede_structural_hints(self):
        raw = b'{"FICTIONAL_PRIVATE_FIELD":0}\n'
        guard = lambda: None
        budget = prototype.SyntheticBudget(guard, max_bytes=8)
        stream = io.BytesIO(raw)
        with self.assertRaisesRegex(prototype.PrototypeRejected, "^byte_budget$"):
            prototype.scan_synthetic_excluded(stream, guard, synthetic_only=True, budget=budget)
        self.assertEqual(stream.tell(), 0)
        self.assertEqual(budget.bytes_read, 8)
        def revoked():
            raise PermissionError("FICTIONAL_PRIVATE_VALUE")
        stream = io.BytesIO(raw)
        with self.assertRaisesRegex(prototype.PrototypeRejected, "^authorization_changed$"):
            prototype.scan_synthetic_excluded(stream, revoked, synthetic_only=True)
        self.assertEqual(stream.tell(), 0)

    def test_ordinary_syntax_validation_is_not_an_exclusion_receipt(self):
        raw = b'{"type":"response_item","payload":{"type":"reasoning","summary":[]},"extra":0}\n'
        self.assertEqual(prototype.validate_synthetic_frame(io.BytesIO(raw), lambda: None, synthetic_only=True), len(raw))
        self.reject(raw, "unsupported_envelope_field")

    def test_nonstring_labels_and_timestamp_keep_malformed_category(self):
        for raw in (b'{"type":[],"payload":{}}\n', b'{"type":"response_item","payload":{"type":{}}}\n',
                    b'{"timestamp":{},"type":"response_item","payload":{"type":"reasoning","summary":[]}}\n'):
            self.reject(raw, "malformed")


class SyntheticLargeJournalIntegrationTests(unittest.TestCase):
    # Reuse fixture construction, not the existing TestCase class/test methods.
    setUp = existing_tests.CodexIngestionTests.setUp
    project_fixture = existing_tests.CodexIngestionTests.project_fixture
    authorize = existing_tests.CodexIngestionTests.authorize
    consent = existing_tests.CodexIngestionTests.consent
    items = existing_tests.CodexIngestionTests.items

    def fixture(self):
        path = next((self.source / "sessions").rglob("*.jsonl"))
        thread = path.stem[-36:]
        header = json.dumps({"type": "session_meta", "payload": {"id": thread, "cwd": str(self.repo)}}).encode() + b"\n"
        return path, thread, header

    def batch(self, data, connection, thread, checkpoint=None, max_frames=128):
        """TEST HARNESS ONLY. Immutable, in-memory fixture; not a file adapter.

        Mirrors segment/cursor contracts and calls the actual atomic DB writer.
        A future real adapter must retain production filesystem identity checks.
        """
        revision, source = connection["authorization_revision"], connection["source_id"]
        guard = lambda: self.db.check_codex_authorization(self.project["id"], source, revision)
        budget = prototype.SyntheticBudget(guard)
        budget.check(authorize=True)
        stream = io.BytesIO(data)

        def ordinary_header(reader):
            start = reader.tell()
            raw = budget.read(reader, production.MAX_LINE + 1, line=True)
            if not raw.endswith(b"\n") and budget.bytes_read == budget.max_bytes:
                budget.reject("byte_budget")
            if len(raw) > production.MAX_LINE or not raw.endswith(b"\n"):
                raise ValueError("Synthetic control header outside the production bound.")
            reader.seek(start)
            prototype.validate_synthetic_frame(reader, guard, synthetic_only=True, budget=budget)
            return raw

        def anchor_at(end):
            reader = io.BytesIO(data)
            start = max(0, end - 256)
            reader.seek(start)
            raw = budget.read(reader, end - start) if end else b""
            if len(raw) != end - start:
                budget.reject("byte_budget")
            budget.check(force=True, work=len(raw))
            return hashlib.sha256(raw).hexdigest()

        header = ordinary_header(stream)
        if len(header) > production.MAX_LINE or not header.endswith(b"\n"):
            raise ValueError("Synthetic control header outside the production bound.")
        initial = production.segment_header(header, str(self.repo), 1, 0)
        budget.check(force=True)
        if initial["segment_id"] != thread:
            raise ValueError("Synthetic indexed identity mismatch.")
        header_hash = hashlib.sha256(header).hexdigest()
        offset = checkpoint["byte_offset"] if checkpoint else 0
        line = checkpoint["line_number"] if checkpoint else 0
        current = production.checkpoint_segment(checkpoint, thread, header_hash, str(self.repo))
        budget.check(force=True)
        if checkpoint:
            active = io.BytesIO(data)
            active.seek(current["segment_header_offset"])
            active_header = ordinary_header(active)
            if (len(active_header) > production.MAX_LINE or not active_header.endswith(b"\n")
                    or current["segment_header_offset"] + len(active_header) > offset
                    or checkpoint["header_hash"] != header_hash
                    or checkpoint["anchor_hash"] != anchor_at(offset)
                    or production.segment_header(active_header, str(self.repo),
                                                 current["segment_header_line"], current["segment_header_offset"]) != current):
                raise ValueError("Synthetic checkpoint changed.")
            budget.check(force=True)
        segments, events = [current], []
        stream.seek(offset)
        for _ in range(max_frames):
            budget.check(authorize=True)
            start = stream.tell()
            if start == len(data):
                break
            row = budget.read(stream, production.MAX_LINE + 1, line=True)
            if len(row) > production.MAX_LINE:
                stream.seek(start)
                prototype.scan_synthetic_excluded(stream, guard, synthetic_only=True,
                                                 frame_limit=prototype.PROVISIONAL_LIMIT, budget=budget)
            else:
                if not row.endswith(b"\n"):
                    if budget.bytes_read == budget.max_bytes:
                        budget.reject("byte_budget")
                    raise ValueError("Synthetic partial frame.")
                stream.seek(start)
                prototype.validate_synthetic_frame(stream, guard, synthetic_only=True, budget=budget)
                kind, payload = production.classify_frame(row)
                budget.check(force=True)
                if kind == "turn_context" and production.canonical_path(production._leaf(payload, "cwd", 4096)) != production.canonical_path(str(self.repo)):
                    raise ValueError("Synthetic repository boundary.")
                if kind == "session_meta":
                    declared = production.segment_header(row, str(self.repo), line + 1, start)
                    if current != declared:
                        segments.append(declared)
                    current = declared
                event = production.extract_record(row)
                budget.check(force=True)
                if event:
                    event.update(thread_id=thread, line_number=line + 1,
                                 **{key: current[key] for key in ("segment_id", "segment_header_line", "segment_header_hash")})
                    events.append(event)
            line += 1
        budget.check(authorize=True)
        offset = stream.tell()
        result = {"events": events, "skipped": {key: 0 for key in production.REASONS},
                "byte_offset": offset, "line_number": line, "file_identity": hashlib.sha256(b"immutable synthetic fixture").hexdigest(),
                "anchor_hash": anchor_at(offset), "header_hash": header_hash,
                "pending": offset < len(data), "segments": segments, "segment_state_version": 1,
                **{key: current[key] for key in production._SEGMENT_KEYS}}
        budget.check(authorize=True)
        # Keep the budget out of the persisted batch and recheck before handing
        # it to the atomic writer. No check can preempt a blocking DB callback.
        if not hasattr(self, "_prepared_budgets"):
            self._prepared_budgets = {}
        self._prepared_budgets[id(result)] = budget
        return result

    def save(self, connection, thread, checkpoint, batch):
        self._prepared_budgets[id(batch)].check(authorize=True)
        self.db.persist_codex_batch(self.project["id"], connection["source_id"], connection["authorization_revision"], thread, checkpoint, batch)

    def checkpoint(self, connection, thread):
        return self.db.get_codex_checkpoint(self.project["id"], connection["source_id"], connection["authorization_revision"], thread)

    @contextlib.contextmanager
    def fixed_budget(self, **options):
        original = prototype.SyntheticBudget.__init__
        budgets = []

        def initialize(budget, guard, **kwargs):
            original(budget, guard, **{**kwargs, **options})
            budgets.append(budget)

        with patch.object(prototype.SyntheticBudget, "__init__", initialize):
            yield budgets

    def test_shared_deadline_after_large_frame_blocks_visible_batch_and_checkpoint(self):
        _, thread, header = self.fixture()
        connection = self.consent()
        visible = json.dumps(existing_tests.message("A fictional visible request.")).encode() + b"\n"
        original = prototype.scan_synthetic_excluded
        for clock_key, category in (("clock", "wall_budget"), ("cpu_clock", "cpu_budget")):
            now = [0.0]

            def expire_after_scan(*args, **kwargs):
                result = original(*args, **kwargs)
                now[0] = 6.0
                return result

            with self.subTest(clock=clock_key), self.fixed_budget(**{clock_key: lambda: now[0]}), patch.object(
                    prototype, "scan_synthetic_excluded", side_effect=expire_after_scan):
                with self.assertRaisesRegex(prototype.PrototypeRejected, "^" + category + "$"):
                    batch = self.batch(header + excluded(100000) + visible, connection, thread)
                    self.save(connection, thread, None, batch)
            self.assertIsNone(self.checkpoint(connection, thread))
            self.assertEqual(self.items(), [])

    def test_ordinary_excluded_frames_share_token_and_lexical_budgets(self):
        _, thread, header = self.fixture()
        connection = self.consent()
        reasoning = json.dumps({"type": "response_item", "payload": {
            "type": "reasoning", "summary": [0] * 9000}}).encode() + b"\n"
        self.assertLess(len(reasoning), production.MAX_LINE)
        for settings in ({}, {"max_work": 2 * len(header) + 1000}):
            with self.subTest(settings=settings), self.fixed_budget(**settings):
                with self.assertRaisesRegex(prototype.PrototypeRejected, "^work_budget$"):
                    batch = self.batch(header + reasoning, connection, thread)
                    self.save(connection, thread, None, batch)
            self.assertIsNone(self.checkpoint(connection, thread))

    def test_two_large_frames_cannot_overfetch_before_rejecting_normal_frame(self):
        _, thread, header = self.fixture()
        connection = self.consent()
        normal = json.dumps({"type": "response_item", "payload": {
            "type": "reasoning", "summary": "x" * 63900}}).encode() + b"\n"
        normal = normal[:-1] + b" " * (production.MAX_LINE - 1 - len(normal)) + b"\n"
        with self.fixed_budget(clock=lambda: 0, cpu_clock=lambda: 0) as budgets:
            with self.assertRaisesRegex(prototype.PrototypeRejected, "^byte_budget$"):
                self.batch(header + excluded(950000) * 2 + normal, connection, thread)
            self.assertLessEqual(budgets[0].bytes_read, budgets[0].max_bytes)
        self.assertIsNone(self.checkpoint(connection, thread))

    def test_initial_header_fetch_is_bounded_before_read(self):
        _, thread, header = self.fixture()
        connection = self.consent()
        with self.fixed_budget(max_bytes=17) as budgets:
            with self.assertRaises(prototype.PrototypeRejected):
                self.batch(header, connection, thread)
            self.assertLessEqual(budgets[0].bytes_read, 17)
        self.assertIsNone(self.checkpoint(connection, thread))

    def test_every_read_request_obeys_remaining_allowance_including_resume(self):
        _, thread, header = self.fixture()
        connection = self.consent()
        visible = json.dumps(existing_tests.message("A fictional request.")).encode() + b"\n"
        data = header + excluded(100000) + visible
        prepared = self.batch(data, connection, thread, max_frames=2)
        self.save(connection, thread, None, prepared)
        checkpoint = self.checkpoint(connection, thread)
        base = io.BytesIO
        owner = self
        for resume in (None, checkpoint):
            for ceiling in (1, len(header), 700, 10000, 120000, 200000):
                reads = []
                with self.subTest(resume=bool(resume), ceiling=ceiling), self.fixed_budget(max_bytes=ceiling) as budgets:
                    class CheckedMemory(base):
                        def checked(self, size, method):
                            budget = budgets[0]
                            owner.assertGreater(size, 0)
                            owner.assertLessEqual(size, budget.max_bytes - budget.bytes_read)
                            reads.append((method, size))
                            return getattr(super(), method)(size)

                        def read(self, size=-1):
                            return self.checked(size, "read")

                        def readline(self, size=-1):
                            return self.checked(size, "readline")

                    # Swap only the synthetic memory type so actual calls into
                    # BytesIO, not just post-read counters, are checked.
                    with patch.object(io, "BytesIO", CheckedMemory):
                        try:
                            self.batch(data, connection, thread, resume)
                        except prototype.PrototypeRejected as error:
                            self.assertEqual(str(error), "byte_budget")
                    self.assertTrue(reads)
                    self.assertLessEqual(budgets[0].bytes_read, ceiling)
        self.assertEqual(self.checkpoint(connection, thread), checkpoint)

    def test_deadline_expiration_during_visible_extraction_and_final_guard_blocks_return(self):
        _, thread, header = self.fixture()
        connection = self.consent()
        visible = json.dumps(existing_tests.message("A fictional request.")).encode() + b"\n"
        original_extract = production.extract_record
        original_guard = self.db.check_codex_authorization
        for final_guard in (False, True):
            now, extracted = [0.0], [False]

            def extract(raw):
                result = original_extract(raw)
                if result:
                    extracted[0] = True
                    if not final_guard:
                        now[0] = 6.0
                return result

            def guard(*args):
                result = original_guard(*args)
                if final_guard and extracted[0]:
                    now[0] = 6.0
                return result

            with self.subTest(final_guard=final_guard), self.fixed_budget(clock=lambda: now[0]), patch.object(
                    production, "extract_record", side_effect=extract), patch.object(
                    self.db, "check_codex_authorization", side_effect=guard):
                with self.assertRaisesRegex(prototype.PrototypeRejected, "^wall_budget$"):
                    self.batch(header + visible, connection, thread)
            self.assertIsNone(self.checkpoint(connection, thread))
            self.assertEqual(self.items(), [])

    def test_prepared_batch_expiring_before_save_cannot_publish(self):
        _, thread, header = self.fixture()
        connection = self.consent()
        now = [0.0]
        data = header + json.dumps(existing_tests.message("A fictional request.")).encode() + b"\n"
        with self.fixed_budget(clock=lambda: now[0]):
            batch = self.batch(data, connection, thread)
        now[0] = 6.0
        with self.assertRaisesRegex(prototype.PrototypeRejected, "^wall_budget$"):
            self.save(connection, thread, None, batch)
        self.assertIsNone(self.checkpoint(connection, thread))
        self.assertEqual(self.items(), [])

    def test_prepared_batch_cannot_cross_thread_persistence_handoff(self):
        _, thread, header = self.fixture()
        connection = self.consent()
        data = header + json.dumps(existing_tests.message("A fictional request.")).encode() + b"\n"
        batch = self.batch(data, connection, thread)
        errors = []

        def run():
            try:
                self.save(connection, thread, None, batch)
            except Exception as error:
                errors.append(error)

        with patch.object(self.db, "persist_codex_batch", wraps=self.db.persist_codex_batch) as persist:
            worker = threading.Thread(target=run)
            worker.start()
            worker.join(3)
            self.assertFalse(worker.is_alive())
            persist.assert_not_called()
        self.assertEqual(len(errors), 1)
        self.assertIsInstance(errors[0], prototype.PrototypeRejected)
        self.assertEqual(str(errors[0]), "thread_mismatch")
        self.assertIsNone(self.checkpoint(connection, thread))
        self.assertEqual(self.items(), [])
        # The original owner may still use its valid prepared batch.
        self.save(connection, thread, None, batch)
        self.assertEqual(self.checkpoint(connection, thread)["byte_offset"], len(data))
        self.assertEqual(len(self.items()), 1)

    def test_ordinary_fail_closed_frames_and_excluded_payload_privacy(self):
        _, thread, header = self.fixture()
        connection = self.consent()
        private = b'FICTIONAL_OPAQUE_PRIVATE_VALUE'
        raw = b'{"type":"response_item","payload":{"type":"reasoning","summary":"' + private + b'"}}\n'
        original = json.loads
        decoded = []

        def decoder(value, *args, **kwargs):
            decoded.append(value)
            return original(value, *args, **kwargs)

        with patch.object(prototype.json, "loads", side_effect=decoder):
            batch = self.batch(header + raw, connection, thread)
            self.save(connection, thread, None, batch)
        self.assertFalse(any(private in (value.encode() if isinstance(value, str) else value) for value in decoded))
        self.assertEqual(batch["events"], [])
        checkpoint = self.checkpoint(connection, thread)
        bad = (b'{"type":"unknown","payload":{}}\n', raw[:-2] + b'\n',
               b'{"type":"response_item","payload":{"type":"reasoning","summary":[],"summary":[]}}\n',
               raw[:-1], b'{"type":"turn_context","payload":{"cwd":"/other-repository"}}\n')
        for frame in bad:
            with self.subTest(frame_index=bad.index(frame)):
                with self.assertRaises((ValueError, prototype.PrototypeRejected)):
                    self.batch(header + frame, connection, thread)
        self.assertEqual(self.checkpoint(connection, thread), checkpoint)
        self.assertEqual(self.items(), [])

    def test_large_exclusion_visible_request_checkpoint_resume_and_attribution(self):
        # Exercise attribution/CAS deterministically, rather than letting elapsed
        # time in later replay assertions obscure the intended stale-write error.
        # Separate deadline and benchmark tests retain their own clock coverage.
        self.enterContext(self.fixed_budget(clock=lambda: 0, cpu_clock=lambda: 0))
        _, thread, header = self.fixture()
        segment = "12345678-1234-4234-8234-123456789abc"
        second = json.dumps({"payload": {"id": segment, "cwd": str(self.repo)}, "type": "session_meta"}).encode() + b"\n"
        visible = json.dumps(existing_tests.message("A legitimate fictional user request.")).encode() + b"\n"
        data = header + second + excluded() + visible
        connection = self.consent()
        first = self.batch(data, connection, thread, max_frames=3)
        self.assertEqual(first["events"], [])
        self.assertTrue(first["pending"])
        self.save(connection, thread, None, first)
        checkpoint = self.checkpoint(connection, thread)
        self.assertEqual(checkpoint["byte_offset"], len(data) - len(visible))
        resumed = self.batch(data, connection, thread, checkpoint)
        self.save(connection, thread, checkpoint, resumed)
        self.assertEqual(len(self.items()), 1)
        item = self.items()[0]["supporting_evidence"][0]["evidence"]
        self.assertEqual(item["segment_id"], segment)
        self.assertEqual(item["thread_id"], thread)
        self.assertEqual(item["line_number"], 4)
        checkpoint = self.checkpoint(connection, thread)
        self.assertEqual(self.batch(data, connection, thread, checkpoint)["events"], [])
        with self.assertRaises(PermissionError):
            self.save(connection, thread, None, first)  # A stale replay cannot overwrite the newer cursor.
        with self.db.connect() as con:
            for table, column in (("connected_source_snapshots", "evidence"), ("connected_context_items", "statement")):
                saved = json.dumps([tuple(row) for row in con.execute(f"SELECT {column} FROM {table}")])
                self.assertNotIn("FICTIONAL_PRIVATE_VALUE", saved)
        self.assertEqual(len(self.items()), 1)

    def test_production_reader_still_refuses_the_same_large_synthetic_frame(self):
        path, thread, header = self.fixture()
        path.write_bytes(header + excluded())
        batch, reason = production.read_journal(path, thread, str(self.repo), None, lambda: None)
        self.assertIsNone(batch)
        self.assertEqual(reason, "oversized")
        self.assertEqual(production.MAX_LINE, 64 * 1024)

    def test_synthetic_harness_cannot_extend_the_control_header_limit(self):
        _, thread, _ = self.fixture()
        connection = self.consent()
        for size in (production.MAX_LINE + 1, production.MAX_LINE + 50):
            header = {"type": "session_meta", "payload": {"id": thread, "cwd": str(self.repo), "opaque": ""}}
            header["payload"]["opaque"] = "x" * (size - len(json.dumps(header).encode()) - 1)
            data = json.dumps(header).encode() + b"\n" + excluded(100000)
            with self.assertRaises(ValueError):
                self.batch(data, connection, thread)
        self.assertIsNone(self.checkpoint(connection, thread))

    def test_revocation_after_preparation_prevents_all_writes(self):
        _, thread, header = self.fixture()
        connection = self.consent()
        batch = self.batch(header + excluded(100000) + json.dumps(existing_tests.message("Fictional visible request.")).encode() + b"\n", connection, thread)
        revoke_project_codex(self.db, self.project["id"])
        with self.assertRaises(PermissionError):
            self.save(connection, thread, None, batch)
        with self.db.connect() as con:
            for table in ("connected_codex_checkpoints", "connected_source_snapshots", "connected_context_items"):
                self.assertEqual(con.execute(f"SELECT count(*) FROM {table}").fetchone()[0], 0)

    def test_stale_preparation_cannot_override_fresh_explicit_authorization(self):
        _, thread, header = self.fixture()
        old = self.consent()
        data = header + excluded(100000) + json.dumps(existing_tests.message("A fictional request.")).encode() + b"\n"
        stale = self.batch(data, old, thread)
        revoke_project_codex(self.db, self.project["id"])
        fresh = self.consent()
        self.assertGreater(fresh["authorization_revision"], old["authorization_revision"])
        current = self.batch(data, fresh, thread)
        self.save(fresh, thread, None, current)
        with self.assertRaises(PermissionError):
            self.save(old, thread, None, stale)
        self.assertEqual(self.checkpoint(fresh, thread)["byte_offset"], len(data))
        self.assertEqual(len(self.items()), 1)

    def test_untrusted_initial_repository_or_segment_identity_blocks_all_activity(self):
        _, thread, _ = self.fixture()
        connection = self.consent()
        for identifier, repository in ((thread, str(self.root / "unrelated")),
                                       ("12345678-1234-4234-8234-123456789abc", str(self.repo))):
            header = json.dumps({"type": "session_meta", "payload": {"id": identifier, "cwd": repository}}).encode() + b"\n"
            with self.assertRaises(ValueError):
                self.batch(header + excluded(100000), connection, thread)
        self.assertIsNone(self.checkpoint(connection, thread))
        self.assertEqual(self.items(), [])
    def test_atomic_failure_cannot_commit_evidence_without_checkpoint(self):
        _, thread, header = self.fixture()
        connection = self.consent()
        batch = self.batch(header + excluded(100000) + json.dumps(existing_tests.message("Fictional visible request.")).encode() + b"\n", connection, thread)
        with self.db.connect() as con:
            con.execute("CREATE TRIGGER synthetic_proto_failure BEFORE INSERT ON connected_codex_checkpoints BEGIN SELECT RAISE(ABORT,'synthetic'); END")
        with self.assertRaises(sqlite3.IntegrityError):
            self.save(connection, thread, None, batch)
        with self.db.connect() as con:
            for table in ("connected_codex_checkpoints", "connected_source_snapshots", "connected_context_items"):
                self.assertEqual(con.execute(f"SELECT count(*) FROM {table}").fetchone()[0], 0)

    def test_project_isolation_and_cross_repository_transition_discard_batch(self):
        _, thread, header = self.fixture()
        connection = self.consent()
        other = self.project_fixture("Another fictional project")
        batch = self.batch(header + excluded(100000) + json.dumps(existing_tests.message("Fictional visible request.")).encode() + b"\n", connection, thread)
        with self.assertRaises(PermissionError):
            self.db.persist_codex_batch(other["id"], connection["source_id"], connection["authorization_revision"], thread, None, batch)
        foreign = json.dumps({"type": "turn_context", "payload": {"cwd": str(self.root / "other-repository")}}).encode() + b"\n"
        with self.assertRaises(ValueError):
            self.batch(header + excluded(100000) + foreign + json.dumps(existing_tests.message("Must not cross repositories.")).encode() + b"\n", connection, thread)
        self.assertIsNone(self.checkpoint(connection, thread))
        self.assertEqual(self.items(), [])
        self.save(connection, thread, None, batch)
        self.assertEqual(len(self.items()), 1)
        self.assertEqual(self.db.connected_context_for_project(other["id"]), [])

    def test_refined_rejections_never_prepare_visible_evidence_or_advance_checkpoint(self):
        _, thread, header = self.fixture()
        connection = self.consent()
        visible = json.dumps(existing_tests.message("Fictional work must not cross a rejected frame.")).encode() + b"\n"
        frames = (
            (b'{"type":"response_item","payload":{"type":"function_call_output","output":"' + b"x" * 70000 + b'"},"extra":0}\n', "unsupported_envelope_field"),
            (b'{"type":"response_item","payload":{"type":"function_call_output","output":"' + b"x" * 70000 + b'","extra":0}}\n', "unsupported_payload_field"),
            (b'{"type":"response_item","payload":["' + b"x" * 70000 + b'"]}\n', "unsupported_container_shape"),
        )
        for raw, category in frames:
            with self.subTest(category=category), self.assertRaisesRegex(prototype.PrototypeRejected, "^" + category + "$"):
                self.batch(header + raw + visible, connection, thread)
            self.assertIsNone(self.checkpoint(connection, thread))
            self.assertEqual(self.items(), [])
            with self.db.connect() as con:
                self.assertEqual(con.execute("SELECT count(*) FROM connected_source_snapshots").fetchone()[0], 0)
