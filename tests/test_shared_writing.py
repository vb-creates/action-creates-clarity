"""Shared evaluation handoff: synthetic fixtures only; no paid or real-data calls."""
import copy
import hashlib
import http.client
import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from src.db import Database
from src.shared_writing import SharedWritingDatabase, WRITING_TABLES, fingerprint, assert_preserved
from src.writing_conversations import ConversationWritingSources
from src import writing_native as native
from tools.serve_shared_writing import make_handler, verified_evaluation
from tools.shared_writing_runtime import offline_runtime
from test_writing_conversations import seed
from test_native_writing import output
from http.server import ThreadingHTTPServer
from contextlib import closing, contextmanager


@contextmanager
def connection(*args, **kwargs):
    with closing(sqlite3.connect(*args, **kwargs)) as con, con:
        yield con


class SharedWritingTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name) / ("a" * 32)
        self.folder.mkdir()
        self.path = self.folder / "evaluation.sqlite3"
        original = Database(self.path)
        seed(original)
        with original.connect() as con:
            con.execute("CREATE TABLE brain_dump_discoveries(id TEXT PRIMARY KEY,conversation_id TEXT REFERENCES conversation_sessions(id),status TEXT)")
            con.execute("INSERT INTO brain_dump_discoveries VALUES('discovery','saved-brain-dump','tentative')")
            con.execute("CREATE TABLE brain_dump_discovery_reviews(id TEXT PRIMARY KEY,discovery_id TEXT REFERENCES brain_dump_discoveries(id),revision INTEGER)")
            con.execute("INSERT INTO brain_dump_discovery_reviews VALUES('review','discovery',3)")
            con.execute("CREATE TRIGGER source_words_immutable BEFORE UPDATE ON conversation_turns BEGIN SELECT RAISE(ABORT,'immutable source'); END")
        with connection(self.path) as con:
            # Simulate the pre-POSTS V2 application; original tables/records remain.
            con.execute("PRAGMA foreign_keys=OFF")
            for row in con.execute("SELECT name,tbl_name FROM sqlite_master WHERE type='trigger'").fetchall():
                if row[1] in WRITING_TABLES:
                    con.execute('DROP TRIGGER "' + row[0] + '"')
            for name in WRITING_TABLES:
                con.execute("DROP TABLE IF EXISTS " + name)
        (self.folder / "evaluation-session.json").write_text(json.dumps({"session": self.folder.name, "profile": "brain-dump-real-ai", "version": 1}))
        self.before = self.state()
        self.provider = Mock(side_effect=output)

    def state(self):
        with connection(self.path.as_uri() + "?mode=ro", uri=True) as con:
            return fingerprint(con)

    def server(self, db=None):
        db = db or SharedWritingDatabase(self.path)
        host = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(db, provider=self.provider))
        threading.Thread(target=host.serve_forever, daemon=True).start()
        self.addCleanup(host.server_close)
        self.addCleanup(host.shutdown)
        return host

    def request(self, host, path, method="GET", data=None, origin=None, raw=None):
        conn = http.client.HTTPConnection("127.0.0.1", host.server_address[1], timeout=10)
        headers = {"Content-Type": "application/json"}
        if origin is not None:
            headers["Origin"] = origin
        conn.request(method, path, body=raw if raw is not None else json.dumps(data) if data is not None else None, headers=headers)
        response = conn.getresponse()
        result = response.read()
        content_type = response.getheader("Content-Type", "")
        conn.close()
        return response.status, json.loads(result) if "application/json" in content_type else result.decode()

    def allow(self, host):
        status, source = self.request(host, "/api/posts/brain-dumps/saved-brain-dump/permission", "POST", {"revision": 0, "allow_content": True})
        self.assertEqual(status, 200)
        return source

    def payload(self, host, source, identifier="same-request"):
        inputs = {"source": {"type": native.NATIVE_TYPE, "conversation_id": source["id"],
            "authorization_revision": source["permission"]["revision"], "preference_revision": None,
            "selections": [{"turn_id": t["id"], "start": 0, "end": len(t["text"]),
                            "expected_text_sha256": native.text_hash(t["text"])} for t in source["turns"]]},
            "guidance": "Preserve my uncertainty and my words."}
        status, reviewed = self.request(host, "/api/posts/brain-dumps/saved-brain-dump/prepare-writing", "POST", inputs)
        self.assertEqual(status, 200)
        return {**inputs, "request_id": identifier, "allow_external": False, "context_sha256": reviewed["context_sha256"]}

    def test_additive_initialization_preserves_all_source_ledger_and_base_records_and_repeats(self):
        SharedWritingDatabase(self.path)
        after = self.state()
        assert_preserved(self.before, after)
        self.assertEqual(set(after["tables"]) - set(self.before["tables"]), WRITING_TABLES)
        self.assertEqual(after["tables"]["conversation_sessions"]["count"], 1)
        self.assertEqual(after["tables"]["conversation_turns"]["count"], 4)
        self.assertEqual(after["tables"]["daily_sessions"]["count"], 0)
        SharedWritingDatabase(self.path)
        self.assertEqual(self.state(), after)

    def test_failed_addition_rolls_back_all_post_tables_and_source_remains_usable(self):
        def fail(con):
            native.migrate(con)
            raise RuntimeError("Synthetic migration failure")
        with patch("src.shared_writing.migrate", side_effect=fail):
            with self.assertRaisesRegex(RuntimeError, "Synthetic migration failure"):
                SharedWritingDatabase(self.path)
        self.assertEqual(self.state(), self.before)
        SharedWritingDatabase(self.path)
        assert_preserved(self.before, self.state())

    def test_invalid_version_or_busy_source_is_refused_without_recovery_or_schema_changes(self):
        for statement in ("PRAGMA user_version=10", "UPDATE conversation_sessions SET status='thinking'"):
            with self.subTest(statement=statement):
                with connection(self.path) as con:
                    con.execute(statement)
                before = self.state()
                with self.assertRaises(RuntimeError):
                    SharedWritingDatabase(self.path)
                self.assertEqual(self.state(), before)
                with connection(self.path) as con:
                    con.execute("PRAGMA user_version=9")
                    con.execute("UPDATE conversation_sessions SET status='active'")

    def test_runtime_sql_denies_source_build_ledger_attach_and_disabled_foreign_keys(self):
        db = SharedWritingDatabase(self.path)
        for statement in (
            "UPDATE conversation_sessions SET title='lost'",
            "DELETE FROM conversation_turns",
            "DELETE FROM brain_dump_discoveries",
            "UPDATE brain_dump_discovery_reviews SET revision=99",
            "DELETE FROM build_projects",
            "DELETE FROM connected_codex_checkpoints",
            "PRAGMA foreign_keys=OFF",
            "ATTACH DATABASE ':memory:' AS other",
            "DROP TABLE conversation_sessions",
            "CREATE TABLE unexpected(id TEXT)",
        ):
            with self.subTest(statement=statement), self.assertRaises(sqlite3.DatabaseError):
                with db.connect() as con:
                    con.execute(statement)
        assert_preserved(self.before, self.state())

    def test_http_catalog_is_genuine_metadata_and_permissions_are_separate_from_memory_and_generation(self):
        host = self.server()
        status, catalog = self.request(host, "/api/posts/brain-dumps")
        self.assertEqual(status, 200)
        self.assertEqual([item["id"] for item in catalog], ["saved-brain-dump"])
        status, source = self.request(host, "/api/posts/brain-dumps/saved-brain-dump")
        self.assertEqual(source["turns"], [])
        self.assertFalse(source["permission"]["content_allowed"])
        self.provider.assert_not_called()
        source = self.allow(host)
        self.assertEqual([t["sequence"] for t in source["turns"]], [1, 3, 4])
        self.assertNotIn("ten million", json.dumps(source))
        data = self.payload(host, source)
        bad = {**data, "allow_external": True}
        self.assertEqual(self.request(host, "/api/writing-generation", "POST", bad)[0], 400)
        self.provider.assert_not_called()
        self.assertEqual(self.state()["tables"]["conversation_writing_batches"]["count"], 0)
        assert_preserved(self.before, self.state())

    def test_actual_http_generation_edit_revision_duplicate_export_and_restart_persist_without_source_copies(self):
        host = self.server()
        source = self.allow(host)
        data = self.payload(host, source)
        status, batch = self.request(host, "/api/writing-generation", "POST", data)
        self.assertEqual(status, 200)
        self.assertEqual(batch["status"], "complete")
        self.assertEqual(len(batch["items"]), 3)
        self.assertEqual(batch["provider"], "mock")
        self.assertFalse(batch["authorized_external"])
        self.assertEqual(self.request(host, "/api/writing-generation", "POST", data)[1], batch)
        self.assertEqual(self.provider.call_count, 1)
        supplied, guidance = self.provider.call_args.args
        self.assertEqual(supplied["conversation_id"], "saved-brain-dump")
        self.assertNotIn("ten million", json.dumps(supplied) + guidance)
        identifier = batch["items"][0]["draft_id"]
        path = "/api/writing/" + identifier
        original = self.request(host, path)[1]
        exact = "  Edited locally.\r\nStill a question? 😀\n"
        status, saved = self.request(host, path, "PATCH", {"text": exact, "revision": 1})
        self.assertEqual((status, saved["text"], saved["revision"]), (200, exact, 2))
        self.assertEqual(self.request(host, path, "PATCH", {"text": "stale", "revision": 1})[0], 409)
        status, duplicate = self.request(host, path + "/duplicate", "POST", {"revision": 2})
        self.assertEqual(status, 201)
        self.assertEqual(duplicate["text"], exact)
        self.assertEqual(duplicate["source_snapshot"], original["source_snapshot"])
        self.assertEqual(duplicate["duplicated_from"], identifier)
        status, exported = self.request(host, "/api/export")
        self.assertEqual(status, 200)
        self.assertEqual(exported["scope"], "posts-writing-only")
        self.assertEqual(len(exported["writing_drafts"]), 4)
        restart = self.server(SharedWritingDatabase(self.path))
        self.assertEqual(self.request(restart, path)[1], saved)
        self.assertEqual(self.request(restart, "/api/writing/" + duplicate["id"])[1], duplicate)
        self.assertEqual(self.provider.call_count, 1)
        assert_preserved(self.before, self.state())
        self.assertEqual(self.state()["tables"]["daily_sessions"]["count"], 0)

    def test_revocation_during_delayed_generation_saves_no_drafts(self):
        entered, release = threading.Event(), threading.Event()
        def delayed(source, guidance):
            entered.set()
            if not release.wait(5):
                raise AssertionError("Delayed test timed out")
            return output(source, guidance)
        self.provider.side_effect = delayed
        host = self.server()
        source = self.allow(host)
        data = self.payload(host, source)
        results = []
        task = threading.Thread(target=lambda: results.append(self.request(host, "/api/writing-generation", "POST", data)))
        task.start()
        try:
            self.assertTrue(entered.wait(5))
            self.assertEqual(self.request(host, "/api/posts/brain-dumps/saved-brain-dump/permission", "POST",
                {"revision": source["permission"]["revision"], "allow_content": False})[0], 200)
        finally:
            release.set()
            task.join(10)
        self.assertFalse(task.is_alive())
        self.assertEqual(results[0][1]["status"], "failed")
        self.assertEqual(self.state()["tables"]["conversation_writing_drafts"]["count"], 0)
        self.assertEqual(self.request(host, "/api/posts/brain-dumps/saved-brain-dump")[1]["turns"], [])
        assert_preserved(self.before, self.state())

    def test_host_blocks_conversation_build_and_unauthorized_origin_with_no_hidden_bootstrap_reads(self):
        host = self.server()
        for path in ("/api/conversations/saved-brain-dump/turns", "/api/brain-dump/threads/saved-brain-dump/turns",
                     "/api/build/projects", "/api/sessions"):
            self.assertEqual(self.request(host, path, "POST", {"text": "not authorized"})[0], 403)
        for path in ("/api/sample", "/api/build/projects/private", "/api/conversations/saved-brain-dump"):
            self.assertEqual(self.request(host, path)[0], 403)
        self.assertEqual(self.request(host, "/api/memory")[1], {"person": [], "business": []})
        self.assertEqual(self.request(host, "/api/writing-generation", "POST", {"source": {"type": "daily_session"}})[0], 400)
        self.assertEqual(self.request(host, "/api/posts/brain-dumps", origin="https://example.invalid")[0], 403)
        self.assertIn("Offline only", self.request(host, "/")[1])
        self.provider.assert_not_called()
        assert_preserved(self.before, self.state())

    def test_loaded_reading_script_is_served_without_enabling_shared_reading_storage(self):
        import re

        host = self.server()
        before = self.state()
        status, page = self.request(host, "/")
        self.assertEqual(status, 200)
        scripts = re.findall(r'<script[^>]+src="([^"]+)"', page)
        self.assertIn("/learn-reading.js", scripts)
        for script in scripts:
            with self.subTest(script=script):
                self.assertEqual(self.request(host, script)[0], 200)
        self.assertIn("ACCReading", self.request(host, "/learn-reading.js")[1])
        for path in ("/api/learn/reading", "/api/learn/reading/sources"):
            with self.subTest(path=path):
                self.assertEqual(self.request(host, path)[0], 403)
                self.assertEqual(self.request(host, path, "POST", {})[0], 403)
        self.provider.assert_not_called()
        self.assertEqual(self.state(), before)

    def test_verified_backup_identity_is_required_and_restart_preserves_new_writing_tables(self):
        backup = self.folder / "backup.sqlite3"
        with connection(self.path.as_uri() + "?mode=ro", uri=True) as src, connection(backup) as dest:
            src.backup(dest)
        stat = self.path.stat()
        manifest = {"source": str(self.path), "source_identity": [str(stat.st_dev), str(stat.st_ino)],
                    "backup": str(backup), "backup_file_sha256": hashlib.sha256(backup.read_bytes()).hexdigest()}
        path = self.folder / "manifest.json"
        path.write_text(json.dumps(manifest))
        self.assertEqual(verified_evaluation(path), self.path)
        SharedWritingDatabase(self.path)
        self.assertEqual(verified_evaluation(path), self.path)
        manifest["source_identity"][1] = "replaced"
        path.write_text(json.dumps(manifest))
        with self.assertRaisesRegex(RuntimeError, "replaced"):
            verified_evaluation(path)

    def test_offline_runtime_denies_all_other_databases_journals_credentials_network_and_provider_calls(self):
        import socket
        from src import processing, writing_generation
        with offline_runtime(self.path):
            for operation in (
                lambda: sqlite3.connect(self.folder / "not-approved.sqlite3"),
                lambda: (self.folder / ".env").read_text(),
                lambda: (self.folder / "rollout.jsonl").read_text(),
                lambda: socket.getaddrinfo("example.invalid", 443),
                lambda: processing.call_openai({}),
                lambda: writing_generation.call_writing_provider({}, ""),
            ):
                with self.assertRaises(RuntimeError):
                    operation()
            with connection(self.path.as_uri() + "?mode=ro", uri=True) as con:
                self.assertEqual(con.execute("SELECT COUNT(*) FROM conversation_turns").fetchone()[0], 4)
        self.assertFalse((self.folder / "not-approved.sqlite3").exists())

    def test_reviewed_preferences_can_be_corrected_reset_and_reopened_without_implicit_content_permission(self):
        host = self.server()
        initial = self.request(host, "/api/posts/voice-preferences")[1]
        self.assertFalse(initial["enabled"])
        source = self.allow(host)
        preference = {"revision": initial["revision"], "enabled": True, "text": "Keep my uncertainty; avoid slogans.",
            "conversation_id": source["id"], "authorization_revision": source["permission"]["revision"]}
        status, saved = self.request(host, "/api/posts/voice-preferences", "POST", preference)
        self.assertEqual(status, 200)
        self.assertTrue(saved["enabled"])
        preference.update(revision=saved["revision"], text="Short sentences, without inventing certainty.")
        status, corrected = self.request(host, "/api/posts/voice-preferences", "POST", preference)
        self.assertEqual((status, corrected["text"]), (200, preference["text"]))
        restart = self.server(SharedWritingDatabase(self.path))
        self.assertEqual(self.request(restart, "/api/posts/voice-preferences")[1], corrected)
        reset = {"revision": corrected["revision"], "enabled": False, "text": "", "conversation_id": None, "authorization_revision": None}
        status, cleared = self.request(restart, "/api/posts/voice-preferences", "POST", reset)
        self.assertEqual(status, 200)
        self.assertFalse(cleared["enabled"])
        self.assertEqual(self.state()["tables"]["conversation_writing_batches"]["count"], 0)
        self.provider.assert_not_called()
        assert_preserved(self.before, self.state())

    def test_insufficient_material_is_honest_and_invalid_sources_never_reach_the_provider(self):
        host = self.server()
        source = self.allow(host)
        source["turns"] = source["turns"][:1]
        data = self.payload(host, source)
        status, batch = self.request(host, "/api/writing-generation", "POST", data)
        self.assertEqual((status, batch["status"], batch["items"]), (200, "insufficient", []))
        self.assertEqual(self.provider.call_count, 1)
        changed = copy.deepcopy(data)
        changed["request_id"] = "bad-source"
        changed["source"]["selections"][0]["turn_id"] = "saved-brain-dump-turn-2"
        self.assertEqual(self.request(host, "/api/writing-generation", "POST", changed)[0], 400)
        self.assertEqual(self.provider.call_count, 1)
        assert_preserved(self.before, self.state())

    def test_offline_launcher_actual_process_restart_preserves_saved_draft_and_verified_original_records(self):
        import subprocess
        import sys
        import time
        import socket
        from types import SimpleNamespace
        backup = self.folder / "backup.sqlite3"
        with connection(self.path.as_uri() + "?mode=ro", uri=True) as src, connection(backup) as dest:
            src.backup(dest)
        stat = self.path.stat()
        manifest = {"source": str(self.path), "source_identity": [str(stat.st_dev), str(stat.st_ino)],
                    "backup": str(backup), "backup_file_sha256": hashlib.sha256(backup.read_bytes()).hexdigest()}
        path = self.folder / "manifest.json"
        path.write_text(json.dumps(manifest))
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            port = reservation.getsockname()[1]
        host = SimpleNamespace(server_address=("127.0.0.1", port))
        command = [sys.executable, "-B", "tools/serve_shared_writing.py", "--backup-manifest", str(path), "--port", str(port)]
        def start():
            child = subprocess.Popen(command, cwd=Path(__file__).resolve().parent.parent,
                                     stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
            for _ in range(100):
                if child.poll() is not None:
                    self.fail("Offline launcher failed: " + child.communicate()[1])
                try:
                    if self.request(host, "/api/config")[0] == 200:
                        return child
                except OSError:
                    pass
                time.sleep(.05)
            child.terminate()
            child.communicate(timeout=10)
            self.fail("Offline launcher startup timed out")
        def stop(child):
            if child.poll() is None:
                child.terminate()
            child.communicate(timeout=10)
        child = start()
        try:
            self.assertEqual(self.request(host, "/api/config")[1]["mode"], "offline")
            source = self.allow(host)
            payload = self.payload(host, source, "process-restart-request")
            status, batch = self.request(host, "/api/writing-generation", "POST", payload)
            self.assertEqual((status, batch["status"]), (200, "complete"))
            identifier = batch["items"][0]["draft_id"]
            exact = "  Saved before application restart.\nStill my words. 😀"
            status, saved = self.request(host, "/api/writing/" + identifier, "PATCH", {"text": exact, "revision": 1})
            self.assertEqual(status, 200)
            batch = self.request(host, "/api/writing-generation/process-restart-request")[1]
        finally:
            stop(child)
        child = start()
        try:
            self.assertEqual(self.request(host, "/api/writing/" + identifier)[1], saved)
            self.assertEqual(self.request(host, "/api/writing-generation/process-restart-request")[1], batch)
            self.assertEqual(len(self.request(host, "/api/posts/brain-dumps/saved-brain-dump/writing-generations")[1]["batches"]), 1)
            self.assertEqual(self.request(host, "/api/brain-dump/threads/saved-brain-dump/turns", "POST", {})[0], 403)
        finally:
            stop(child)
        assert_preserved(self.before, self.state())
