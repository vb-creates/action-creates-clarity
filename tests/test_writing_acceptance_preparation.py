"""Only new preparation boundaries; no repeated durable-editor suite."""
import json
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from src.db import Database
from tools import prepare_writing_acceptance as preparation


class WritingAcceptancePreparationTests(unittest.TestCase):
    def test_marked_store_resume_preserves_data_and_rejects_missing_or_redirected_data(self):
        with tempfile.TemporaryDirectory() as name, patch.object(preparation, "ROOT", Path(name)):
            session, database = preparation.prepare_store()
            Database(database)
            before = database.read_bytes()
            self.assertEqual(preparation.prepare_store(session), (session, database))
            self.assertEqual(database.read_bytes(), before)
            with self.assertRaisesRegex(ValueError, "Existing marked"):
                preparation.prepare_store("0" * 32)
            (database.parent / "preview.json").write_text('{"kind":"different"}')
            with self.assertRaisesRegex(ValueError, "marker"):
                preparation.prepare_store(session)
            with patch.object(Path, "is_junction", return_value=True):
                with self.assertRaisesRegex(ValueError, "redirected"):
                    preparation.prepare_store()

    def test_local_entry_saves_only_source_and_all_generation_and_ingestion_are_blocked(self):
        with tempfile.TemporaryDirectory() as name:
            db = Database(Path(name) / "preparation.sqlite3")
            local = ThreadingHTTPServer(("127.0.0.1", 0), preparation.make_preparation_handler(db))
            thread = threading.Thread(target=local.serve_forever, daemon=True)
            thread.start()
            base = f"http://127.0.0.1:{local.server_address[1]}"
            def request(path, body=None):
                data = json.dumps(body).encode() if body is not None else None
                req = urllib.request.Request(base + path, data=data,
                    headers={"Content-Type": "application/json", "Origin": base})
                try:
                    with urllib.request.urlopen(req) as reply:
                        return reply.status, reply.read()
                except urllib.error.HTTPError as reply:
                    return reply.code, reply.read()
            try:
                status, page = request("/writing-source")
                self.assertEqual(status, 200)
                self.assertIn(b"Saving stays on this computer", page)
                status, script = request("/acceptance-source.js")
                self.assertEqual(status, 200)
                self.assertNotIn(b"/process", script)
                self.assertNotIn(b"/api/writing-generation", script)
                self.assertIn(b"controls.forEach", script)
                self.assertEqual(request("/api/sessions", {"id": "chosen-source", "date": "2026-10-22",
                    "title": "Synthetic boundary check", "raw_brain_dump": "Synthetic test words only.",
                    "networking_input": ""})[0], 201)
                for path in ("/api/writing-generation", "/api/sessions/chosen-source/process",
                             "/api/conversations", "/api/build/projects/example/codex/ingest"):
                    self.assertEqual(request(path, {})[0], 403)
                self.assertEqual(request("/api/build/projects")[0], 403)
                status, body = request("/api/sessions/chosen-source/writing-generations")
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(body)["availability"]["provider"], "offline")
                self.assertFalse(json.loads(body)["availability"]["available"])
                with db.connect() as con:
                    self.assertEqual(con.execute("SELECT COUNT(*) FROM daily_sessions").fetchone()[0], 1)
                    for table in ("writing_drafts", "writing_generation_batches", "content_candidates",
                                  "connected_sources", "connected_local_codex_sources"):
                        self.assertEqual(con.execute("SELECT COUNT(*) FROM " + table).fetchone()[0], 0)
                    self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)
                with self.assertRaisesRegex(RuntimeError, "External networking"):
                    urllib.request.urlopen("https://api.openai.com/v1/responses")
            finally:
                local.shutdown()
                local.server_close()
                thread.join()
