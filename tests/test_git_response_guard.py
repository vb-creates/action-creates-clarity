"""Deterministic offline races at actual HTTPS transmission and reply persistence."""

import io
import json
import os
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from contextlib import closing
from unittest.mock import patch

from src.build_git_context import build_git_context_for_conversation, revoke_project_repository
from src.db import Database, new_id, now
from src.git_response_guard import GitAuthorizationChanged, GitResponseAuthorization, git_authorization_fence
from src.processing import call_conversation_response, retry_conversation_turn, submit_conversation_turn


class SyntheticSocket:
    """Exercise stdlib HTTP framing without connecting a real socket."""
    def __init__(self, reply="Verified fictional Git metadata; outcomes remain unverified.", status=200):
        body = json.dumps({"status": "completed", "output": [{"type": "message", "status": "completed", "content": [{
            "type": "output_text", "text": json.dumps({"reply": reply, "ready_to_finalize": False, "tentative_summary": None}),
        }]}]}).encode()
        self.response = f"HTTP/1.1 {status} Synthetic\r\nContent-Length: {len(body)}\r\nConnection: close\r\n".encode()
        if status == 302:
            self.response += b"Location: https://example.invalid/redirect\r\n"
        self.response += b"\r\n" + body
        self.sent = []
        self.connected = threading.Event()
        self.connect_release = threading.Event()
        self.connect_release.set()
        self.sending_body = threading.Event()
        self.send_release = threading.Event()
        self.send_release.set()
        self.generating = threading.Event()
        self.response_release = threading.Event()
        self.response_release.set()

    def connect(self, connection):
        self.connected.set()
        if not self.connect_release.wait(10):
            raise AssertionError("Synthetic connection was not released")
        connection.sock = self

    def sendall(self, data):
        if b"conversation_context" in data:
            self.sending_body.set()
            if not self.send_release.wait(10):
                raise AssertionError("Synthetic transmission was not released")
        self.sent.append(data)

    def makefile(self, *args, **kwargs):
        self.generating.set()
        if not self.response_release.wait(10):
            raise AssertionError("Synthetic generation was not released")
        return io.BytesIO(self.response)

    def close(self):
        pass

    def payload(self):
        return json.loads(next(data for data in self.sent if b"conversation_context" in data))


class GitResponseGuardTests(unittest.TestCase):
    def setUp(self):
        root = Path(__file__).resolve().parents[1] / ".test-tmp"
        root.mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(prefix="git-response-guard-", dir=root)
        self.addCleanup(self.temp.cleanup)
        self.db = Database(Path(self.temp.name) / "synthetic.sqlite3")
        self.project = new_id()
        stamp = now()
        with self.db.connect() as con:
            con.execute("INSERT INTO build_projects(id,name,description,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                        (self.project, "Fictional project", "Synthetic authorization tests only.", "active", stamp, stamp))
        self.repository = Path(self.temp.name) / "fictional-repository"
        self.repository.mkdir()
        grant = self.db.grant_project_git_authorization(self.project, str(self.repository), 0)
        self.source = grant["source_id"]
        self._snapshot(1)
        self.conversation = self._conversation()
        self.environment = patch.dict(os.environ, {"OPENAI_API_KEY": "synthetic-placeholder", "SOCIALDATA_API_KEY": "", "ACC_AI_MODE": "auto"})
        self.environment.start()
        self.addCleanup(self.environment.stop)
        self.proxies = patch("urllib.request.getproxies", return_value={})
        self.proxies.start()
        self.addCleanup(self.proxies.stop)

    def _conversation(self):
        return self.db.create_conversation({"id": new_id(), "date": "2026-10-13", "title": "Fictional project"},
                                           purpose="build_project", project_id=self.project)

    def _snapshot(self, revision, branch="main"):
        stamp = now()
        with self.db.git_capture_write(self.source, revision):
            snapshot = self.db.store_connected_snapshot(self.source, {
                "repository": {"branch": branch, "detached_head": False, "head_commit": "a" * 40,
                               "latest_commit": {"hash": "a" * 40, "message": "Reported fictional change", "timestamp": stamp}},
                "working_tree": {"clean": True, "changes": [], "change_count": 0},
            }, "local_git_status")
            self.db.store_connected_context_item(self.source, self.project, "repository", "observation", "unknown",
                                                 "Verified fictional metadata only.", 1.0, [snapshot["id"]])
            self.db.record_project_git_capture(self.source, success=True, snapshot_id=snapshot["id"], authorization_revision=revision)

    def _run(self, conversation=None):
        return submit_conversation_turn(self.db, (conversation or self.conversation)["id"], "What is this project's direction?", "text")

    def _worker(self, action=None):
        results, errors = [], []
        def run():
            try:
                results.append((action or self._run)())
            except Exception as error:
                errors.append(error)
        worker = threading.Thread(target=run)
        worker.start()
        return worker, results, errors

    def _join(self, worker):
        worker.join(10)
        self.assertFalse(worker.is_alive())

    def _assert_rejected(self, conversation=None):
        saved = self.db.get_conversation((conversation or self.conversation)["id"])
        self.assertEqual(saved["status"], "response_failed")
        self.assertEqual([turn["speaker"] for turn in saved["turns"]], ["user"])
        self.assertEqual(saved["response_failure_diagnostic"]["kind"], "authorization_changed")
        self.assertNotIn("Verified fictional", json.dumps(saved))

    def test_authorized_request_sends_attributed_evidence_and_saves_exactly_one_reply(self):
        socket = SyntheticSocket()
        with patch("http.client.HTTPSConnection.connect", lambda connection: socket.connect(connection)):
            result = self._run()
        payload = socket.payload()
        connected = json.loads(payload["input"][1]["content"])["conversation_context"]["build_context"]["connected_git"]
        self.assertEqual(connected["git"]["branch"], "main")
        self.assertNotIn("_authorization", json.dumps(payload))
        self.assertNotIn(str(self.repository), json.dumps(payload))
        self.assertEqual([turn["speaker"] for turn in result["conversation"]["turns"]], ["user", "assistant"])

    def test_revocation_after_preparation_before_dispatch_sends_nothing(self):
        original = build_git_context_for_conversation
        def revoke_after_summary(db, conversation):
            evidence = original(db, conversation)
            revoke_project_repository(db, self.project)
            return evidence
        with patch("src.processing.build_git_context_for_conversation", side_effect=revoke_after_summary), patch(
            "http.client.HTTPSConnection.connect"
        ) as connection:
            with self.assertRaisesRegex(RuntimeError, "Repository access changed"):
                self._run()
        connection.assert_not_called()
        self._assert_rejected()

    def test_revocation_during_connection_setup_is_checked_at_actual_send(self):
        socket = SyntheticSocket()
        socket.connect_release.clear()
        with patch("http.client.HTTPSConnection.connect", lambda connection: socket.connect(connection)):
            worker, _, errors = self._worker()
            try:
                self.assertTrue(socket.connected.wait(10))
                revoke_project_repository(self.db, self.project)
            finally:
                socket.connect_release.set()
                self._join(worker)
        self.assertEqual(socket.sent, [])
        self.assertEqual(len(errors), 1)
        self._assert_rejected()

    def test_disconnect_waits_for_transmission_but_not_provider_generation_across_db_instances(self):
        other = Database(self.db.path)  # Construct before a conversation is in flight.
        socket = SyntheticSocket()
        socket.send_release.clear()
        socket.response_release.clear()
        started, disconnected = threading.Event(), threading.Event()
        def disconnect():
            started.set()
            revoke_project_repository(other, self.project)
            disconnected.set()
        with patch("http.client.HTTPSConnection.connect", lambda connection: socket.connect(connection)):
            worker, _, errors = self._worker()
            revoker = None
            try:
                self.assertTrue(socket.sending_body.wait(10))
                revoker = threading.Thread(target=disconnect)
                revoker.start()
                self.assertTrue(started.wait(10))
                self.assertFalse(disconnected.is_set())
                # The transmission fence is not a SQLite write transaction.
                with self.db.connect() as con:
                    con.execute("UPDATE build_projects SET description=? WHERE id=?", ("Synthetic concurrent write.", self.project))
                socket.send_release.set()
                self.assertTrue(socket.generating.wait(10))
                self.assertTrue(disconnected.wait(10))
                self.assertFalse(socket.response_release.is_set())
            finally:
                socket.send_release.set()
                socket.response_release.set()
                self._join(worker)
                if revoker:
                    self._join(revoker)
        self.assertEqual(len(errors), 1)
        self._assert_rejected()

    def test_revocation_during_generation_rejects_reply_and_retry_uses_fresh_authorization(self):
        socket = SyntheticSocket()
        socket.response_release.clear()
        with patch("http.client.HTTPSConnection.connect", lambda connection: socket.connect(connection)):
            worker, _, errors = self._worker()
            try:
                self.assertTrue(socket.generating.wait(10))
                revoke_project_repository(self.db, self.project)
                grant = self.db.grant_project_git_authorization(self.project, str(self.repository), 2)
                self._snapshot(grant["authorization_revision"], "fresh-authorization")
            finally:
                socket.response_release.set()
                self._join(worker)
        self.assertEqual(len(errors), 1)
        self._assert_rejected()
        fresh = SyntheticSocket()
        with patch("http.client.HTTPSConnection.connect", lambda connection: fresh.connect(connection)):
            result = retry_conversation_turn(self.db, self.conversation["id"])
        connected = json.loads(fresh.payload()["input"][1]["content"])["conversation_context"]["build_context"]["connected_git"]
        self.assertEqual(connected["git"]["branch"], "fresh-authorization")
        self.assertEqual([turn["speaker"] for turn in result["conversation"]["turns"]], ["user", "assistant"])

    def test_two_concurrent_generations_are_both_invalidated_without_duplicate_replies(self):
        other = self._conversation()
        sockets = [SyntheticSocket(), SyntheticSocket()]
        for socket in sockets:
            socket.response_release.clear()
        sockets_lock = threading.Lock()
        assigned = []
        def connect(connection):
            with sockets_lock:
                socket = sockets[len(assigned)]
                assigned.append(socket)
            socket.connect(connection)
        with patch("http.client.HTTPSConnection.connect", connect):
            workers = [self._worker(), self._worker(lambda: self._run(other))]
            try:
                for socket in sockets:
                    self.assertTrue(socket.generating.wait(10))
                revoke_project_repository(self.db, self.project)
            finally:
                for socket in sockets:
                    socket.response_release.set()
                for worker, _, _ in workers:
                    self._join(worker)
        for _, results, errors in workers:
            self.assertEqual(results, [])
            self.assertEqual(len(errors), 1)
        self._assert_rejected()
        self._assert_rejected(other)

    def test_provider_failure_after_revoke_retry_has_no_git_evidence_or_cached_token(self):
        socket = SyntheticSocket(status=429)
        socket.response_release.clear()
        with patch("http.client.HTTPSConnection.connect", lambda connection: socket.connect(connection)):
            worker, _, errors = self._worker()
            try:
                self.assertTrue(socket.generating.wait(10))
                revoke_project_repository(self.db, self.project)
            finally:
                socket.response_release.set()
                self._join(worker)
        self.assertEqual(len(errors), 1)
        saved = self.db.get_conversation(self.conversation["id"])
        self.assertEqual(saved["response_failure_diagnostic"]["response"]["stage"], "provider_http")
        body = SyntheticSocket("I cannot verify the repository while access is revoked.").response.split(b"\r\n\r\n", 1)[1]
        with patch("urllib.request.urlopen", return_value=io.BytesIO(body)) as send:
            result = retry_conversation_turn(self.db, self.conversation["id"])
        connected = json.loads(json.loads(send.call_args.args[0].data)["input"][1]["content"])["conversation_context"]["build_context"]["connected_git"]
        self.assertIsNone(connected["git"])
        self.assertFalse(connected["authorized"])
        self.assertEqual(len(result["conversation"]["turns"]), 2)

    def test_old_response_and_error_cannot_overwrite_a_newer_conversation_attempt(self):
        socket = SyntheticSocket()
        socket.response_release.clear()
        with patch("http.client.HTTPSConnection.connect", lambda connection: socket.connect(connection)):
            worker, _, errors = self._worker()
            try:
                self.assertTrue(socket.generating.wait(10))
                self.db.mark_conversation_response_failed(self.conversation["id"], {"kind": "synthetic_failure"})
                self.db.begin_conversation_retry(self.conversation["id"])
                fresh = self.db.get_conversation(self.conversation["id"])
                expected = {"attempt_id": fresh["response_attempt_id"], "user_turn_id": fresh["turns"][-1]["id"]}
                self.db.save_conversation_assistant_turn(self.conversation["id"], "A newer authorized response.",
                                                         git_authorization=GitResponseAuthorization(self.db, self.project, self.source, 1),
                                                         expected_response=expected)
            finally:
                socket.response_release.set()
                self._join(worker)
        self.assertEqual(len(errors), 1)
        current = self.db.get_conversation(self.conversation["id"])
        self.assertEqual(current["status"], "active")
        self.assertIsNone(current["response_failure_diagnostic"])
        self.assertEqual([turn["text"] for turn in current["turns"] if turn["speaker"] == "assistant"], ["A newer authorized response."])

    def test_atomic_persistence_rejects_revoked_revision_and_wrong_project(self):
        self.db.start_conversation_turn(self.conversation["id"], "Synthetic question.", "text")
        authorization = GitResponseAuthorization(self.db, self.project, self.source, 1)
        revoke_project_repository(self.db, self.project)
        with self.assertRaises(PermissionError):
            self.db.save_conversation_assistant_turn(self.conversation["id"], "Must never be saved.", git_authorization=authorization)
        self.db.grant_project_git_authorization(self.project, str(self.repository), 2)
        wrong = GitResponseAuthorization(self.db, "other-project", self.source, 3)
        with self.assertRaises(PermissionError):
            self.db.save_conversation_assistant_turn(self.conversation["id"], "Must never be saved.", git_authorization=wrong)
        self.assertEqual(len(self.db.get_conversation(self.conversation["id"])["turns"]), 1)

    def test_redirect_does_not_dispatch_again_or_use_an_unfenced_transport(self):
        socket = SyntheticSocket(status=302)
        with patch("http.client.HTTPSConnection.connect", lambda connection: socket.connect(connection)) as connect, patch("urllib.request.urlopen") as fallback:
            with self.assertRaises(RuntimeError):
                self._run()
        self.assertEqual(len(socket.sent), 2)
        fallback.assert_not_called()
        saved = self.db.get_conversation(self.conversation["id"])
        self.assertEqual(saved["response_failure_diagnostic"]["response"]["http_status"], 302)

    def test_unfenced_evidence_is_rejected_and_offline_response_does_not_use_it(self):
        def missing_token(db, conversation):
            result = build_git_context_for_conversation(db, conversation)
            result.pop("_authorization")
            return result
        with patch("src.processing.build_git_context_for_conversation", side_effect=missing_token), patch("urllib.request.urlopen") as send:
            with self.assertRaises(RuntimeError):
                self._run()
        send.assert_not_called()
        with patch("src.processing.ai_enabled", return_value=False), patch("http.client.HTTPSConnection.connect") as connect:
            result = retry_conversation_turn(self.db, self.conversation["id"])
        connect.assert_not_called()
        self.assertIn("Offline mode", result["response"]["reply"])

    def test_direct_provider_call_cannot_bypass_the_git_fence(self):
        with patch("urllib.request.urlopen") as send:
            with self.assertRaises(GitAuthorizationChanged):
                call_conversation_response(self.conversation, {"build_context": {"connected_git": {"git": {"branch": "main"}}}})
        send.assert_not_called()

    def test_each_permission_mutation_shares_the_transmission_fence(self):
        actions = [
            lambda: self.db.set_connected_source_status(self.source, "revoked"),
            lambda: self.db.register_connected_source(f"git:build:{self.project}", "local_git", "Synthetic source",
                                                      {"read_only": True, "scopes": ["repository_metadata"]}),
            lambda: self.db.grant_project_git_authorization(self.project, str(self.repository),
                                                            self.db.get_project_git_authorization_revision(self.project)),
        ]
        for action in actions:
            with self.subTest(action=actions.index(action)):
                started, finished = threading.Event(), threading.Event()
                def mutate():
                    started.set()
                    action()
                    finished.set()
                with git_authorization_fence(self.db.path):
                    worker = threading.Thread(target=mutate)
                    worker.start()
                    self.assertTrue(started.wait(10))
                    self.assertFalse(finished.is_set())
                self._join(worker)
                self.assertTrue(finished.is_set())

    def test_concurrent_send_and_retry_do_not_duplicate_the_in_flight_user_turn(self):
        socket = SyntheticSocket()
        socket.response_release.clear()
        with patch("http.client.HTTPSConnection.connect", lambda connection: socket.connect(connection)):
            worker, results, errors = self._worker()
            try:
                self.assertTrue(socket.generating.wait(10))
                with self.assertRaises(BlockingIOError):
                    self._run()
                with self.assertRaises(BlockingIOError):
                    retry_conversation_turn(self.db, self.conversation["id"])
            finally:
                socket.response_release.set()
                self._join(worker)
        self.assertEqual(errors, [])
        self.assertEqual([turn["speaker"] for turn in results[0]["conversation"]["turns"]], ["user", "assistant"])

    def test_late_provider_error_cannot_fail_a_newer_retry_even_with_the_same_clock(self):
        socket = SyntheticSocket(status=429)
        socket.response_release.clear()
        with patch("src.db.now", return_value="2026-10-13T00:00:00+00:00"), patch(
            "http.client.HTTPSConnection.connect", lambda connection: socket.connect(connection)
        ):
            worker, _, errors = self._worker()
            try:
                self.assertTrue(socket.generating.wait(10))
                old = self.db.get_conversation(self.conversation["id"])
                self.db.mark_conversation_response_failed(self.conversation["id"], {"kind": "synthetic_failure"})
                fresh = self.db.begin_conversation_retry(self.conversation["id"])
                self.assertEqual(old["updated_at"], fresh["updated_at"])
                self.assertNotEqual(old["response_attempt_id"], fresh["response_attempt_id"])
            finally:
                socket.response_release.set()
                self._join(worker)
        self.assertEqual(len(errors), 1)
        current = self.db.get_conversation(self.conversation["id"])
        self.assertEqual(current["status"], "thinking")
        self.assertEqual(current["response_attempt_id"], fresh["response_attempt_id"])
        self.assertEqual(current["response_failure_diagnostic"]["kind"], "synthetic_failure")

    def test_additive_attempt_migration_preserves_legacy_connections_evidence_and_conversations(self):
        self.db.start_conversation_turn(self.conversation["id"], "Fictional stored words.", "text")
        self.db.save_conversation_assistant_turn(self.conversation["id"], "Fictional stored reply.")
        legacy_path = Path(self.temp.name) / "legacy.sqlite3"
        with self.db.connect() as original, closing(sqlite3.connect(legacy_path)) as legacy:
            original.backup(legacy)
            legacy.execute("ALTER TABLE conversation_sessions DROP COLUMN response_attempt_id")
            legacy.execute("ALTER TABLE build_projects DROP COLUMN git_authorization_revision")
            legacy.execute("ALTER TABLE connected_local_git_repositories DROP COLUMN last_capture_revision")
            legacy.execute("PRAGMA user_version=4")
            legacy.commit()
        migrated = Database(legacy_path)
        restarted = Database(legacy_path)
        self.assertEqual(restarted.get_connected_source(self.source)["status"], "active")
        self.assertIsNotNone(restarted.get_project_git_snapshot(self.project))
        conversation = migrated.get_conversation(self.conversation["id"])
        self.assertEqual(conversation["status"], "active")
        self.assertIsNone(conversation["response_attempt_id"])
        self.assertEqual([turn["text"] for turn in conversation["turns"]], ["Fictional stored words.", "Fictional stored reply."])


if __name__ == "__main__":
    unittest.main()
