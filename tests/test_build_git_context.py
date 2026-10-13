"""Offline end-to-end BUILD repository connection and capture regressions."""

import json
import io
import os
import subprocess
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from src.build_git_context import (
    authorize_project_repository, build_git_context_for_conversation, open_build_project,
    project_git_connection, refresh_project_git, revoke_project_repository,
)
from src.db import Database
from src.local_git_adapter import LocalGitSnapshotError, capture_local_git_snapshot, git_capture_budget
from src.processing import submit_conversation_turn
from src.server import make_handler


class BuildGitContextTests(unittest.TestCase):
    def setUp(self):
        root = Path(__file__).resolve().parents[1] / ".test-tmp"
        root.mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(prefix="build-git-context-", dir=root)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.db = Database(self.root / "fixture.sqlite3")
        self.project = self._project("Synthetic product")
        self.repository = self.root / "fixture-repository"
        self._git(self.root, "init", "-b", "main", str(self.repository))
        (self.repository / "README.md").write_text("Synthetic source.\n", encoding="utf-8")
        self._git(self.repository, "add", "README.md")
        self._git(self.repository, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-m", "Report fictional feature implemented")

    def _project(self, name):
        discussion = self.db.get_or_create_build_exploration("2026-10-13")
        self.db.start_conversation_turn(discussion["id"], "I want to develop a fictional local product.", "text")
        self.db.save_conversation_assistant_turn(discussion["id"], "What should this fictional product do?")
        return self.db.create_build_project_from_exploration(discussion["id"], name, "A synthetic repository integration test.")

    @staticmethod
    def _git(path, *args):
        return subprocess.run(["git", "-C", str(path), *args], check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)

    def _authorize(self):
        return authorize_project_repository(self.db, self.project["id"], str(self.repository), True)["git_connection"]

    def test_explicit_consent_is_required_and_opening_unconnected_project_never_discovers(self):
        with patch("src.build_git_context._authorized_git_root") as inspect_root:
            opened = open_build_project(self.db, self.project["id"])
            with self.assertRaises(ValueError):
                authorize_project_repository(self.db, self.project["id"], str(self.repository), False)
        inspect_root.assert_not_called()
        self.assertEqual(opened["git_connection"]["status"], "not_connected")
        self.assertEqual(self.db.list_connected_sources(), [])

    def test_authorization_capture_project_entry_refresh_and_snapshot_deduplication(self):
        connection = self._authorize()
        self.assertTrue(connection["authorized"])
        self.assertEqual(connection["status"], "ready")
        first_snapshot = self.db.get_project_git_connection(self.project["id"])["last_snapshot_id"]
        with patch("src.build_git_context.capture_local_git_snapshot", wraps=capture_local_git_snapshot) as capture:
            opened = open_build_project(self.db, self.project["id"])
        capture.assert_not_called()  # The just-completed check is reusable.
        self.assertEqual(opened["conversation"]["git_connection"], opened["git_connection"])
        with self.db.connect() as con:
            con.execute("UPDATE connected_local_git_repositories SET last_attempt_at=? WHERE project_id=?", ("2000-01-01T00:00:00+00:00", self.project["id"]))
        with patch("src.build_git_context.capture_local_git_snapshot", wraps=capture_local_git_snapshot) as capture:
            open_build_project(self.db, self.project["id"])
        capture.assert_called_once()
        self.assertEqual(self.db.get_project_git_connection(self.project["id"])["last_snapshot_id"], first_snapshot)
        with self.db.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM connected_source_snapshots").fetchone()[0], 1)

    def test_relevant_turn_refreshes_actual_changes_and_source_attribution_is_bounded(self):
        self._authorize()
        (self.repository / "README.md").write_text("A synthetic changed file with a different size.\n", encoding="utf-8")
        with self.db.connect() as con:
            con.execute("UPDATE connected_local_git_repositories SET last_attempt_at=? WHERE project_id=?", ("2000-01-01T00:00:00+00:00", self.project["id"]))
        self.db.start_conversation_turn(self.project["conversation"]["id"], "Where are we with repository development?", "text")
        conversation = self.db.get_conversation(self.project["conversation"]["id"])
        context = build_git_context_for_conversation(self.db, conversation)
        self.assertEqual(context["source"]["kind"], "local_git")
        self.assertTrue(context["captured_at"])
        self.assertTrue(context["last_verified_at"])
        self.assertEqual(context["git"]["branch"], "main")
        self.assertEqual(context["git"]["working_tree"]["changes"][0]["paths"], ["README.md"])
        self.assertNotIn(str(self.repository), json.dumps(context))
        self.assertLess(len(json.dumps(context)), 12000)
        self.assertIn("not verified implementation", " ".join(context["limitations"]))

    def test_non_development_turn_does_not_spawn_git_and_other_projects_have_no_evidence(self):
        self._authorize()
        self.db.start_conversation_turn(self.project["conversation"]["id"], "I wonder who this product is for.", "text")
        with patch("src.build_git_context.capture_local_git_snapshot") as capture:
            context = build_git_context_for_conversation(self.db, self.db.get_conversation(self.project["conversation"]["id"]))
        capture.assert_not_called()
        self.assertIsNotNone(context["git"])
        other = self._project("Another fictional project")
        self.db.start_conversation_turn(other["conversation"]["id"], "What is the development status?", "text")
        isolated = build_git_context_for_conversation(self.db, self.db.get_conversation(other["conversation"]["id"]))
        self.assertEqual(isolated["status"], "not_connected")
        self.assertIsNone(isolated["git"])
        self.assertEqual(self.db.connected_context_for_project(other["id"]), [])

    def test_actual_capture_reaches_existing_responses_request_and_preserves_user_turn(self):
        connection = self._authorize()
        (self.repository / "README.md").write_text("Synthetic development change to report.\n", encoding="utf-8")
        with self.db.connect() as con:
            con.execute("UPDATE connected_local_git_repositories SET last_attempt_at=? WHERE project_id=?", ("2000-01-01T00:00:00+00:00", self.project["id"]))
        observed = []
        def provider(request, **options):
            payload = json.loads(request.data)
            evidence = json.loads(payload["input"][1]["content"])["conversation_context"]["build_context"]["connected_git"]
            observed.append(evidence)
            reply = "Git metadata shows branch " + evidence["git"]["branch"] + ". File changes do not verify feature outcomes or tests."
            return io.BytesIO(json.dumps({"status": "completed", "output": [{"type": "message", "content": [
                {"type": "output_text", "text": json.dumps({"reply": reply, "ready_to_finalize": False, "tentative_summary": None})},
            ]}]}).encode())
        words = "Where are we with repository development?"
        with patch.dict(os.environ, {"OPENAI_API_KEY": "synthetic-only-key", "ACC_AI_MODE": "auto"}), patch("src.processing.open_conversation_request", side_effect=provider):
            result = submit_conversation_turn(self.db, self.project["conversation"]["id"], words, "text")
        self.assertEqual(len(observed), 1)
        self.assertEqual(observed[0]["source"]["id"], connection["source_id"])
        self.assertEqual(observed[0]["git"]["working_tree"]["change_count"], 1)
        self.assertTrue(observed[0]["captured_at"])
        self.assertNotIn(str(self.repository), json.dumps(observed[0]))
        self.assertIn("branch main", result["response"]["reply"])
        self.assertEqual(result["conversation"]["turns"][-2]["text"], words)
        self.assertEqual(result["conversation"]["status"], "active")
        with self.db.connect() as con:
            for table in ("memories", "daily_sessions", "daily_build_actions"):
                self.assertEqual(con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0], 0)

    def test_revocation_excludes_saved_git_evidence_and_explicit_renewal_restores_access(self):
        self._authorize()
        revoked = revoke_project_repository(self.db, self.project["id"])["git_connection"]
        self.assertFalse(revoked["authorized"])
        self.db.start_conversation_turn(self.project["conversation"]["id"], "What changed in Git?", "text")
        with patch("src.build_git_context.capture_local_git_snapshot") as capture:
            context = build_git_context_for_conversation(self.db, self.db.get_conversation(self.project["conversation"]["id"]))
        capture.assert_not_called()
        self.assertIsNone(context["git"])
        self.assertIsNone(context["source"])
        self.assertTrue(self._authorize()["authorized"])

    def test_capture_failure_keeps_last_success_and_marks_previous_evidence_stale(self):
        old = self._authorize()
        self.db.start_conversation_turn(self.project["conversation"]["id"], "What is the current branch?", "text")
        with self.db.connect() as con:
            con.execute("UPDATE connected_local_git_repositories SET last_attempt_at=? WHERE project_id=?", ("2000-01-01T00:00:00+00:00", self.project["id"]))
        with patch("src.build_git_context.capture_local_git_snapshot", side_effect=LocalGitSnapshotError("Repository metadata is unavailable.")):
            context = build_git_context_for_conversation(self.db, self.db.get_conversation(self.project["conversation"]["id"]))
        self.assertEqual(context["status"], "failed")
        self.assertTrue(context["stale"])
        self.assertEqual(context["last_success_at"], old["last_success_at"])
        self.assertEqual(context["git"]["branch"], "main")
        self.assertEqual(self.db.get_project_git_connection(self.project["id"])["capture_error_kind"], "repository_unavailable")

    def test_missing_repository_returns_transparent_failure_without_discarding_core_conversation(self):
        self._authorize()
        moved = self.root / "moved-repository"
        self.repository.rename(moved)
        failed = refresh_project_git(self.db, self.project["id"], force=True)
        self.assertEqual(failed["status"], "failed")
        self.assertTrue(failed["last_success_at"])
        with patch("src.processing.ai_enabled", return_value=False):
            result = submit_conversation_turn(self.db, self.project["conversation"]["id"], "Where are we with development?", "text")
        self.assertEqual(result["conversation"]["status"], "active")
        self.assertEqual(result["conversation"]["git_connection"]["status"], "failed")

    def test_expired_capture_budget_and_reduced_permissions_fail_closed_before_execution(self):
        connection = self._authorize()
        with git_capture_budget(-1), patch("src.local_git_adapter.subprocess.run") as execution:
            with self.assertRaises(LocalGitSnapshotError):
                capture_local_git_snapshot(self.db, connection["source_id"])
        execution.assert_not_called()
        source = self.db.get_connected_source(connection["source_id"])
        self.db.register_connected_source(source["source_key"], "local_git", source["label"], {"read_only": True, "scopes": ["repository_metadata"]})
        with patch("src.build_git_context.capture_local_git_snapshot") as capture:
            state = refresh_project_git(self.db, self.project["id"], force=True)
        capture.assert_not_called()
        self.assertFalse(state["authorized"])

    def test_concurrent_capture_is_deduplicated_and_revocation_during_capture_is_not_undone(self):
        self._authorize()
        started, release = threading.Event(), threading.Event()
        def waiting_capture(db, source_id, **options):
            started.set()
            self.assertTrue(release.wait(5))
            return capture_local_git_snapshot(db, source_id, **options)
        with patch("src.build_git_context.capture_local_git_snapshot", side_effect=waiting_capture) as capture:
            worker = threading.Thread(target=refresh_project_git, args=(self.db, self.project["id"]), kwargs={"force": True})
            worker.start()
            self.assertTrue(started.wait(5))
            duplicate = refresh_project_git(self.db, self.project["id"], force=True)
            self.assertTrue(duplicate["capturing"])
            revoke_project_repository(self.db, self.project["id"])
            release.set()
            worker.join(5)
            self.assertFalse(worker.is_alive())
            capture.assert_called_once()
        self.assertFalse(project_git_connection(self.db, self.project["id"])["authorized"])

    def test_local_http_authorization_entry_refresh_revocation_and_origin_boundary(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.db))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f"http://127.0.0.1:{server.server_address[1]}"
        path = f"/api/build/projects/{self.project['id']}"
        def request(suffix="", payload=None, origin=None):
            headers = {"Content-Type": "application/json"}
            if origin:
                headers["Origin"] = origin
            req = urllib.request.Request(base + path + suffix, data=None if payload is None else json.dumps(payload).encode(), headers=headers)
            with urllib.request.urlopen(req) as response:
                return json.load(response)
        self.assertEqual(request()["git_connection"]["status"], "not_connected")
        with self.assertRaises(urllib.error.HTTPError) as rejected:
            request("/repository", {"repository_path": str(self.repository), "authorized": False})
        self.assertEqual(rejected.exception.code, 400)
        with self.assertRaises(urllib.error.HTTPError) as rejected:
            request("/repository", {"repository_path": str(self.repository), "authorized": True}, origin="https://untrusted.example")
        self.assertEqual(rejected.exception.code, 403)
        self.assertTrue(request("/repository", {"repository_path": str(self.repository), "authorized": True})["git_connection"]["authorized"])
        self.assertEqual(request()["git_connection"]["status"], "ready")
        self.assertEqual(request("/repository/capture", {})["git_connection"]["status"], "ready")
        self.assertEqual(request("/repository/revoke", {})["git_connection"]["status"], "revoked")

    def test_pending_authorization_cannot_reactivate_after_disconnect(self):
        self._authorize()
        self._exercise_paused_grant(new_authorization=False)

    def test_pending_first_authorization_is_invalidated_before_a_source_exists(self):
        self._exercise_paused_grant(new_authorization=False)
        self.assertEqual(self.db.list_connected_sources(), [])
        self.assertTrue(self._authorize()["authorized"])

    def test_disconnect_during_path_validation_invalidates_the_pending_first_grant(self):
        from src.build_git_context import _authorized_git_root
        entered, release = threading.Event(), threading.Event()
        errors = []
        def paused_validation(path):
            root = _authorized_git_root(path)
            entered.set()
            self.assertTrue(release.wait(10))
            return root
        def request():
            try:
                self._authorize()
            except Exception as error:
                errors.append(error)
        with patch("src.build_git_context._authorized_git_root", side_effect=paused_validation), patch("src.build_git_context.capture_local_git_snapshot") as capture:
            worker = threading.Thread(target=request)
            worker.start()
            try:
                self.assertTrue(entered.wait(10))
                self.assertFalse(revoke_project_repository(self.db, self.project["id"])["git_connection"]["authorized"])
            finally:
                release.set()
                worker.join(10)
            self.assertFalse(worker.is_alive())
            capture.assert_not_called()
        self.assertEqual(len(errors), 1)
        self.assertIsInstance(errors[0], BlockingIOError)
        self.assertEqual(self.db.list_connected_sources(), [])

    def test_revocation_during_summary_preparation_removes_git_evidence(self):
        state = self._authorize()
        self.db.start_conversation_turn(self.project["conversation"]["id"], "Tell me about this repository.", "text")
        original = self.db.get_project_git_snapshot
        def revoke_after_read(project_id, *args, **kwargs):
            snapshot = original(project_id, *args, **kwargs)
            self.db.revoke_project_git_authorization(project_id)
            return snapshot
        with patch("src.build_git_context.refresh_project_git", return_value=state), patch.object(self.db, "get_project_git_snapshot", side_effect=revoke_after_read):
            result = build_git_context_for_conversation(self.db, self.db.get_conversation(self.project["conversation"]["id"]))
        self.assertFalse(result["authorized"])
        self.assertIsNone(result["git"])
        self.assertIsNone(result["source"])
        self.assertIsNone(result["snapshot_id"])

    def test_stale_grant_cannot_override_a_new_explicit_authorization(self):
        self._authorize()
        self._exercise_paused_grant(new_authorization=True)

    def _exercise_paused_grant(self, new_authorization):
        entered, release = threading.Event(), threading.Event()
        expected = self.db.get_project_git_authorization_revision(self.project["id"])
        original_grant = self.db.grant_project_git_authorization
        errors = []
        def paused_grant(project_id, path, revision):
            if revision == expected:
                entered.set()
                self.assertTrue(release.wait(10))
            return original_grant(project_id, path, revision)
        def earlier_request():
            try:
                self._authorize()
            except Exception as error:
                errors.append(error)
        with patch.object(self.db, "grant_project_git_authorization", side_effect=paused_grant), patch(
            "src.build_git_context.capture_local_git_snapshot", wraps=capture_local_git_snapshot
        ) as capture:
            worker = threading.Thread(target=earlier_request)
            worker.start()
            try:
                self.assertTrue(entered.wait(10))
                revoked = revoke_project_repository(self.db, self.project["id"])["git_connection"]
                self.assertFalse(revoked["authorized"])
                self.assertIsNone(self.db.get_project_git_snapshot(self.project["id"]))
                if new_authorization:
                    fresh = self._authorize()
                    self.assertTrue(fresh["authorized"])
                    self.assertEqual(fresh["status"], "ready")
                    verified = self.db.get_project_git_connection(self.project["id"])
            finally:
                release.set()
                worker.join(10)
            self.assertFalse(worker.is_alive())
            self.assertEqual(len(errors), 1)
            self.assertIsInstance(errors[0], BlockingIOError)
            self.assertEqual(capture.call_count, 1 if new_authorization else 0)
        final = project_git_connection(self.db, self.project["id"])
        self.assertEqual(final["authorized"], new_authorization)
        if new_authorization:
            current = self.db.get_project_git_connection(self.project["id"])
            self.assertEqual(current["authorization_revision"], verified["authorization_revision"])
            self.assertEqual(current["last_success_at"], verified["last_success_at"])
        else:
            self.assertIsNone(self.db.get_project_git_snapshot(self.project["id"]))

    def test_disconnect_after_git_reads_prevents_any_capture_result_persistence(self):
        self._exercise_paused_collection(new_authorization=False)

    def test_old_capture_cannot_overwrite_new_authorization_or_new_evidence(self):
        self._exercise_paused_collection(new_authorization=True)

    def _exercise_paused_collection(self, new_authorization):
        self._authorize()
        (self.repository / "README.md").write_text("Fictional uncommitted work.\n", encoding="utf-8")
        from src.local_git_adapter import _working_tree_changes
        entered, release = threading.Event(), threading.Event()
        errors = []
        def paused_collection(root):
            result = _working_tree_changes(root)
            if threading.current_thread() is worker:
                entered.set()
                self.assertTrue(release.wait(10))
            return result
        def old_capture():
            try:
                refresh_project_git(self.db, self.project["id"], force=True)
            except Exception as error:
                errors.append(error)
        with patch("src.local_git_adapter._working_tree_changes", side_effect=paused_collection):
            worker = threading.Thread(target=old_capture)
            worker.start()
            try:
                self.assertTrue(entered.wait(10))
                self.assertFalse(revoke_project_repository(self.db, self.project["id"])["git_connection"]["authorized"])
                if new_authorization:
                    self._git(self.repository, "branch", "-m", "fresh-approved-work")
                    self.assertEqual(self._authorize()["status"], "ready")
                    fresh = self.db.get_project_git_connection(self.project["id"])
            finally:
                release.set()
                worker.join(10)
            self.assertFalse(worker.is_alive())
            self.assertEqual(errors, [])
        with self.db.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM connected_source_snapshots").fetchone()[0], 2 if new_authorization else 1)
        snapshot = self.db.get_project_git_snapshot(self.project["id"])
        if new_authorization:
            self.assertEqual(snapshot["evidence"]["repository"]["branch"], "fresh-approved-work")
            current = self.db.get_project_git_connection(self.project["id"])
            self.assertEqual(current["capture_status"], "ready")
            self.assertEqual(current["last_success_at"], fresh["last_success_at"])
            self.assertEqual(current["authorization_revision"], current["last_capture_revision"])
        else:
            self.assertIsNone(snapshot)
            self.assertFalse(project_git_connection(self.db, self.project["id"])["authorized"])


if __name__ == "__main__":
    unittest.main()
