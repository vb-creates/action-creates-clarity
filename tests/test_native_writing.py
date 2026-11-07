"""Native writing storage acceptance: disposable data, mocked providers, populated v9."""
import copy
import hashlib
import io
import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from src.db import Database
from src.posts import WritingStore
from src import writing_native as native, writing_generation as shared
from src.writing_conversations import ConversationWritingSources
from test_writing_conversations import seed
import test_posts as legacy


def output(source, guidance):
    selections = source["selections"]
    if len(selections) < 3:
        return {"outcome": "insufficient", "explanation": "Not enough different selected messages for three scripted drafts.", "posts": []}
    return {"outcome": "ready", "explanation": "", "posts": [
        {"text": turn["quote"], "angle": "Selected idea " + str(index), "source_quote": turn["quote"]}
        for index, turn in enumerate(selections[:5])
    ]}


class NativeWritingTests(unittest.TestCase):
    start_server = legacy.WritingTests.start_server
    request = legacy.WritingTests.request

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "synthetic.sqlite3"
        self.db = Database(self.path)
        seed(self.db)
        self.sources = ConversationWritingSources(self.db)
        self.source = self.sources.authorize("saved-brain-dump", {"revision": 0, "allow_content": True})
        self.provider = Mock(side_effect=output)
        self.service = shared.WritingGeneration(self.db, mock_provider=self.provider)
        self.store = WritingStore(self.db)

    def inputs(self, turns=None, preference_revision=None):
        turns = turns or self.source["turns"]
        return {"source": {"type": native.NATIVE_TYPE, "conversation_id": self.source["id"],
            "authorization_revision": self.source["permission"]["revision"], "preference_revision": preference_revision,
            "selections": [{"turn_id": t["id"], "start": 0, "end": len(t["text"]), "expected_text_sha256": native.text_hash(t["text"])} for t in turns]},
            "guidance": "Keep my uncertainty. No invented outcomes."}

    def payload(self, identifier="native-request", **inputs):
        data = inputs or self.inputs()
        prepared = native.prepare(self.db, data)
        return {**data, "request_id": identifier, "allow_external": False, "context_sha256": prepared["context_sha256"]}

    def test_native_batch_edits_reopen_duplicate_restart_history_and_export_preserve_exact_evidence(self):
        before = self.db.get_conversation(self.source["id"])
        batch = self.service.generate(self.payload())
        self.assertEqual(batch["status"], "complete")
        self.assertFalse(batch["authorized_external"])
        self.assertEqual(batch["provider"], "mock")
        draft = self.store.get(batch["items"][0]["draft_id"])
        self.assertIsNone(draft["session_id"])
        self.assertEqual(draft["source_type"], native.NATIVE_TYPE)
        self.assertEqual(draft["conversation_id"], self.source["id"])
        exact = "  My edited words.\r\nStill a question? 😀\n"
        saved = self.store.save(draft["id"], {"text": exact, "revision": 1})
        duplicate = self.store.duplicate(draft["id"], {"revision": 2})
        self.assertEqual(duplicate["text"], exact)
        self.assertEqual(duplicate["source_snapshot"], draft["source_snapshot"])
        reopened = Database(self.path)
        self.assertEqual(WritingStore(reopened).get(draft["id"]), saved)
        self.assertEqual(WritingStore(reopened).get(duplicate["id"]), duplicate)
        evidence = draft["source_snapshot"]["post_evidence"][0]
        parent = next(t for t in before["turns"] if t["id"] == evidence["id"])
        self.assertEqual(parent["text"][evidence["start"]:evidence["end"]], draft["source_quote"])
        self.assertEqual(evidence["created_at"], parent["created_at"])
        self.assertEqual(reopened.get_conversation(self.source["id"]), before)
        self.assertEqual(reopened.list_sessions(), [])
        exported = reopened.export()
        self.assertEqual(len(exported["conversation_writing_drafts"]), 4)
        self.assertEqual(exported["writing_generations"][0]["guidance"], batch["guidance"])
        self.assertEqual(len(self.store.all()), 4)
        with reopened.connect() as con:
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)
            self.assertEqual(con.execute("PRAGMA foreign_key_check").fetchall(), [])
            self.assertEqual(con.execute("SELECT COUNT(*) FROM content_candidates").fetchone()[0], 0)

    def test_real_request_assembly_uses_only_selected_words_and_permitted_voice_guidance(self):
        data = self.inputs()
        # Remove an unselected message from content and temporary language evidence.
        data["source"]["selections"] = data["source"]["selections"][:1]
        data["source"]["selections"][0]["end"] = 10
        reviewed = native.prepare(self.db, data)
        self.assertNotIn("Maybe I should", reviewed["guidance"])
        self.assertNotIn("ten million", json.dumps(reviewed))
        reply = {"status": "completed", "output": [{"content": [{"type": "output_text", "text": json.dumps({
            "outcome": "insufficient", "explanation": "Only one small idea selected.", "posts": []})}]}]}
        with patch.dict("os.environ", {"OPENAI_API_KEY": "synthetic-not-a-key"}), patch(
            "src.writing_generation.urllib.request.urlopen", return_value=io.StringIO(json.dumps(reply))
        ) as opened:
            # Exercise the actual provider payload builder, with only its transport mocked.
            service = shared.WritingGeneration(self.db, mock_provider=shared.call_writing_provider)
            result = service.generate(self.payload(**data))
        self.assertEqual(result["status"], "insufficient")
        payload = json.loads(opened.call_args.args[0].data)
        user = json.loads(payload["input"][1]["content"])
        self.assertEqual(user["writing_guidance"], reviewed["guidance"])
        self.assertEqual(user["authorized_source"], reviewed["source"])
        self.assertFalse(payload["store"])
        self.assertEqual(opened.call_count, 1)

    def test_profile_opt_in_preparation_hash_and_revision_changes_are_fenced(self):
        preference = self.sources.save_preferences({"revision": 0, "enabled": True, "text": "Synthetic approved preference: short plain sentences.",
            "conversation_id": self.source["id"], "authorization_revision": 1})
        without = native.prepare(self.db, self.inputs())
        self.assertNotIn("Synthetic approved preference", without["guidance"])
        data = self.inputs(preference_revision=preference["revision"])
        request = self.payload(**data)
        reviewed = native.prepare(self.db, data)
        self.assertIn("Synthetic approved preference", reviewed["guidance"])
        self.sources.save_preferences({"revision": 1, "enabled": True, "text": "Different approved preference.",
            "conversation_id": self.source["id"], "authorization_revision": 1})
        with self.assertRaises(BlockingIOError):
            self.service.generate(request)
        self.provider.assert_not_called()

    def test_revocation_while_provider_waits_commits_no_drafts_and_does_not_retry(self):
        started, release = threading.Event(), threading.Event()
        def delayed(source, guidance):
            started.set()
            self.assertTrue(release.wait(3))
            return output(source, guidance)
        self.provider.side_effect = delayed
        payload = self.payload()
        result = []
        thread = threading.Thread(target=lambda: result.append(self.service.generate(payload)))
        thread.start()
        self.assertTrue(started.wait(3))
        self.sources.authorize(self.source["id"], {"revision": 1, "allow_content": False})
        release.set()
        thread.join(5)
        self.assertFalse(thread.is_alive())
        self.assertEqual(result[0]["status"], "failed")
        self.assertEqual(self.store.all(), [])
        self.assertEqual(self.provider.call_count, 1)
        self.assertEqual(shared.WritingGeneration(Database(self.path)).get("native-request")["status"], "failed")

    def test_style_reset_during_generation_and_cross_message_quotes_discard_the_entire_batch(self):
        preferences = self.sources.save_preferences({"revision": 0, "enabled": True, "text": "Plain questions.",
            "conversation_id": self.source["id"], "authorization_revision": 1})
        payload = self.payload(**self.inputs(preference_revision=preferences["revision"]))
        def reset_style(source, guidance):
            self.sources.save_preferences({"revision": 1, "enabled": False, "text": "", "conversation_id": None, "authorization_revision": None})
            return output(source, guidance)
        self.provider.side_effect = reset_style
        self.assertEqual(self.service.generate(payload)["status"], "failed")
        self.assertEqual(self.store.all(), [])
        def cross_message(source, guidance):
            result = output(source, guidance)
            result["posts"][0]["source_quote"] = source["selections"][0]["quote"] + "\n\n" + source["selections"][1]["quote"]
            return result
        self.provider.side_effect = cross_message
        self.assertEqual(self.service.generate(self.payload("cross-message"))["status"], "failed")
        self.assertEqual(self.store.all(), [])

    def test_retry_ids_concurrency_context_changes_and_restart_pending_never_generate_again(self):
        started, release = threading.Event(), threading.Event()
        def delayed(source, guidance):
            started.set(); self.assertTrue(release.wait(3)); return output(source, guidance)
        self.provider.side_effect = delayed
        payload = self.payload()
        result = []
        thread = threading.Thread(target=lambda: result.append(self.service.generate(payload)))
        thread.start(); self.assertTrue(started.wait(3))
        self.assertEqual(self.service.generate(payload)["status"], "pending")
        self.assertEqual(shared.WritingGeneration(Database(self.path), mock_provider=self.provider).generate(payload)["status"], "pending")
        release.set(); thread.join(5)
        self.assertEqual(result[0]["status"], "complete")
        self.assertEqual(self.provider.call_count, 1)
        self.assertEqual(self.service.generate(payload)["status"], "complete")
        changed = self.inputs(); changed["guidance"] = "Different guidance."
        with self.assertRaises(BlockingIOError):
            self.service.generate(self.payload(**changed))
        self.assertEqual(len(self.store.all()), 3)

    def test_strict_sources_missing_messages_output_limits_and_atomic_rollback(self):
        request = self.payload()
        for permission in (True, 1, "false", None):
            with self.subTest(permission=permission), self.assertRaises(ValueError):
                self.service.generate({**request, "allow_external": permission})
        bad = self.inputs()
        bad["source"]["selections"][0]["turn_id"] = "saved-brain-dump-turn-2"
        with self.assertRaises(ValueError):
            native.prepare(self.db, bad)
        bad = self.inputs(); bad["source"]["selections"][0]["start"] = True
        with self.assertRaises(ValueError):
            native.prepare(self.db, bad)
        bad = self.inputs(); bad["source"]["conversation_id"] = "missing-conversation"
        with self.assertRaises(KeyError):
            native.prepare(self.db, bad)
        self.provider.assert_not_called()
        result = self.service.generate(self.payload("insufficient", **self.inputs(turns=self.source["turns"][:1])))
        self.assertEqual(result["status"], "insufficient")
        self.assertEqual(self.store.all(), [])
        self.provider.side_effect = lambda source, guidance: {**output(source,guidance), "posts": [
            {**post, "text": "x" * 281} for post in output(source,guidance)["posts"]]}
        self.assertEqual(self.service.generate(self.payload("too-long"))["status"], "failed")
        self.assertEqual(self.store.all(), [])
        self.provider.side_effect = output
        original = native.insert_draft
        count = 0
        def fail_second(con, record):
            nonlocal count
            count += 1
            if count == 2: raise RuntimeError("Synthetic transaction failure")
            return original(con, record)
        with patch.object(native, "insert_draft", side_effect=fail_second):
            self.assertEqual(self.service.generate(self.payload("rollback"))["status"], "failed")
        self.assertEqual(self.store.all(), [])

    def test_revision_fences_namespace_and_provenance_constraints(self):
        batch = self.service.generate(self.payload())
        draft = self.store.get(batch["items"][0]["draft_id"])
        self.store.save(draft["id"], {"revision": 1, "text": "Edited exactly."})
        with self.assertRaises(BlockingIOError): self.store.save(draft["id"], {"revision": 1, "text": "Stale."})
        with self.assertRaises(BlockingIOError): self.store.duplicate(draft["id"], {"revision": 1})
        with self.db.connect() as con:
            with self.assertRaises(sqlite3.IntegrityError):
                con.execute("UPDATE conversation_writing_drafts SET conversation_id='different' WHERE id=?", (draft["id"],))
            with self.assertRaises(sqlite3.IntegrityError):
                con.execute("UPDATE conversation_writing_selections SET quote='invented'")
            with self.assertRaises(sqlite3.IntegrityError):
                con.execute("DELETE FROM conversation_turns WHERE id=?", (self.source["turns"][0]["id"],))

    def test_daily_and_native_namespaces_cannot_reuse_batch_or_draft_identities(self):
        batch = self.service.generate(self.payload())
        native_id = batch["items"][0]["draft_id"]
        raw = "One selected idea. Another different observation. A possible next step."
        self.db.create_session({"id":"legacy-daily","date":"2026-10-24","title":"Explicit synthetic daily source","raw_brain_dump":raw,"networking_input":""})
        legacy_service = shared.WritingGeneration(self.db, mock_provider=lambda source,guidance: {"outcome":"insufficient","explanation":"Synthetic daily test.","posts":[]})
        daily = {"request_id":"daily-request","source":{"type":"daily_session","session_id":"legacy-daily","kind":"raw_session","quote":raw},"guidance":"","allow_external":True}
        self.assertEqual(legacy_service.generate(daily)["status"], "insufficient")
        with self.assertRaises(BlockingIOError):
            self.service.generate(self.payload("daily-request"))
        with self.assertRaises(BlockingIOError):
            legacy_service.generate({**daily,"request_id":"native-request"})
        daily_draft = self.store.create("legacy-daily", {"format":"x","source_kind":"raw_session","source_quote":raw})
        with self.db.connect() as con:
            with self.assertRaises(sqlite3.IntegrityError):
                con.execute("INSERT INTO writing_drafts(id,session_id,format,text,source_kind,source_quote,origin,created_at,updated_at) VALUES(?,'legacy-daily','x','Original','raw_session',?,'source_excerpt','then','then')",(native_id,raw))
            native_row = dict(con.execute("SELECT * FROM conversation_writing_drafts WHERE id=?",(native_id,)).fetchone())
            native_row["id"] = daily_draft["id"]
            with self.assertRaises(sqlite3.IntegrityError):
                con.execute("INSERT INTO conversation_writing_drafts("+",".join(native_row)+") VALUES("+",".join("?" for _ in native_row)+")",tuple(native_row.values()))

    def test_http_native_drafts_keep_existing_routes_and_export_includes_them(self):
        batch = self.service.generate(self.payload())
        server = self.start_server()
        draft_id = batch["items"][0]["draft_id"]
        self.assertEqual(self.request(server, "/api/writing/" + draft_id)[0], 200)
        self.assertEqual(len(self.request(server, "/api/writing")[1]), 3)
        saved = self.request(server, "/api/writing/" + draft_id, {"revision": 1, "text": "Local exact saved text."}, "PATCH")
        self.assertEqual(saved[0], 200)
        self.assertEqual(saved[1]["revision"], 2)
        duplicate = self.request(server, "/api/writing/" + draft_id + "/duplicate", {"revision": 2})[1]
        self.assertEqual(duplicate["text"], saved[1]["text"])
        self.assertEqual(len(self.request(server, "/api/export")[1]["conversation_writing_drafts"]), 4)


class NativeMigrationTests(unittest.TestCase):
    def test_populated_v9_addition_preserves_ten_daily_drafts_phase4b_checkpoints_and_consent_revisions(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "populated-v9.sqlite3"
            with patch("src.db.migrate_native_writing"):
                db = Database(path)
            db.create_session({"id":"daily","date":"2026-10-21","title":"Synthetic","raw_brain_dump":"Original test words.","networking_input":""})
            store = WritingStore(db)
            originals = [store.create("daily", {"format":"x","source_kind":"raw_session","source_quote":"Original test words."}) for _ in range(10)]
            with db.connect() as con:
                con.execute("INSERT INTO build_projects(id,name,created_at,updated_at,git_authorization_revision,codex_authorization_revision) VALUES('build','Synthetic','then','then',7,11)")
                # Populate just the genuine persistence contract; no connected ingestion or file discovery.
                con.execute("INSERT INTO connected_sources(id,source_key,kind,label,permissions,registered_at,updated_at) VALUES('fixture-source','synthetic-source','codex','Synthetic source','{\"metadata\":true,\"activity\":false}','then','then')")
                con.execute("INSERT INTO connected_source_projects VALUES('fixture-source','build','then')")
                con.execute("INSERT INTO connected_codex_checkpoints(source_id,thread_id,revision,version,byte_offset,line_number,file_identity,anchor_hash,header_hash,checked_at,isolation_version,segment_state_version,segment_id) VALUES('fixture-source','fixture-thread',11,1,321,7,'identity','anchor','header','then',2,1,'segment')")
                tables = ("writing_drafts","daily_sessions","build_projects","connected_sources","connected_codex_checkpoints")
                baseline = {table:[tuple(row) for row in con.execute("SELECT * FROM " + table)] for table in tables}
            reopened = Database(path)
            with reopened.connect() as con:
                for table, rows in baseline.items(): self.assertEqual([tuple(row) for row in con.execute("SELECT * FROM " + table)], rows, table)
                self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0],9)
                self.assertEqual(con.execute("PRAGMA foreign_key_check").fetchall(), [])
                self.assertEqual(con.execute("SELECT version FROM posts_storage_features WHERE name='conversation_writing'").fetchone()[0],1)
            for draft in originals: self.assertEqual(WritingStore(reopened).get(draft["id"]), draft)
            WritingStore(reopened).save(originals[0]["id"], {"revision":1,"text":"Editable in migrated disposable database."})

    def test_failed_additive_migration_rolls_back_feature_schema_and_retries_safely(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "rollback.sqlite3"
            with patch("src.db.migrate_native_writing"): db = Database(path)
            with db.connect() as con:
                before = [tuple(row) for row in con.execute("SELECT name,sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name")]
            with patch.object(native, "STATEMENTS", native.STATEMENTS[:3] + ["SELECT invalid_synthetic_migration_column"]):
                with self.assertRaises(sqlite3.OperationalError): Database(path)
            with db.connect() as con:
                self.assertEqual([tuple(row) for row in con.execute("SELECT name,sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY name")], before)
            Database(path)
            Database(path)
