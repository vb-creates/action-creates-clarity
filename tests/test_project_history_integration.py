"""Receipt-bound launcher/publisher and real HTTP routes; synthetic stores only."""
import copy
import hashlib
import io
import json
import sqlite3
import unittest
from contextlib import closing, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import test_native_ai as native_fixtures
import test_owner_routing as owner_fixtures
from src.native_ai import AllowanceLedger, NativeAI, Policy
from src.owner_config import digest
from src.owner_database import schema_digest
from src.owner_routes import make_owner_handler
from src.project_history import GITA, HistoryPolicy, ProjectHistory, install_schema
from src.project_history_evidence import ProjectHistoryEvidence
from src.storage_owners import OwnerRegistry
from tools import private_acc, project_history_bridge


class ProjectHistoryIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.f = owner_fixtures.OwnerRoutingTests()
        self.f.setUp()
        self.addCleanup(self.f.doCleanups)
        self.ai = native_fixtures.NativeAITests()
        self.ai.setUp()
        self.addCleanup(self.ai.doCleanups)
        raw = self.f.databases["early"]
        with raw.connect() as con:
            install_schema(con)
            schema = schema_digest(con)
        spec = next(s for s in self.f.manifest["owners"] if s["id"] == "early")
        receipt = json.loads(Path(spec["receipt"]).read_text(encoding="utf8"))
        backup = self.f.folder / "history-feature-backup.sqlite3"
        with closing(sqlite3.connect(raw.path)) as source, closing(sqlite3.connect(backup)) as dest:
            source.backup(dest)
        receipt.update(permissions=receipt["permissions"] + ["project_history_write"], schema_sha256=schema,
                       backup=str(backup), backup_sha256=hashlib.sha256(backup.read_bytes()).hexdigest())
        receipt["receipt_sha256"] = digest({k: v for k, v in receipt.items() if k != "receipt_sha256"})
        receipt_path = self.f.folder / "history-feature-receipt.json"
        receipt_path.write_text(json.dumps(receipt), encoding="utf8")
        spec.update(receipt=str(receipt_path), receipt_sha256=receipt["receipt_sha256"])
        self.f.registry.owners["history"].db._readonly_pin.close()
        self.f.registry = OwnerRegistry.open_approved(self.f.manifest)
        self.addCleanup(self.f.registry.owners["history"].db._readonly_pin.close)
        self.owner = self.f.registry.owners["early"]
        self.manifest = digest(self.f.manifest)
        self.value = {"version": 1, "source_id": "gita-history", "owner": "early", "manifest_sha256": self.manifest,
            "project_owner": "history", "project_id": self.f.project["id"], "source_project_id": GITA,
            "authorization_revision": 1, "purpose": "today_project_context", "enabled": True,
            "expires_at": None, "automatic_use": True, "refresh_mode": "on_demand",
            "source_kind": "chatgpt_project", "worktree": None}
        self.history = ProjectHistory(self.owner, HistoryPolicy(self.value, digest(self.value), self.manifest,
            reader=lambda: copy.deepcopy(self.value)))
        policy = Policy({**self.ai.policy.value, "owners": ["early"], "manifest_sha256": self.manifest,
                         "ledger": str(self.f.folder / "synthetic-history-ai.json")})
        AllowanceLedger.create(policy)
        self.service = NativeAI(policy, AllowanceLedger(policy), key_reader=self.ai.key, transport=self.ai.transport,
                                project_history=ProjectHistoryEvidence(self.history))
        self.f.host.RequestHandlerClass = make_owner_handler(self.f.registry, native_ai=self.service)
        self.manifest_path = self.f.folder / "owners-history.json"
        self.manifest_path.write_text(json.dumps(self.f.manifest), encoding="utf8")
        self.policy_path = self.f.folder / "gita-history.json"
        self.policy_path.write_text(json.dumps(self.value), encoding="utf8")

    def test_actual_http_activity_queue_is_owner_bound_not_collection_and_revoke_preserves_words(self):
        original = self.owner.native.get_conversation("shared-native-id")
        before = self.f.state()
        route = "/api/project-context/history/refresh"
        self.assertEqual(self.f.request(route, "later", "POST", {"reason": "app_open"})[0], 403)
        self.assertEqual(self.f.request(route, "early", "POST", {"reason": "app_open"}, origin="https://unapproved.invalid")[0], 403)
        code, result, _ = self.f.request(route, "early", "POST", {"reason": "app_open"})
        self.assertEqual(code, 200, result)
        self.assertFalse(result["collection_performed"])
        self.assertFalse(result["sources"]["gita"]["coalesced"])
        code, result, _ = self.f.request(route, "early", "POST", {"reason": "conversation_start"})
        self.assertEqual(code, 200, result)
        self.assertTrue(result["sources"]["gita"]["coalesced"])
        code, result, _ = self.f.request("/api/project-context/history/revoke", "early", "POST", {"revoke": True})
        self.assertEqual(code, 200, result)
        self.assertTrue(result["retained"])
        self.assertEqual(self.owner.native.get_conversation("shared-native-id"), original)
        after = self.f.state()
        for key in ("history", "later", "writing"):
            self.assertEqual(before[key], after[key])
        self.ai.key.assert_not_called()
        self.assertEqual(self.ai.calls, [])

    def test_stdio_reopens_receipt_bound_owner_without_ddl_provider_or_other_owner_reads(self):
        incoming = io.BytesIO(b'{"operation":"status","data":{}}\n')
        outgoing = io.BytesIO()
        args = ["--manifest", str(self.manifest_path), "--approve-manifest", self.manifest,
                "--history-policy", str(self.policy_path), "--approve-history", digest(self.value)]
        with patch("src.db.Database.__init__", side_effect=AssertionError("Implicit initialization")), \
                patch.object(project_history_bridge.sys, "stdin", SimpleNamespace(buffer=incoming)), \
                patch.object(project_history_bridge.sys, "stdout", SimpleNamespace(buffer=outgoing)):
            self.assertEqual(project_history_bridge.main(args), 0)
        response = json.loads(outgoing.getvalue())
        self.assertTrue(response["ok"], response)
        self.assertFalse(response["result"]["upstream_full_history_verified"])
        self.ai.key.assert_not_called()

    def test_guarded_launcher_wires_history_without_startup_collection_or_migration(self):
        ai_path = self.f.folder / "synthetic-ai.json"
        ai_path.write_text(json.dumps(self.service.policy.value), encoding="utf8")
        args = SimpleNamespace(command="serve-owners", manifest=str(self.manifest_path), approve_manifest=self.manifest,
            native_ai_policy=str(ai_path), approve_native_ai=digest(self.service.policy.terms()), initialize_native_ai_ledger=False,
            today_evidence=None, approve_today_evidence=None, learn_ai_policy=None, approve_learn_ai=None,
            initialize_learn_ai_ledger=False, posts_ai_policy=None, approve_posts_ai=None, port=18012,
            gita_history_policy=str(self.policy_path), approve_gita_history=digest(self.value))
        with patch.object(private_acc, "PrivateServer") as host, \
                patch.object(OwnerRegistry, "open_approved", return_value=self.f.registry), \
                patch("src.owner_routes.make_owner_handler", wraps=make_owner_handler) as handler, \
                patch.object(ProjectHistory, "request_refresh", side_effect=AssertionError("Startup collection")), \
                patch("src.project_history.install_schema", side_effect=AssertionError("Startup migration")), \
                redirect_stdout(io.StringIO()):
            private_acc.main_owners(args)
            self.assertIsInstance(handler.call_args.kwargs["native_ai"].project_history, ProjectHistoryEvidence)
            host.return_value.serve_forever.assert_called_once_with()
        self.ai.key.assert_not_called()
        self.assertEqual(self.ai.calls, [])
