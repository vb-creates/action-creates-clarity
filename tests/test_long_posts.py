"""Long Post acceptance: synthetic saved V2 messages, disposable v9, fake HTTPS only."""
import copy
import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from concurrent.futures import ThreadPoolExecutor

from src.db import Database
from src.posts import WritingStore
from src import writing_long as long
from src.writing_long import LongPosts
from src.writing_long_evaluation import LongEvaluation, LongPolicy
from src.writing_evaluation import AttemptLedger
from src.writing_native import text_hash
from src.writing_conversations import ConversationWritingSources
from src.shared_writing import SharedWritingDatabase, fingerprint, assert_preserved
from test_writing_conversations import seed
from test_writing_evaluation import FakeConnection
import test_shared_writing as shared_tests

PASSAGES = [
    "I spent the morning sketching the screen on paper before opening my editor. The first drawing had too many buttons. "
    "I crossed out the options that did not help someone save a thought. That made the next step easier to see, although "
    "I still do not know whether the sketch will make sense to someone else. I want to show it to one person before "
    "building the rest. For now the drawing is a question I can test, rather than proof that I have found the right design.",
    "One tester missed the save button while trying the editor. I watched quietly because I wanted to understand what "
    "they would do without my explanation. They looked below the text first and then asked whether it had already saved. "
    "I moved the button beside the words they were editing. I have not tested that change yet. I am trying to separate "
    "what I actually observed from what I hope the change will fix. Another short session should tell me more than another afternoon guessing.",
    "I have been thinking about how to decide when a small experiment is finished. Yesterday I wanted a complete plan "
    "before starting, but the questions kept changing as I worked. Maybe I need a smaller stopping point: write down "
    "what I tried, what surprised me, and the next uncertainty. I have not made that a habit. I would like to try it "
    "for a few evenings and see whether it helps me return to the work without spending the first hour reconstructing my thoughts."
]


def long_seed(db):
    seed(db)
    with db.connect() as con:
        for seq, text in zip((1, 3, 4), PASSAGES):
            con.execute("UPDATE conversation_turns SET text=? WHERE id=?", (text, "saved-brain-dump-turn-" + str(seq)))


class LongPostTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name)
        self.path = self.folder / "synthetic.sqlite3"
        self.db = Database(self.path)
        long_seed(self.db)
        self.sources = ConversationWritingSources(self.db)
        self.source = self.sources.authorize("saved-brain-dump", {"revision": 0, "allow_content": True})
        self.provider = Mock(side_effect=long.scripted)
        self.service = LongPosts(self.db, mock_provider=self.provider)
        self.store = WritingStore(self.db)
        self.before = self.db.get_conversation("saved-brain-dump")

    def inputs(self, *, stage="topics", batch=None):
        return {"source": {"type": "brain_dump_conversation", "conversation_id": self.source["id"],
                "authorization_revision": self.source["permission"]["revision"], "preference_revision": None,
                "selections": [{"turn_id": t["id"], "start": 0, "end": len(t["text"]),
                               "expected_text_sha256": text_hash(t["text"])} for t in self.source["turns"]]},
                "guidance": "Keep my uncertainty. No generic hooks.", "stage": stage,
                "topic_batch_id": batch["id"] if batch else None, "topic_id": batch["output"]["topics"][1]["id"] if batch else None}

    def data(self, inputs=None, service=None, identifier="topics-request"):
        service = service or self.service
        inputs = inputs or self.inputs()
        return {**copy.deepcopy(inputs), "request_id": identifier, "allow_external": service.mock_provider is None,
                "context_sha256": service.prepare(inputs)["context_sha256"]}

    def topics(self):
        batch = self.service.generate(self.data())
        self.assertEqual(batch["status"], "complete", batch)
        return batch

    def draft(self):
        topics = self.topics()
        return self.service.generate(self.data(self.inputs(stage="draft", batch=topics), identifier="draft-request"))

    def revoke(self):
        return self.sources.authorize(self.source["id"], {"revision": 1, "allow_content": False})

    def test_topic_selection_is_required_and_reading_never_generates(self):
        self.service.list(self.source["id"])
        self.assertEqual(self.store.all(), [])
        self.provider.assert_not_called()
        batch = self.topics()
        self.assertEqual(len(batch["output"]["topics"]), 3)
        self.assertEqual(batch["items"], [])
        self.service.get(batch["id"])
        self.assertEqual(self.provider.call_count, 1)
        invalid = self.inputs(stage="draft", batch=batch)
        invalid["topic_id"] = "invented"
        with self.assertRaises(ValueError): self.service.prepare(invalid)
        invalid["topic_batch_id"] = None
        with self.assertRaises(ValueError): self.service.prepare(invalid)

    def test_long_post_common_editor_round_trip_revision_copy_duplicate_restart_export_and_exact_provenance(self):
        batch = self.draft()
        self.assertEqual(batch["status"], "complete", batch)
        draft = self.store.get(batch["items"][0]["draft_id"])
        self.assertEqual(draft["format"], "long_post")
        self.assertGreater(len(draft["text"]), 280)
        self.assertIsNone(draft["session_id"])
        self.assertEqual(draft["source_snapshot"]["selected_topic"], batch["selected_topic"])
        exact = "My edited Long Post.\r\n" + ("Exact personal wording 😀. " * 500)
        saved = self.store.save(draft["id"], {"revision": 1, "text": exact})
        with self.assertRaises(BlockingIOError): self.store.save(draft["id"], {"revision": 1, "text": "Stale."})
        with self.assertRaises(BlockingIOError): self.store.duplicate(draft["id"], {"revision": 1})
        duplicate = self.store.duplicate(draft["id"], {"revision": 2})
        reopened = Database(self.path)
        self.assertEqual(WritingStore(reopened).get(draft["id"]), saved)
        self.assertEqual(WritingStore(reopened).get(duplicate["id"])["text"], exact)
        self.assertEqual(duplicate["source_snapshot"], draft["source_snapshot"])
        self.assertEqual(duplicate["candidate_mode"], "offline")
        self.assertIn("NOT AI-written", duplicate["candidate_rationale"])
        for t in draft["source_snapshot"]["post_evidence"]:
            original = next(o for o in self.before["turns"] if o["id"] == t["id"])
            self.assertEqual(original["text"][t["start"]:t["end"]], t["quote"])
            self.assertEqual(original["created_at"], t["created_at"])
        self.assertEqual(reopened.get_conversation(self.source["id"]), self.before)
        self.assertEqual(len(reopened.export()["long_post_generations"]), 2)
        self.assertEqual(len(WritingStore(reopened).all()), 2)
        with self.assertRaises(ValueError): self.store.save(draft["id"], {"revision": 2, "text": "x" * 20001})

    def test_idempotency_double_click_and_pending_restart_never_dispatch_twice(self):
        entered, release = threading.Event(), threading.Event()
        def delayed(*args):
            entered.set()
            self.assertTrue(release.wait(10))
            return long.scripted(*args)
        self.provider.side_effect = delayed
        data = self.data()
        with ThreadPoolExecutor(2) as pool:
            first = pool.submit(self.service.generate, data)
            self.assertTrue(entered.wait(10))
            self.assertEqual(self.service.generate(data)["status"], "pending")
            fresh = LongPosts(Database(self.path), mock_provider=self.provider)
            self.assertEqual(fresh.get(data["request_id"])["status"], "pending")
            release.set()
            self.assertEqual(first.result()["status"], "complete")
        self.assertEqual(self.service.generate(data)["status"], "complete")
        self.assertEqual(self.provider.call_count, 1)

    def test_strict_requests_changed_selection_and_same_id_mismatch_are_rejected(self):
        data = self.data()
        for mutation in ({"extra": True}, {"allow_external": 1}, {"context_sha256": "bad"}):
            with self.assertRaises((ValueError, BlockingIOError)): self.service.generate({**data, **mutation})
        self.topics()
        changed = self.inputs()
        changed["guidance"] = "Different guidance."
        with self.assertRaises(BlockingIOError): self.service.generate(self.data(changed))
        selected = copy.deepcopy(data)
        selected["source"]["selections"][0]["end"] -= 1
        with self.assertRaises(BlockingIOError): self.service.generate(selected)

    def test_source_permission_not_memory_or_build_and_assistant_messages_cannot_supply_content(self):
        self.revoke()
        with self.assertRaises((ValueError, PermissionError, BlockingIOError)): self.service.prepare(self.inputs())
        self.provider.assert_not_called()
        self.source = self.sources.authorize(self.source["id"], {"revision": 2, "allow_content": True})
        data = self.inputs()
        assistant = self.before["turns"][1]
        data["source"]["selections"] = [{"turn_id": assistant["id"], "start": 0, "end": len(assistant["text"]),
                                         "expected_text_sha256": text_hash(assistant["text"])}]
        with self.assertRaises(ValueError): self.service.prepare(data)

    def test_revocation_during_topic_generation_discards_result_and_retry_never_resends(self):
        data = self.data()
        def revoked(*args):
            self.revoke()
            return long.scripted(*args)
        self.provider.side_effect = revoked
        result = self.service.generate(data)
        self.assertEqual(result["status"], "failed")
        self.assertIsNone(result["output"])
        self.assertEqual(self.store.all(), [])
        self.assertEqual(self.provider.call_count, 1)

    def test_revocation_during_drafting_preserves_topics_but_saves_no_draft(self):
        topics = self.topics()
        data = self.data(self.inputs(stage="draft", batch=topics), identifier="draft-request")
        self.provider.side_effect = lambda *args: (self.revoke(), long.scripted(*args))[1]
        self.assertEqual(self.service.generate(data)["status"], "failed")
        self.assertEqual(self.store.all(), [])
        self.assertEqual(self.service.get(topics["id"])["status"], "complete")

    def test_changed_guidance_or_style_revision_invalidates_chosen_topic_and_exact_consent(self):
        self.sources.save_preferences({"revision": 0, "enabled": True, "text": "Keep my pauses.",
            "conversation_id": self.source["id"], "authorization_revision": 1})
        inputs = self.inputs()
        inputs["source"]["preference_revision"] = 1
        topics = self.service.generate(self.data(inputs))
        draft_inputs = copy.deepcopy(inputs)
        draft_inputs.update(stage="draft", topic_batch_id=topics["id"], topic_id=topics["output"]["topics"][0]["id"])
        reviewed = self.data(draft_inputs, identifier="draft-request")
        self.sources.save_preferences({"revision": 1, "enabled": False, "text": "", "conversation_id": None, "authorization_revision": None})
        with self.assertRaises(BlockingIOError): self.service.generate(reviewed)
        changed = self.inputs(stage="draft", batch=topics)
        changed["guidance"] = "New instructions"
        with self.assertRaises(BlockingIOError): self.service.prepare(changed)

    def test_insufficient_material_is_honest_and_never_creates_excerpt_as_ai_draft(self):
        data = self.inputs()
        data["source"]["selections"] = data["source"]["selections"][:1]
        result = self.service.generate(self.data(data, identifier="insufficient-request"))
        self.assertEqual(result["status"], "insufficient")
        self.assertEqual(result["items"], [])
        topics = self.topics()
        self.provider.side_effect = lambda *args: {"outcome": "insufficient", "explanation": "Not enough detail for this topic.", "text": "", "source_quotes": []}
        result = self.service.generate(self.data(self.inputs(stage="draft", batch=topics), identifier="small-draft"))
        self.assertEqual(result["status"], "insufficient")
        self.assertEqual(self.store.all(), [])

    def test_validation_rejects_duplicate_angles_fabricated_evidence_wrong_topic_and_partial_outputs(self):
        context = self.service.prepare(self.inputs())
        valid = long.scripted("topics", context["source"], context["guidance"], None)
        variants = []
        duplicate = copy.deepcopy(valid); duplicate["topics"][1]["angle"] = duplicate["topics"][0]["angle"]; variants.append(duplicate)
        invented = copy.deepcopy(valid); invented["topics"][0]["source_quote"] = "I launched ten companies."; variants.append(invented)
        same_quote = copy.deepcopy(valid); same_quote["topics"][1]["source_quote"] = same_quote["topics"][0]["source_quote"]; variants.append(same_quote)
        two = copy.deepcopy(valid); two["topics"].pop(); variants.append(two)
        for result in variants:
            with self.assertRaises(ValueError): long.validate(result, context)
        topics = self.topics()
        context = self.service.prepare(self.inputs(stage="draft", batch=topics))
        result = long.scripted("draft", context["source"], context["guidance"], context["selected_topic"])
        result["source_quotes"] = [PASSAGES[0]]
        with self.assertRaises(ValueError): long.validate(result, context)
        result["text"] = "Too short."
        with self.assertRaises(ValueError): long.validate(result, context)
        with self.assertRaises(ValueError): long.validate({"outcome":"insufficient","explanation":"No.","text":"Partial","source_quotes":[]}, context)

    def test_failed_output_transaction_saves_nothing_and_no_automatic_retry(self):
        topics = self.topics()
        inputs = self.inputs(stage="draft", batch=topics)
        data = self.data(inputs, identifier="failed-draft")
        with patch.object(long, "insert_draft", side_effect=RuntimeError("Synthetic disk failure")):
            result = self.service.generate(data)
        self.assertEqual(result["status"], "failed")
        self.assertEqual(self.store.all(), [])
        calls = self.provider.call_count
        self.assertEqual(self.service.generate(data)["status"], "failed")
        self.assertEqual(self.provider.call_count, calls)

    def test_message_and_topic_lineage_are_immutable_and_foreign_keys_remain_valid(self):
        batch = self.draft()
        draft = self.store.get(batch["items"][0]["draft_id"])
        with self.db.connect() as con:
            for sql in ("UPDATE long_post_drafts SET source_quote='fake'", "UPDATE long_post_drafts SET format='x'",
                        "UPDATE long_post_batches SET selected_topic_json='{}'", "UPDATE long_post_batches SET output_json='{}'",
                        "UPDATE long_post_selections SET quote='fake'", "DELETE FROM long_post_selections"):
                with self.assertRaises(sqlite3.IntegrityError): con.execute(sql)
            with self.assertRaises(sqlite3.IntegrityError):
                con.execute("DELETE FROM conversation_turns WHERE id=?", (self.source["turns"][0]["id"],))
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)
            self.assertEqual(con.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(con.execute("PRAGMA foreign_key_check").fetchall(), [])
        self.assertEqual(draft["revision"], 1)

    def test_http_topic_draft_editor_export_strict_json_and_offline_routes(self):
        from http.server import ThreadingHTTPServer
        from tools.serve_shared_writing import make_handler
        server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.db, long_posts=self.service))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close); self.addCleanup(server.shutdown)
        request = lambda path, **kw: shared_tests.SharedWritingTests.request(self, server, path, **kw)
        base = "/api/posts/brain-dumps/saved-brain-dump/long-posts"
        self.assertEqual(request("/long-posts.js")[0], 200)
        inputs = self.inputs()
        status, reviewed = request(base + "/prepare", method="POST", data=inputs)
        self.assertEqual(status, 200)
        status, topics = request("/api/long-posts", method="POST", data=self.data(inputs))
        self.assertEqual(status, 200)
        status, draft = request("/api/long-posts", method="POST", data=self.data(self.inputs(stage="draft", batch=topics), identifier="http-draft"))
        self.assertEqual(status, 200)
        identifier = draft["items"][0]["draft_id"]
        self.assertEqual(request("/api/writing/" + identifier)[0], 200)
        self.assertEqual(request("/api/writing/" + identifier, method="PATCH", data={"revision":1,"text":"Edited long text. " * 100})[0], 200)
        self.assertEqual(request("/api/writing/" + identifier + "/duplicate", method="POST", data={"revision":2})[0], 201)
        self.assertEqual(len(request("/api/export")[1]["long_post_generations"]), 2)
        self.assertEqual(request("/api/long-posts", method="POST", raw='{"stage":"topics","stage":"draft"}')[0], 400)
        self.assertEqual(request("/api/long-posts", method="POST", data=self.data(), origin="https://evil.example")[0], 403)
        self.assertEqual(request(base)[0], 200)
        self.assertEqual(request("/api/conversations", method="POST", data={})[0], 403)

    def test_one_saved_user_message_can_support_three_distinct_topic_angles_without_copying_sources(self):
        with self.db.connect() as con:
            con.execute("UPDATE conversation_turns SET text=? WHERE id=?", ("\\n\\n".join(PASSAGES), self.source["turns"][0]["id"]))
        self.source = self.sources.authorize(self.source["id"], {"revision":1,"allow_content":True})
        inputs = self.inputs()
        inputs["source"]["selections"] = inputs["source"]["selections"][:1]
        self.provider.side_effect = lambda stage, source, guide, topic: long.scripted("topics", {"selections":[{"quote":p} for p in PASSAGES]}, guide, topic)
        batch = self.service.generate(self.data(inputs))
        self.assertEqual(batch["status"], "complete")
        self.assertEqual(len(batch["output"]["topics"]), 3)
        self.assertEqual(len(batch["source"]["selections"]), 1)
        self.assertEqual(self.db.list_sessions(), [])


class LongMigrationTests(unittest.TestCase):
    def test_populated_v9_addition_preserves_ten_drafts_build_checkpoints_permissions_and_original_schema(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "populated.sqlite3"
            with patch("src.db.migrate_long_writing"):
                db = Database(path)
            long_seed(db)
            db.create_session({"id":"daily","date":"2026-10-21","title":"Synthetic","raw_brain_dump":"Original test words.","networking_input":""})
            originals = [WritingStore(db).create("daily", {"format":"x","source_kind":"raw_session","source_quote":"Original test words."}) for _ in range(10)]
            ConversationWritingSources(db).authorize("saved-brain-dump", {"revision":0,"allow_content":True})
            with db.connect() as con:
                con.execute("INSERT INTO build_projects(id,name,created_at,updated_at,git_authorization_revision,codex_authorization_revision) VALUES('build','Synthetic','then','then',7,11)")
                con.execute("INSERT INTO connected_sources(id,source_key,kind,label,permissions,registered_at,updated_at) VALUES('fixture-source','synthetic-source','codex','Synthetic source','{}','then','then')")
                con.execute("INSERT INTO connected_source_projects VALUES('fixture-source','build','then')")
                con.execute("INSERT INTO connected_codex_checkpoints(source_id,thread_id,revision,version,byte_offset,line_number,file_identity,anchor_hash,header_hash,checked_at,isolation_version,segment_state_version,segment_id) VALUES('fixture-source','fixture-thread',11,1,321,7,'identity','anchor','header','then',2,1,'segment')")
                before = fingerprint(con)
                owned = {name: before["tables"][name] for name in ("writing_drafts","conversation_writing_drafts","posts_conversation_authorizations")}
            migrated = SharedWritingDatabase(path)
            with migrated.connect() as con:
                after = fingerprint(con)
                assert_preserved(before, after)
                for name, value in owned.items(): self.assertEqual(after["tables"][name], value)
                for name, obj in before["objects"].items(): self.assertEqual(after["objects"][name], obj)
                self.assertEqual(con.execute("SELECT version FROM posts_storage_features WHERE name='long_posts'").fetchone()[0], 1)
            for draft in originals: self.assertEqual(WritingStore(migrated).get(draft["id"]), draft)
            WritingStore(migrated).save(originals[0]["id"], {"revision":1,"text":"Still editable."})
            with migrated.connect() as con:
                with self.assertRaises(sqlite3.DatabaseError): con.execute("UPDATE conversation_turns SET text='changed'")
                with self.assertRaises(sqlite3.DatabaseError): con.execute("UPDATE build_projects SET name='changed'")

    def test_failed_additive_migration_rolls_back_and_can_retry_without_rebuilding_old_tables(self):
        with tempfile.TemporaryDirectory() as folder:
            with patch("src.db.migrate_long_writing"):
                db = Database(Path(folder) / "rollback.sqlite3")
            with db.connect() as con: before = fingerprint(con)
            with patch.object(long, "STATEMENTS", long.STATEMENTS[:2] + ["SELECT missing_migration_column"]):
                with self.assertRaises(sqlite3.OperationalError):
                    with db.connect() as con: long.migrate(con)
            with db.connect() as con: self.assertEqual(fingerprint(con), before)
            with db.connect() as con: long.migrate(con)
            with db.connect() as con: long.migrate(con)
