"""Synthetic offline regressions for Connected Context persistence boundaries."""

import json
import tempfile
import unittest
from pathlib import Path

from src.connected_context_security import is_sensitive_path
from src.db import Database, new_id, now


SENSITIVE_PATHS = [
    ".env", ".env.local", ".env.example", "credentials.json", "auth.json",
    "credentials.json.bak", "auth.json.backup", "keys/client.pem.old", "keys/private.key~",
    "secrets/service.txt", "credentials/account.yml", "keys/client.pem", "keys/private.key",
    "keys/bundle.p12", "keys/bundle.pfx", "local.sqlite", "local.sqlite3-wal", "local.db-shm",
    "local.mdb", "local.duckdb", "local.db3", "local.sqlite3-journal", "local.db.backup.1",
    ".codex/sessions/fictional.jsonl", ".codex/transcripts/fictional.txt", ".codex/archived_sessions/fictional.jsonl",
    ".codex/history.jsonl", ".codex/state/record", ".ssh/id_rsa", "id_ed25519", "id_ecdsa_sk",
    ".aws/config", ".netrc", ".docker/config.json", "data/fictional.json", "private/notes.txt",
    r"C:\Example\CREDENTIALS.JSON", r"folder\.ENV.local", "folder/%2Eenv", "folder/.env:metadata",
    "folder/credentials.json. ", "folder/../.env", "folder/．env", "folder/.e\u200bnv",
    "C:auth.json", "snapshot:auth.json", "git:credentials.json", "git:.env",
    "data-samples/september-4.json",
]


class ConnectedContextSecurityTests(unittest.TestCase):
    def setUp(self):
        temp_root = Path(__file__).resolve().parents[1] / ".test-tmp"
        temp_root.mkdir(exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(prefix="connected-security-", dir=temp_root)
        self.addCleanup(self.temp.cleanup)
        self.db = Database(Path(self.temp.name) / "synthetic.sqlite3")
        self.project_id = new_id()
        with self.db.connect() as con:
            stamp = now()
            con.execute(
                "INSERT INTO build_projects(id,name,description,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                (self.project_id, "Synthetic project", "Fictional security fixture.", "active", stamp, stamp),
            )
        self.source = self.db.register_connected_source(
            "git:synthetic", "local_git", "Synthetic repo", {"read_only": True, "scopes": ["repository_metadata"]},
        )
        self.db.link_connected_source_to_project(self.source["id"], self.project_id)

    def _item(self, snapshot_id, **overrides):
        fields = dict(
            source_id=self.source["id"], project_id=self.project_id, topic="repository", item_type="observation",
            status="unknown", statement="Git metadata observed; completion remains unverified.", confidence=1.0,
            snapshot_ids=[snapshot_id],
        )
        fields.update(overrides)
        return self.db.store_connected_context_item(**fields)

    def test_sensitive_paths_rejected_in_nested_path_lists_objects_and_free_text(self):
        shapes = [
            lambda path: {"changes": [{"paths": [path]}]},
            lambda path: {"metadata": [{"other": [[path]]}]},
            lambda path: {"nested": {"sourcePaths": [{"filename": path}]}},
            lambda path: {"repository": {"message": "Changed the file " + path + " today."}},
            lambda path: {"repository": {"message": "Changed the file “" + path + "” today."}},
            lambda path: {"repository": {"message": "Changed the file ‘" + path + "’ today."}},
            lambda path: {path: "synthetic metadata"},
        ]
        for path in SENSITIVE_PATHS:
            self.assertTrue(is_sensitive_path(path), path)
            for shape in shapes:
                with self.subTest(path=path, shape=shapes.index(shape)):
                    with self.assertRaisesRegex(ValueError, "protected local files|credentials or secrets"):
                        self.db.store_connected_snapshot(self.source["id"], shape(path), "git_status")
        with self.db.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM connected_source_snapshots").fetchone()[0], 0)
        self.assertEqual(self.db.connected_context_for_project(self.project_id), [])

    def test_snapshot_metadata_cannot_bypass_evidence_checks(self):
        for path in SENSITIVE_PATHS:
            for field in ("external_record_id", "record_type"):
                with self.subTest(path=path, field=field):
                    kwargs = {"record_type": "git_status", "external_record_id": "synthetic-record"}
                    kwargs[field] = path
                    with self.assertRaises(ValueError):
                        self.db.store_connected_snapshot(self.source["id"], {"branch": "main"}, **kwargs)
        with self.db.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM connected_source_snapshots").fetchone()[0], 0)

    def test_context_statements_topics_and_evidence_locators_are_validated(self):
        snapshot = self.db.store_connected_snapshot(self.source["id"], {"branch": "main"}, "git_status")
        for path in SENSITIVE_PATHS:
            for field, value in (
                ("statement", "Changed " + path + " today."), ("topic", path),
                ("evidence_locators", {snapshot["id"]: path}),
            ):
                with self.subTest(path=path, field=field):
                    with self.assertRaises(ValueError):
                        self._item(snapshot["id"], **{field: value})
        with self.db.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM connected_context_items").fetchone()[0], 0)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM connected_context_evidence").fetchone()[0], 0)
        self.assertEqual(self.db.connected_context_for_project(self.project_id), [])

    def test_safe_source_paths_and_public_configuration_are_preserved_exactly(self):
        paths = [
            "src/auth.py", "src/credentials.py", "src/secrets.py", "src/db.py", "schema/migrations.sql",
            "README.md", "tests/fixtures/synthetic-daily-session.json", ".codex/config.toml", "id_rsa.pub",
            ".codex/skills/example/SKILL.md", ".codex/hooks/config.json", "src/database.py",
            "src/folder with spaces/component.js", r"C:\Example\src\auth.py",
        ]
        for path in paths:
            self.assertFalse(is_sensitive_path(path), path)
        evidence = {"changes": [{"paths": paths}], "message": "Updated src/auth.py and schema/migrations.sql."}
        snapshot = self.db.store_connected_snapshot(self.source["id"], evidence, "git_status")
        item = self._item(snapshot["id"], statement="Changed src/auth.py; behavior remains unverified.")
        retrieved = self.db.connected_context_for_project(self.project_id)
        self.assertEqual(snapshot["evidence"], evidence)
        self.assertEqual(retrieved[0]["supporting_evidence"][0]["evidence"], evidence)
        self.assertEqual(retrieved[0]["id"], item["id"])

    def test_source_registry_and_permissions_do_not_store_unsafe_metadata(self):
        for label in ("Read auth.json", "Changed keys/private.key"):
            with self.assertRaises(ValueError):
                self.db.register_connected_source("git:unsafe", "local_git", label, {"read_only": True, "scopes": ["status"]})
        with self.assertRaises(ValueError):
            self.db.register_connected_source("git:unsafe", "local_git", "Synthetic repo", {"read_only": True, "scopes": [".env"]})
        self.assertEqual(len(self.db.list_connected_sources()), 1)

    def test_legacy_unsafe_evidence_is_not_reused_or_returned_in_project_context(self):
        safe = self.db.store_connected_snapshot(self.source["id"], {"branch": "main"}, "git_status")
        item = self._item(safe["id"])
        # Simulate a record written by the old paths-array loophole. No secrets.
        with self.db.connect() as con:
            con.execute("UPDATE connected_source_snapshots SET evidence=? WHERE id=?", (json.dumps({"paths": ["auth.json"]}), safe["id"]))
        with self.assertRaises(ValueError):
            self._item(safe["id"])
        self.assertEqual(self.db.connected_context_for_project(self.project_id), [])
        with self.db.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM connected_context_items WHERE id=?", (item["id"],)).fetchone()[0], 1)

    def test_legacy_snapshot_metadata_is_revalidated_on_deduplicated_returns(self):
        snapshot = self.db.store_connected_snapshot(self.source["id"], {"branch": "main"}, "git_status")
        with self.db.connect() as con:
            con.execute("UPDATE connected_source_snapshots SET external_record_id=? WHERE id=?", ("auth.json", snapshot["id"]))
        with self.assertRaises(ValueError):
            self.db.store_connected_snapshot(self.source["id"], {"branch": "main"}, "git_status")

    def test_legacy_unsafe_permissions_cannot_be_copied_into_a_new_context_item(self):
        snapshot = self.db.store_connected_snapshot(self.source["id"], {"branch": "main"}, "git_status")
        with self.db.connect() as con:
            con.execute("UPDATE connected_sources SET permissions=? WHERE id=?", (json.dumps({"read_only": True, "scopes": [".env"]}), self.source["id"]))
        with self.assertRaises(ValueError):
            self._item(snapshot["id"])
        with self.db.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM connected_context_items").fetchone()[0], 0)

    def test_context_and_metadata_secret_literals_are_rejected_without_echoing_values(self):
        snapshot = self.db.store_connected_snapshot(self.source["id"], {"branch": "main"}, "git_status")
        synthetic_values = [
            "sk-" + "FictionalOnly" * 3, "github_pat_" + "FictionalOnly" * 3,
            "API_KEY=fictional-opaque-value", "SOCIALDATA_API_KEY=fictional-opaque-value",
            "password: fictional-opaque-value", "Authorization: Bearer fictional-opaque-value",
            "password%3Afictional-opaque-value", "pa\u200bssword: fictional-opaque-value",
        ]
        for synthetic in synthetic_values:
            for write in (
                lambda: self._item(snapshot["id"], statement=synthetic),
                lambda: self.db.store_connected_snapshot(self.source["id"], {"note": synthetic}, "git_status"),
                lambda: self.db.store_connected_snapshot(self.source["id"], {"branch": "main"}, "git_status", synthetic),
            ):
                with self.assertRaises(ValueError) as error:
                    write()
                self.assertNotIn(synthetic, str(error.exception))
        for key in ("token", "bearer_token", "authToken", "pa\u200bssword", "ｐａｓｓｗｏｒｄ", "%70assword", "to\u200bken"):
            with self.assertRaisesRegex(ValueError, "credentials or secrets"):
                self.db.store_connected_snapshot(self.source["id"], {key: "fictional-opaque-value"}, "git_status")
        with self.assertRaises(ValueError):
            self.db.store_connected_snapshot(self.source["id"], {"metadata": {"location": "secrets"}}, "git_status")


if __name__ == "__main__":
    unittest.main()
