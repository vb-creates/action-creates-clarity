"""Synthetic same-database Brain Dump/POSTS contracts; no real history or providers."""
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from src.db import Database
from src.posts import WritingStore
from src.writing_conversations import ConversationWritingSources, temporary_voice
import test_posts as writing


def seed(db, identifier="saved-brain-dump", v2=True):
    db.create_conversation({"id": identifier, "title": "Synthetic source, not founder material", "date": "2026-10-22"})
    with db.connect() as con:
        for index, speaker, text, method in (
            (1, "user", "I spent an hour sketching before I knew what to build.", "voice"),
            (2, "assistant", "You definitely launched a company with ten million customers.", "system"),
            (3, "user", "Maybe I should try a smaller sketch next time? I have not decided.", "text"),
            (4, "user", "One tester missed my save button. I moved it beside the editor.", "text"),
        ):
            con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at) VALUES(?,?,?,?,?,?,?)",
                        (identifier + "-turn-" + str(index), identifier, index, speaker, text, method, "2026-10-22T08:00:00+00:00"))
        if v2:
            # Minimal source-only V2 marker contract; no replacement V2 engine imported.
            con.execute("CREATE TABLE IF NOT EXISTS brain_dump_threads(conversation_id TEXT PRIMARY KEY REFERENCES conversation_sessions(id),version INTEGER NOT NULL DEFAULT 2,paused_at TEXT)")
            con.execute("INSERT INTO brain_dump_threads(conversation_id) VALUES(?)", (identifier,))


class ConversationWritingTests(unittest.TestCase):
    start_server = writing.WritingTests.start_server
    request = writing.WritingTests.request

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db = Database(Path(self.tmp.name) / "synthetic.sqlite3")
        seed(self.db)
        self.sources = ConversationWritingSources(self.db)

    def allow(self, revision=0):
        return self.sources.authorize("saved-brain-dump", {"revision": revision, "allow_content": True})

    def preference(self, source, **changes):
        return {"revision": 0, "enabled": True, "text": source["temporary_voice"]["guidance"],
                "conversation_id": source["id"], "authorization_revision": source["permission"]["revision"], **changes}

    def test_catalog_is_metadata_only_and_build_permission_never_grants_writing(self):
        build = self.db.get_or_create_build_exploration("2026-10-22")
        with self.db.connect() as con:
            con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at) VALUES('build-turn',?,1,'user','Do not read BUILD text','text','synthetic')", (build["id"],))
        with patch.object(self.db, "context", side_effect=AssertionError("No broad history")):
            catalog = self.sources.list()
            self.assertEqual([x["id"] for x in catalog], ["saved-brain-dump"])
            self.assertNotIn("text", json.dumps(catalog))
            source = self.sources.get("saved-brain-dump")
        self.assertEqual(source["kind"], "brain_dump_v2")
        self.assertEqual(source["turns"], [])
        self.assertIsNone(source["temporary_voice"])
        self.assertTrue(source["generation_enabled"])
        with self.assertRaises(KeyError):
            self.sources.authorize(build["id"], {"revision": 0, "allow_content": True})
        self.assertEqual(self.db.list_sessions(), [])

    def test_source_preserves_exact_user_identity_time_and_exploration_without_assistant_claims(self):
        before = self.db.get_conversation("saved-brain-dump")
        source = self.allow()
        actual = source["turns"]
        expected = [{k: t[k] for k in ("id", "conversation_id", "sequence", "text", "input_method", "created_at")}
                    for t in before["turns"] if t["speaker"] == "user"]
        self.assertEqual(actual, expected)
        voice = source["temporary_voice"]
        self.assertIn("must not become completed experiences", voice["guidance"])
        self.assertIn("Maybe I should", voice["guidance"])
        self.assertNotIn("ten million", json.dumps(source))
        for example in voice["examples"]:
            parent = next(t for t in actual if t["id"] == example["turn_id"])
            self.assertIn(example["quote"], parent["text"])
            self.assertEqual(example["created_at"], parent["created_at"])
        self.assertEqual(self.db.get_conversation("saved-brain-dump"), before)

    def test_content_consent_is_strict_revisioned_and_new_user_turns_require_renewal(self):
        for value in (1, "true", None):
            with self.subTest(value=value), self.assertRaises(ValueError):
                self.sources.authorize("saved-brain-dump", {"revision": 0, "allow_content": value})
        self.allow()
        with self.assertRaises(BlockingIOError):
            self.allow()
        with self.db.connect() as con:
            con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at) VALUES('new-user','saved-brain-dump',5,'user','New private thought','text','later')")
        stale = self.sources.get("saved-brain-dump")
        self.assertTrue(stale["needs_reauthorization"])
        self.assertEqual(stale["turns"], [])
        with self.assertRaises(BlockingIOError):
            self.sources.save_preferences({"revision": 0, "enabled": True, "text": "My words",
                "conversation_id": "saved-brain-dump", "authorization_revision": 1})
        self.assertEqual(len(self.allow(1)["turns"]), 4)

    def test_profile_opt_in_edit_reset_revocation_and_restart_are_independent(self):
        source = self.allow()
        self.assertFalse(self.sources.preferences()["enabled"])
        preference = self.sources.save_preferences(self.preference(source))
        self.assertTrue(preference["usable"])
        reopened = ConversationWritingSources(Database(self.db.path))
        self.assertEqual(reopened.preferences(), preference)
        corrected = reopened.save_preferences(self.preference(source, revision=1, text="Keep my questions. Prefer plain written sentences."))
        self.assertEqual(corrected["text"], "Keep my questions. Prefer plain written sentences.")
        with self.assertRaises(BlockingIOError):
            reopened.save_preferences(self.preference(source, revision=1))
        reset = reopened.save_preferences({"revision": 2, "enabled": False, "text": "", "conversation_id": None, "authorization_revision": None})
        self.assertFalse(reset["enabled"])
        self.assertEqual(reset["text"], "")
        self.assertTrue(reopened.get("saved-brain-dump")["permission"]["content_allowed"])
        reopened.save_preferences(self.preference(source, revision=3))
        revoked = reopened.authorize("saved-brain-dump", {"revision": 1, "allow_content": False})
        self.assertEqual(revoked["turns"], [])
        self.assertEqual(reopened.preferences()["text"], "")
        self.assertEqual(len(self.db.get_conversation("saved-brain-dump")["turns"]), 4)

    def test_no_profile_from_unapproved_source_or_edits_and_no_generation_schema_workaround(self):
        with self.assertRaises(ValueError):
            self.sources.save_preferences({"revision": 0, "enabled": True, "text": "Learn everything",
                "conversation_id": "saved-brain-dump", "authorization_revision": 1})
        with self.assertRaises(ValueError):
            self.sources.save_preferences({"revision": 0, "enabled": False, "text": "Retained private style",
                "conversation_id": None, "authorization_revision": None})
        self.allow()
        self.assertEqual(self.db.list_sessions(), [])
        with self.db.connect() as con:
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM writing_drafts").fetchone()[0], 0)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM writing_generation_batches").fetchone()[0], 0)
            self.assertEqual(con.execute("PRAGMA foreign_key_check").fetchall(), [])
            schema = con.execute("SELECT sql FROM sqlite_master WHERE name='writing_drafts'").fetchone()[0]
            self.assertIn("session_id TEXT NOT NULL", schema)

    def test_legacy_draft_and_phase4b_rows_unchanged_on_feature_init(self):
        self.db.create_session({"id": "legacy-source", "date": "2026-10-21", "title": "Synthetic", "raw_brain_dump": "Original words.", "networking_input": ""})
        draft = WritingStore(self.db).create("legacy-source", {"format": "x", "source_kind": "raw_session", "source_quote": "Original words."})
        with self.db.connect() as con:
            baseline = {table: [tuple(r) for r in con.execute("SELECT * FROM " + table)]
                        for table in ("conversation_sessions", "conversation_turns", "daily_sessions", "writing_drafts", "connected_codex_checkpoints", "build_projects")}
            con.execute("DROP TABLE posts_voice_preferences")
            con.execute("DROP TABLE posts_conversation_authorizations")
        Database(self.db.path)
        self.allow()
        with self.db.connect() as con:
            for table, rows in baseline.items():
                self.assertEqual([tuple(r) for r in con.execute("SELECT * FROM " + table)], rows, table)
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)
        self.assertEqual(WritingStore(self.db).get(draft["id"]), draft)

    def test_http_uses_strict_json_and_rejects_stale_or_inherited_permissions(self):
        server = self.start_server()
        def request(method, path, data=None):
            return self.request(server, path, data, method)
        status, catalog = request("GET", "/api/posts/brain-dumps")
        self.assertEqual(status, 200)
        self.assertEqual(catalog[0]["id"], "saved-brain-dump")
        status, source = request("POST", "/api/posts/brain-dumps/saved-brain-dump/permission", {"revision": 0, "allow_content": True})
        self.assertEqual(status, 200)
        self.assertEqual(len(source["turns"]), 3)
        self.assertEqual(request("POST", "/api/posts/brain-dumps/saved-brain-dump/permission", {"revision": 0, "allow_content": False})[0], 409)
        self.assertEqual(request("POST", "/api/posts/brain-dumps/saved-brain-dump/permission", {"revision": 1, "allow_content": True, "allow_external": True})[0], 400)
        self.assertEqual(request("GET", "/api/posts/voice-preferences")[0], 200)

    def test_recurring_language_and_exploration_are_evidence_linked_not_invented_traits(self):
        turns = [{"id": "first", "text": "I am still figuring it out. Maybe a smaller sketch?", "created_at": "one"},
                 {"id": "second", "text": "I am still figuring it out. I moved the save button.", "created_at": "two"}]
        voice = temporary_voice(turns)
        self.assertEqual(voice["exploratory_turn_ids"], ["first"])
        self.assertTrue(voice["recurring_phrases"])
        for phrase in voice["recurring_phrases"]:
            self.assertEqual(set(phrase["turn_ids"]), {"first", "second"})
            for turn in turns:
                self.assertIn(phrase["quote"].casefold(), turn["text"].casefold())
        self.assertIn("not enough repetition", temporary_voice(turns[:1])["guidance"])

    def test_invalid_v2_parent_cannot_be_presented_as_an_independent_brain_dump(self):
        with self.db.connect() as con:
            con.execute("UPDATE conversation_sessions SET status='finalized' WHERE id='saved-brain-dump'")
        with self.assertRaises(KeyError):
            self.sources.get("saved-brain-dump")
