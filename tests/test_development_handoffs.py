"""Synthetic owner-local handoffs and actual event/TODAY path. No real sources."""
import copy
import hashlib
import json
import sqlite3
import unittest
from datetime import datetime, timedelta, timezone

from src.development_handoffs import DevelopmentHandoffs, HandoffPolicy, ROOT, SCOPE, TABLES, install_schema
from src.owner_config import digest
from src.owner_database import write_authorizer
from src.project_history import CODEX_PROJECT, HistoryPolicy, ProjectHistory, install_schema as install_history
from src.project_history_evidence import ProjectHistoryEvidence
from src import processing
from tools.acc_context_hook import publish_event
import test_native_ai as fixtures
import test_project_bridge as bridge_fixtures


class DevelopmentHandoffTests(unittest.TestCase):
    def setUp(self):
        self.f = fixtures.NativeAITests()
        self.f.setUp()
        self.addCleanup(self.f.doCleanups)
        processing.submit_conversation_turn(self.f.native, "one", "Make ACC useful for my daily business work.", "text")
        self.source = next(t["id"] for t in self.f.native.get_conversation("one")["turns"] if t["speaker"] == "user")
        with self.f.db.connect() as con:
            install_schema(con)
            install_history(con)
        bridge_fixtures.ProjectBridgeTests.readonly_fixture(self, self.f.db)
        self.f.db.permissions = frozenset({"native_write", "project_history_write", SCOPE})
        self.value = {"version": 1, "owner": "native", "manifest_sha256": "a" * 64, "worktree": ROOT,
                      "expires_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()}
        self.history_value = {"version": 1, "source_id": "codex", "owner": "native", "manifest_sha256": "a" * 64,
            "project_owner": "history", "project_id": "acc-business", "source_project_id": CODEX_PROJECT,
            "authorization_revision": 1, "purpose": "today_project_context", "enabled": True,
            "expires_at": None, "automatic_use": True, "refresh_mode": "on_demand", "source_kind": "codex_project", "worktree": ROOT}
        self.history_policy = HistoryPolicy(self.history_value, digest(self.history_value), "a" * 64, reader=lambda: self.history_value)
        self.history = ProjectHistory(self.f.owner, self.history_policy)
        self.value["codex_source_sha256"] = self.history_policy.sha256
        self.policy = HandoffPolicy(self.value, digest(self.value), "a" * 64, reader=lambda: self.value)
        self.service = DevelopmentHandoffs(self.f.owner, self.policy)
        self.evidence = ProjectHistoryEvidence(self.history)
        self.evidence.development_handoffs = self.service
        self.f.service.codex_history = self.evidence

    def create(self, identity="task"):
        return self.service.create("one", {"id": identity, "turn_ids": [self.source], "task": {
            "objective": "Connect the existing task handoff.", "business_benefit": "Finish daily ACC use before polishing.",
            "scope": "Code and synthetic tests in this integrated worktree only.", "acceptance_test": "Return an attributable report without executing anything automatically."}})

    def review(self, task, action="approve"):
        return self.service.review("one", task["id"], {"revision": task["revision"], "payload_sha256": task["payload_sha256"],
                                                     "action": action, "consent": action == "approve"})

    def event(self, text, *, role="user", thread="codex-thread", turn="codex-turn", link=True):
        event = {"cwd": ROOT, "hook_event_name": "UserPromptSubmit" if role == "user" else "Stop",
                 "session_id": thread, "turn_id": turn, "prompt" if role == "user" else "last_assistant_message": text}
        result = publish_event(self.history, event)
        return self.service.capture_event(self.history, event) if link and result.get("published") else False

    def complete(self):
        task = self.review(self.create())
        self.assertTrue(self.event(self.service.prompt("one", task["id"])["prompt"]))
        self.assertTrue(self.event(self.service.result_marker(task) + "\nImplemented in a synthetic fixture. No product activation.", role="assistant"))
        return task

    def test_preview_approval_copy_preserve_words_and_never_execute(self):
        original = self.f.native.get_conversation("one")["turns"]
        task = self.create()
        with self.assertRaises(BlockingIOError):
            self.service.prompt("one", task["id"])
        approved = self.review(task)
        self.assertEqual(self.review(task), approved)
        packet = self.service.prompt("one", task["id"])
        exported = json.loads(packet["prompt"].split("\nEND-ACC-DEV-HANDOFF\n", 1)[0].split("\n", 1)[1])
        self.assertEqual(exported["worktree"], ROOT)
        self.assertFalse(packet["automatic_dispatch"])
        self.assertFalse(approved["execution_authorized"])
        self.assertEqual(self.f.native.get_conversation("one")["turns"], original)
        self.assertEqual(self.f.calls, [])
        self.f.key.assert_not_called()
        self.assertEqual(self.create(), approved)

    def test_changed_task_revision_source_and_other_conversation_cannot_reuse_approval(self):
        task = self.create()
        with self.assertRaises(ValueError):
            self.service.create("one", {"id": "assistant", "turn_ids": [self.f.native.get_conversation("one")["turns"][-1]["id"]], "task": task["task"]})
        with self.assertRaises(BlockingIOError):
            self.service.create("one", {"id": task["id"], "turn_ids": [self.source], "task": {**task["task"], "scope": "Different task"}})
        with self.assertRaises(KeyError):
            self.service.get("other", task["id"])
        with self.assertRaises(PermissionError):
            self.service.require_owner(copy.copy(self.f.owner))
        with self.assertRaises(BlockingIOError):
            self.review({**task, "payload_sha256": "0" * 64})
        approved = self.review(task)
        self.review(approved, "revoke")
        with self.assertRaises(BlockingIOError):
            self.service.prompt("one", task["id"])
        with self.assertRaises(BlockingIOError):
            self.review(task)

    def test_actual_hook_to_today_ticket_save_and_reopen_retains_task_and_report_provenance(self):
        task = self.complete()
        # A newer unrelated report must not displace the exact task's result.
        self.event("Unrelated later development report.", role="assistant", thread="unrelated", turn="different", link=False)
        preview = self.f.prepare(nonce="task-followup")
        records = preview["context"]["authorized_codex_history"]["entries"]
        linked = [r for r in records if r["data"].get("development_handoff")]
        self.assertEqual(len(linked), 1)
        self.assertEqual(linked[0]["data"]["development_handoff"]["payload_sha256"], task["payload_sha256"])
        self.assertEqual(linked[0]["data"]["development_handoff"]["task_excerpt"]["business_benefit"], task["task"]["business_benefit"])
        self.assertEqual(linked[0]["origin"]["thread_id"], "codex-thread")
        self.assertEqual(linked[0]["origin"]["turn_id"], "codex-turn")
        self.assertNotIn("UNRELATED_PRIVATE_SENTINEL", json.dumps(records))
        saved = self.f.send(preview)["conversation"]["turns"][-1]
        self.assertEqual(saved["response_diagnostic"]["codex_history"], preview["context"]["authorized_codex_history"])
        reopened = DevelopmentHandoffs(self.f.owner, self.policy).get("one", task["id"])
        self.assertEqual(len(reopened["events"]), 2)
        self.assertFalse(reopened["execution_authorized"])

    def test_duplicate_events_are_idempotent_but_different_codex_turn_is_not_a_second_dispatch(self):
        task = self.complete()
        self.assertTrue(self.event(self.service.prompt("one", task["id"])["prompt"]))
        with self.assertRaises(BlockingIOError):
            self.event(self.service.prompt("one", task["id"])["prompt"], turn="second-turn")
        self.assertEqual(len(self.service.get("one", task["id"])["events"]), 2)

    def test_result_needs_exact_task_marker_and_same_captured_codex_turn(self):
        task = self.review(self.create())
        packet = self.service.prompt("one", task["id"])["prompt"]
        with self.assertRaises(BlockingIOError):
            self.event(packet.replace("Connect the existing task", "Replace the existing task"))
        self.assertTrue(self.event(packet))
        report = self.service.result_marker(task) + "\nReported work."
        self.assertFalse(self.event(report, role="assistant", turn="wrong-turn"))
        with self.assertRaises(BlockingIOError):
            self.event("An unlinked completion claim.", role="assistant")
        self.assertTrue(self.event(report, role="assistant"))

    def test_exact_packet_and_one_terminal_lf_link_without_changing_captured_evidence(self):
        for index, suffix in enumerate(("", "\n")):
            with self.subTest(suffix=repr(suffix)):
                task = self.review(self.create(f"packet-{index}"))
                packet = self.service.prompt("one", task["id"])["prompt"]
                captured = packet + suffix
                turn = f"packet-turn-{index}"
                item = "event_" + digest({"session": "codex-thread", "turn": turn, "role": "user"})
                query = ("SELECT sha256,body,text_index,received_at FROM project_history_pages "
                         "WHERE source_id=? AND thread_id=? AND json_extract(body,'$.messages[0].item_id')=?")
                params = (self.history.source, "codex-thread", item)
                self.event(captured, turn=turn, link=False)
                with self.f.db.connect(readonly=True) as con:
                    before = tuple(con.execute(query, params).fetchone())
                self.assertTrue(self.event(captured, turn=turn))
                with self.f.db.connect(readonly=True) as con:
                    self.assertEqual(tuple(con.execute(query, params).fetchone()), before)
                message = json.loads(before[1])["messages"][0]
                captured_hash = hashlib.sha256(captured.encode("utf-8")).hexdigest()
                self.assertEqual(message["text"], captured)
                self.assertEqual(message["text_sha256"], captured_hash)
                linked = self.service.get("one", task["id"])
                self.assertEqual(linked["payload_sha256"], task["payload_sha256"])
                self.assertEqual(linked["revision"], task["revision"])
                self.assertEqual(linked["events"][0]["text_sha256"], captured_hash)
                self.assertEqual(linked["events"][0]["page_sha256"], before[0])
                report = self.service.result_marker(task) + "\nSynthetic report."
                self.assertTrue(self.event(report, role="assistant", turn=turn))
                result = self.service.report_for_conversation(self.history, "one")
                self.assertEqual(result["development_handoff"]["id"], task["id"])
                self.assertEqual(result["turn_id"], turn)
        self.assertEqual(self.f.calls, [])
        self.f.key.assert_not_called()

    def test_prompt_rejects_other_whitespace_and_content_changes(self):
        task = self.review(self.create())
        packet = self.service.prompt("one", task["id"])["prompt"]
        changed = {
            "two_terminal_lfs": packet + "\n\n",
            "terminal_crlf": packet + "\r\n",
            "terminal_cr": packet + "\r",
            "terminal_space": packet + " ",
            "terminal_tab": packet + "\t",
            "space_before_terminal_lf": packet + " \n",
            "space_after_terminal_lf": packet + "\n ",
            "leading_lf": "\n" + packet,
            "leading_space": " " + packet,
            "internal_indentation": packet.replace('  "conversation_id":', '   "conversation_id":', 1),
            "changed_word_with_terminal_lf": packet.replace("Connect the existing task", "Replace the existing task") + "\n",
            "changed_revision_with_terminal_lf": packet.replace('"revision": 1', '"revision": 2', 1) + "\n",
            "changed_digest_with_terminal_lf": packet.replace(task["payload_sha256"], "0" * 64) + "\n",
        }
        for index, (label, text) in enumerate(changed.items()):
            with self.subTest(change=label):
                self.assertNotEqual(text, packet)
                try:
                    accepted = self.event(text, turn=f"rejected-{index}")
                except BlockingIOError:
                    accepted = False
                self.assertFalse(accepted)
                self.assertEqual(self.service.get("one", task["id"])["events"], [])
        self.assertEqual(self.f.calls, [])
        self.f.key.assert_not_called()

    def historical_fixture(self):
        task = self.review(self.create())
        packet = self.service.prompt("one", task["id"])["prompt"] + "\n"
        report = self.service.result_marker(task) + "\nExisting synthetic result."
        self.event(packet, link=False)
        self.event(report, role="assistant", link=False)
        previous_source = self.history_policy.sha256
        with self.f.db.connect(readonly=True) as con:
            pages = [tuple(row) for row in con.execute("SELECT sha256,body,text_index,received_at FROM project_history_pages ORDER BY rowid")]
        events = {}
        for page in pages:
            message = json.loads(page[1])["messages"][0]
            events[message["speaker"]] = {"item_id": message["item_id"], "text_sha256": message["text_sha256"], "page_sha256": page[0]}
        historical = {key: task[key] for key in ("id", "conversation_id", "payload_sha256", "revision", "manifest_sha256")}
        historical.update(source_id=self.history.source, codex_source_sha256=previous_source,
                          thread_id="codex-thread", turn_id="codex-turn", events=events)
        self.history_value = {**self.history_value, "manifest_sha256": "b" * 64, "revocation_policy_sha256s": [previous_source]}
        self.history_policy = HistoryPolicy(self.history_value, digest(self.history_value), "b" * 64, reader=lambda: self.history_value)
        self.history = ProjectHistory(self.f.owner, self.history_policy)
        self.value = {**self.value, "manifest_sha256": "b" * 64, "codex_source_sha256": self.history_policy.sha256, "historical_task": historical}
        self.policy = HandoffPolicy(self.value, digest(self.value), "b" * 64, reader=lambda: self.value)
        self.service = DevelopmentHandoffs(self.f.owner, self.policy)
        return task, packet, report, pages

    def test_historical_pair_survives_code_rollover_without_rewriting_approval_or_capture(self):
        task, packet, report, pages = self.historical_fixture()
        self.assertTrue(self.event(packet))
        self.assertTrue(self.event(report, role="assistant"))
        saved = self.service.get("one", task["id"])
        for key in ("id", "revision", "payload_sha256", "manifest_sha256", "reviews", "sources"):
            self.assertEqual(saved[key], task[key])
        with self.f.db.connect(readonly=True) as con:
            self.assertEqual([tuple(row) for row in con.execute("SELECT sha256,body,text_index,received_at FROM project_history_pages ORDER BY rowid")], pages)
        evidence = ProjectHistoryEvidence(self.history)
        evidence.development_handoffs = self.service
        context = evidence.for_request(self.f.owner, {"id": "read-only-check", "conversation_id": "one", "text": "What happened?", "created_at": task["reviews"][0]["created_at"]})
        linked = [entry for entry in context["entries"] if entry["data"].get("development_handoff")]
        self.assertEqual(len(linked), 1)
        self.assertEqual(linked[0]["data"]["development_handoff"]["id"], task["id"])
        self.assertTrue(evidence.development_handoffs.validate_binding(linked[0]["data"]["development_handoff"]))
        self.f.key.assert_not_called()
        self.assertEqual(self.f.calls, [])

    def test_historical_compatibility_never_accepts_another_task_or_changed_identity(self):
        task, packet, report, _ = self.historical_fixture()
        for key, value in (("id", "other-task"), ("conversation_id", "other"), ("revision", 2),
                           ("payload_sha256", "0" * 64), ("manifest_sha256", "c" * 64)):
            with self.subTest(field=key), self.assertRaises(PermissionError):
                self.service._approved({**task, key: value})
        with self.assertRaises(PermissionError):
            self.event(packet, turn="different-turn")
        self.assertEqual(self.service.get("one", task["id"])["events"], [])
        self.assertTrue(self.event(packet))
        with self.assertRaises(PermissionError):
            self.event(report + " Changed result.", role="assistant")
        self.assertEqual(len(self.service.get("one", task["id"])["events"]), 1)

    def test_historical_source_lineage_and_revocations_remain_required(self):
        task, packet, report, _ = self.historical_fixture()
        original = self.history.policy.value
        self.history.policy.value = {key: value for key, value in original.items() if key != "revocation_policy_sha256s"}
        with self.assertRaises(PermissionError):
            self.event(packet)
        self.history.policy.value = original
        with self.f.db.connect() as con:
            con.execute("INSERT INTO project_history_syncs(source_id,status,detail,created_at) VALUES(?,?,?,?)",
                        (self.history.source, "revoked", self.value["historical_task"]["codex_source_sha256"], task["reviews"][0]["created_at"]))
        with self.assertRaises(PermissionError):
            self.service._approved(task)
        with self.assertRaises(PermissionError):
            self.event(packet)

    def test_historical_task_withdrawal_and_policy_changes_block_result_and_retrieval(self):
        task, packet, report, _ = self.historical_fixture()
        self.assertTrue(self.event(packet))
        self.review(task, "revoke")
        with self.assertRaises(BlockingIOError):
            self.event(report, role="assistant")
        self.assertIsNone(self.service.report_for_conversation(self.history, "one"))
        self.policy.value["historical_task"]["events"]["assistant"]["text_sha256"] = "0" * 64
        with self.assertRaises(PermissionError):
            self.policy.check()

    def test_revocation_after_preview_blocks_model_send_without_spending(self):
        task = self.complete()
        preview = self.f.prepare(nonce="before-revoke")
        self.review(task, "revoke")
        with self.assertRaises((PermissionError, BlockingIOError)):
            self.f.send(preview)
        self.f.key.assert_not_called()
        self.assertEqual(self.f.calls, [])
        self.assertEqual(self.f.native.get_conversation("one")["turns"][-1]["speaker"], "user")

    def test_policy_expiry_and_cross_owner_source_block_linkage(self):
        task = self.review(self.create())
        self.history.owner = copy.copy(self.f.owner)
        with self.assertRaises(PermissionError):
            self.service.capture_event(self.history, {})
        self.value["expires_at"] = "2000-01-01T00:00:00+00:00"
        with self.assertRaises(PermissionError):
            self.service.prompt("one", task["id"])

    def test_revoke_immediately_before_reply_transaction_cannot_save_stale_linked_context(self):
        task = self.complete()
        preview = self.f.prepare(nonce="revoke-at-save")
        original = self.f.native.save_conversation_assistant_turn
        def race(*args, **kwargs):
            self.review(task, "revoke")
            return original(*args, **kwargs)
        self.f.native.save_conversation_assistant_turn = race
        with self.assertRaises(RuntimeError):
            self.f.send(preview)
        conversation = self.f.native.get_conversation("one")
        self.assertEqual(conversation["turns"][-1]["speaker"], "user")
        self.assertEqual(conversation["status"], "response_failed")
        self.assertEqual(len(self.f.calls), 1)  # One fake response; no retry.

    def test_explicit_storage_and_scope_no_migration_and_authorizer_is_narrow(self):
        self.f.db.permissions = frozenset({"native_write"})
        with self.assertRaises(PermissionError):
            DevelopmentHandoffs(self.f.owner, self.policy)
        with self.f.db.connect() as con:
            con.set_authorizer(write_authorizer(frozenset({SCOPE})))
            for sql in ("DELETE FROM development_handoffs", "UPDATE conversation_turns SET text='changed'", "CREATE TABLE forbidden(id)"):
                with self.assertRaises(sqlite3.DatabaseError):
                    con.execute(sql)
        with self.f.db.connect() as con:
            self.assertTrue(TABLES <= {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")})
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0], 9)

    def test_edited_report_loses_link_and_new_questions_do_not_revoke_exact_saved_task(self):
        task = self.complete()
        self.assertIsNotNone(self.service.report_for_conversation(self.history, "one"))
        self.f.prepare(nonce="ordinary-new-question")
        self.assertTrue(self.service.get("one", task["id"])["fresh"])
        with self.assertRaises(BlockingIOError):
            self.event(self.service.result_marker(task) + "\nA later correction to this report.", role="assistant")
        self.assertIsNone(self.service.report_for_conversation(self.history, "one"))

    def test_malformed_schema_and_installer_failure_never_repair_or_leave_partial_storage(self):
        with self.f.db.connect() as con:
            con.execute("DROP TRIGGER development_handoffs_no_update")
        with self.assertRaises(RuntimeError):
            DevelopmentHandoffs(self.f.owner, self.policy)
        from src.db import Database
        from src.native_brain_dump import install_native_schema
        temporary = Database(self.f.folder / "installer.sqlite3")
        with temporary.connect() as con:
            install_native_schema(con)
            con.set_authorizer(lambda action, first, *rest: sqlite3.SQLITE_DENY if action == sqlite3.SQLITE_CREATE_TABLE and first == "development_handoff_reviews" else sqlite3.SQLITE_OK)
            with self.assertRaises(sqlite3.DatabaseError):
                install_schema(con)
            con.set_authorizer(None)
            self.assertFalse(TABLES & {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")})


class DevelopmentHandoffHTTPTests(unittest.TestCase):
    def setUp(self):
        from test_owner_routing import OwnerRoutingTests
        from test_subscription_ai import policy_value, FakeRPC
        from src.native_ai import AllowanceLedger
        from src.subscription_ai import SubscriptionAI, SubscriptionPolicy
        from src.codex_plan_runtime import CodexPlanRuntime
        self.f = OwnerRoutingTests()
        self.f.setUp()
        self.addCleanup(self.f.doCleanups)
        self.owner = self.f.registry.owners["early"]
        with sqlite3.connect(self.owner.db.path) as con:
            install_schema(con)
            install_history(con)
        self.owner.db.permissions |= {SCOPE, "project_history_write"}
        self.manifest = digest(self.f.manifest)
        source = {"version": 1, "source_id": "codex", "owner": "early", "manifest_sha256": self.manifest,
            "project_owner": "history", "project_id": "acc-business", "source_project_id": CODEX_PROJECT,
            "authorization_revision": 1, "purpose": "today_project_context", "enabled": True,
            "expires_at": None, "automatic_use": True, "refresh_mode": "on_demand", "source_kind": "codex_project", "worktree": ROOT}
        self.source = HistoryPolicy(source, digest(source), self.manifest, reader=lambda: source)
        history = ProjectHistory(self.owner, self.source)
        subscription = {**policy_value(self.f.folder, "early", self.manifest), "version": 3, "experience": "daily", "remember_native_history": True}
        policy = SubscriptionPolicy(subscription)
        AllowanceLedger.create(policy)
        self.ai = SubscriptionAI(policy, AllowanceLedger(policy), CodexPlanRuntime(policy, rpc_factory=FakeRPC), codex_history=ProjectHistoryEvidence(history))
        value = {"version": 1, "owner": "early", "manifest_sha256": self.manifest, "worktree": ROOT,
                 "expires_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(), "codex_source_sha256": self.source.sha256}
        self.service = DevelopmentHandoffs(self.owner, HandoffPolicy(value, digest(value), self.manifest, reader=lambda: value))
        self.base = "/api/brain-dump/threads/shared-native-id/development-handoffs"

    def test_real_owner_routes_roundtrip_default_denial_source_stamp_and_other_stores_preserved(self):
        from src.owner_routes import make_owner_handler
        before = self.f.state()
        self.assertEqual(self.f.request(self.base, "early")[0], 403)
        self.f.host.RequestHandlerClass = make_owner_handler(self.f.registry, native_ai=self.ai, development_handoffs=self.service)
        self.assertTrue(self.f.request("/api/capabilities", "early")[1]["development_handoffs"])
        for owner in (None, "later", "history", "writing"):
            self.assertEqual(self.f.request(self.base, owner)[0], 403)
        self.assertEqual(self.f.request(self.base, "early", stamp="0" * 64)[0], 403)
        self.assertEqual(self.f.request(self.base, "early", origin="https://example.com")[0], 403)
        source = next(t["id"] for t in self.owner.native.get_conversation("shared-native-id")["turns"] if t["speaker"] == "user")
        data = {"id": "http-task", "turn_ids": [source], "task": {"objective": "Connect task handoff", "business_benefit": "Use ACC daily", "scope": "Synthetic tests only", "acceptance_test": "Attributable saved result"}}
        status, task, _ = self.f.request(self.base, "early", "POST", data)
        self.assertEqual(status, 200)
        review = {"revision": 0, "payload_sha256": task["payload_sha256"], "action": "approve", "consent": True}
        task = self.f.request(self.base + "/http-task/review", "early", "POST", review)[1]
        packet = self.f.request(self.base + "/http-task/prompt", "early")[1]["prompt"]
        for role, text in (("user", packet), ("assistant", self.service.result_marker(task) + "\nSynthetic result. No real changes.")):
            event = {"cwd": ROOT, "hook_event_name": "UserPromptSubmit" if role == "user" else "Stop", "session_id": "http-session", "turn_id": "http-turn", "prompt" if role == "user" else "last_assistant_message": text}
            result = self.f.request("/api/project-context/codex/event", "early", "POST", {"event": event, "source_sha256": self.source.sha256, "read_native_memory": False})
            self.assertEqual(result[0], 200)
            self.assertTrue(result[1]["development_handoff_linked"])
        saved = self.f.request(self.base, "early")[1]["tasks"][0]
        self.assertEqual(len(saved["events"]), 2)
        self.assertIsNone(self.ai.runtime.rpc)
        after = self.f.state()
        for owner in ("history", "later", "writing"):
            self.assertEqual(after[owner], before[owner])
        for table in ("conversation_sessions", "conversation_turns", "daily_sessions"):
            self.assertEqual(after["early"]["tables"][table], before["early"]["tables"][table])

    def test_factory_refuses_other_owner_or_source_binding(self):
        from src.owner_routes import make_owner_handler
        with self.assertRaises(PermissionError):
            make_owner_handler(self.f.registry, development_handoffs=self.service)
        self.service.policy.value["codex_source_sha256"] = "0" * 64
        with self.assertRaises(PermissionError):
            make_owner_handler(self.f.registry, native_ai=self.ai, development_handoffs=self.service)
