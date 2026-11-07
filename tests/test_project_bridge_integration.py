"""Actual guarded owner routes/launcher/stdio with synthetic receipts and storage only."""
import copy
import hashlib
import io
import json
import sqlite3
import unittest
from contextlib import closing, redirect_stdout
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from pathlib import Path
from unittest.mock import patch

import test_owner_routing as owner_fixtures
import test_native_ai as native_fixtures
from src.owner_config import digest
from src.owner_database import schema_digest
from src.storage_owners import OwnerRegistry
from src.owner_routes import make_owner_handler
from src.project_contributions import install_schema, ProjectContributions
from src.project_bridge import BridgePolicy, ProjectBridge
from src.project_business_evidence import ProjectBusinessEvidence
from src.native_ai import Policy, NativeAI, AllowanceLedger
from tools import private_acc, project_context_mcp


class ProjectBridgeIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.f = owner_fixtures.OwnerRoutingTests(); self.f.setUp(); self.addCleanup(self.f.doCleanups)
        self.ai = native_fixtures.NativeAITests(); self.ai.setUp(); self.addCleanup(self.ai.doCleanups)
        raw = self.f.databases["early"]
        with raw.connect() as con:
            install_schema(con)
            schema = schema_digest(con)
        backup = self.f.folder / "early-project-backup.sqlite3"
        with closing(sqlite3.connect(raw.path)) as source, closing(sqlite3.connect(backup)) as dest:
            source.backup(dest)
        spec = next(s for s in self.f.manifest["owners"] if s["id"] == "early")
        receipt = json.loads(Path(spec["receipt"]).read_text(encoding="utf8"))
        receipt.update(permissions=receipt["permissions"] + ["project_context_write"], schema_sha256=schema,
                       backup=str(backup), backup_sha256=hashlib.sha256(backup.read_bytes()).hexdigest())
        receipt["receipt_sha256"] = digest({k: v for k, v in receipt.items() if k != "receipt_sha256"})
        path = self.f.folder / "early-project-access.json"
        path.write_text(json.dumps(receipt), encoding="utf8")
        spec.update(receipt=str(path), receipt_sha256=receipt["receipt_sha256"])
        self.f.registry.owners["history"].db._readonly_pin.close()
        self.f.registry = OwnerRegistry.open_approved(self.f.manifest)
        self.addCleanup(self.f.registry.owners["history"].db._readonly_pin.close)
        self.owner = self.f.registry.owners["early"]
        self.manifest = digest(self.f.manifest)
        self.value = {"version": 1, "owner": "early", "manifest_sha256": self.manifest,
            "project_owner": "history", "project_id": self.f.project["id"],
            "expires_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(), "max_context_records": 4,
            "sources": [{"id": "gita", "kind": "chatgpt_project", "project_id": "g-p-synthetic-gita", "authorization_revision": 1,
                         "scopes": ["read_reviewed_context", "submit_proposals"]},
                        {"id": "codex", "kind": "codex_project", "project_id": "synthetic-codex", "authorization_revision": 1,
                         "scopes": ["read_reviewed_context", "submit_proposals"]}]}
        self.bridge = ProjectBridge(self.owner, BridgePolicy(self.value, digest(self.value), self.manifest, reader=lambda: copy.deepcopy(self.value)))
        self.evidence = ProjectBusinessEvidence(self.bridge)
        self.policy = Policy({**self.ai.policy.value, "owners": ["early"], "manifest_sha256": self.manifest,
            "ledger": str(self.f.folder / "synthetic-bridge-ai.json"), "key_file": str(self.f.folder / "NOT-A-REAL-KEY.key")})
        AllowanceLedger.create(self.policy)
        self.native_ai = NativeAI(self.policy, AllowanceLedger(self.policy), key_reader=self.ai.key,
                                 transport=self.ai.transport, project_evidence=self.evidence)
        self.f.host.RequestHandlerClass = make_owner_handler(self.f.registry, native_ai=self.native_ai, project_bridge=self.bridge)
        self.manifest_path = self.f.folder / "synthetic-owners.json"
        self.manifest_path.write_text(json.dumps(self.f.manifest), encoding="utf8")
        self.bridge_path = self.f.folder / "synthetic-bridge-policy.json"
        self.bridge_path.write_text(json.dumps(self.value), encoding="utf8")

    def packet(self):
        return {"id": "from-gita", "kind": "decision", "title": "Current business focus", "text": "Speak to potential customers before adding more features.",
            "source_record": {"thread_id": "synthetic-chat", "turn_id": None, "item_id": None},
            "reported_at": (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()}

    def test_receipt_binding_includes_standalone_mcp_entrypoint_and_refuses_changed_code(self):
        from src import private_storage
        pins = private_storage.code_hashes()
        self.assertIn("tools/project_context_mcp.py", pins)
        original_hash = private_storage.file_hash
        def changed_hash(path):
            return "0" * 64 if Path(path).name == "project_context_mcp.py" else original_hash(path)
        with patch.object(private_storage, "file_hash", changed_hash):
            with self.assertRaisesRegex(RuntimeError, "receipt or approved code changed"):
                OwnerRegistry.open_approved(self.f.manifest)

    def test_actual_owner_http_review_and_today_request_share_one_owner_and_preserve_originals(self):
        original = self.owner.native.get_conversation("shared-native-id")
        proposal = self.bridge.call("gita", "acc_propose_business_update", self.packet())
        with patch.object(self.f.registry.owners["history"].db, "connect", side_effect=AssertionError("Cross-owner read")):
            code, cap, _ = self.f.request("/api/capabilities", "early")
            self.assertEqual(code, 200); self.assertTrue(cap["project_context_connected"])
            code, listing, _ = self.f.request("/api/project-context", "early")
            self.assertEqual(code, 200); self.assertEqual(listing["proposals"][0]["status"], "proposed")
            code, _, _ = self.f.request("/api/project-context", "later"); self.assertEqual(code, 403)
            route = "/api/project-context/proposals/from-gita/review"
            data = {"revision": 0, "payload_sha256": proposal["payload_sha256"], "action": "accept", "wording": proposal["text"]}
            code, _, _ = self.f.request(route, "early", "POST", data, origin="https://unapproved.invalid")
            self.assertEqual(code, 403)
            code, reviewed, _ = self.f.request(route, "early", "POST", data)
            self.assertEqual(code, 200); self.assertEqual(reviewed["status"], "accepted")
            self.assertEqual(self.owner.native.get_conversation("shared-native-id"), original)
            base = "/api/brain-dump/threads/shared-native-id/ai"
            code, preview, _ = self.f.request(base + "/prepare", "early", "POST", {"client_request_id": "with-business", "text": "What should I do today?",
                "input_method": "text", "project_context_plan_sha256": self.evidence.sha256})
            self.assertEqual(code, 200, preview); self.ai.key.assert_not_called()
            self.assertIn(proposal["text"], preview["request_json"])
            self.assertNotIn("HISTORY_ONLY_WORDS", preview["request_json"])
            send = {"ticket_id": preview["ticket"]["id"], "request_sha256": preview["ticket"]["request_sha256"], "consent": True}
            code, _, _ = self.f.request(base + "/send", "later", "POST", send); self.assertEqual(code, 403)
            code, saved, _ = self.f.request(base + "/send", "early", "POST", send)
            self.assertEqual(code, 200, saved)
            self.assertEqual(saved["conversation"]["turns"][-1]["response_diagnostic"]["project_evidence"]["kind"], "project_context_envelope")
        self.assertEqual(len(self.ai.calls), 1)

    def test_unconfigured_owner_handler_keeps_business_routes_disabled(self):
        self.f.host.RequestHandlerClass = make_owner_handler(self.f.registry)
        code, _, _ = self.f.request("/api/project-context", "early"); self.assertEqual(code, 403)
        code, cap, _ = self.f.request("/api/capabilities", "early")
        self.assertEqual(code, 200); self.assertFalse(cap["project_context_connected"])
        self.ai.key.assert_not_called()

    def test_expired_connector_can_reopen_local_reviews_but_cannot_read_or_submit(self):
        proposal = self.bridge.call("gita", "acc_propose_business_update", self.packet())
        value = {**self.value, "expires_at": (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()}
        bridge = ProjectBridge(self.owner, BridgePolicy(value, digest(value), self.manifest,
            reader=lambda: copy.deepcopy(value)))
        self.f.host.RequestHandlerClass = make_owner_handler(self.f.registry, native_ai=self.native_ai, project_bridge=bridge)
        code, listing, _ = self.f.request("/api/project-context", "early")
        self.assertEqual(code, 200, listing)
        self.assertFalse(listing["connectors_active"])
        self.assertEqual(listing["proposals"][0]["text"], proposal["text"])
        review = {"revision": 0, "payload_sha256": proposal["payload_sha256"], "action": "accept", "wording": proposal["text"]}
        code, reviewed, _ = self.f.request("/api/project-context/proposals/from-gita/review", "early", "POST", review)
        self.assertEqual(code, 200, reviewed)
        self.assertEqual(reviewed["status"], "accepted")
        for tool, args in (("acc_read_business_context", {}), ("acc_propose_business_update", self.packet())):
            with self.assertRaises(PermissionError):
                bridge.call("gita", tool, args)
        self.ai.key.assert_not_called()
        self.assertEqual(self.ai.calls, [])

    def test_actual_stdio_main_reopens_selected_owner_without_initializer_or_other_owner_database(self):
        original = self.owner.native.get_conversation("shared-native-id")
        packet = self.packet()
        requests = [{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "acc_propose_business_update", "arguments": packet}}]
        incoming = io.BytesIO(b"".join((json.dumps(r) + "\n").encode() for r in requests)); outgoing = io.BytesIO()
        args = ["--manifest", str(self.manifest_path), "--approve-manifest", self.manifest,
                "--bridge-policy", str(self.bridge_path), "--approve-bridge-policy", digest(self.value), "--source", "gita"]
        with patch("src.db.Database.__init__", side_effect=AssertionError("Implicit initializer")), \
                patch.object(project_context_mcp.sys, "stdin", SimpleNamespace(buffer=incoming)), \
                patch.object(project_context_mcp.sys, "stdout", SimpleNamespace(buffer=outgoing)):
            result = project_context_mcp.main(args)
        self.assertEqual(result, 0)
        responses = [json.loads(line) for line in outgoing.getvalue().splitlines()]
        self.assertFalse(responses[-1]["result"]["isError"])
        self.assertEqual(self.bridge.store.get("from-gita")["text"], packet["text"])
        self.assertEqual(self.owner.native.get_conversation("shared-native-id"), original)
        self.assertEqual(self.ai.calls, []); self.ai.key.assert_not_called()

    def test_guarded_launcher_installs_bridge_and_typed_provider_without_collection(self):
        policy_path = self.f.folder / "synthetic-native-policy.json"
        policy_path.write_text(json.dumps(self.policy.value), encoding="utf8")
        args = SimpleNamespace(command="serve-owners", manifest=str(self.manifest_path), approve_manifest=self.manifest,
            native_ai_policy=str(policy_path), approve_native_ai=digest(self.policy.terms()), initialize_native_ai_ledger=False,
            today_evidence=None, approve_today_evidence=None, learn_ai_policy=None, approve_learn_ai=None,
            initialize_learn_ai_ledger=False, posts_ai_policy=None, approve_posts_ai=None, port=18012,
            project_bridge_policy=str(self.bridge_path), approve_project_bridge_policy=digest(self.value))
        with patch.object(private_acc, "PrivateServer") as host, \
                patch.object(OwnerRegistry, "open_approved", return_value=self.f.registry), \
                patch("src.owner_routes.make_owner_handler", wraps=make_owner_handler) as handler, \
                patch.object(ProjectContributions, "listing", side_effect=AssertionError("Startup business collection")), \
                redirect_stdout(io.StringIO()):
            private_acc.main_owners(args)
            self.assertIsInstance(handler.call_args.kwargs["project_bridge"], ProjectBridge)
            self.assertIsInstance(handler.call_args.kwargs["native_ai"].project_evidence, ProjectBusinessEvidence)
            host.return_value.serve_forever.assert_called_once_with()
            host.return_value.server_close.assert_called_once_with()
        self.assertEqual(self.ai.calls, []); self.ai.key.assert_not_called()


if __name__ == "__main__":
    unittest.main()
