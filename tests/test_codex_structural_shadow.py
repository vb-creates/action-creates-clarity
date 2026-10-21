"""Disposable synthetic journals only. Never invoke live ingestion or sources."""

import contextlib
import hashlib
import io
import json
import os
import threading
import time
import unittest
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import test_codex_activity_ingestion as fixtures
from test_codex_large_frame_prototype import excluded
from src import codex_activity_ingestion as ingestion
from src.build_codex_context import revoke_project_codex
from tools import codex_structural_shadow as shadow


class CodexStructuralShadowTests(unittest.TestCase):
    def setUp(self):
        fixtures.CodexIngestionTests.setUp(self)
        # Scope tests must not turn machine load into an unrelated deadline
        # failure. Dedicated tests below control expiry or use real clocks.
        if self._testMethodName != "test_actual_1mib_file_traversal_succeeds_or_reports_explicit_budget_rejection":
            self.enterContext(self.clocks(clock=lambda: 0, cpu_clock=lambda: 0))
    project_fixture = fixtures.CodexIngestionTests.project_fixture
    authorize = fixtures.CodexIngestionTests.authorize
    consent = fixtures.CodexIngestionTests.consent

    def prepare(self, raw=None, *, prefix=None, suffix=b"UNAPPROVED_NEXT_FRAME\n"):
        path = next((self.source / "sessions").rglob("*.jsonl"))
        thread = path.stem[-36:]
        header = json.dumps({"type": "session_meta", "payload": {"id": thread, "cwd": str(self.repo)}}).encode() + b"\n"
        prefix = header if prefix is None else prefix(header)
        raw = excluded(100000) if raw is None else raw
        path.write_bytes(prefix + raw + suffix)
        connection = self.consent()
        diagnostics = ingestion.IngestionDiagnostics(connection["source_id"])
        diagnostics.at("frame_read", thread, line_number=prefix.count(b"\n") + 1,
                       byte_offset=len(prefix), raw=b"x" * (ingestion.MAX_LINE + 1))
        diagnostics.record("oversized")
        summary = {"files": 0, "events": 0, "pending": True,
                   "skipped": {reason: int(reason == "oversized") for reason in ingestion.REASONS},
                   "diagnostics": diagnostics.value}
        self.db.record_codex_ingestion_status(self.project["id"], connection["source_id"],
                                             connection["authorization_revision"], summary)
        reference = hashlib.sha256((connection["source_id"] + ":" + thread).encode()).hexdigest()[:16]
        target = shadow.ShadowTarget(str(path), reference, prefix.count(b"\n") + 1, len(prefix),
                                     connection["authorization_revision"])
        return path, target, prefix, raw

    def instance(self, target, project=None):
        return shadow.OneJournalShadow(self.db, (project or self.project)["id"], target)

    def state(self):
        with self.db.connect() as con:
            return {table: [tuple(row) for row in con.execute("SELECT * FROM " + table)] for table in (
                "connected_codex_checkpoints", "connected_source_snapshots", "connected_context_items",
                "connected_codex_ingestion_status", "connected_context_evidence")}

    @contextlib.contextmanager
    def clocks(self, **options):
        def init(budget, frame, path, guard):
            budget.frame, budget.database_path = frame, path
            shadow.prototype.SyntheticBudget.__init__(budget, guard, max_bytes=shadow.MAX_BYTES, **options)

        with patch.object(shadow._FileBudget, "__init__", init):
            yield

    def test_default_denial_has_no_database_or_filesystem_access(self):
        target = shadow.ShadowTarget("fictional", "0" * 16, 3, 100, 2)
        instance = self.instance(target)
        with patch.object(self.db, "get_project_codex_connection", side_effect=AssertionError), patch.object(
                shadow.os, "open", side_effect=AssertionError), patch.object(shadow.metadata, "_safe_stat", side_effect=AssertionError):
            with self.assertRaisesRegex(shadow.ShadowRejected, "^approval_required$"):
                instance.run(publish=lambda result: self.fail("Must not publish"))
        self.assertFalse(instance.attempted)

    def test_one_exact_frame_no_prefetch_decoding_logs_or_database_writes(self):
        path, target, prefix, raw = self.prepare()
        before, published, counts, opened = self.state(), [], [0], []
        original_read, original_open, original_decode = os.read, os.open, json.loads
        decoded = []

        def read(fd, amount):
            self.assertEqual(amount, 1)
            counts[0] += amount
            self.assertLessEqual(counts[0], shadow.MAX_BYTES)
            return original_read(fd, amount)

        def open_file(name, flags, *args, **kwargs):
            opened.append(Path(name))
            self.assertEqual(flags & (os.O_WRONLY | os.O_RDWR | os.O_CREAT | os.O_TRUNC), 0)
            return original_open(name, flags, *args, **kwargs)

        def decode(value, *args, **kwargs):
            decoded.append(value)
            return original_decode(value, *args, **kwargs)

        output = io.StringIO()
        started = time.monotonic()
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output), patch.object(
                shadow.os, "read", new=read), patch.object(shadow.os, "open", side_effect=open_file), patch.object(
                shadow.prototype.json, "loads", side_effect=decode):
            self.instance(target).run(approved=True, publish=published.append)
        self.assertEqual(opened, [path])
        self.assertEqual(counts[0], len(prefix) + len(raw))
        self.assertEqual(output.getvalue(), "")
        self.assertEqual(len(published), 1)
        result = published[0]
        self.assertEqual(result, {"outcome": "classified_excluded", "frame_type": "response_item",
                                 "excluded_type": "function_call_output", "frame_bytes": len(raw),
                                 "total_journal_bytes": counts[0], "prefix_frames_checked": 1, "persisted": False})
        self.assertFalse(any(b"FICTIONAL_PRIVATE_VALUE" in (value.encode() if isinstance(value, str) else value) for value in decoded))
        safe = json.dumps(result)
        for private in ("FICTIONAL_PRIVATE_VALUE", str(path), target.source_ref, path.stem[-36:], str(self.repo)):
            self.assertNotIn(private, safe)
        self.assertEqual(self.state(), before)
        print(f"SYNTHETIC shadow: frozen_budget bytes={counts[0]} wall_ms={(time.monotonic() - started) * 1000:.2f}")

    def test_one_shot_success_and_failure_cannot_be_retried(self):
        _, target, _, _ = self.prepare()
        instance = self.instance(target)
        instance.run(approved=True, publish=lambda result: None)
        with patch.object(shadow.os, "open", side_effect=AssertionError):
            with self.assertRaisesRegex(shadow.ShadowRejected, "^already_attempted$"):
                instance.run(approved=True, publish=lambda result: None)
        failed = self.instance(replace(target, source_ref="f" * 16))
        with self.assertRaises(shadow.ShadowRejected):
            failed.run(approved=True, publish=lambda result: None)
        with self.assertRaisesRegex(shadow.ShadowRejected, "^already_attempted$"):
            failed.run(approved=True, publish=lambda result: None)

    def test_selection_requires_current_activity_consent_and_prior_diagnostic(self):
        _, target, _, _ = self.prepare()
        for changed in (replace(target, source_ref="f" * 16), replace(target, byte_offset=target.byte_offset + 1),
                        replace(target, line_number=target.line_number + 1)):
            with patch.object(shadow.os, "open", side_effect=AssertionError), self.assertRaisesRegex(
                    shadow.ShadowRejected, "^not_previously_identified$"):
                self.instance(changed).run(approved=True, publish=lambda result: self.fail("No result"))
        revoke_project_codex(self.db, self.project["id"])
        with patch.object(shadow.os, "open", side_effect=AssertionError), self.assertRaisesRegex(
                shadow.ShadowRejected, "^authorization_changed$"):
            self.instance(target).run(approved=True, publish=lambda result: self.fail("No result"))
        self.consent()
        with self.assertRaisesRegex(shadow.ShadowRejected, "^authorization_changed$"):
            self.instance(target).run(approved=True, publish=lambda result: self.fail("No result"))

    def test_cross_project_selection_cannot_open_the_journal(self):
        _, target, _, _ = self.prepare()
        other = self.project_fixture("Unrelated fictional project")
        with patch.object(shadow.os, "open", side_effect=AssertionError) as opened, self.assertRaisesRegex(
                shadow.ShadowRejected, "^authorization_changed$"):
            self.instance(target, other).run(approved=True, publish=lambda result: self.fail("No result"))
        opened.assert_not_called()

    def test_metadata_consent_alone_never_authorizes_the_shadow(self):
        _, target, _, _ = self.prepare()
        self.authorize()  # Explicitly replace activity consent with metadata only.
        connection = self.db.get_project_codex_connection(self.project["id"])
        target = replace(target, authorization_revision=connection["authorization_revision"])
        with patch.object(shadow.os, "open") as opened, self.assertRaisesRegex(
                shadow.ShadowRejected, "^authorization_changed$"):
            self.instance(target).run(approved=True, publish=lambda result: self.fail("No result"))
        opened.assert_not_called()

    def test_revocation_between_chunks_prevents_further_reads_and_publication(self):
        _, target, _, _ = self.prepare()
        original = shadow._FileBudget.read
        signal, finished = threading.Event(), threading.Event()
        published, errors, did_revoke = [], [], [False]

        def revoke():
            if not signal.wait(3):
                errors.append("no_signal")
                return
            revoke_project_codex(self.db, self.project["id"])
            finished.set()

        def read(budget, *args, **kwargs):
            if did_revoke[0]:
                self.fail("Reader was called after completed revocation")
            result = original(budget, *args, **kwargs)
            if budget.bytes_read > target.byte_offset + 8192:
                signal.set()
                self.assertTrue(finished.wait(3))
                did_revoke[0] = True
            return result

        worker = threading.Thread(target=revoke)
        worker.start()
        try:
            with patch.object(shadow._FileBudget, "read", read), self.assertRaisesRegex(
                    shadow.ShadowRejected, "^authorization_changed$"):
                self.instance(target).run(approved=True, publish=published.append)
        finally:
            signal.set()
            worker.join(4)
        self.assertFalse(worker.is_alive())
        self.assertEqual(errors, [])
        self.assertTrue(did_revoke[0])
        self.assertEqual(published, [])
        self.assertEqual(self.state()["connected_codex_checkpoints"], [])

    def test_revocation_or_new_consent_after_scan_suppresses_result(self):
        _, target, _, _ = self.prepare()
        original = shadow.OneJournalShadow._stable
        published = []

        def changed(instance, journal, first, fd):
            original(instance, journal, first, fd)
            if os.lseek(fd, 0, os.SEEK_CUR) > target.byte_offset:
                revoke_project_codex(self.db, self.project["id"])
                self.consent()

        with patch.object(shadow.OneJournalShadow, "_stable", changed), self.assertRaisesRegex(
                shadow.ShadowRejected, "^authorization_changed$"):
            self.instance(target).run(approved=True, publish=published.append)
        self.assertEqual(published, [])
        self.assertGreater(self.db.get_project_codex_connection(self.project["id"])["authorization_revision"], target.authorization_revision)

    def test_publication_and_disconnect_are_ordered_by_existing_fence(self):
        _, target, _, _ = self.prepare()
        publishing, finish, revoking, revoked = (threading.Event() for _ in range(4))
        published, errors = [], []

        def publish(result):
            publishing.set()
            if not finish.wait(3):
                raise AssertionError("Synthetic publication was not released")
            published.append(result)

        def inspect():
            try:
                self.instance(target).run(approved=True, publish=publish)
            except Exception as error:
                errors.append(error)

        def revoke():
            revoking.set()
            revoke_project_codex(self.db, self.project["id"])
            revoked.set()

        inspector = threading.Thread(target=inspect)
        inspector.start()
        revoker = threading.Thread(target=revoke)
        try:
            self.assertTrue(publishing.wait(4))
            revoker.start()
            self.assertTrue(revoking.wait(1))
            self.assertFalse(revoked.is_set())
        finally:
            finish.set()
            inspector.join(4)
            if revoker.ident is not None:
                revoker.join(4)
        self.assertEqual(errors, [])
        self.assertEqual(len(published), 1)
        self.assertTrue(revoked.is_set())

    def test_path_boundaries_aliases_and_sensitive_filenames_reject(self):
        path, target, _, _ = self.prepare()
        for name in (str(self.root / "outside.jsonl"), str(path.parent / ".." / path.name), str(path.parent / "auth.json")):
            with patch.object(shadow.os, "open", side_effect=AssertionError) as opened, self.assertRaises(shadow.ShadowRejected):
                self.instance(replace(target, journal_path=name)).run(approved=True, publish=lambda result: self.fail("No result"))
            opened.assert_not_called()
        original = Path.lstat
        for alias in ("hardlink", "reparse", "symlink"):
            def lstat(candidate, *args, **kwargs):
                value = original(candidate, *args, **kwargs)
                if candidate != path:
                    return value
                fields = {key: getattr(value, key) for key in ("st_dev", "st_ino", "st_mode", "st_nlink")}
                fields["st_file_attributes"] = 0x400 if alias == "reparse" else 0
                if alias == "hardlink":
                    fields["st_nlink"] = 2
                if alias == "symlink":
                    fields["st_mode"] = 0o120777
                return SimpleNamespace(**fields)
            with self.subTest(alias=alias), patch.object(Path, "lstat", lstat), patch.object(
                    shadow.os, "open", side_effect=AssertionError) as opened, self.assertRaisesRegex(shadow.ShadowRejected, "^unsafe_path$"):
                self.instance(target).run(approved=True, publish=lambda result: self.fail("No result"))
            opened.assert_not_called()

    def test_identity_swap_after_open_and_mutation_during_read_reject(self):
        path, target, prefix, raw = self.prepare()
        original_open = os.open

        def swap(name, flags, *args):
            other = path.with_name("synthetic-replacement")
            other.write_bytes(prefix + raw)
            os.replace(other, path)
            return original_open(name, flags, *args)

        with patch.object(shadow.os, "open", side_effect=swap), self.assertRaisesRegex(shadow.ShadowRejected, "^source_changed$"):
            self.instance(target).run(approved=True, publish=lambda result: self.fail("No result"))
        original_read, changed = os.read, [False]

        def mutate(fd, size):
            result = original_read(fd, size)
            if not changed[0]:
                changed[0] = True
                with path.open("ab") as writer:
                    writer.write(b"changed")
            return result

        with patch.object(shadow.os, "read", new=mutate), self.assertRaisesRegex(shadow.ShadowRejected, "^source_changed$"):
            self.instance(target).run(approved=True, publish=lambda result: self.fail("No result"))

    def test_filesystem_permission_failure_is_not_revocation_and_closes_handles(self):
        _, target, _, _ = self.prepare()
        with patch.object(shadow.os, "open", side_effect=PermissionError("FICTIONAL_PRIVATE_PATH")):
            with self.assertRaisesRegex(shadow.ShadowRejected, "^io_error$") as caught:
                self.instance(target).run(approved=True, publish=lambda result: self.fail("No result"))
        self.assertNotIn("FICTIONAL_PRIVATE", str(caught.exception))
        self.assertEqual(self.db.get_project_codex_connection(self.project["id"])["authorization_revision"], target.authorization_revision)

    def test_unknown_duplicate_malformed_truncated_and_visible_large_frames_fail_closed(self):
        prefix = b'{"type":"response_item","payload":{"type":"function_call_output","output":"'
        cases = (b'{"type":"unknown","payload":{}}\n',
                 prefix + b"x" * 70000 + b'","type":"reasoning"}}\n',
                 excluded(100000)[:-3] + b'}\n', excluded(100000)[:-1],
                 b'{"type":"response_item","payload":{"type":"message","output":"' + b"x" * 70000 + b'"}}\n')
        for index, raw in enumerate(cases):
            _, target, _, _ = self.prepare(raw, suffix=b"")
            before, published = self.state(), []
            with self.subTest(index=index), self.assertRaises(shadow.ShadowRejected):
                self.instance(target).run(approved=True, publish=published.append)
            self.assertEqual(published, [])
            self.assertEqual(self.state(), before)

    def test_refined_categories_are_sanitized_and_never_publish_or_write(self):
        private = b"FICTIONAL_PRIVATE_VALUE"
        output = private + b"x" * 70000
        prefix = b'{"type":"response_item","payload":{"type":"function_call_output","output":"'
        cases = (
            (prefix + output + b'"},"FICTIONAL_PRIVATE_FIELD":0}\n', "unsupported_envelope_field"),
            (prefix + output + b'","FICTIONAL_PRIVATE_FIELD":0}}\n', "unsupported_payload_field"),
            (prefix + output + b'","summary":[]}}\n', "unsupported_payload_field"),
            (b'{"type":"response_item","payload":["' + output + b'"]}\n', "unsupported_container_shape"),
            (b'["' + output + b'"]\n', "unsupported_container_shape"),
        )
        for raw, category in cases:
            path, target, header, _ = self.prepare(raw)
            before, published, fetched, decoded = self.state(), [], [0], []
            original_read, original_decode = os.read, json.loads
            def read(fd, size):
                self.assertEqual(size, 1)
                result = original_read(fd, size)
                fetched[0] += len(result)
                self.assertLessEqual(fetched[0], len(header) + len(raw))
                return result
            def decode(value, *args, **kwargs):
                decoded.append(value)
                self.assertNotIn(private, value.encode() if isinstance(value, str) else value)
                return original_decode(value, *args, **kwargs)
            logs = io.StringIO()
            with self.subTest(category=category), patch.object(shadow.os, "read", new=read), patch.object(
                    shadow.prototype.json, "loads", side_effect=decode), patch.object(
                    self.db, "persist_codex_batch", side_effect=AssertionError("No ingestion")) as persist, contextlib.redirect_stdout(
                    logs), contextlib.redirect_stderr(logs), self.assertRaises(shadow.ShadowRejected) as caught:
                self.instance(target).run(approved=True, publish=published.append)
            self.assertEqual(caught.exception.args, (category,))
            for forbidden in (str(path), target.source_ref, path.stem[-36:], "FICTIONAL_PRIVATE"):
                self.assertNotIn(forbidden, str(caught.exception))
            self.assertEqual(published, [])
            self.assertEqual(logs.getvalue(), "")
            self.assertTrue(decoded)
            persist.assert_not_called()
            self.assertEqual(self.state(), before)

    def test_refined_rejection_does_not_read_after_foreign_prefix_or_revocation(self):
        raw = b'{"FICTIONAL_PRIVATE_FIELD":"' + b"x" * 70000 + b'"}\n'
        def prefix(header):
            return header + json.dumps({"type": "turn_context", "payload": {
                "cwd": str(self.root / "unrelated")}}).encode() + b"\n"
        _, target, header, _ = self.prepare(raw, prefix=prefix)
        fetched, published = [0], []
        original = os.read
        def read(fd, size):
            result = original(fd, size)
            fetched[0] += len(result)
            self.assertLessEqual(fetched[0], len(header))
            return result
        with patch.object(shadow.os, "read", new=read), self.assertRaisesRegex(shadow.ShadowRejected, "^repository_boundary$"):
            self.instance(target).run(approved=True, publish=published.append)
        self.assertEqual(fetched[0], len(header))
        self.assertEqual(published, [])
        _, target, _, _ = self.prepare(raw)
        revoke_project_codex(self.db, self.project["id"])
        with patch.object(shadow.os, "open") as opened, self.assertRaisesRegex(shadow.ShadowRejected, "^authorization_changed$"):
            self.instance(target).run(approved=True, publish=published.append)
        opened.assert_not_called()
        self.assertEqual(published, [])

    def test_refined_allowlist_rejects_dynamic_details_and_keeps_legacy_category(self):
        self.assertTrue(shadow.prototype.STRUCTURAL_DIAGNOSTIC_CATEGORIES <= shadow._CATEGORIES)
        self.assertEqual(shadow.ShadowRejected("unsupported_shape").args, ("unsupported_shape",))
        for name in shadow.prototype.STRUCTURAL_DIAGNOSTIC_CATEGORIES:
            self.assertEqual(shadow.ShadowRejected(name).args, (name,))
            rejected = shadow.ShadowRejected(name + ":FICTIONAL_PRIVATE_FIELD")
            self.assertEqual(rejected.args, ("inspection_failed",))

    def test_repository_transitions_segments_and_unknown_prefix_boundaries(self):
        for kind in ("session_meta", "turn_context", "unknown"):
            def prefix(header):
                payload = {"cwd": str(self.root / "unrelated"), "id": "12345678-1234-4234-8234-123456789abc"}
                return header + json.dumps({"type": kind, "payload": payload}).encode() + b"\n"
            _, target, _, _ = self.prepare(prefix=prefix)
            with self.subTest(kind=kind), self.assertRaises(shadow.ShadowRejected):
                self.instance(target).run(approved=True, publish=lambda result: self.fail("No result"))
        same = lambda header: header + json.dumps({"type": "session_meta", "payload": {
            "cwd": str(self.repo), "id": "12345678-1234-4234-8234-123456789abc"}}).encode() + b"\n"
        _, target, _, _ = self.prepare(prefix=same)
        published = []
        self.instance(target).run(approved=True, publish=published.append)
        self.assertEqual(published[0]["prefix_frames_checked"], 2)

    def test_total_bound_below_at_and_above_includes_headers_and_lf(self):
        _, _, header, _ = self.prepare()
        for total in (shadow.MAX_BYTES - 1, shadow.MAX_BYTES, shadow.MAX_BYTES + 1):
            _, target, _, _ = self.prepare(excluded(total - len(header)), suffix=b"UNREAD")
            counts, published = [0], []
            original = os.read

            def read(fd, amount):
                self.assertEqual(amount, 1)
                self.assertLess(counts[0], shadow.MAX_BYTES)
                result = original(fd, amount)
                counts[0] += len(result)
                return result

            with self.subTest(total=total), self.clocks(clock=lambda: 0, cpu_clock=lambda: 0), patch.object(shadow.os, "read", new=read):
                if total <= shadow.MAX_BYTES:
                    self.instance(target).run(approved=True, publish=published.append)
                    self.assertEqual(published[0]["total_journal_bytes"], total)
                else:
                    with self.assertRaisesRegex(shadow.ShadowRejected, "^byte_budget$"):
                        self.instance(target).run(approved=True, publish=published.append)
                    self.assertEqual(published, [])
            self.assertEqual(counts[0], min(total, shadow.MAX_BYTES))

    def test_wall_and_cpu_expiration_before_open_and_before_publication(self):
        _, target, _, _ = self.prepare()
        original = shadow.OneJournalShadow._select
        for clock_key, category in (("clock", "wall_budget"), ("cpu_clock", "cpu_budget")):
            now = [0.0]
            def expire(instance):
                result = original(instance)
                now[0] = 6.0
                return result
            settings = {"clock": lambda: 0, "cpu_clock": lambda: 0, clock_key: lambda: now[0]}
            with self.subTest(clock=clock_key), self.clocks(**settings), patch.object(
                    shadow.OneJournalShadow, "_select", expire), patch.object(shadow.os, "open", side_effect=AssertionError), self.assertRaisesRegex(
                    shadow.ShadowRejected, "^" + category + "$"):
                self.instance(target).run(approved=True, publish=lambda result: self.fail("No result"))
        now = [0.0]
        stable = shadow.OneJournalShadow._stable
        def late(instance, journal, first, fd):
            stable(instance, journal, first, fd)
            if os.lseek(fd, 0, os.SEEK_CUR) > target.byte_offset:
                now[0] = 6.0
        with self.clocks(clock=lambda: now[0], cpu_clock=lambda: 0), patch.object(shadow.OneJournalShadow, "_stable", late), self.assertRaisesRegex(
                shadow.ShadowRejected, "^wall_budget$"):
            self.instance(target).run(approved=True, publish=lambda result: self.fail("No result"))

    def test_prefix_token_work_and_size_limits_remain_fail_closed(self):
        reasoning = json.dumps({"type": "response_item", "payload": {"type": "reasoning", "summary": [0] * 9000}}).encode() + b"\n"
        for prefix_frame in (reasoning, excluded(70000)):
            _, target, _, _ = self.prepare(prefix=lambda header: header + prefix_frame)
            with self.assertRaisesRegex(shadow.ShadowRejected, "^(work_budget|frame_budget)$"):
                self.instance(target).run(approved=True, publish=lambda result: self.fail("No result"))

    def test_path_stat_work_obeys_pass_deadline_before_open(self):
        _, target, _, _ = self.prepare()
        now = [0.0]
        original = shadow.metadata._safe_stat

        def slow(*args, **kwargs):
            result = original(*args, **kwargs)
            now[0] = 6.0
            return result

        with self.clocks(clock=lambda: now[0], cpu_clock=lambda: 0), patch.object(
                shadow.metadata, "_safe_stat", new=slow), patch.object(shadow.os, "open") as opened, self.assertRaisesRegex(
                shadow.ShadowRejected, "^wall_budget$"):
            self.instance(target).run(approved=True, publish=lambda result: self.fail("No result"))
        opened.assert_not_called()

    def test_no_production_import_activation_or_limit_change(self):
        self.assertEqual(ingestion.MAX_LINE, 65536)
        for path in (Path(__file__).resolve().parents[1] / "src").rglob("*.py"):
            self.assertNotIn("codex_structural_shadow", path.read_text(encoding="utf-8-sig"))

    def test_actual_1mib_file_traversal_succeeds_or_reports_explicit_budget_rejection(self):
        _, _, header, _ = self.prepare()
        _, target, _, _ = self.prepare(excluded(shadow.MAX_BYTES - len(header)))
        published, budgets = [], []
        original = shadow._FileBudget.__init__

        def init(budget, *args, **kwargs):
            original(budget, *args, **kwargs)
            budgets.append(budget)

        before = self.state()
        started = time.monotonic()
        with patch.object(shadow._FileBudget, "__init__", init):
            try:
                self.instance(target).run(approved=True, publish=published.append)
                outcome = "complete"
                self.assertEqual(len(published), 1)
            except shadow.ShadowRejected as error:
                self.assertIn(error.category, {"wall_budget", "cpu_budget"})
                outcome = error.category
                self.assertEqual(published, [])
        self.assertLessEqual(budgets[0].bytes_read, shadow.MAX_BYTES)
        self.assertEqual(before, self.state())
        print(f"SYNTHETIC shadow 1MiB: outcome={outcome} bytes={budgets[0].bytes_read} wall_ms={(time.monotonic() - started) * 1000:.2f}")

    def test_cross_thread_file_budget_rejects_before_io(self):
        frame = shadow._Frame(-1)
        calls, errors = [], []
        budget = shadow._FileBudget(frame, self.db.path, lambda: calls.append(True))
        frame.begin(100)

        def run():
            try:
                budget.read(frame, 10)
            except Exception as error:
                errors.append(error)

        with patch.object(shadow.os, "read") as read:
            worker = threading.Thread(target=run)
            worker.start()
            worker.join(2)
            self.assertFalse(worker.is_alive())
            read.assert_not_called()
        self.assertEqual(calls, [])
        self.assertEqual(len(errors), 1)
        self.assertEqual(str(errors[0]), "thread_mismatch")
        self.assertEqual(budget.bytes_read, 0)

    def test_parser_failure_closes_the_only_journal_handle(self):
        _, target, _, _ = self.prepare(b'{"type":"unknown","payload":{}}\n')
        opened = []
        original = os.open

        def open_file(*args, **kwargs):
            fd = original(*args, **kwargs)
            opened.append(fd)
            return fd

        with patch.object(shadow.os, "open", new=open_file), self.assertRaises(shadow.ShadowRejected):
            self.instance(target).run(approved=True, publish=lambda result: self.fail("No result"))
        self.assertEqual(len(opened), 1)
        with self.assertRaises(OSError):
            os.fstat(opened[0])

    def test_unverifiable_or_network_volume_rejects_before_journal_open(self):
        if os.name != "nt":
            self.skipTest("Windows drive classification only")
        _, target, _, _ = self.prepare()
        for kind in (0, 1, 4, 5):
            with self.subTest(drive_type=kind), patch.object(shadow.metadata, "_windows_drive_type", return_value=kind), patch.object(
                    shadow.os, "open") as opened, self.assertRaises(shadow.ShadowRejected):
                self.instance(target).run(approved=True, publish=lambda result: self.fail("No result"))
            opened.assert_not_called()

    def test_initial_identity_and_requested_offset_cannot_be_skipped(self):
        for changed in ("identity", "offset"):
            def prefix(header):
                if changed == "identity":
                    return json.dumps({"type": "session_meta", "payload": {
                        "id": "12345678-1234-4234-8234-123456789abc", "cwd": str(self.repo)}}).encode() + b"\n"
                return header
            _, target, _, _ = self.prepare(prefix=prefix)
            if changed == "offset":
                # Modify only the synthetic stored diagnostic to bind an invalid
                # cursor; the reader must still prove the actual prefix boundary.
                connection = self.db.get_project_codex_connection(self.project["id"])
                summary = connection["ingestion"]["summary"]
                summary["diagnostics"]["entries"][0]["byte_offset"] += 1
                self.db.record_codex_ingestion_status(self.project["id"], connection["source_id"],
                                                     connection["authorization_revision"], summary)
                target = replace(target, byte_offset=target.byte_offset + 1)
            with self.subTest(change=changed), self.assertRaises(shadow.ShadowRejected):
                self.instance(target).run(approved=True, publish=lambda result: self.fail("No result"))
