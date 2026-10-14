"""Project-scoped Codex consent, races, migration, and loopback API tests."""

import io
import json
import os
import sqlite3
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from src.build_codex_context import (
    authorize_project_codex, discover_project_codex, project_codex_connection, revoke_project_codex,
)
from src.codex_activity_adapter import CodexDiscoveryError, LocalCodexMetadataAdapter, SKIP_REASONS
from src.db import Database
from src.processing import submit_conversation_turn
from src.server import make_handler
from test_codex_activity_adapter import add_journal, create_codex_fixture


def structural_summary(count=1):
    return {"matched_records": count, "available_files": count, "skipped": {key: 0 for key in SKIP_REASONS},
            "bounded": False, "index_may_lag": False, "adapter_version": 1}


class BuildCodexContextTests(unittest.TestCase):
    def setUp(self):
        parent = Path(__file__).resolve().parents[1] / ".test-tmp"
        parent.mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(prefix="build-codex-", dir=parent)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.db = Database(self.root / "fixture.sqlite3")
        self.project = self.project_fixture("Fictional project")
        self.repo = self.root / "repository"
        self.source = create_codex_fixture(self.root, self.repo)
        add_journal(self.source, self.repo)

    def project_fixture(self, name):
        discussion = self.db.get_or_create_build_exploration("2026-10-14")
        self.db.start_conversation_turn(discussion["id"], "I want to develop a fictional product.", "text")
        self.db.save_conversation_assistant_turn(discussion["id"], "What should the fictional product do?")
        return self.db.create_build_project_from_exploration(discussion["id"], name, "Synthetic objective.")

    def authorize(self, project=None):
        return authorize_project_codex(self.db, (project or self.project)["id"], str(self.source), str(self.repo), True)["codex_connection"]

    def test_explicit_consent_no_automatic_scanning_and_revocation(self):
        with patch("src.build_codex_context.validate_connection_paths") as validate, patch.object(LocalCodexMetadataAdapter, "discover") as discover:
            state = project_codex_connection(self.db, self.project["id"])
            with self.assertRaises(ValueError):
                authorize_project_codex(self.db, self.project["id"], str(self.source), str(self.repo), False)
        validate.assert_not_called()
        discover.assert_not_called()
        self.assertEqual(state["status"], "not_connected")
        with patch.object(LocalCodexMetadataAdapter, "discover") as discover:
            self.assertEqual(self.authorize()["status"], "never")
        discover.assert_not_called()
        found = discover_project_codex(self.db, self.project["id"])["codex_connection"]
        self.assertEqual(found["summary"]["available_files"], 1)
        revoked = revoke_project_codex(self.db, self.project["id"])["codex_connection"]
        self.assertFalse(revoked["authorized"])
        self.assertIsNone(revoked["summary"])
        with self.assertRaises(ValueError):
            discover_project_codex(self.db, self.project["id"])
        renewed = self.authorize()
        self.assertEqual(renewed["status"], "never")
        self.assertIsNone(renewed["summary"])

    def test_confirmed_projects_only_and_immutable_project_associations(self):
        self.authorize()
        other = self.project_fixture("Other project")
        self.assertEqual(project_codex_connection(self.db, other["id"])["status"], "not_connected")
        with self.assertRaises(BlockingIOError):
            self.authorize(other)
        source = self.db.get_project_codex_connection(self.project["id"])["source_id"]
        with self.assertRaises(PermissionError):
            self.db.link_connected_source_to_project(source, other["id"])
        with self.assertRaises(KeyError):
            self.authorize({"id": "unconfirmed-exploration"})
        extra = self.root / "other-repository"
        (extra / ".git").mkdir(parents=True)
        with self.assertRaises(ValueError):
            authorize_project_codex(self.db, self.project["id"], str(self.source), str(extra), True)

    def test_draft_status_is_still_a_confirmed_project_and_preserves_connections(self):
        with self.db.connect() as con:
            con.execute("UPDATE build_projects SET status='draft' WHERE id=?", (self.project["id"],))
        self.assertTrue(self.authorize()["authorized"])
        result = discover_project_codex(self.db, self.project["id"])["codex_connection"]
        self.assertEqual(result["summary"]["available_files"], 1)
        self.assertEqual(self.db.get_build_project(self.project["id"])["status"], "draft")
        self.assertFalse(revoke_project_codex(self.db, self.project["id"])["codex_connection"]["authorized"])

    def test_one_codex_home_can_serve_separate_explicit_repository_scopes(self):
        self.authorize()
        other = self.project_fixture("Other scoped project")
        extra = self.root / "other-repository"
        (extra / ".git").mkdir(parents=True)
        add_journal(self.source, extra)
        authorize_project_codex(self.db, other["id"], str(self.source), str(extra), True)
        one = discover_project_codex(self.db, self.project["id"])["codex_connection"]
        two = discover_project_codex(self.db, other["id"])["codex_connection"]
        self.assertEqual(one["summary"]["matched_records"], 1)
        self.assertEqual(two["summary"]["matched_records"], 1)
        self.assertNotEqual(self.db.get_project_codex_connection(self.project["id"])["source_id"], self.db.get_project_codex_connection(other["id"])["source_id"])

    def test_matching_repositories_can_be_connected_in_both_orders(self):
        for first in ("git", "codex"):
            with self.subTest(first=first):
                project = self.project_fixture("Synthetic " + first)
                repository = self.root / ("matching-" + first)
                (repository / ".git").mkdir(parents=True)
                def git():
                    return self.db.grant_project_git_authorization(project["id"], str(repository), 0)
                def codex():
                    return authorize_project_codex(self.db, project["id"], str(self.source), str(repository), True)
                (git if first == "git" else codex)()
                (codex if first == "git" else git)()
                linked_git = self.db.get_project_git_connection(project["id"])
                linked_codex = self.db.get_project_codex_connection(project["id"])
                self.assertEqual(linked_git["repository_path"], linked_codex["repository_path"])
                self.assertEqual(linked_git["source_status"], "active")
                self.assertEqual(linked_codex["source_status"], "active")

    def test_mismatches_in_both_orders_preserve_existing_authorization(self):
        for first in ("git", "codex"):
            with self.subTest(first=first):
                project = self.project_fixture("Mismatched " + first)
                repository = self.root / ("approved-" + first)
                different = self.root / ("different-" + first)
                for path in (repository, different):
                    (path / ".git").mkdir(parents=True)
                if first == "git":
                    existing = self.db.grant_project_git_authorization(project["id"], str(repository), 0)
                    before = self.db.get_project_git_connection(project["id"])
                    rejected = lambda: authorize_project_codex(self.db, project["id"], str(self.source), str(different), True)
                else:
                    authorize_project_codex(self.db, project["id"], str(self.source), str(repository), True)
                    before = existing = self.db.get_project_codex_connection(project["id"])
                    rejected = lambda: self.db.grant_project_git_authorization(project["id"], str(different), 0)
                source_before = self.db.get_connected_source(existing["source_id"])
                with self.assertRaises(ValueError):
                    rejected()
                after = (self.db.get_project_git_connection if first == "git" else self.db.get_project_codex_connection)(project["id"])
                self.assertEqual(after, before)
                self.assertEqual(self.db.get_connected_source(existing["source_id"]), source_before)
                self.assertIsNone((self.db.get_project_codex_connection if first == "git" else self.db.get_project_git_connection)(project["id"]))
                self.assertEqual((self.db.get_project_codex_authorization_revision if first == "git" else self.db.get_project_git_authorization_revision)(project["id"]), 0)

    def test_in_flight_git_grant_rechecks_codex_binding_at_commit(self):
        entered, release = threading.Event(), threading.Event()
        failures = []
        different = self.root / "new-codex-repository"
        (different / ".git").mkdir(parents=True)
        original = Path.is_dir
        def paused(path):
            if path == self.repo:
                entered.set()
                if not release.wait(5):
                    raise AssertionError("Race fixture timed out")
            return original(path)
        def old_git():
            try:
                self.db.grant_project_git_authorization(self.project["id"], str(self.repo), 0)
            except Exception as error:
                failures.append(error)
        with patch.object(Path, "is_dir", paused):
            thread = threading.Thread(target=old_git)
            thread.start()
            try:
                self.assertTrue(entered.wait(5))
                authorize_project_codex(self.db, self.project["id"], str(self.source), str(different), True)
                before = self.db.get_project_codex_connection(self.project["id"])
            finally:
                release.set()
                thread.join(5)
        self.assertFalse(thread.is_alive())
        self.assertEqual(len(failures), 1)
        self.assertIsInstance(failures[0], ValueError)
        self.assertEqual(self.db.get_project_codex_connection(self.project["id"]), before)
        self.assertIsNone(self.db.get_project_git_connection(self.project["id"]))
        self.assertEqual(self.db.get_project_git_authorization_revision(self.project["id"]), 0)

    def test_in_flight_codex_grant_rechecks_git_binding_at_commit(self):
        entered, release = threading.Event(), threading.Event()
        failures = []
        different = self.root / "new-git-repository"
        (different / ".git").mkdir(parents=True)
        from src.codex_activity_adapter import validate_connection_paths
        def paused(*args):
            entered.set()
            if not release.wait(5):
                raise AssertionError("Race fixture timed out")
            return validate_connection_paths(*args)
        def old_codex():
            try:
                self.authorize()
            except Exception as error:
                failures.append(error)
        with patch("src.build_codex_context.validate_connection_paths", side_effect=paused):
            thread = threading.Thread(target=old_codex)
            thread.start()
            try:
                self.assertTrue(entered.wait(5))
                self.db.grant_project_git_authorization(self.project["id"], str(different), 0)
                before = self.db.get_project_git_connection(self.project["id"])
            finally:
                release.set()
                thread.join(5)
        self.assertFalse(thread.is_alive())
        self.assertEqual(len(failures), 1)
        self.assertIsInstance(failures[0], ValueError)
        self.assertEqual(self.db.get_project_git_connection(self.project["id"]), before)
        self.assertIsNone(self.db.get_project_codex_connection(self.project["id"]))
        self.assertEqual(self.db.get_project_codex_authorization_revision(self.project["id"]), 0)

    def test_legacy_git_binding_also_rejects_a_different_codex_repository(self):
        self.authorize()
        before = self.db.get_project_codex_connection(self.project["id"])
        different = self.root / "legacy-git-repository"
        (different / ".git").mkdir(parents=True)
        source = self.db.register_connected_source("git:legacy-fixture", "local_git", "Synthetic legacy source",
                                                 {"read_only": True, "scopes": ["repository_metadata", "working_tree_status"]})
        self.db.link_connected_source_to_project(source["id"], self.project["id"])
        with self.assertRaises(ValueError):
            self.db.authorize_connected_local_git_repository(source["id"], self.project["id"], str(different))
        self.assertEqual(self.db.get_project_codex_connection(self.project["id"]), before)
        self.assertIsNone(self.db.get_project_git_connection(self.project["id"]))

    def test_old_authorization_pauses_disconnect_finishes_then_grant_is_rejected(self):
        entered, release = threading.Event(), threading.Event()
        failures = []
        from src.build_codex_context import validate_connection_paths
        def paused(*args):
            entered.set()
            if not release.wait(5):
                raise AssertionError("Race fixture timed out")
            return validate_connection_paths(*args)
        def old_request():
            try:
                self.authorize()
            except Exception as error:
                failures.append(error)
        with patch("src.build_codex_context.validate_connection_paths", side_effect=paused):
            thread = threading.Thread(target=old_request)
            thread.start()
            try:
                self.assertTrue(entered.wait(5))
                revoke_project_codex(self.db, self.project["id"])
            finally:
                release.set()
                thread.join(5)
        self.assertFalse(thread.is_alive())
        self.assertIsInstance(failures[0], BlockingIOError)
        self.assertFalse(project_codex_connection(self.db, self.project["id"])["authorized"])
        self.assertEqual(self.db.list_connected_sources(), [])

    def test_discovery_during_revoke_cannot_persist_or_override_fresh_authorization(self):
        self.authorize()
        entered, release = threading.Event(), threading.Event()
        failures = []
        class Paused:
            def discover(adapter, *args):
                entered.set()
                if not release.wait(5):
                    raise AssertionError("Race fixture timed out")
                return structural_summary(9)
        def old_request():
            try:
                discover_project_codex(self.db, self.project["id"], adapter=Paused())
            except Exception as error:
                failures.append(error)
        thread = threading.Thread(target=old_request)
        thread.start()
        try:
            self.assertTrue(entered.wait(5))
            revoke_project_codex(self.db, self.project["id"])
            self.assertIsNone(project_codex_connection(self.db, self.project["id"])["summary"])
            self.authorize()  # Fresh revision has its own lock; old scan cannot block it.
            discover_project_codex(self.db, self.project["id"])
        finally:
            release.set()
            thread.join(5)
        self.assertFalse(thread.is_alive())
        self.assertIsInstance(failures[0], BlockingIOError)
        self.assertEqual(project_codex_connection(self.db, self.project["id"])["summary"]["available_files"], 1)

    def test_stale_attempt_success_and_failure_cannot_overwrite_newer_same_revision(self):
        self.authorize()
        connection = self.db.get_project_codex_connection(self.project["id"])
        args = (self.project["id"], connection["source_id"], connection["authorization_revision"])
        old = self.db.begin_project_codex_discovery(*args)
        new = self.db.begin_project_codex_discovery(*args)
        self.db.finish_project_codex_discovery(*args, new, summary=structural_summary(2))
        for kwargs in ({"summary": structural_summary(9)}, {"error_kind": "discovery_failed"}):
            with self.subTest(kwargs=kwargs), self.assertRaises(PermissionError):
                self.db.finish_project_codex_discovery(*args, old, **kwargs)
        self.assertEqual(project_codex_connection(self.db, self.project["id"])["summary"]["available_files"], 2)

    def test_duplicate_discovery_is_rejected_while_same_revision_is_running(self):
        self.authorize()
        entered, release = threading.Event(), threading.Event()
        failures = []
        class Paused:
            def discover(adapter, *args):
                entered.set()
                if not release.wait(5):
                    raise AssertionError("Race fixture timed out")
                return structural_summary()
        def request():
            try:
                discover_project_codex(self.db, self.project["id"], adapter=Paused())
            except Exception as error:
                failures.append(error)
        thread = threading.Thread(target=request)
        thread.start()
        try:
            self.assertTrue(entered.wait(5))
            with self.assertRaises(BlockingIOError):
                discover_project_codex(self.db, self.project["id"])
        finally:
            release.set()
            thread.join(5)
        self.assertEqual(failures, [])

    def test_prepared_http_status_cannot_publish_revoked_discovery_summary(self):
        self.authorize()
        prepared = discover_project_codex(self.db, self.project["id"])
        self.assertEqual(prepared["codex_connection"]["summary"]["available_files"], 1)
        revoke_project_codex(self.db, self.project["id"])
        handler = object.__new__(make_handler(self.db))
        class Socket:
            timeout = None
            def gettimeout(socket):
                return socket.timeout
            def settimeout(socket, value):
                socket.timeout = value
        handler.connection = Socket()
        observed = []
        handler.respond = lambda code, data: observed.append(data)
        handler.respond_codex(self.project["id"], prepared)
        self.assertFalse(observed[0]["codex_connection"]["authorized"])
        self.assertIsNone(observed[0]["codex_connection"]["summary"])
        self.assertIsNone(handler.connection.timeout)

    def test_local_status_transmission_and_disconnect_share_the_fence(self):
        from src.git_response_guard import _FENCES
        self.authorize()
        entered, release, disconnected = threading.Event(), threading.Event(), threading.Event()
        failures = []
        handler = object.__new__(make_handler(self.db))
        class Socket:
            def gettimeout(socket):
                return None
            def settimeout(socket, value):
                pass
        handler.connection = Socket()
        def send(code, data):
            entered.set()
            if not release.wait(5):
                raise AssertionError("Response fixture timed out")
        handler.respond = send
        def transmit():
            try:
                handler.respond_codex(self.project["id"], {})
            except Exception as error:
                failures.append(error)
        def disconnect():
            revoke_project_codex(self.db, self.project["id"])
            disconnected.set()
        sender = threading.Thread(target=transmit)
        sender.start()
        revoker = threading.Thread(target=disconnect)
        try:
            self.assertTrue(entered.wait(5))
            lock = _FENCES[os.path.normcase(os.path.abspath(self.db.path))]
            acquired = lock.acquire(blocking=False)
            if acquired:
                lock.release()
            self.assertFalse(acquired)  # Deterministic proof: fence spans actual send.
            revoker.start()
            self.assertFalse(disconnected.is_set())
        finally:
            release.set()
            sender.join(5)
            if revoker.ident:
                revoker.join(5)
        self.assertEqual(failures, [])
        self.assertTrue(disconnected.is_set())
        self.assertFalse(project_codex_connection(self.db, self.project["id"])["authorized"])

    def test_generic_source_mutation_cannot_bypass_explicit_authorization(self):
        self.authorize()
        source = self.db.get_project_codex_connection(self.project["id"])["source_id"]
        original = self.db.get_connected_source(source)
        with self.assertRaises(PermissionError):
            self.db.register_connected_source(original["source_key"], "codex", original["label"], {"read_only": True, "scopes": ["all_data"]})
        self.db.set_connected_source_status(source, "revoked")
        with self.assertRaises(PermissionError):
            self.db.set_connected_source_status(source, "active")
        self.assertIsNone(project_codex_connection(self.db, self.project["id"])["summary"])

    def test_database_rejects_private_free_text_in_discovery_payload(self):
        self.authorize()
        connection = self.db.get_project_codex_connection(self.project["id"])
        args = (self.project["id"], connection["source_id"], connection["authorization_revision"])
        attempt = self.db.begin_project_codex_discovery(*args)
        invalid = structural_summary()
        invalid["raw_transcript"] = "SYNTHETIC_PRIVATE_MARKER"
        with self.assertRaises(ValueError):
            self.db.finish_project_codex_discovery(*args, attempt, summary=invalid)
        invalid = structural_summary()
        invalid["skipped"] = {"SYNTHETIC_PRIVATE_MARKER": 1}
        with self.assertRaises(ValueError):
            self.db.finish_project_codex_discovery(*args, attempt, summary=invalid)
        self.assertIsNone(project_codex_connection(self.db, self.project["id"])["summary"])

    def test_discovery_failure_is_sanitized_and_preserves_last_success(self):
        self.authorize()
        success = discover_project_codex(self.db, self.project["id"])["codex_connection"]
        for error in (RuntimeError("SYNTHETIC_PRIVATE_MARKER"), CodexDiscoveryError("SYNTHETIC_PRIVATE_MARKER")):
            with self.subTest(error=type(error).__name__):
                class Failed:
                    def discover(adapter, *args):
                        raise error
                with patch("builtins.print") as log:
                    result = discover_project_codex(self.db, self.project["id"], adapter=Failed())["codex_connection"]
                self.assertEqual(result["status"], "failed")
                self.assertEqual(result["error_kind"], "discovery_failed")
                self.assertEqual(result["last_success_at"], success["last_success_at"])
                self.assertNotIn("SYNTHETIC_PRIVATE_MARKER", json.dumps(result) + str(log.call_args_list))

    def test_migration_from_v5_preserves_git_sources_and_conversations_on_restart(self):
        git = self.db.grant_project_git_authorization(self.project["id"], str(self.repo), 0)
        before_project = self.db.get_build_project(self.project["id"])
        before_source = self.db.get_connected_source(git["source_id"])
        with self.db.connect() as con:
            con.execute("DROP TABLE connected_local_codex_sources")
            con.execute("ALTER TABLE build_projects DROP COLUMN codex_authorization_revision")
            con.execute("PRAGMA user_version=5")
        restarted = Database(self.db.path)
        again = Database(self.db.path)
        self.assertEqual(restarted.get_build_project(self.project["id"]), before_project)
        self.assertEqual(again.get_connected_source(git["source_id"]), before_source)
        self.assertEqual(again.get_project_git_authorization_revision(self.project["id"]), 1)
        self.assertEqual(again.get_project_codex_authorization_revision(self.project["id"]), 0)
        with again.connect() as con:
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 6)

    def test_codex_data_never_enters_ai_prompts_user_memories_or_connected_context(self):
        self.authorize()
        discover_project_codex(self.db, self.project["id"])
        observed = []
        def provider(request, **options):
            observed.append(request.data.decode())
            return io.BytesIO(json.dumps({"status": "completed", "output": [{"type": "message", "content": [
                {"type": "output_text", "text": json.dumps({"reply": "The next action needs your project objective and verified evidence.", "ready_to_finalize": False, "tentative_summary": None})},
            ]}]}).encode())
        with patch.dict(os.environ, {"OPENAI_API_KEY": "synthetic-only-key", "ACC_AI_MODE": "auto"}), patch("src.processing.open_conversation_request", side_effect=provider):
            result = submit_conversation_turn(self.db, self.project["conversation"]["id"], "What should we do next?", "text")
        self.assertEqual(len(observed), 1)
        for forbidden in (str(self.source), str(self.repo), "SYNTHETIC_PRIVATE_MARKER", "codex_connection", "codex_activity_metadata"):
            self.assertNotIn(forbidden, observed[0])
        self.assertEqual(result["conversation"]["status"], "active")
        self.assertEqual(self.db.connected_context_for_project(self.project["id"]), [])
        with self.db.connect() as con:
            for table in ("memories", "connected_source_snapshots", "connected_context_items", "connected_context_evidence"):
                self.assertEqual(con.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0], 0)
            self.assertNotIn("SYNTHETIC_PRIVATE_MARKER", con.execute("SELECT discovery_summary FROM connected_local_codex_sources").fetchone()[0])

    def test_loopback_endpoints_explicit_consent_discovery_revocation_and_status(self):
        server = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.db))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join, 5)
        self.addCleanup(server.shutdown)
        base = f"http://127.0.0.1:{server.server_port}/api/build/projects/{self.project['id']}"
        def request(path, body=None, headers=None, method=None):
            req = urllib.request.Request(base + path, data=json.dumps(body).encode() if body is not None else None,
                                         headers=headers or {"Content-Type": "application/json"}, method=method)
            with urllib.request.urlopen(req, timeout=5) as response:
                return json.load(response)
        self.assertEqual(request("")["codex_connection"]["status"], "not_connected")
        with self.assertRaises(urllib.error.HTTPError) as error:
            request("/codex", {"source_root": str(self.source), "repository_path": str(self.repo), "authorized": False})
        self.assertEqual(error.exception.code, 400)
        self.assertTrue(request("/codex", {"source_root": str(self.source), "repository_path": str(self.repo), "authorized": True})["codex_connection"]["authorized"])
        discovered = request("/codex/discover", {})["codex_connection"]
        self.assertEqual(discovered["summary"]["available_files"], 1)
        self.db.grant_project_git_authorization(self.project["id"], str(self.repo), 0)
        git_before = self.db.get_project_git_connection(self.project["id"])
        with patch.object(LocalCodexMetadataAdapter, "discover") as scan:
            updated = request("", {"name": "Renamed fictional project", "status": "draft"}, method="PATCH")
        scan.assert_not_called()
        self.assertEqual(updated["codex_connection"], discovered)
        self.assertEqual(updated["conversation"]["codex_connection"], discovered)
        self.assertTrue(updated["git_connection"]["authorized"])
        self.assertEqual(updated["git_connection"]["status"], "never")
        self.assertEqual(self.db.get_project_git_connection(self.project["id"]), git_before)
        self.assertEqual(updated["name"], "Renamed fictional project")
        self.assertFalse(request("/codex/revoke", {})["codex_connection"]["authorized"])
        with self.assertRaises(urllib.error.HTTPError):
            request("/codex/discover", {"source_root": str(self.root)})
        with self.assertRaises(urllib.error.HTTPError) as error:
            request("/codex/revoke", {}, {"Content-Type": "application/json", "Origin": "https://untrusted.invalid"})
        self.assertEqual(error.exception.code, 403)
