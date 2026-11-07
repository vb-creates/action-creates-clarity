"""Private startup handoff: existing synthetic facilities, no genuine databases."""
import copy
import json
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from http.server import ThreadingHTTPServer
from src.db import Database
from src.posts import WritingStore
from src.reading import ReadingStore
from src.shared_writing import SharedWritingDatabase, fingerprint
from src import private_storage as storage
from tools.private_acc_host import make_handler
from tools.shared_writing_runtime import offline_runtime
from test_writing_conversations import seed
from test_reading import source_request, seed_recommendation, request

ROOT = Path(__file__).resolve().parent.parent


class PrivateHandoffTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name)
        self.path = self.folder / "authoritative-fixture.sqlite3"
        self.backup = self.folder / "verified-backup.sqlite3"
        self.manifest = self.folder / "plan.json"
        self.receipt = self.folder / "activation.json"
        original = Database(self.path)
        seed(original)
        seed_recommendation(original)
        original.create_session({"id": "saved-daily", "date": "2026-10-20", "title": "Synthetic preserved daily",
                                 "raw_brain_dump": "I tested one small change.", "networking_input": ""})
        draft = WritingStore(original).create("saved-daily", {"format": "x", "source_kind": "raw_session",
                                                            "source_quote": "I tested one small change."})
        self.draft_id = draft["id"]
        self.draft = WritingStore(original).save(self.draft_id, {"revision": 1, "text": "Exact saved synthetic draft."})
        from src import writing_generation, writing_native
        from src.writing_conversations import ConversationWritingSources
        from test_native_writing import output
        sources = ConversationWritingSources(original)
        source = sources.authorize("saved-brain-dump", {"revision": 0, "allow_content": True})
        inputs = {"source": {"type": writing_native.NATIVE_TYPE, "conversation_id": source["id"],
                  "authorization_revision": 1, "preference_revision": None,
                  "selections": [{"turn_id": t["id"], "start": 0, "end": len(t["text"]),
                                  "expected_text_sha256": writing_native.text_hash(t["text"])} for t in source["turns"]]},
                  "guidance": "Preserve my uncertainty."}
        generation = writing_generation.WritingGeneration(original, mock_provider=output)
        prepared = generation.prepare_native(inputs)
        batch = generation.generate({**inputs, "request_id": "preserved-native-batch", "allow_external": False,
                                     "context_sha256": prepared["context_sha256"]})
        self.native_id = batch["items"][0]["draft_id"]
        self.native_draft = WritingStore(original).save(self.native_id, {"revision": 1, "text": "My exact saved native draft."})
        sources.authorize(source["id"], {"revision": 1, "allow_content": False})
        with original.connect() as con:
            con.execute("INSERT INTO build_projects(id,name,created_at,updated_at,git_authorization_revision,codex_authorization_revision) VALUES('build','Synthetic','then','then',7,11)")
            con.execute("INSERT INTO connected_sources(id,source_key,kind,label,permissions,registered_at,updated_at) VALUES('source','fixture','codex','Fixture','{}','then','then')")
            con.execute("INSERT INTO connected_source_projects VALUES('source','build','then')")
            con.execute("INSERT INTO connected_codex_checkpoints(source_id,thread_id,revision,version,byte_offset,line_number,file_identity,anchor_hash,header_hash,checked_at,isolation_version) VALUES('source','thread',11,1,321,7,'identity','anchor','header','then',2)")
        # An interrupted legacy state must not be silently recovered by this host.
        with original.connect() as con:
            con.execute("UPDATE daily_sessions SET status='processing' WHERE id='saved-daily'")
            con.execute("PRAGMA foreign_keys=OFF")
            for row in con.execute("SELECT name,tbl_name,type FROM sqlite_master WHERE type IN ('trigger','index') AND sql IS NOT NULL").fetchall():
                if row[1] in storage.READING_TABLES:
                    con.execute('DROP ' + row[2].upper() + ' "' + row[0] + '"')
            for name in reversed(tuple(storage.READING_TABLES)):
                con.execute("DROP TABLE IF EXISTS " + name)
        self.before = self.state()

    def state(self, path=None):
        with closing(sqlite3.connect((path or self.path).as_uri() + "?mode=ro", uri=True)) as con:
            return fingerprint(con)

    def plan(self):
        return storage.backup_plan(self.path, self.backup, self.manifest)

    def activate(self):
        plan = self.plan()
        storage.activate(self.manifest, plan["plan_sha256"], self.receipt)
        return storage.PrivateDatabase(self.receipt)

    def host(self, db):
        host = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(db))
        threading.Thread(target=host.serve_forever, daemon=True).start()
        self.addCleanup(host.server_close)
        self.addCleanup(host.shutdown)
        return host

    def test_backup_is_consistent_source_unchanged_and_plan_lists_only_seven_reading_tables(self):
        plan = self.plan()
        self.assertEqual(self.before, self.state())
        self.assertEqual(self.before, self.state(self.backup))
        self.assertEqual({x.split(":")[1] for x in plan["add_objects"] if x.startswith("table:")}, storage.READING_TABLES)
        with self.assertRaises(ValueError):
            self.plan()
        self.assertEqual(self.before, self.state())

    def test_additive_activation_preserves_drafts_sources_consent_revisions_and_recovery_states(self):
        plan = self.plan()
        with patch.object(Database, "__init__", side_effect=AssertionError("No general initializer")):
            storage.activate(self.manifest, plan["plan_sha256"], self.receipt)
            db = storage.PrivateDatabase(self.receipt)
        after = self.state()
        storage.preserve(self.before, after)
        self.assertEqual(set(after["tables"]) - set(self.before["tables"]), storage.READING_TABLES)
        self.assertEqual(WritingStore(db).get(self.draft_id), self.draft)
        self.assertEqual(WritingStore(db).get(self.native_id), self.native_draft)
        with db.connect() as con:
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)
            self.assertEqual(con.execute("SELECT status FROM daily_sessions WHERE id='saved-daily'").fetchone()[0], "processing")
        self.assertTrue(db.reading_storage_enabled)

    def test_old_shared_host_is_still_reading_disabled_and_source_write_protected(self):
        SharedWritingDatabase(self.path)
        before = self.state()
        with self.assertRaisesRegex(RuntimeError, "shared-database"):
            ReadingStore(SharedWritingDatabase(self.path)).list()
        self.assertEqual(self.state(), before)

    def test_future_or_altered_feature_schema_refuses_without_changes(self):
        with closing(sqlite3.connect(self.path)) as con, con:
            con.execute("UPDATE posts_storage_features SET version=99 WHERE name='long_posts'")
        before = self.state()
        with self.assertRaisesRegex(RuntimeError, "feature version"):
            self.plan()
        self.assertEqual(self.state(), before)

    def test_changed_source_after_backup_requires_fresh_approval(self):
        plan = self.plan()
        with closing(sqlite3.connect(self.path)) as con, con:
            con.execute("UPDATE conversation_sessions SET title='Explicit synthetic later change'")
        before = self.state()
        with self.assertRaisesRegex(RuntimeError, "changed after backup"):
            storage.activate(self.manifest, plan["plan_sha256"], self.receipt)
        self.assertFalse(self.receipt.exists())
        self.assertEqual(self.state(), before)

    def test_wrong_approval_tampered_backup_and_changed_code_are_refused(self):
        plan = self.plan()
        with self.assertRaisesRegex(RuntimeError, "Explicit approval"):
            storage.activate(self.manifest, "0" * 64, self.receipt)
        with patch.object(storage, "code_hashes", return_value={}):
            with self.assertRaisesRegex(RuntimeError, "code changed"):
                storage.activate(self.manifest, plan["plan_sha256"], self.receipt)
        with self.backup.open("ab") as output:
            output.write(b"tampered")
        with self.assertRaisesRegex(RuntimeError, "backup changed"):
            storage.activate(self.manifest, plan["plan_sha256"], self.receipt)
        self.assertEqual(self.state(), self.before)

    def test_forced_migration_failure_rolls_back_all_additions_and_preserves_original_database(self):
        plan = self.plan()
        actual = storage.reading.migrate
        def fail(con):
            actual(con)
            raise RuntimeError("Synthetic post-DDL failure")
        with patch.object(storage.reading, "migrate", side_effect=fail):
            with self.assertRaisesRegex(RuntimeError, "Synthetic"):
                storage.activate(self.manifest, plan["plan_sha256"], self.receipt)
        self.assertEqual(self.state(), self.before)
        self.assertFalse(self.receipt.exists())

    def test_failed_receipt_write_rolls_back_and_startup_never_repairs_missing_schema(self):
        plan = self.plan()
        with patch.object(storage, "exclusive_json", side_effect=OSError("Synthetic disk failure")):
            with self.assertRaises(OSError):
                storage.activate(self.manifest, plan["plan_sha256"], self.receipt)
        self.assertEqual(self.state(), self.before)
        with self.assertRaises(ValueError):
            storage.PrivateDatabase(self.receipt)
        self.assertEqual(self.state(), self.before)

    def test_runtime_sql_allows_only_posts_reading_and_no_schema_or_feature_version_changes(self):
        db = self.activate()
        for sql in ("UPDATE conversation_turns SET text='lost'", "DELETE FROM build_projects",
                    "DELETE FROM connected_codex_checkpoints", "PRAGMA user_version=10",
                    "PRAGMA foreign_keys=OFF", "CREATE TABLE unexpected(id)", "DROP TABLE learn_reading_events",
                    "UPDATE learn_reading_features SET version=2", "UPDATE posts_storage_features SET version=2",
                    "ATTACH DATABASE ':memory:' AS other"):
            with self.subTest(sql=sql), self.assertRaises(sqlite3.DatabaseError):
                with db.connect() as con:
                    con.execute(sql)
        storage.preserve(self.before, self.state())

    def test_required_routes_preserve_real_reading_save_reopen_permissions_and_reject_native_build_mutations(self):
        db = self.activate()
        host = self.host(db)
        self.assertEqual(request(host, "/api/private-status")[1]["providers"], False)
        self.assertIn("Private local ACC", request(host, "/")[1])
        self.assertEqual(request(host, "/learn-reading.js")[0], 200)
        status, result = request(host, "/api/learn/reading", "POST", source_request())
        self.assertEqual(status, 201)
        activity = result["activity"]
        event = {"request_id": "note", "revision": 1, "authorization_revision": 1, "kind": "note",
                 "position": None, "note_kind": "question", "text": "Exact private synthetic question?"}
        self.assertEqual(request(host, "/api/learn/reading/" + activity["id"] + "/events", "POST", event)[0], 200)
        self.assertEqual(request(host, "/api/learn/reading/" + activity["id"] + "/events", "POST", {**event, "request_id": "stale"})[0], 409)
        saved = request(host, "/api/learn/reading/" + activity["id"])[1]
        self.assertEqual(saved["unresolved_questions"][0]["text"], event["text"])
        permission = {"request_id": "revoke-reading", "revision": 1, "allowed": False}
        self.assertEqual(request(host, "/api/learn/reading/sources/" + activity["source"]["id"] + "/permission", "POST", permission)[0], 200)
        self.assertEqual(request(host, "/api/learn/reading/" + activity["id"] + "/events", "POST", {**event, "request_id": "revoked", "revision": saved["revision"]})[0], 409)
        self.assertEqual(request(host, "/api/learn/reading", origin="https://example.invalid")[0], 403)
        self.assertEqual(request(host, "/api/learn/reading/recommendations/recommendation")[0], 200)
        for path in ("/api/conversations", "/api/conversations/saved-brain-dump/turns",
                     "/api/brain-dump/threads/saved-brain-dump/turns", "/api/build/projects"):
            self.assertEqual(request(host, path, "POST", {})[0], 403)
        self.assertEqual(request(host, "/api/posts/brain-dumps/saved-brain-dump")[1]["turns"], [])
        self.assertEqual(request(host, "/api/posts/brain-dumps/saved-brain-dump/writing-generations")[1]["availability"]["available"], False)
        self.assertEqual(request(host, "/api/writing/" + self.draft_id)[1], self.draft)

    def test_startup_after_legitimate_writing_and_reading_changes_is_read_only_and_identity_fenced(self):
        db = self.activate()
        result = ReadingStore(db).create(source_request())
        saved = WritingStore(db).save(self.draft_id, {"revision": 2, "text": "Another exact saved synthetic thought."})
        before = self.state()
        restarted = storage.PrivateDatabase(self.receipt)
        self.assertEqual(ReadingStore(restarted).get(result["activity_id"]), ReadingStore(db).get(result["activity_id"]))
        self.assertEqual(WritingStore(restarted).get(self.draft_id), saved)
        self.assertEqual(self.state(), before)
        with patch.object(storage, "identity", return_value=["wrong", "file"]):
            with self.assertRaisesRegex(RuntimeError, "replaced"):
                with db.connect():
                    pass

    def test_runtime_guard_blocks_provider_credentials_ingestion_external_network_and_unrelated_db(self):
        db = self.activate()
        with offline_runtime(self.path):
            from src import server, processing, writing_generation
            for action in (lambda: Path(ROOT / ".env").read_text(), lambda: processing.call_openai({}),
                           lambda: writing_generation.call_writing_provider({}, ""), lambda: server.catch_up_codex(db),
                           lambda: server.refresh_codex_activity(db, "project"),
                           lambda: socket.getaddrinfo("example.com", 443),
                           lambda: sqlite3.connect(str(self.folder / "unrelated.sqlite3"))):
                with self.assertRaises(RuntimeError):
                    action()

    def test_cli_requires_explicit_approval_before_database_open_and_never_creates_missing_source(self):
        from tools.private_acc import main
        with patch("sqlite3.connect", side_effect=AssertionError("No SQLite without approval")):
            for args in (["backup", "--db", str(self.path), "--backup", str(self.backup), "--manifest", str(self.manifest)],
                         ["serve", "--receipt", str(self.receipt), "--port", "8012"]):
                with self.assertRaises(SystemExit):
                    main(args)
        with self.assertRaises(ValueError):
            storage.backup_plan(self.folder / "missing.sqlite3", self.backup, self.manifest)
        self.assertFalse((self.folder / "missing.sqlite3").exists())

    def test_missing_writing_features_are_explicit_additions_and_preserve_existing_native_drafts(self):
        # Simulate the earlier shared host before the existing Long/Newsletter additions.
        with closing(sqlite3.connect(self.path)) as con, con:
            for row in con.execute("SELECT name,tbl_name,type FROM sqlite_master WHERE type IN ('index','trigger') AND sql IS NOT NULL").fetchall():
                if row[1].startswith(("long_post_", "newsletter_")) or "long_post" in row[0] or "newsletter" in row[0]:
                    con.execute('DROP ' + row[2].upper() + ' "' + row[0] + '"')
            for table in ("newsletter_selections", "newsletter_batch_sources", "newsletter_drafts", "newsletter_batches",
                          "long_post_selections", "long_post_drafts", "long_post_batches"):
                con.execute("DROP TABLE " + table)
            con.execute("DELETE FROM posts_storage_features WHERE name IN ('long_posts','newsletter')")
        before = self.state()
        plan = self.plan()
        self.assertEqual(len([x for x in plan["add_objects"] if x.startswith("table:")]), 14)
        storage.activate(self.manifest, plan["plan_sha256"], self.receipt)
        storage.preserve(before, self.state())
        self.assertEqual(WritingStore(storage.PrivateDatabase(self.receipt)).get(self.draft_id), self.draft)

    def test_schema_version_foreign_key_integrity_busy_source_and_installed_schema_changes_fail_closed(self):
        for sql in ("PRAGMA user_version=10", "UPDATE conversation_sessions SET status='thinking'",
                    "UPDATE conversation_turns SET conversation_id='missing'",
                    "CREATE TRIGGER unexpected_private_trigger BEFORE UPDATE ON writing_drafts BEGIN SELECT 1; END"):
            with self.subTest(sql=sql):
                path = self.folder / ("bad-" + str(abs(hash(sql))) + ".sqlite3")
                with closing(sqlite3.connect(self.path)) as src, closing(sqlite3.connect(path)) as dest:
                    src.backup(dest)
                with closing(sqlite3.connect(path)) as con, con:
                    con.execute(sql)
                before = self.state(path)
                with self.assertRaises(RuntimeError):
                    storage.backup_plan(path, path.with_name(path.stem + "-backup.sqlite3"), path.with_suffix(".json"))
                self.assertEqual(self.state(path), before)

    def test_startup_with_lost_schema_never_recreates_it_and_protected_source_changes_are_refused(self):
        self.activate()
        with closing(sqlite3.connect(self.path)) as con, con:
            con.execute("DROP TABLE learn_reading_requests")
        before = self.state()
        with self.assertRaises(RuntimeError):
            storage.PrivateDatabase(self.receipt)
        self.assertEqual(self.state(), before)

    def test_busy_port_is_refused_before_any_database_connection(self):
        self.activate()
        from tools.private_acc import main
        with socket.socket() as occupied:
            occupied.bind(("127.0.0.1", 0))
            occupied.listen()
            with patch("sqlite3.connect", side_effect=AssertionError("No storage on busy port")):
                with self.assertRaises(OSError):
                    main(["serve", "--receipt", str(self.receipt), "--port", str(occupied.getsockname()[1]), "--approve-private-use"])

    def test_actual_cli_backup_activation_and_migration_free_process_startup_against_same_fixture(self):
        command = [sys.executable, "-B", str(ROOT / "tools/private_acc.py")]
        def run(args):
            result = subprocess.run(command + args, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=25)
            self.assertEqual(result.returncode, 0, result.stderr)
            return result
        run(["backup", "--db", str(self.path), "--backup", str(self.backup), "--manifest", str(self.manifest), "--approve-backup"])
        self.assertEqual(self.state(), self.before)
        plan = json.loads(self.manifest.read_text(encoding="utf8"))
        run(["activate", "--manifest", str(self.manifest), "--receipt", str(self.receipt), "--approve-plan", plan["plan_sha256"]])
        before_start = self.state()
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            port = reservation.getsockname()[1]
        child = subprocess.Popen(command + ["serve", "--receipt", str(self.receipt), "--port", str(port), "--approve-private-use"],
                                 cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
        try:
            for _ in range(100):
                if child.poll() is not None:
                    self.fail(child.communicate()[1])
                try:
                    status, config = request(port, "/api/config")
                    if status == 200:
                        break
                except OSError:
                    pass
                time.sleep(.05)
            else:
                self.fail("Private startup did not become ready.")
            self.assertEqual(config["mode"], "offline")
            self.assertEqual(request(port, "/api/private-status")[1]["native_brain_dump_continuation"], False)
            self.assertEqual(self.state(), before_start)
            self.assertEqual(request(port, "/api/writing/" + self.draft_id)[1], self.draft)
            self.assertEqual(request(port, "/api/export")[1]["scope"], "posts-writing-and-reading-only")
            self.assertEqual(request(port, "/api/learn/reading")[1], [])
        finally:
            child.terminate()
            child.communicate(timeout=10)
        self.assertEqual(self.state(), before_start)

    def test_protected_source_change_after_activation_is_refused_without_recovery_or_repair(self):
        self.activate()
        with closing(sqlite3.connect(self.path)) as con, con:
            con.execute("UPDATE build_projects SET name='Explicit synthetic external change'")
        before = self.state()
        with self.assertRaisesRegex(RuntimeError, "Protected source/BUILD records changed"):
            storage.PrivateDatabase(self.receipt)
        self.assertEqual(self.state(), before)

    def test_replaced_database_after_backup_is_refused_before_migration(self):
        import shutil
        plan = self.plan()
        self.path.rename(self.folder / "original-preserved.sqlite3")
        shutil.copyfile(self.backup, self.path)
        before = self.state()
        with self.assertRaisesRegex(RuntimeError, "identity"):
            storage.activate(self.manifest, plan["plan_sha256"], self.receipt)
        self.assertEqual(self.state(), before)
        self.assertFalse(self.receipt.exists())
