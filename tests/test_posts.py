"""Synthetic durable-writing acceptance and input-boundary regressions."""

import copy
import http.client
import io
import json
import queue
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from src.db import Database
from src.posts import WritingStore
from src.processing import offline_result, process_session, x_length
from src.server import make_handler

SOURCE = "I shipped a tiny prototype today.\nOne tester found the save button confusing."
ANSWER = "Tomorrow I will simplify the editor."


class WritingTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db = Database(Path(self.tmp.name) / "synthetic.sqlite3")
        self.store = WritingStore(self.db)
        for session_id in ("session-one", "session-two"):
            self.db.create_session({"id": session_id, "date": "2026-10-20", "title": "Synthetic writing session", "raw_brain_dump": SOURCE, "networking_input": ""})
        with self.db.connect() as con:
            con.execute("UPDATE daily_sessions SET mode='offline' WHERE id='session-one'")
            con.execute("INSERT INTO session_clarifications(session_id,status,answer,requested_at) VALUES(?,?,?,?)", ("session-one", "answered", ANSWER, "synthetic"))
            con.execute("INSERT INTO content_candidates(id,session_id,text,rationale,source_quote,source_kind) VALUES(?,?,?,?,?,?)", ("candidate-one", "session-one", "A tester found my save button confusing. Next: simplify.", "Synthetic candidate", SOURCE.split("\n")[1], "raw_session"))

    def create(self, **fields):
        return self.store.create("session-one", {"format": "x", "source_kind": "raw_session", "source_quote": SOURCE, **fields})

    def start_server(self, db=None):
        server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(db or self.db))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()

        def stop():
            server.shutdown()
            server.server_close()
            thread.join(timeout=5)
        self.addCleanup(stop)
        return server

    def request(self, server, path, data=None, method=None, raw=None, headers=None):
        connection = http.client.HTTPConnection("127.0.0.1", server.server_address[1], timeout=5)
        body = raw if raw is not None else json.dumps(data) if data is not None else None
        try:
            connection.request(method or ("POST" if data is not None else "GET"), path, body=body, headers={"Content-Type": "application/json", **(headers or {})})
            response = connection.getresponse()
            result = response.read()
            return response.status, json.loads(result) if response.getheader("Content-Type", "").startswith("application/json") else result
        finally:
            connection.close()

    def test_http_workflow_exact_save_restart_duplicate_and_export(self):
        server = self.start_server()
        before = copy.deepcopy(self.db.get_session("session-one"))
        # Writing must not invoke full processing, external generation, or connected-context retrieval.
        with patch("src.server.process_session", side_effect=AssertionError("No generation")), patch("src.processing.call_openai", side_effect=AssertionError("No provider")), patch.object(self.db, "connected_context_for_project", side_effect=AssertionError("No connected evidence")):
            status, draft = self.request(server, "/api/sessions/session-one/writing", {"format": "x", "candidate_id": "candidate-one"})
            self.assertEqual(status, 201)
            original_draft = copy.deepcopy(draft)
            exact = "  Tiny prototype, real feedback.\r\nNext: fix save. 😀\n"
            status, saved = self.request(server, f"/api/writing/{draft['id']}", {"text": exact, "revision": 1}, "PATCH")
            self.assertEqual(status, 200)
            self.assertEqual((saved["text"], saved["revision"]), (exact, 2))
            restarted = Database(self.db.path)
            restarted_server = self.start_server(restarted)
            status, reopened = self.request(restarted_server, f"/api/writing/{draft['id']}")
            self.assertEqual(status, 200)
            self.assertEqual(reopened, saved)
            status, duplicate = self.request(restarted_server, f"/api/writing/{draft['id']}/duplicate", {"revision": 2})
            self.assertEqual(status, 201)
            self.assertNotEqual(duplicate["id"], saved["id"])
            self.assertEqual((duplicate["text"], duplicate["revision"], duplicate["duplicated_from"], duplicate["duplicated_revision"]), (exact, 1, saved["id"], 2))
            for key in ("session_id", "format", "source_kind", "source_quote", "candidate_id", "candidate_text", "candidate_mode", "candidate_rationale", "origin"):
                self.assertEqual(duplicate[key], original_draft[key])
            self.request(restarted_server, f"/api/writing/{duplicate['id']}", {"text": "Independent reuse", "revision": 1}, "PATCH")
            self.assertEqual(self.store.get(saved["id"])["text"], exact)
            status, listing = self.request(restarted_server, "/api/sessions/session-one/writing")
            self.assertEqual((status, len(listing)), (200, 2))
            exported = restarted.export()
            written = next(s for s in exported["sessions"] if s["id"] == "session-one")["writing_drafts"]
            self.assertEqual(next(d for d in written if d["id"] == saved["id"])["text"], exact)
        after = self.db.get_session("session-one")
        for key in ("raw_brain_dump", "clarification", "posts", "ai_response", "memory_updates", "build_action"):
            self.assertEqual(after[key], before[key])

    def test_sources_and_formats_work_before_daily_processing(self):
        raw = self.create()
        journal = self.create(format="builder_journal")
        answer = self.create(source_kind="clarification", source_quote=ANSWER)
        self.assertEqual(raw["text"], SOURCE)
        self.assertEqual(journal["text"], SOURCE)
        self.assertEqual(answer["source_quote"], ANSWER)
        self.assertEqual(answer["origin"], "source_excerpt")
        self.assertIsNone(answer["candidate_id"])
        self.assertEqual(self.db.get_session("session-one")["status"], "saved")

    def test_seed_truncation_is_format_specific_and_keeps_full_source(self):
        long = "I learned something. " * 1000
        self.db.create_session({"id": "long", "date": "2026-10-20", "title": "Long synthetic", "raw_brain_dump": long, "networking_input": ""})
        for writing_format, limit in (("x", 280), ("builder_journal", 10000)):
            draft = self.store.create("long", {"format": writing_format, "source_kind": "raw_session", "source_quote": long})
            self.assertEqual(draft["source_quote"], long)
            self.assertLessEqual(x_length(draft["text"]) if writing_format == "x" else len(draft["text"]), limit)
            self.assertLess(len(draft["text"]), len(long))

    def test_strict_create_boundaries_and_session_scope(self):
        valid = {"format": "x", "source_kind": "raw_session", "source_quote": SOURCE}
        invalid = [
            {}, {**valid, "text": "override"}, {**valid, "candidate_id": "candidate-one"},
            {**valid, "source_kind": "git"}, {**valid, "source_kind": []},
            {**valid, "source_quote": "Assistant invented claim"}, {**valid, "source_quote": 4},
            {**valid, "source_quote": " "}, {**valid, "format": "thread"}, {**valid, "format": []},
            {"format": "x", "candidate_id": False}, {**valid, "source_quote": "\ud800"},
        ]
        for data in invalid:
            with self.subTest(data=repr(data)), self.assertRaises(ValueError):
                self.store.create("session-one", data)
        with self.assertRaises(KeyError):
            self.store.create("session-two", {"format": "x", "candidate_id": "candidate-one"})
        with self.assertRaises(ValueError):
            self.store.create("session-two", {**valid, "source_kind": "clarification", "source_quote": ANSWER})
        with self.db.connect() as con:
            con.execute("UPDATE content_candidates SET source_quote='not in the source' WHERE id='candidate-one'")
        with self.assertRaises(ValueError):
            self.store.create("session-one", {"format": "x", "candidate_id": "candidate-one"})
        self.assertEqual(self.store.list("session-one"), [])

    def test_edit_limits_exact_text_and_unknown_fields(self):
        draft = self.create()
        for text in ("a" * 281, "😀" * 141, "界" * 141, "", " \n ", None, 42, [], "a\0b", "\ud800"):
            with self.subTest(text=repr(text)), self.assertRaises(ValueError):
                self.store.save(draft["id"], {"text": text, "revision": 1})
        for revision in (0, -1, True, 1.0, "1", None, [], 2**63):
            with self.subTest(revision=revision), self.assertRaises(ValueError):
                self.store.save(draft["id"], {"text": "valid", "revision": revision})
        for data in ({"text": "valid"}, {"text": "valid", "revision": 1, "format": "builder_journal"}, {"text": "valid", "revision": 1, "source_quote": "changed"}):
            with self.assertRaises(ValueError):
                self.store.save(draft["id"], data)
        self.assertEqual(self.store.get(draft["id"]), draft)
        for text in ("a" * 280, "😀" * 140, "界" * 140, "a" * 256 + " https://example.test/" + "a" * 1000):
            saved = self.store.save(draft["id"], {"text": text, "revision": draft["revision"]})
            self.assertEqual(saved["text"], text)
            draft = saved
        journal = self.create(format="builder_journal")
        saved = self.store.save(journal["id"], {"text": "😀" * 10000, "revision": 1})
        self.assertEqual(len(saved["text"]), 10000)
        with self.assertRaises(ValueError):
            self.store.save(journal["id"], {"text": "a" * 10001, "revision": 2})

    def test_stale_save_and_duplicate_cannot_overwrite_or_fork_old_revision(self):
        draft = self.create()
        current = self.store.save(draft["id"], {"text": "First saved edit", "revision": 1})
        for action, data in ((self.store.save, {"text": "stale", "revision": 1}), (self.store.duplicate, {"revision": 1})):
            with self.assertRaises(BlockingIOError):
                action(draft["id"], data)
        self.assertEqual(self.store.list("session-one"), [current])

    def test_concurrent_connections_only_one_save_wins(self):
        draft = self.create()
        stores = [WritingStore(Database(self.db.path)), WritingStore(Database(self.db.path))]
        barrier = threading.Barrier(2)

        def save(index):
            barrier.wait(timeout=5)
            try:
                return stores[index].save(draft["id"], {"text": f"Writer {index}", "revision": 1})
            except BlockingIOError:
                return None
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(save, range(2)))
        winner = next(r for r in results if r)
        self.assertEqual(sum(r is not None for r in results), 1)
        self.assertEqual(self.store.get(draft["id"]), winner)

    def test_additive_schema_and_provenance_survive_reinitialization(self):
        draft = self.create()
        with self.db.connect() as con:
            version = con.execute("PRAGMA user_version").fetchone()[0]
        reopened = Database(self.db.path)
        self.assertEqual(WritingStore(reopened).get(draft["id"]), draft)
        with reopened.connect() as con:
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], version)
            self.assertEqual(con.execute("PRAGMA foreign_key_check").fetchall(), [])
            with self.assertRaises(sqlite3.IntegrityError):
                con.execute("UPDATE writing_drafts SET source_quote='changed' WHERE id=?", (draft["id"],))

    def test_http_validation_conflicts_and_legacy_patch_no_longer_ignores_text(self):
        server = self.start_server()
        candidate_before = self.db.get_session("session-one")["posts"][0]
        for data in ({"status": "selected", "text": "must not be ignored"}, {"text": "changed"}, {"status": []}, {"status": None}, {"status": "unknown"}, {}):
            status, _ = self.request(server, "/api/posts/candidate-one", data, "PATCH")
            self.assertEqual(status, 400)
        self.assertEqual(self.db.get_session("session-one")["posts"][0], candidate_before)
        self.assertEqual(self.request(server, "/api/posts/candidate-one", {"status": "selected"}, "PATCH")[0], 200)
        draft = self.create()
        draft_path = f"/api/writing/{draft['id']}"
        self.assertEqual(self.request(server, draft_path, {"text": "new", "revision": 1}, "PATCH")[0], 200)
        self.assertEqual(self.request(server, draft_path, {"text": "stale", "revision": 1}, "PATCH")[0], 409)
        self.assertEqual(self.request(server, draft_path + "/duplicate", {"revision": 1})[0], 409)
        for raw in ("[]", "null", "{invalid", '"text"', '{"text":"one","text":"two","revision":2}', '{"text":"one","revision":NaN}'):
            self.assertEqual(self.request(server, draft_path, method="PATCH", raw=raw)[0], 400)
        self.assertEqual(self.request(server, draft_path, {"text": "other origin", "revision": 2}, "PATCH", headers={"Origin": "https://unrelated.test"})[0], 403)
        self.assertEqual(self.request(server, "/api/writing/missing")[0], 404)
        self.assertEqual(self.request(server, "/api/sessions/missing/writing")[0], 404)
        self.assertEqual(self.request(server, draft_path, {}, "POST")[0], 404)
        self.assertEqual(self.request(server, draft_path + "/duplicate", {}, "PATCH")[0], 404)
        self.assertEqual(self.request(server, "/posts.js")[0], 200)
        self.assertEqual(self.store.get(draft["id"])["text"], "new")

    def test_duplicate_validation_and_atomic_insert_failure(self):
        draft = self.create()
        for data in ({}, {"revision": True}, {"revision": 1.0}, {"revision": 1, "text": "override"}):
            with self.assertRaises(ValueError):
                self.store.duplicate(draft["id"], data)
        with self.db.connect() as con:
            con.execute("CREATE TRIGGER reject_test_insert BEFORE INSERT ON writing_drafts BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END")
        with self.assertRaises(sqlite3.IntegrityError):
            self.store.duplicate(draft["id"], {"revision": 1})
        self.assertEqual(self.store.list("session-one"), [draft])

    def test_real_server_process_restart_reopens_exact_saved_text(self):
        code = """
import sys
from tools.rehearsal_runtime import offline_runtime
rehearsal_runtime = offline_runtime()
rehearsal_runtime.__enter__()
from http.server import ThreadingHTTPServer
from src.db import Database
from src.server import make_handler
server = ThreadingHTTPServer(('127.0.0.1', 0), make_handler(Database(sys.argv[1])))
print(server.server_address[1], flush=True)
server.serve_forever()
"""

        def launch():
            process = subprocess.Popen([sys.executable, "-B", "-c", code, str(self.db.path)], cwd=Path(__file__).resolve().parent.parent, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

            def stop():
                if process.poll() is None:
                    process.terminate()
                process.communicate(timeout=10)
            self.addCleanup(stop)
            ready = queue.Queue()
            threading.Thread(target=lambda: ready.put(process.stdout.readline()), daemon=True).start()
            port = ready.get(timeout=10).strip()
            self.assertTrue(port.isdigit(), "Synthetic subprocess did not announce its loopback port")
            return process, int(port)

        def request(port, path, data=None, method=None):
            connection = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            try:
                connection.request(method or ("POST" if data is not None else "GET"), path, body=json.dumps(data) if data is not None else None, headers={"Content-Type": "application/json"})
                response = connection.getresponse()
                result = json.loads(response.read())
                self.assertLess(response.status, 300, result)
                return result
            finally:
                connection.close()

        process, port = launch()
        draft = request(port, "/api/sessions/session-one/writing", {"format": "builder_journal", "source_kind": "raw_session", "source_quote": SOURCE})
        exact = "\n  Exact saved journal.\r\nUnicode: 😀 नमस्ते\n"
        saved = request(port, f"/api/writing/{draft['id']}", {"text": exact, "revision": 1}, "PATCH")
        process.terminate()
        process.communicate(timeout=10)
        _, restarted_port = launch()
        self.assertEqual(request(restarted_port, f"/api/writing/{draft['id']}"), saved)
        self.assertEqual(saved["text"], exact)

    def test_mixed_ai_and_local_recovery_keep_per_candidate_modes_and_rationale(self):
        session = self.db.get_session("session-one")
        generated = offline_result(session, [], self.db.context(session))
        generated["posts"][1]["text"] = "a" * 281
        body = {"status": "completed", "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(generated)}]}]}
        with patch("src.processing.ai_enabled", return_value=True), patch.dict("os.environ", {"OPENAI_API_KEY": "synthetic-not-a-key"}), patch("urllib.request.urlopen", return_value=io.BytesIO(json.dumps(body).encode())) as provider:
            processed = process_session(self.db, session["id"], skip_understanding_gate=True)
        provider.assert_called_once()
        # setUp also supplied a legacy candidate; the three new candidates are last.
        posts = processed["posts"][-3:]
        self.assertEqual(processed["mode"], "ai")
        self.assertEqual([p["generation_mode"] for p in posts], ["ai", "local_recovery", "ai"])
        recovery = self.store.create(session["id"], {"format": "x", "candidate_id": posts[1]["id"]})
        genuine_ai = self.store.create(session["id"], {"format": "builder_journal", "candidate_id": posts[0]["id"]})
        self.assertEqual(recovery["candidate_mode"], "local_recovery")
        self.assertEqual(recovery["candidate_rationale"], posts[1]["rationale"])
        self.assertIn("Local length-safe fallback", recovery["candidate_rationale"])
        self.assertEqual(genuine_ai["candidate_mode"], "ai")
        self.assertEqual(genuine_ai["candidate_rationale"], posts[0]["rationale"])
        saved = self.store.save(recovery["id"], {"revision": 1, "text": "My edited recovery"})
        duplicate = self.store.duplicate(saved["id"], {"revision": 2})
        reopened = WritingStore(Database(self.db.path)).get(duplicate["id"])
        for key in ("candidate_mode", "candidate_rationale", "candidate_text", "source_quote", "source_kind"):
            self.assertEqual(reopened[key], recovery[key])
        exported = next(s for s in self.db.export()["sessions"] if s["id"] == session["id"])["writing_drafts"]
        self.assertEqual(next(d for d in exported if d["id"] == duplicate["id"])["candidate_rationale"], recovery["candidate_rationale"])

    def test_offline_candidates_record_local_mode_and_legacy_modes_stay_unknown(self):
        with patch("src.processing.ai_enabled", return_value=False):
            processed = process_session(self.db, "session-two")
        self.assertEqual([p["generation_mode"] for p in processed["posts"]], ["offline"] * 3)
        local = self.store.create("session-two", {"format": "x", "candidate_id": processed["posts"][0]["id"]})
        self.assertEqual(local["candidate_mode"], "offline")
        with self.db.connect() as con:
            con.execute("UPDATE daily_sessions SET mode='ai' WHERE id='session-one'")
        legacy = self.store.create("session-one", {"format": "x", "candidate_id": "candidate-one"})
        self.assertEqual(legacy["candidate_mode"], "unknown")
        self.assertEqual(legacy["candidate_rationale"], "Synthetic candidate")
        with self.db.connect() as con:
            con.execute("UPDATE content_candidates SET rationale='Local length-safe fallback: synthetic recovery' WHERE id='candidate-one'")
        recovery = self.store.create("session-one", {"format": "x", "candidate_id": "candidate-one"})
        self.assertEqual(recovery["candidate_mode"], "local_recovery")
        self.assertEqual(legacy["candidate_mode"], "unknown")

    def _legacy_writing_database(self):
        with self.db.connect() as con:
            con.execute("UPDATE content_candidates SET rationale='Local length-safe fallback: synthetic recovery' WHERE id='candidate-one'")
        draft = self.store.create("session-one", {"format": "x", "candidate_id": "candidate-one"})
        copy_draft = self.store.duplicate(draft["id"], {"revision": 1})
        # Reconstruct the first POSTS schema and its unsupported inherited-mode labels.
        with self.db.connect() as con:
            con.execute("DROP TRIGGER preserve_writing_provenance")
            con.execute("ALTER TABLE writing_drafts DROP COLUMN candidate_rationale")
            con.execute("ALTER TABLE content_candidates DROP COLUMN generation_mode")
            con.execute("UPDATE writing_drafts SET candidate_mode='ai'")
            con.execute("CREATE TRIGGER preserve_writing_provenance BEFORE UPDATE OF candidate_mode,source_quote ON writing_drafts BEGIN SELECT RAISE(ABORT, 'legacy provenance guard'); END")
            con.execute("PRAGMA user_version=8")
            con.execute("INSERT INTO build_projects(id,name,created_at,updated_at,git_authorization_revision,codex_authorization_revision) VALUES('synthetic-project','Synthetic','synthetic','synthetic',3,4)")
        return draft, copy_draft

    def test_legacy_writing_migration_repairs_labels_without_changing_writing_or_build(self):
        original, duplicate = self._legacy_writing_database()
        with self.db.connect() as con:
            # Insufficient candidate evidence must stay unknown, not inherit an AI label.
            con.execute("UPDATE content_candidates SET rationale='Original rationale without generation evidence' WHERE id='candidate-one'")
        migrated = WritingStore(Database(self.db.path))
        for before in (original, duplicate):
            after = migrated.get(before["id"])
            self.assertEqual(after["candidate_mode"], "unknown")
            self.assertEqual(after["candidate_rationale"], "Original rationale without generation evidence")
            for key in ("id", "text", "revision", "source_quote", "source_kind", "candidate_text", "created_at", "updated_at", "duplicated_from", "duplicated_revision"):
                self.assertEqual(after[key], before[key])
        self.assertEqual(WritingStore(Database(self.db.path)).get(original["id"]), migrated.get(original["id"]))
        with self.db.connect() as con:
            # Phase 4B legitimately upgrades the seeded v8 fixture to v9.
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)
            self.assertEqual(tuple(con.execute("SELECT git_authorization_revision,codex_authorization_revision FROM build_projects").fetchone()), (3, 4))
            self.assertEqual(con.execute("PRAGMA foreign_key_check").fetchall(), [])
            with self.assertRaises(sqlite3.IntegrityError):
                con.execute("UPDATE writing_drafts SET candidate_rationale='overwrite' WHERE id=?", (original["id"],))

    def test_legacy_migration_rollback_restores_metadata_and_provenance_guard(self):
        original, _ = self._legacy_writing_database()
        with patch("src.posts.candidate_generation_mode", side_effect=RuntimeError("synthetic migration failure")), self.assertRaises(RuntimeError):
            Database(self.db.path)
        with self.db.connect() as con:
            self.assertNotIn("candidate_rationale", {r["name"] for r in con.execute("PRAGMA table_info(writing_drafts)")})
            self.assertNotIn("generation_mode", {r["name"] for r in con.execute("PRAGMA table_info(content_candidates)")})
            self.assertEqual(con.execute("SELECT candidate_mode FROM writing_drafts WHERE id=?", (original["id"],)).fetchone()[0], "ai")
            with self.assertRaises(sqlite3.IntegrityError):
                con.execute("UPDATE writing_drafts SET source_quote='overwrite' WHERE id=?", (original["id"],))
        repaired = WritingStore(Database(self.db.path)).get(original["id"])
        self.assertEqual(repaired["candidate_mode"], "local_recovery")
        self.assertEqual(repaired["candidate_rationale"], "Local length-safe fallback: synthetic recovery")
        self.assertEqual(repaired["text"], original["text"])


if __name__ == "__main__":
    unittest.main()
