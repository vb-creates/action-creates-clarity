"""Gita/Codex contribution workflow on synthetic owner storage and mocked AI only."""
import copy
import contextlib
import io
import json
import sqlite3
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import test_native_ai as native_fixtures
from src.db import Database
from src.storage_owners import StorageOwner
from src.owner_config import digest
from src.owner_database import write_authorizer
from src.project_contributions import ProjectContributions, install_schema, installed, TABLES
from src.project_bridge import BridgePolicy, ProjectBridge
from src.project_business_evidence import ProjectBusinessEvidence
from tools.project_context_mcp import serve, parse_frame


class ProjectBridgeTests(unittest.TestCase):
    def readonly_fixture(self, db):
        original = db.connect
        @contextlib.contextmanager
        def connect(*, readonly=False):
            if not readonly:
                with original() as con:
                    yield con
            else:
                with contextlib.closing(sqlite3.connect(db.path.as_uri() + "?mode=ro", uri=True)) as con:
                    con.row_factory = sqlite3.Row
                    con.execute("PRAGMA query_only=ON")
                    yield con
        db.connect = connect

    def setUp(self):
        self.f = native_fixtures.NativeAITests(); self.f.setUp(); self.addCleanup(self.f.doCleanups)
        self.readonly_fixture(self.f.db)
        with self.f.db.connect() as con:
            install_schema(con)
        self.f.db.permissions = frozenset({"native_write", "project_context_write"})
        self.f.db.project_context_storage = True
        self.plan = {"version": 1, "owner": "native", "manifest_sha256": "a" * 64,
            "project_owner": "history", "project_id": "acc-business", "expires_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
            "max_context_records": 4,
            "sources": [{"id": "gita", "kind": "chatgpt_project", "project_id": "g-p-synthetic-gita", "authorization_revision": 1,
                         "scopes": ["read_reviewed_context", "submit_proposals"]},
                        {"id": "codex", "kind": "codex_project", "project_id": "synthetic-codex-project", "authorization_revision": 1,
                         "scopes": ["read_reviewed_context", "submit_proposals"]}]}
        self.bind()

    def bind(self):
        self.policy = BridgePolicy(self.plan, digest(self.plan), "a" * 64, reader=lambda: copy.deepcopy(self.plan))
        self.bridge = ProjectBridge(self.f.owner, self.policy)
        self.evidence = ProjectBusinessEvidence(self.bridge)
        self.f.service.project_evidence = self.evidence

    def packet(self, identity="proposal", kind="decision", text="Speak with one potential customer before expanding the app."):
        return {"id": identity, "kind": kind, "title": "A concrete next step", "text": text,
                "source_record": {"thread_id": None, "turn_id": None, "item_id": None},
                "reported_at": (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()}

    def submit(self, identity="proposal", kind="decision", source="gita", **kwargs):
        return self.bridge.call(source, "acc_propose_business_update", self.packet(identity, kind, **kwargs))

    def review(self, proposal, action="accept", wording=None):
        return self.bridge.store.review(proposal["id"], {"revision": proposal["revision"], "payload_sha256": proposal["payload_sha256"],
            "action": action, "wording": proposal["wording"] if wording is None else wording})

    def prepare(self):
        return self.f.service.prepare(self.f.owner, "one", {"client_request_id": "business-question", "text": "Where were we with the business, and what should I do today?",
            "input_method": "text", "project_context_plan_sha256": self.evidence.sha256})

    def test_contribution_and_review_roundtrip_exact_words_immutable_history_and_no_execution(self):
        original = self.submit(text="  Keep these exact words.\nOne useful conversation.")
        self.assertEqual(original["status"], "proposed")
        self.assertFalse(original["execution_authorized"])
        accepted = self.review(original)
        edited = self.review(accepted, "edit", "Talk to one customer before choosing the next feature.")
        self.assertEqual(edited["text"], original["text"])
        self.assertEqual(edited["reviews"][0]["wording"], original["text"])
        self.assertEqual(edited["wording"], "Talk to one customer before choosing the next feature.")
        self.assertFalse(edited["execution_authorized"])
        reopened = ProjectContributions(self.f.owner, "acc-business").get(original["id"])
        self.assertEqual(reopened, edited)
        self.assertEqual(self.f.calls, []); self.f.key.assert_not_called()

    def test_source_bound_submission_replay_does_not_duplicate_or_promote(self):
        packet = self.packet()
        first = self.bridge.call("gita", "acc_propose_business_update", packet)
        again = self.bridge.call("gita", "acc_propose_business_update", packet)
        self.assertEqual(first, again)
        with self.assertRaises(BlockingIOError):
            self.bridge.call("codex", "acc_propose_business_update", packet)
        with self.assertRaises(BlockingIOError):
            self.bridge.call("gita", "acc_propose_business_update", {**packet, "text": "Different wording"})
        self.assertEqual(len(self.bridge.store.listing()["proposals"]), 1)

    def test_connectors_cannot_accept_execute_set_owner_or_submit_forged_confirmations(self):
        for name in ("accept", "execute", "acc_review", "read_brain_dumps", "run_codex"):
            with self.assertRaises(PermissionError):
                self.bridge.call("gita", name, {})
        for key, value in (("owner", "history"), ("status", "accepted"), ("confirmation", {"actor": "user"}), ("sql", "SELECT *")):
            with self.assertRaises(ValueError):
                self.bridge.call("gita", "acc_propose_business_update", {**self.packet(), key: value})
        with self.assertRaises(ValueError):
            self.bridge.call("gita", "acc_read_business_context", {"owner": "history"})

    def test_review_replays_are_idempotent_and_stale_review_cannot_overwrite_newer_decision(self):
        proposal = self.submit()
        accepted = self.review(proposal)
        self.assertEqual(self.review(proposal), accepted)
        self.review(accepted, "edit", "Choose a different small task.")
        with self.assertRaises(BlockingIOError):
            self.review(proposal, "reject")
        self.assertEqual(self.bridge.store.get("proposal")["revision"], 2)

    def test_reader_receives_only_accepted_context_and_not_native_words(self):
        accepted = self.review(self.submit("accepted"))
        self.submit("pending", text="PENDING_SENTINEL")
        self.review(self.submit("rejected", text="REJECTED_SENTINEL"), "reject")
        result = self.bridge.call("codex", "acc_read_business_context", {})
        self.assertEqual([p["id"] for p in result["records"]], [accepted["id"]])
        wire = json.dumps(result)
        for sentinel in ("UNRELATED_PRIVATE_SENTINEL", "PENDING_SENTINEL", "REJECTED_SENTINEL"):
            self.assertNotIn(sentinel, wire)

    def test_actual_native_request_uses_distinct_decisions_tasks_and_reported_progress(self):
        for identity, kind, source in (("stage", "business_stage", "gita"), ("next-task", "task", "gita"), ("build-progress", "progress", "codex")):
            self.review(self.submit(identity, kind, source))
        self.submit("not-reviewed", text="UNREVIEWED_SENTINEL")
        preview = self.prepare(); evidence = preview["context"]["project_evidence"]
        self.assertEqual(len(evidence["categories"]["founder_confirmed_decisions"]), 1)
        self.assertEqual(len(evidence["categories"]["reviewed_next_actions"]), 1)
        self.assertEqual(len(evidence["categories"]["connector_reported_progress"]), 1)
        self.assertEqual(evidence["categories"]["observed_git_state"], [])
        self.assertNotIn("UNREVIEWED_SENTINEL", preview["request_json"])
        self.assertNotIn("UNRELATED_PRIVATE_SENTINEL", preview["request_json"])
        self.f.key.assert_not_called()
        result = self.f.send(preview)
        self.assertEqual(result["conversation"]["turns"][-1]["response_diagnostic"]["project_evidence"], evidence)
        task = next(r for r in evidence["entries"] if r["kind"] == "reviewed_task")
        self.assertFalse(task["data"]["execution_authorized"])
        self.assertEqual(task["origin"]["source_membership"], "connector_reported")
        self.assertIsNone(task["origin"]["source_record"]["thread_id"])

    def test_review_change_after_preview_blocks_send_before_key_and_keeps_saved_user_turn(self):
        accepted = self.review(self.submit())
        preview = self.prepare()
        self.review(accepted, "revoke")
        with self.assertRaises(PermissionError):
            self.f.send(preview)
        self.f.key.assert_not_called()
        self.assertEqual(len(self.f.native.get_conversation("one")["turns"]), 1)

    def test_new_accepted_decision_requires_fresh_review_but_pending_proposal_does_not(self):
        self.review(self.submit())
        preview = self.prepare()
        pending = self.submit("another")
        self.assertEqual(self.f.service.preview(self.f.owner, preview["ticket"])["request_json"], preview["request_json"])
        self.review(pending)
        with self.assertRaises(PermissionError):
            self.f.send(preview)
        self.f.key.assert_not_called()

    def test_delayed_response_cannot_save_after_source_revocation(self):
        self.review(self.submit())
        preview = self.prepare()
        def transport(wire, fence):
            with fence():
                pass
            self.plan["sources"][0]["authorization_revision"] += 1
            return self.f.raw()
        self.f.service.transport = transport
        with self.assertRaises(RuntimeError):
            self.f.send(preview)
        self.assertEqual(len(self.f.native.get_conversation("one")["turns"]), 1)

    def test_preview_recovery_reads_no_business_sources_and_restart_never_recaptures(self):
        self.review(self.submit())
        preview = self.prepare()
        with patch.object(self.bridge.store, "context", side_effect=AssertionError("Page opening read")), \
                patch.object(self.bridge.store, "get", side_effect=AssertionError("Page opening read")):
            self.assertEqual(self.f.service.preview(self.f.owner, preview["ticket"], review_only=True)["request_json"], preview["request_json"])
        self.f.service.project_evidence = ProjectBusinessEvidence(self.bridge)
        with self.assertRaises(BlockingIOError):
            self.f.service.preview(self.f.owner, preview["ticket"], review_only=True)

    def test_cross_owner_and_cross_project_access_fail_without_fallback(self):
        self.submit()
        other = StorageOwner("other", "Other", "native", self.f.db)
        with self.assertRaises(PermissionError):
            self.bridge.require_owner(other)
        with self.assertRaises(PermissionError):
            ProjectBridge(other, self.policy)
        with self.assertRaises(KeyError):
            ProjectContributions(self.f.owner, "different-project").get("proposal")

    def test_no_default_schema_or_write_scope_and_no_startup_source_collection(self):
        db = Database(self.f.folder / "unactivated.sqlite3")
        self.readonly_fixture(db)
        db.permissions = frozenset({"native_write", "project_context_write"})
        owner = StorageOwner("native", "Unactivated", "native", db)
        with self.assertRaises(PermissionError):
            ProjectBridge(owner, self.policy)
        with db.connect() as con:
            self.assertFalse(installed(con))
        self.f.db.permissions = frozenset({"native_write"})
        with self.assertRaises(PermissionError):
            ProjectBridge(self.f.owner, self.policy)
        self.f.db.permissions = frozenset({"native_write", "project_context_write"})
        with patch.object(self.bridge.store, "listing", side_effect=AssertionError("Implicit read")):
            self.assertIsNotNone(self.evidence.option(self.f.owner))

    def test_expired_connector_stops_external_access_but_saved_reviews_remain_available(self):
        accepted = self.review(self.submit())
        with patch.object(self.policy, "clock", return_value=self.policy.expiry + timedelta(seconds=1)):
            with self.assertRaises(PermissionError):
                self.bridge.call("gita", "acc_read_business_context", {})
            self.assertIsNone(self.evidence.option(self.f.owner))
            self.bridge.require_owner(self.f.owner)
            self.assertEqual(self.review(accepted, "revoke")["status"], "revoked")

    def test_scope_downgrade_and_revision_change_do_not_reauthorize_saved_proposals(self):
        self.review(self.submit())
        self.plan["sources"][0]["scopes"] = ["read_reviewed_context"]
        self.plan["sources"][0]["authorization_revision"] += 1
        self.bind()
        with self.assertRaises(PermissionError):
            self.submit("new")
        self.assertEqual(self.bridge.context()["records"], [])

    def test_edited_away_words_stay_in_founder_history_but_never_leave_as_reviewed_context(self):
        original = self.submit(text="UNAPPROVED_ORIGINAL_SENTINEL")
        self.review(original, "edit", "Only this reviewed wording may be shared.")
        context = self.bridge.call("codex", "acc_read_business_context", {})
        self.assertNotIn("UNAPPROVED_ORIGINAL_SENTINEL", json.dumps(context))
        self.assertNotIn("title", context["records"][0])
        self.assertEqual(context["records"][0]["wording"], "Only this reviewed wording may be shared.")
        self.assertEqual(self.bridge.store.get(original["id"])["text"], "UNAPPROVED_ORIGINAL_SENTINEL")
        preview = self.prepare()
        self.assertNotIn("UNAPPROVED_ORIGINAL_SENTINEL", preview["request_json"])
        self.assertIn("Only this reviewed wording may be shared.", preview["request_json"])

    def test_changed_source_project_or_kind_cannot_reuse_an_accepted_source_revision(self):
        self.review(self.submit())
        self.plan["sources"][0]["project_id"] = "another-project"
        self.bind()
        self.assertEqual(self.bridge.context()["records"], [])
        self.plan["sources"][0]["project_id"] = "g-p-synthetic-gita"
        self.plan["sources"][0]["kind"] = "codex_project"
        self.bind()
        self.assertEqual(self.bridge.context()["records"], [])

    def test_authorization_change_during_insert_rolls_back_proposal(self):
        checks = 0
        def check():
            nonlocal checks
            checks += 1
            if checks == 2:
                raise PermissionError("Synthetic revocation")
        with self.assertRaises(PermissionError):
            self.bridge.store.submit(self.policy.sources["gita"], self.packet(), check_authorization=check)
        self.assertEqual(self.bridge.store.listing()["proposals"], [])

    def test_schema_install_is_atomic_and_does_not_touch_native_records(self):
        db = Database(self.f.folder / "schema-fixture.sqlite3")
        def authorize(action, first, *rest):
            return sqlite3.SQLITE_DENY if action == sqlite3.SQLITE_CREATE_TABLE and first == "project_contribution_reviews" else sqlite3.SQLITE_OK
        with db.connect() as con:
            con.set_authorizer(authorize)
            with self.assertRaises(sqlite3.DatabaseError):
                install_schema(con)
            con.set_authorizer(None)
            present = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            self.assertFalse(present & TABLES)
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)
        native_before = self.f.native.get_conversation("other")
        self.review(self.submit())
        self.assertEqual(self.f.native.get_conversation("other"), native_before)

    def test_runtime_sql_scope_cannot_mutate_native_data_schema_or_feature_marker(self):
        proposal = self.submit()
        with self.f.db.connect() as con:
            con.set_authorizer(write_authorizer({"project_context_write"}))
            for sql in ("UPDATE conversation_turns SET text='forbidden'", "DELETE FROM project_contributions", "UPDATE project_context_features SET version=2", "CREATE TABLE forbidden(id)"):
                with self.subTest(sql=sql), self.assertRaises(sqlite3.DatabaseError):
                    con.execute(sql)
            con.set_authorizer(None)
        self.assertEqual(self.bridge.store.get(proposal["id"])["text"], proposal["text"])

    def test_mcp_stdio_roundtrip_is_scoped_idempotent_and_never_runs_a_provider(self):
        packet = self.packet()
        requests = [{"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18"}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
            *[{"jsonrpc": "2.0", "id": i, "method": "tools/call", "params": {"name": "acc_propose_business_update", "arguments": packet}} for i in (3, 4)]]
        incoming = io.BytesIO(b"".join((json.dumps(r) + "\n").encode() for r in requests)); outgoing = io.BytesIO()
        serve(self.bridge, "gita", incoming, outgoing)
        responses = [json.loads(line) for line in outgoing.getvalue().splitlines()]
        self.assertEqual([r["id"] for r in responses], [1, 2, 3, 4])
        self.assertEqual(len(responses[1]["result"]["tools"]), 2)
        self.assertFalse(responses[2]["result"]["isError"])
        self.assertEqual(len(self.bridge.store.listing()["proposals"]), 1)
        self.assertEqual(self.f.calls, []); self.f.key.assert_not_called()

    def test_mcp_invalid_frames_and_unavailable_permissions_fail_closed(self):
        for raw in (b'{"method":"first","method":"second"}\n', b"{invalid}\n", b"x" * 65537):
            output = io.BytesIO(); serve(self.bridge, "gita", io.BytesIO(raw), output)
            self.assertIn(b'"error"', output.getvalue())
        self.plan["sources"][0]["authorization_revision"] += 1
        output = io.BytesIO(); serve(self.bridge, "gita", io.BytesIO(b'{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n'), output)
        self.assertIn(b'"error"', output.getvalue())
        self.assertEqual(self.bridge.store.listing()["proposals"], [])

    def test_business_sources_are_optional_and_combine_with_existing_reviewed_documents(self):
        from pathlib import Path
        import hashlib
        from src.today_project_context import TodayContextSelection
        self.review(self.submit(text="BUSINESS_CONTEXT_SENTINEL"))
        plain = self.f.prepare()
        self.assertNotIn("BUSINESS_CONTEXT_SENTINEL", plain["request_json"])
        self.f.service.revoke(self.f.owner, "one", {"ticket_id": plain["ticket"]["id"]})
        root = self.f.folder; (root / "docs").mkdir()
        document = root / "docs/report.md"; document.write_text("Synthetic reviewed implementation report.", encoding="utf8")
        value = {"version": 1, "kind": "today_context_selection", "owner": "native", "manifest_sha256": "a" * 64,
            "project_owner": "history", "project_id": "acc-business", "authorization_revision": 1,
            "expires_at": self.plan["expires_at"], "max_age_seconds": 300, "git_grant": None,
            "documents": [{"id": "implementation", "source_ref": "docs/report.md", "source_sha256": hashlib.sha256(document.read_bytes()).hexdigest(),
                "summary": "Synthetic code report; no independent verification.", "reported_at": (datetime.now(timezone.utc) - timedelta(days=2)).isoformat()}],
            "unknowns": ["No live Git or journal connection."]}
        base = TodayContextSelection(value, digest(value), "a" * 64, source_root=root, plan_reader=lambda: copy.deepcopy(value))
        combined = ProjectBusinessEvidence(self.bridge, base=base)
        self.f.service.project_evidence = combined
        preview = self.f.service.prepare(self.f.owner, "one", {"client_request_id": "combined", "retry": True, "project_context_plan_sha256": combined.sha256})
        evidence = preview["context"]["project_evidence"]
        self.assertEqual(len(evidence["categories"]["reported_implementation"]), 1)
        self.assertEqual(len(evidence["categories"]["founder_confirmed_decisions"]), 1)
        document.write_text("Changed report", encoding="utf8")
        with self.assertRaises(PermissionError):
            self.f.send(preview)
        self.f.key.assert_not_called()

    def test_stdio_requires_initialize_and_negotiates_an_existing_supported_version(self):
        request = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "acc_propose_business_update", "arguments": self.packet()}}
        output = io.BytesIO(); serve(self.bridge, "gita", io.BytesIO((json.dumps(request) + "\n").encode()), output)
        self.assertEqual(json.loads(output.getvalue())["error"]["code"], -32002)
        self.assertEqual(self.bridge.store.listing()["proposals"], [])
        initialized = self.bridge.rpc("gita", {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "future-version"}})
        self.assertEqual(initialized["result"]["protocolVersion"], "2025-06-18")

    def test_mcp_call_metadata_is_ignored_and_never_becomes_context_or_source_authority(self):
        response = self.bridge.rpc("gita", {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {
            "name": "acc_propose_business_update", "arguments": self.packet(), "_meta": {"untrusted": "META_SENTINEL"}}})
        self.assertFalse(response["result"]["isError"])
        self.assertNotIn("META_SENTINEL", response["result"]["content"][0]["text"])


if __name__ == "__main__":
    unittest.main()
