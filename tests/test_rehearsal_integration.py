"""Cross-feature checks on synthetic data in the disposable rehearsal only."""
import json
import socket
import sqlite3
import sys
import unittest
from unittest.mock import patch

from src import server
from src.db import Database
from src.posts import WritingStore
from tools.rehearsal_runtime import automatic_ingestion_attempts
import test_build_codex_context as context
import test_codex_activity_ingestion as activity
import test_posts as writing

SOURCE = "Synthetic user words for a shared application."


class RehearsalIntegrationTests(unittest.TestCase):
    setUp = context.BuildCodexContextTests.setUp
    project_fixture = context.BuildCodexContextTests.project_fixture
    authorize = context.BuildCodexContextTests.authorize
    journal = activity.CodexIngestionTests.journal
    consent = activity.CodexIngestionTests.consent
    start_server = writing.WritingTests.start_server
    request = writing.WritingTests.request

    def draft(self):
        self.db.create_session({"id": "rehearsal-writing", "date": "2026-10-20", "title": "Synthetic rehearsal", "raw_brain_dump": SOURCE, "networking_input": ""})
        with self.db.connect() as con:
            con.execute("UPDATE daily_sessions SET mode='ai' WHERE id='rehearsal-writing'")
            con.execute("INSERT INTO content_candidates(id,session_id,text,rationale,source_quote,generation_mode) VALUES(?,?,?,?,?,?)",
                        ("rehearsal-candidate", "rehearsal-writing", SOURCE, "Local length-safe fallback: synthetic fixture", SOURCE, "local_recovery"))
        return WritingStore(self.db).create("rehearsal-writing", {"format": "builder_journal", "candidate_id": "rehearsal-candidate"})

    def retained(self):
        tables = ("build_projects", "connected_sources", "connected_source_projects", "connected_local_codex_sources",
                  "connected_source_snapshots", "connected_context_items", "connected_context_evidence",
                  "connected_codex_checkpoints", "connected_codex_ingestion_status")
        with self.db.connect() as con:
            return {table: [tuple(row) for row in con.execute("SELECT * FROM " + table + " ORDER BY rowid")] for table in tables}

    def test_fresh_initialization_supports_both_features_at_version9(self):
        draft = self.draft()
        self.assertEqual(draft["candidate_mode"], "local_recovery")
        self.assertEqual(self.db.get_build_project(self.project["id"])["name"], "Fictional project")
        with self.db.connect() as con:
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)
            self.assertEqual(con.execute("PRAGMA foreign_key_check").fetchall(), [])
            self.assertEqual(con.execute("PRAGMA integrity_check").fetchone()[0], "ok")

    def test_posts_legacy_upgrade_preserves_populated_v9_build_state_and_restart(self):
        self.journal([activity.message("Synthetic retained BUILD progress.")])
        self.consent()
        activity.ingest_project_codex(self.db, self.project["id"])
        before = self.retained()
        self.assertTrue(before["connected_codex_checkpoints"])
        self.assertTrue(before["connected_context_evidence"])
        draft = self.draft()
        saved = WritingStore(self.db).save(draft["id"], {"text": "  Exact edited words.\r\nUnicode 😀\n", "revision": 1})
        with self.db.connect() as con:
            con.execute("DROP TRIGGER preserve_writing_provenance")
            con.execute("ALTER TABLE writing_drafts DROP COLUMN candidate_rationale")
            con.execute("ALTER TABLE content_candidates DROP COLUMN generation_mode")
            con.execute("UPDATE writing_drafts SET candidate_mode='ai'")
            con.execute("CREATE TRIGGER preserve_writing_provenance BEFORE UPDATE OF candidate_mode ON writing_drafts BEGIN SELECT RAISE(ABORT, 'legacy guard'); END")
        restarted = Database(self.db.path)
        repaired = WritingStore(restarted).get(saved["id"])
        self.assertEqual(self.retained(), before)
        self.assertEqual(repaired["text"], saved["text"])
        self.assertEqual(repaired["revision"], 2)
        self.assertEqual(repaired["source_quote"], SOURCE)
        self.assertEqual(repaired["candidate_mode"], "local_recovery")
        self.assertIn("Local length-safe fallback", repaired["candidate_rationale"])
        duplicate = WritingStore(restarted).duplicate(repaired["id"], {"revision": 2})
        self.assertEqual(WritingStore(Database(self.db.path)).get(duplicate["id"]), duplicate)
        self.assertEqual(self.retained(), before)
        with restarted.connect() as con:
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)
            self.assertEqual(con.execute("PRAGMA foreign_key_check").fetchall(), [])
            self.assertEqual(con.execute("PRAGMA integrity_check").fetchone()[0], "ok")


    def test_install_posts_on_populated_phase4b_only_v9_database(self):
        self.journal([activity.message("Existing synthetic BUILD evidence before POSTS installation.")])
        self.consent()
        activity.ingest_project_codex(self.db, self.project["id"])
        self.draft()
        before = self.retained()
        with self.db.connect() as con:
            con.execute("DROP TRIGGER preserve_writing_provenance")
            con.execute("DROP TABLE writing_drafts")
            con.execute("ALTER TABLE content_candidates DROP COLUMN generation_mode")
            session_before = tuple(con.execute("SELECT * FROM daily_sessions WHERE id='rehearsal-writing'").fetchone())
            candidate_before = tuple(con.execute("SELECT * FROM content_candidates WHERE id='rehearsal-candidate'").fetchone())
        migrated = Database(self.db.path)
        self.assertEqual(self.retained(), before)
        with migrated.connect() as con:
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)
            self.assertEqual(tuple(con.execute("SELECT * FROM daily_sessions WHERE id='rehearsal-writing'").fetchone()), session_before)
            row = con.execute("SELECT * FROM content_candidates WHERE id='rehearsal-candidate'").fetchone()
            self.assertEqual(tuple(row)[:-1], candidate_before)
            self.assertEqual(row["generation_mode"], "unknown")
        draft = WritingStore(migrated).create("rehearsal-writing", {"format": "x", "candidate_id": "rehearsal-candidate"})
        self.assertEqual(draft["candidate_mode"], "local_recovery")
        self.assertEqual(draft["source_quote"], SOURCE)
        self.assertEqual(self.retained(), before)

    def test_posts_do_not_expand_build_consent_or_read_connected_context(self):
        self.authorize()
        before = self.retained()
        with patch.object(self.db, "connected_context_for_project", side_effect=AssertionError("No connected writing source")), patch("src.processing.call_openai", side_effect=AssertionError("No provider")):
            draft = self.draft()
            store = WritingStore(self.db)
            saved = store.save(draft["id"], {"text": "My independent writing.", "revision": 1})
            store.duplicate(saved["id"], {"revision": 2})
            self.db.export()
        self.assertEqual(self.retained(), before)
        connection = self.db.get_project_codex_connection(self.project["id"])
        self.assertEqual(connection["permissions"], {"read_only": True, "scopes": ["codex_activity_metadata"]})
        with self.assertRaises(ValueError):
            WritingStore(self.db).create("rehearsal-writing", {"format": "x", "source_kind": "codex", "source_quote": SOURCE})

    def test_project_open_uses_explicitly_disabled_automatic_ingestion(self):
        self.consent()
        automatic_ingestion_attempts.clear()
        before = self.retained()
        local = self.start_server()
        status, project = self.request(local, "/api/build/projects/" + self.project["id"])
        self.assertEqual(status, 200)
        self.assertEqual(project["id"], self.project["id"])
        self.assertIn("project-open", automatic_ingestion_attempts)
        self.assertEqual(self.retained(), before)

    def test_startup_target_is_disabled_in_the_rehearsal_runtime(self):
        automatic_ingestion_attempts.clear()
        with patch.object(sys, "argv", ["rehearsal", "--port", "0", "--db", str(self.db.path)]), patch.object(server, "ThreadingHTTPServer") as local, patch.object(server.threading, "Thread") as worker:
            local.return_value.serve_forever.side_effect = KeyboardInterrupt
            server.main()
            self.assertIs(worker.call_args.kwargs["target"], server.catch_up_codex)
            worker.call_args.kwargs["target"](self.db)
        self.assertIn("startup", automatic_ingestion_attempts)

    def test_external_network_and_nonfixture_database_are_denied(self):
        with self.assertRaisesRegex(RuntimeError, "External networking"):
            socket.getaddrinfo("example.invalid", 443)
        with self.assertRaisesRegex(RuntimeError, "disposable SQLite"):
            sqlite3.connect("forbidden-unused.sqlite3")


    def test_short_post_generation_install_preserves_build_authorization_and_old_drafts(self):
        from src.writing_generation import WritingGeneration
        import test_writing_generation as short
        self.authorize()
        old = self.draft()
        before = self.retained()
        self.db.create_session({"id": "phase1-source", "date": "2026-10-21", "title": "Synthetic authorized source", "raw_brain_dump": short.SOURCE, "networking_input": ""})
        with self.db.connect() as con:
            con.execute("DROP TABLE writing_generation_items")
            con.execute("DROP TABLE writing_generation_batches")
        upgraded = Database(self.db.path)
        generation = WritingGeneration(upgraded, mock_provider=lambda source, guidance: short.output())
        request = {"request_id": "phase1-build-boundary", "source": {"type": "daily_session", "session_id": "phase1-source", "kind": "raw_session", "quote": short.SOURCE}, "guidance": "", "allow_external": False}
        with self.assertRaises(ValueError):
            generation.generate(request)
        request["allow_external"] = True
        with patch.object(upgraded, "connected_context_for_project", side_effect=AssertionError("BUILD is not a writing source")), patch.object(upgraded, "context", side_effect=AssertionError("No broad daily context")):
            batch = generation.generate(request)
        self.assertEqual(batch["status"], "complete")
        self.assertEqual(self.retained(), before)
        self.assertEqual(WritingStore(upgraded).get(old["id"]), old)
        with upgraded.connect() as con:
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)
            self.assertEqual(con.execute("PRAGMA foreign_key_check").fetchall(), [])


if __name__ == "__main__":
    unittest.main()
