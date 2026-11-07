"""Offline persistence regressions for project-scoped BUILD Git capture state."""

import sqlite3
import os
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from src.db import Database, SCHEMA, new_id, now


class BuildGitDatabaseTests(unittest.TestCase):
    def setUp(self):
        temporary_root = Path(__file__).resolve().parents[1] / ".test-tmp"
        temporary_root.mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(prefix="build-git-db-", dir=temporary_root)
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.db = Database(self.root / "synthetic.sqlite3")
        self.project_id = self._project("Synthetic development")
        self.other_project_id = self._project("Another synthetic project")
        self.repository = self.root / "synthetic-repository"
        self.repository.mkdir()
        self.source = self.db.register_connected_source(
            "git:synthetic", "local_git", "Synthetic repository",
            {"read_only": True, "scopes": ["repository_metadata", "working_tree_status"]},
        )
        self.db.link_connected_source_to_project(self.source["id"], self.project_id)
        self.db.authorize_connected_local_git_repository(self.source["id"], self.project_id, str(self.repository))

    def _project(self, name):
        project_id = new_id()
        with self.db.connect() as con:
            stamp = now()
            con.execute(
                "INSERT INTO build_projects(id,name,description,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                (project_id, name, "Synthetic fixture.", "active", stamp, stamp),
            )
        return project_id

    def _record(self, source_id, **fields):
        return self.db.record_project_git_capture(source_id, authorization_revision=self.db.get_project_git_authorization_revision(self.project_id), **fields)

    def _snapshot(self):
        return self.db.store_connected_snapshot(
            self.source["id"], {"repository": {"branch": "main"}}, "local_git_status",
        )

    def test_v3_migration_preserves_authorized_repository_and_existing_evidence(self):
        legacy_path = self.root / "legacy.sqlite3"
        snapshot = self._snapshot()
        # Build the previously shipped v3 connection table explicitly, including
        # a real source/project link and snapshot, without using private data.
        with closing(sqlite3.connect(legacy_path)) as con:
            con.executescript(SCHEMA)
            con.executescript(
                "DROP TABLE connected_local_git_repositories;"
                "CREATE TABLE connected_local_git_repositories ("
                "source_id TEXT PRIMARY KEY REFERENCES connected_sources(id),"
                "project_id TEXT NOT NULL UNIQUE REFERENCES build_projects(id),"
                "repository_path TEXT NOT NULL UNIQUE,authorized_at TEXT NOT NULL,updated_at TEXT NOT NULL);"
                "PRAGMA user_version=3;"
            )
        with self.db.connect() as original, closing(sqlite3.connect(legacy_path)) as con:
            for table in ("build_projects", "connected_sources", "connected_source_projects",
                          "connected_local_git_repositories", "connected_source_snapshots"):
                rows = original.execute(f"SELECT * FROM {table}").fetchall()
                for row in rows:
                    values = dict(row)
                    if table == "connected_local_git_repositories":
                        values = {key: value for key, value in values.items()
                                  if key in {"source_id", "project_id", "repository_path", "authorized_at", "updated_at"}}
                    placeholders = ",".join("?" for _ in values)
                    con.execute(f"INSERT INTO {table}({','.join(values)}) VALUES({placeholders})", tuple(values.values()))
            con.execute("PRAGMA user_version=3")
            con.commit()
        migrated = Database(legacy_path)
        connection = migrated.get_project_git_connection(self.project_id)
        self.assertEqual(connection["repository_path"], os.path.normcase(str(self.repository)))
        self.assertEqual(connection["source_id"], self.source["id"])
        self.assertEqual(connection["capture_status"], "never")
        self.assertIsNone(connection["last_success_at"])
        with migrated.connect() as con:
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)
            preserved = con.execute("SELECT evidence FROM connected_source_snapshots WHERE id=?", (snapshot["id"],)).fetchone()
            self.assertIsNotNone(preserved)

    def test_connection_lookup_is_exactly_project_scoped_and_does_not_authorize(self):
        connection = self.db.get_project_git_connection(self.project_id)
        self.assertEqual(connection["source_status"], "active")
        self.assertEqual(connection["source_kind"], "local_git")
        self.assertEqual(connection["source_label"], "Synthetic repository")
        self.assertEqual(connection["permissions"], self.source["permissions"])
        self.assertIsNone(self.db.get_project_git_connection(self.other_project_id))
        with self.assertRaises(KeyError):
            self.db.get_project_git_connection("missing-project")
        with self.assertRaises(PermissionError):
            self.db.link_connected_source_to_project(self.source["id"], self.other_project_id)
        self.assertEqual(self.db.list_connected_sources(self.other_project_id), [])

    def test_failed_capture_preserves_last_verified_snapshot_and_success_time(self):
        snapshot = self._snapshot()
        with patch("src.db.now", return_value="2026-10-13T10:00:00+00:00"):
            first = self._record(self.source["id"], success=True, snapshot_id=snapshot["id"])
        with patch("src.db.now", return_value="2026-10-13T10:01:00+00:00"):
            failed = self._record(
                self.source["id"], success=False, error_kind="repository_unavailable", exception_type="LocalGitSnapshotError",
            )
        self.assertEqual(failed["capture_status"], "failed")
        self.assertEqual(failed["last_snapshot_id"], snapshot["id"])
        self.assertEqual(failed["last_success_at"], first["last_success_at"])
        self.assertGreater(failed["last_attempt_at"], failed["last_success_at"])
        self.assertEqual(failed["capture_error_kind"], "repository_unavailable")
        self.assertEqual(failed["capture_exception_type"], "LocalGitSnapshotError")

    def test_duplicate_capture_updates_verification_time_without_duplicate_snapshot(self):
        snapshot = self._snapshot()
        with patch("src.db.now", return_value="2026-10-13T10:00:00+00:00"):
            self._record(self.source["id"], success=True, snapshot_id=snapshot["id"])
        repeated = self._snapshot()
        self.assertTrue(repeated["deduplicated"])
        with patch("src.db.now", return_value="2026-10-13T10:01:00+00:00"):
            updated = self._record(self.source["id"], success=True, snapshot_id=repeated["id"])
        self.assertEqual(updated["last_success_at"], "2026-10-13T10:01:00+00:00")
        self.assertEqual(updated["last_snapshot_id"], snapshot["id"])
        with self.db.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM connected_source_snapshots").fetchone()[0], 1)

    def test_successful_capture_clears_previous_failure_state(self):
        self._record(
            self.source["id"], success=False, error_kind="capture_timeout", exception_type="TimeoutExpired",
        )
        successful = self._record(self.source["id"], success=True, snapshot_id=self._snapshot()["id"])
        self.assertEqual(successful["capture_status"], "ready")
        self.assertIsNone(successful["capture_error_kind"])
        self.assertIsNone(successful["capture_exception_type"])

    def test_revoked_or_reduced_permissions_prevent_capture_state_update(self):
        snapshot = self._snapshot()
        self.db.set_connected_source_status(self.source["id"], "revoked")
        self.assertEqual(self.db.get_project_git_connection(self.project_id)["source_status"], "revoked")
        with self.assertRaises(PermissionError):
            self._record(self.source["id"], success=True, snapshot_id=snapshot["id"])
        self.db.grant_project_git_authorization(self.project_id, str(self.repository), self.db.get_project_git_authorization_revision(self.project_id))
        self.db.register_connected_source(
            "git:synthetic", "local_git", "Synthetic repository", {"read_only": True, "scopes": ["repository_metadata"]},
        )
        with self.assertRaises(PermissionError):
            self._record(self.source["id"], success=False, error_kind="permission_denied")
        self.assertEqual(self.db.get_project_git_connection(self.project_id)["capture_status"], "never")

    def test_capture_record_requires_safe_same_source_evidence_and_sanitized_diagnostics(self):
        other_source = self.db.register_connected_source(
            "git:another", "local_git", "Another synthetic source",
            {"read_only": True, "scopes": ["repository_metadata", "working_tree_status"]},
        )
        other_snapshot = self.db.store_connected_snapshot(other_source["id"], {"branch": "main"}, "local_git_status")
        with self.assertRaises(ValueError):
            self._record(self.source["id"], success=True, snapshot_id=other_snapshot["id"])
        for kwargs in (
            {"success": False, "error_kind": "arbitrary provider text"},
            {"success": False, "error_kind": "capture_failed", "exception_type": "contains a message"},
            {"success": False, "error_kind": "capture_failed", "exception_type": "credentials.json"},
            {"success": True, "snapshot_id": "missing"},
            {"success": True, "snapshot_id": self._snapshot()["id"], "error_kind": "git_error"},
        ):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                self._record(self.source["id"], **kwargs)
        self.assertEqual(self.db.get_project_git_connection(self.project_id)["capture_status"], "never")

    def test_current_snapshot_remains_available_beyond_generic_context_retrieval_limit(self):
        snapshot = self._snapshot()
        self.db.store_connected_context_item(
            self.source["id"], self.project_id, "repository", "observation", "unknown",
            "Verified synthetic Git metadata only.", 1.0, [snapshot["id"]],
        )
        self._record(self.source["id"], success=True, snapshot_id=snapshot["id"])
        other = self.db.register_connected_source(
            "codex:other", "codex", "Synthetic development reports", {"read_only": True, "scopes": ["reports"]},
        )
        self.db.link_connected_source_to_project(other["id"], self.project_id)
        for index in range(21):
            report = self.db.store_connected_snapshot(other["id"], {"synthetic_record": index}, "report")
            self.db.store_connected_context_item(
                other["id"], self.project_id, "synthetic reports", "implementation_report", "unknown",
                f"Synthetic report {index} remains unverified.", 0.5, [report["id"]],
            )
        generic = self.db.connected_context_for_project(self.project_id, limit=20)
        self.assertTrue(all(item["source"]["id"] == other["id"] for item in generic))
        selected = self.db.get_project_git_snapshot(self.project_id)
        self.assertEqual(selected["id"], snapshot["id"])
        self.assertEqual(selected["evidence"], snapshot["evidence"])
        self.assertIsNone(self.db.get_project_git_snapshot(self.other_project_id))
        self.db.set_connected_source_status(self.source["id"], "revoked")
        self.assertIsNone(self.db.get_project_git_snapshot(self.project_id))

    def test_current_snapshot_requires_active_permissions_and_project_evidence_link(self):
        snapshot = self._snapshot()
        self._record(self.source["id"], success=True, snapshot_id=snapshot["id"])
        self.assertIsNone(self.db.get_project_git_snapshot(self.project_id))
        self.db.store_connected_context_item(
            self.source["id"], self.project_id, "repository", "observation", "unknown",
            "Verified synthetic Git metadata only.", 1.0, [snapshot["id"]],
        )
        self.assertEqual(self.db.get_project_git_snapshot(self.project_id)["id"], snapshot["id"])
        self.db.register_connected_source(
            "git:synthetic", "local_git", "Synthetic repository", {"read_only": True, "scopes": ["repository_metadata"]},
        )
        self.assertIsNone(self.db.get_project_git_snapshot(self.project_id))
        with self.assertRaises(KeyError):
            self.db.get_project_git_snapshot("missing-project")

    def test_v4_migration_keeps_existing_valid_connection_and_snapshot(self):
        snapshot = self._snapshot()
        self.db.store_connected_context_item(self.source["id"], self.project_id, "repository", "observation", "unknown",
                                             "Verified synthetic metadata only.", 1.0, [snapshot["id"]])
        self._record(self.source["id"], success=True, snapshot_id=snapshot["id"])
        legacy_path = self.root / "legacy-v4.sqlite3"
        with self.db.connect() as original, closing(sqlite3.connect(legacy_path)) as legacy:
            original.backup(legacy)
            legacy.execute("ALTER TABLE build_projects DROP COLUMN git_authorization_revision")
            legacy.execute("ALTER TABLE connected_local_git_repositories DROP COLUMN last_capture_revision")
            legacy.execute("PRAGMA user_version=4")
            legacy.commit()
        migrated = Database(legacy_path)
        current = migrated.get_project_git_connection(self.project_id)
        self.assertEqual(current["authorization_revision"], 0)
        self.assertEqual(current["last_capture_revision"], 0)
        self.assertEqual(current["capture_status"], "ready")
        self.assertEqual(migrated.get_project_git_snapshot(self.project_id)["id"], snapshot["id"])
        with migrated.connect() as con:
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)

    def test_stale_revision_cannot_grant_or_write_health_after_revocation_and_renewal(self):
        old = self.db.get_project_git_authorization_revision(self.project_id)
        snapshot = self._snapshot()
        self.db.revoke_project_git_authorization(self.project_id)
        with self.assertRaises(PermissionError):
            self.db.grant_project_git_authorization(self.project_id, str(self.repository), old)
        with self.assertRaises(PermissionError):
            self.db.set_connected_source_status(self.source["id"], "active")
        fresh = self.db.grant_project_git_authorization(self.project_id, str(self.repository), old + 1)
        self.assertEqual(fresh["authorization_revision"], old + 2)
        for success in (True, False):
            fields = {"snapshot_id": snapshot["id"]} if success else {"error_kind": "capture_failed"}
            with self.assertRaises(PermissionError):
                self.db.record_project_git_capture(self.source["id"], success=success, authorization_revision=old, **fields)
        with self.assertRaises(PermissionError):
            self.db.record_project_git_capture(self.source["id"], success=True, snapshot_id=snapshot["id"])
        self.assertEqual(self.db.get_project_git_connection(self.project_id)["capture_status"], "never")

    def test_git_write_transaction_rejects_invalid_epoch_and_rolls_back_partial_output(self):
        revision = self.db.get_project_git_authorization_revision(self.project_id)
        with self.assertRaises(RuntimeError):
            with self.db.git_capture_write(self.source["id"], revision):
                self._snapshot()
                raise RuntimeError("Synthetic interrupted capture.")
        with self.db.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM connected_source_snapshots").fetchone()[0], 0)
        self.db.revoke_project_git_authorization(self.project_id)
        self.db.grant_project_git_authorization(self.project_id, str(self.repository), revision + 1)
        with self.assertRaises(PermissionError):
            with self.db.git_capture_write(self.source["id"], revision):
                self._snapshot()
        self.assertEqual(self.db.get_project_git_connection(self.project_id)["capture_status"], "never")

    def test_old_snapshot_is_not_current_after_new_authorization_until_reverified(self):
        snapshot = self._snapshot()
        self.db.store_connected_context_item(self.source["id"], self.project_id, "repository", "observation", "unknown",
                                             "Synthetic historical observation.", 1.0, [snapshot["id"]])
        self._record(self.source["id"], success=True, snapshot_id=snapshot["id"])
        old = self.db.get_project_git_authorization_revision(self.project_id)
        self.db.revoke_project_git_authorization(self.project_id)
        self.db.grant_project_git_authorization(self.project_id, str(self.repository), old + 1)
        self.assertIsNone(self.db.get_project_git_snapshot(self.project_id))
        self._record(self.source["id"], success=True, snapshot_id=self._snapshot()["id"])
        self.assertIsNone(self.db.get_project_git_snapshot(self.project_id, old))
        self.assertEqual(self.db.get_project_git_snapshot(self.project_id)["id"], snapshot["id"])


if __name__ == "__main__":
    unittest.main()
