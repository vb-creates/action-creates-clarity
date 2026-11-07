"""Synthetic history backfill, coverage, revocation and native request integration."""
import copy
import hashlib
import io
import json
import sqlite3
import unittest
from datetime import datetime, timedelta, timezone

import test_native_ai as fixtures
import test_project_bridge as bridge_fixtures
from src.project_history import GITA, HistoryPolicy, ProjectHistory, install_schema, normalized_page
from src.project_history_evidence import ProjectHistoryEvidence
from src.owner_config import digest
from src.storage_owners import StorageOwner
from src.owner_database import write_authorizer
from src.connected_context_security import validate_connected_text, validate_transcript_text
from tools.project_history_bridge import serve


class ProjectHistoryTests(unittest.TestCase):
    def setUp(self):
        self.f = fixtures.NativeAITests()
        self.f.setUp()
        self.addCleanup(self.f.doCleanups)
        bridge_fixtures.ProjectBridgeTests.readonly_fixture(self, self.f.db)
        with self.f.db.connect() as con:
            install_schema(con)
        self.f.db.permissions = frozenset({"native_write", "project_history_write"})
        self.value = {"version": 1, "source_id": "gita-history", "owner": "native", "manifest_sha256": "a" * 64,
            "project_owner": "history", "project_id": "acc-business", "source_project_id": GITA,
            "authorization_revision": 1, "purpose": "today_project_context", "enabled": True,
            "expires_at": None, "automatic_use": True, "refresh_mode": "on_demand", "source_kind": "chatgpt_project", "worktree": None}
        self.policy = HistoryPolicy(self.value, digest(self.value), "a" * 64, reader=lambda: self.value)
        self.history = ProjectHistory(self.f.owner, self.policy)
        self.updated = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
        self.thread = {"thread_id": "gita-thread", "title": "Actual source title", "project_id": GITA, "updated_at": self.updated}
        self.packet = {"project_id": GITA, "scope": "project_ui", "exhausted": False, "threads": [self.thread]}
        self.history.inventory(self.packet)

    def page(self, text="We are building a business around ACC.", *, cursor=None, next_cursor=None, speaker="user", identity="one"):
        return {"project_id": GITA, "thread_id": "gita-thread", "cursor": cursor, "next_cursor": next_cursor,
            "has_more": next_cursor is not None, "source_updated_at": self.updated, "character_limit": 20000, "attachments_excluded": True, "source_extent":"bounded_tool_view",
            "messages": [{"turn_id": "turn-" + identity, "item_id": "item-" + identity, "speaker": speaker,
                "source_created_at": self.updated, "source_time_basis": "turn_started_at", "text": text,
                "text_sha256": hashlib.sha256(text.encode()).hexdigest(), "withheld": False, "truncated": False}]}

    def test_recent_listing_never_proves_complete_discovery_and_older_ui_threads_can_be_registered(self):
        with self.assertRaises(ValueError):
            self.history.inventory({**self.packet, "scope": "recent_listing", "exhausted": True})
        self.assertEqual(self.history.status()["known_threads"], 1)
        self.assertFalse(self.history.status()["coverage_complete"])

    def test_terminal_page_without_head_or_missing_cursor_does_not_prove_full_history(self):
        self.history.import_page(self.page(cursor="older"))
        self.assertFalse(self.history.status()["all_known_history_ends_reached"])
        self.history.import_page(self.page(next_cursor="missing", identity="two"))
        self.assertFalse(self.history.status()["all_known_history_ends_reached"])
        self.assertEqual(self.history.status()["threads"][0]["next_cursor"], "missing")

    def test_complete_cursor_chain_and_exhausted_inventory_are_both_required(self):
        self.history.import_page(self.page(next_cursor="older"))
        self.history.import_page(self.page(cursor="older", identity="old"))
        self.assertTrue(self.history.status()["all_known_history_ends_reached"])
        self.assertFalse(self.history.status()["coverage_complete"])
        self.history.inventory({**self.packet, "exhausted": True})
        self.assertTrue(self.history.status()["returned_view_coverage_complete"])
        self.assertFalse(self.history.status()["coverage_complete"])
        self.assertFalse(self.history.status()["upstream_full_history_verified"])

    def test_import_is_idempotent_and_edits_keep_originals_without_resurrecting_old_query_matches(self):
        original = self.page("I want to build a public newsletter.")
        self.history.import_page(original)
        self.history.import_page(original)
        self.history.import_page(self.page("Correction: I prefer a private journal."))
        with self.f.db.connect(readonly=True) as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM project_history_pages").fetchone()[0], 2)
            self.assertIn("public newsletter", con.execute("SELECT body FROM project_history_pages ORDER BY rowid LIMIT 1").fetchone()[0])
        self.assertEqual(self.history.search("newsletter"), [])
        self.assertIn("private journal", self.history.search("journal")[0]["text"])

    def test_wrong_project_unknown_thread_changed_hash_and_looping_cursor_fail_without_writes(self):
        for changed in ({"project_id": "other"}, {"thread_id": "unregistered"}, {"cursor": "loop", "next_cursor": "loop", "has_more": True}):
            with self.assertRaises((ValueError, PermissionError)):
                self.history.import_page({**self.page(), **changed})
        p = self.page()
        p["messages"][0]["text"] = "tampered"
        with self.assertRaises(ValueError):
            self.history.import_page(p)
        with self.f.db.connect(readonly=True) as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM project_history_pages").fetchone()[0], 0)

    def test_normalizer_preserves_roles_ids_dates_and_withholds_credentials_and_attachments(self):
        text = "sk-" + "x" * 24
        result = {"thread": {"id": "gita-thread", "kind": "chatgpt"}, "page": {"hasMore": False, "nextCursor": None},
            "attachments": [{"private": "must not import"}], "turns": [{"id": "t", "startedAt": 1700000000, "items": [
                {"type": "userMessage", "id": "u", "content": [{"type": "text", "text": "Exact original words"}]},
                {"type": "agentMessage", "id": "a", "text": text}, {"type": "tool", "text": "never import tool output"}]}]}
        packet = normalized_page(result, self.thread)
        self.assertEqual([m["speaker"] for m in packet["messages"]], ["user", "assistant"])
        self.assertEqual(packet["messages"][0]["text"], "Exact original words")
        self.assertTrue(packet["messages"][1]["withheld"])
        self.assertNotIn(text, json.dumps(packet))
        self.assertNotIn("must not import", json.dumps(packet))
        self.assertEqual(packet["messages"][0]["source_time_basis"], "turn_started_at")

    def test_reference_placeholders_and_attachment_annotations_are_not_authored_context(self):
        result={"thread":{"id":"gita-thread","kind":"chatgpt"},"page":{"hasMore":False,"nextCursor":None},
            "turns":[{"id":"t","startedAt":1700000000,"items":[
                {"type":"userMessage","id":"u","content":[{"type":"text","text":"Please create a handoff before the next conversation."}]},
                {"type":"agentMessage","id":"a","text":'::chatgpt-content-reference{index="2" source_message_id="a"}'},
                {"type":"userMessage","id":"image-user","content":[{"type":"text","text":"See this.\n[User attached 1 image; image contents were not included]"}]}]}]}
        packet=normalized_page(result,self.thread)
        self.assertEqual(packet["messages"][0]["text"],"Please create a handoff before the next conversation.")
        self.assertTrue(all(m["withheld"] and not m["text"] for m in packet["messages"][1:]))
        self.history.import_page(packet)
        selected=self.history.search("handoff conversation")
        self.assertEqual([r["item_id"] for r in selected],["u"])
        self.assertEqual(self.history.status()["withheld_messages"],2)
        self.assertFalse(self.history.status()["coverage_complete"])

    def test_manual_codex_delivery_is_worktree_bound_without_claiming_live_hooks(self):
        from src.project_history import CODEX_PROJECT
        from pathlib import Path
        value={**self.value,"source_id":"codex-handoff","source_kind":"codex_project","source_project_id":CODEX_PROJECT,
               "worktree":str(Path(__file__).resolve().parent.parent)}
        history=ProjectHistory(self.f.owner,HistoryPolicy(value,digest(value),"a"*64,reader=lambda:value))
        thread={**self.thread,"project_id":CODEX_PROJECT}
        history.inventory({"project_id":CODEX_PROJECT,"scope":"codex_event","exhausted":False,"threads":[thread]})
        history.import_page({**self.page("The latest ACC handoff reports that shared context remains unfinished.",speaker="assistant"),
                             "project_id":CODEX_PROJECT,"source_extent":"captured_event"})
        envelope=ProjectHistoryEvidence(history).for_request(self.f.owner,{"id":"query","text":"ACC handoff shared context","created_at":self.updated})
        self.assertEqual(envelope["entries"][0]["origin"]["membership"],"worktree-bound-publisher-reported")
        self.assertIn("live hook",json.dumps(envelope))

    def test_historical_path_mentions_are_text_not_file_access_and_metadata_guards_remain_strict(self):
        text = r"The earlier report mentioned C:\Private\data\example.sqlite3."
        validate_transcript_text(text)
        with self.assertRaises(ValueError):
            validate_connected_text(text)
        self.history.import_page(self.page(text))
        envelope = ProjectHistoryEvidence(self.history).for_request(self.f.owner, {"id": "u", "text": "earlier report", "created_at": self.updated})
        self.assertIn("example.sqlite3", json.dumps(envelope))

    def test_automatic_retrieval_uses_same_native_ticket_and_preview_fence_without_excerpt_opt_in(self):
        self.history.import_page(self.page())
        self.f.service.project_history = ProjectHistoryEvidence(self.history)
        preview = self.f.prepare()
        self.assertIn("authorized_project_history", preview["context"])
        # The user's query is about private reflection; no unrelated source is
        # invented to fill a budget. A matching query retrieves the original text.
        self.assertEqual(self.f.calls, [])
        self.f.send(preview)
        self.assertIn("project_history", self.f.native.get_conversation("one")["turns"][-1]["response_diagnostic"])

    def test_history_change_after_preview_requires_fresh_review_and_keeps_user_words(self):
        self.history.import_page(self.page("My correction: private reflection matters."))
        self.f.service.project_history = ProjectHistoryEvidence(self.history)
        preview = self.f.prepare()
        self.history.import_page(self.page("New private reflection context", identity="two"))
        with self.assertRaises((PermissionError, BlockingIOError)):
            self.f.send(preview)
        self.assertEqual(len(self.f.native.get_conversation("one")["turns"]), 1)
        self.assertEqual(self.f.calls, [])

    def test_revocation_stops_sync_and_pending_exposure_but_new_native_only_request_can_continue(self):
        self.history.import_page(self.page("My correction: I want private reflection."))
        evidence = ProjectHistoryEvidence(self.history)
        self.f.service.project_history = evidence
        preview = self.f.prepare()
        self.history.revoke(self.f.owner)
        with self.assertRaises(PermissionError):
            self.history.import_page(self.page(identity="two"))
        with self.assertRaises(PermissionError):
            self.f.send(preview)
        self.assertFalse(evidence.option(self.f.owner)["available"])
        self.assertFalse(evidence.for_request(self.f.owner, {"id": "new", "text": "Unrelated reflection", "created_at": self.updated})["available"])
        with self.f.db.connect(readonly=True) as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM project_history_pages").fetchone()[0], 1)

    def test_owner_scope_and_append_only_sql_protect_existing_workstreams(self):
        with self.assertRaises(PermissionError):
            self.history.status(StorageOwner("other", "Other", "native", self.f.db))
        self.history.import_page(self.page())
        with self.f.db.connect() as con:
            con.set_authorizer(write_authorizer({"project_history_write"}))
            for statement in ("UPDATE project_history_pages SET text_index='changed'", "DELETE FROM project_history_pages",
                              "INSERT INTO project_contributions VALUES('bad')", "UPDATE conversation_turns SET text='changed'"):
                with self.assertRaises(sqlite3.DatabaseError):
                    con.execute(statement)
            con.set_authorizer(None)

    def test_publisher_status_has_no_model_or_raw_history_read_operation(self):
        incoming = io.BytesIO(b'{"operation":"status","data":{}}\n')
        outgoing = io.BytesIO()
        serve(self.history, incoming, outgoing)
        self.assertTrue(json.loads(outgoing.getvalue())["ok"])
        outgoing = io.BytesIO()
        serve(self.history, io.BytesIO(b'{"operation":"read_other_owner","data":{}}\n'), outgoing)
        self.assertFalse(json.loads(outgoing.getvalue())["ok"])

    def test_activity_refresh_is_coalesced_and_never_claims_source_delivery_or_uses_a_timer(self):
        first = self.history.request_refresh(self.f.owner, "app_open")
        second = self.history.request_refresh(self.f.owner, "conversation_start")
        self.assertFalse(first["collection_performed"])
        self.assertTrue(second["coalesced"])
        status = self.history.status()
        self.assertTrue(status["refresh_requested"])
        self.assertIsNone(status["last_successful_sync"])
        self.assertEqual(status["refresh_mode"], "on_demand")
        self.history.sync_event("partial", "Supported publisher delivered a bounded page.")
        self.assertFalse(self.history.status()["refresh_requested"])

    def test_codex_events_are_worktree_bound_and_never_read_transcript_path_or_invent_old_history(self):
        from src.project_history import CODEX_PROJECT
        from tools.acc_context_hook import publish_event, ROOT
        from unittest.mock import patch
        policy_value = {**self.value, "source_id":"codex-events", "source_kind":"codex_project",
                        "source_project_id":CODEX_PROJECT, "worktree":str(ROOT)}
        policy = HistoryPolicy(policy_value,digest(policy_value),"a"*64,reader=lambda:policy_value)
        source = ProjectHistory(self.f.owner,policy)
        event={"hook_event_name":"UserPromptSubmit","cwd":str(ROOT),"session_id":"session","turn_id":"turn",
               "prompt":"Current private reflection task.","transcript_path":r"C:\Private\Codex\journal.jsonl"}
        with patch("builtins.open",side_effect=AssertionError("No journal or file read")):
            self.assertTrue(publish_event(source,event)["published"])
            self.assertTrue(publish_event(source,event)["duplicate"])
        with self.assertRaises(PermissionError):
            publish_event(source,{**event,"cwd":str(ROOT.parent / "acc-posts-v1")})
        self.assertFalse(source.status()["coverage_complete"])
        self.f.service.codex_history=ProjectHistoryEvidence(source)
        preview=self.f.prepare()
        entry=preview["context"]["authorized_codex_history"]["entries"][0]
        self.assertEqual(entry["kind"],"codex_message")
        self.assertEqual(entry["origin"]["source_project_id"],CODEX_PROJECT)
        self.assertNotIn("confirmation",entry)

    def test_stop_hook_does_not_request_another_model_turn(self):
        from src.project_history import CODEX_PROJECT
        from tools.acc_context_hook import publish_event, ROOT
        value={**self.value,"source_id":"codex-events","source_kind":"codex_project","source_project_id":CODEX_PROJECT,"worktree":str(ROOT)}
        source=ProjectHistory(self.f.owner,HistoryPolicy(value,digest(value),"a"*64,reader=lambda:value))
        result=publish_event(source,{"hook_event_name":"Stop","cwd":str(ROOT),"session_id":"session","turn_id":"turn",
                                   "last_assistant_message":"Codex reported completing a change."})
        self.assertTrue(result["published"])
        self.assertEqual(result["speaker"],"assistant")
        self.assertFalse(publish_event(source,{"hook_event_name":"Stop","cwd":str(ROOT),"stop_hook_active":True})["published"])

    def test_subscription_backend_receives_automatic_history_without_keys_or_provider_fallback(self):
        import test_subscription_ai as subscription
        from src.subscription_ai import SubscriptionPolicy, SubscriptionAI
        from src.native_ai import AllowanceLedger
        from src.codex_plan_runtime import CodexPlanRuntime
        self.history.import_page(self.page("Private reflection is part of my business-building routine."))
        policy=SubscriptionPolicy(subscription.policy_value(self.f.folder))
        AllowanceLedger.create(policy)
        runtime=CodexPlanRuntime(policy,rpc_factory=subscription.FakeRPC)
        runtime.connect()
        self.f.service=SubscriptionAI(policy,AllowanceLedger(policy),runtime,project_history=ProjectHistoryEvidence(self.history))
        preview=self.f.prepare()
        self.assertIn("gita_conversation_text",preview["request_json"])
        self.f.send(preview)
        self.f.key.assert_not_called()
        self.assertEqual(self.f.calls,[])
        self.assertEqual(self.f.native.get_conversation("one")["turns"][-1]["response_diagnostic"]["billing"],"chatgpt_subscription")

    def test_stale_context_retry_refreshes_evidence_without_duplicating_saved_user_words(self):
        self.history.import_page(self.page("I want private reflection."))
        self.f.service.project_history=ProjectHistoryEvidence(self.history)
        original=self.f.prepare()
        self.history.import_page(self.page("New private reflection context.",identity="new"))
        with self.assertRaises((PermissionError,BlockingIOError)):
            self.f.send(original)
        self.f.service.revoke(self.f.owner,"one",{"ticket_id":original["ticket"]["id"]})
        fresh=self.f.service.prepare(self.f.owner,"one",{"client_request_id":"retry-new-context","retry":True})
        self.assertIn("New private reflection context",fresh["request_json"])
        self.assertEqual(len(self.f.native.get_conversation("one")["turns"]),1)
        self.f.send(fresh)
        self.assertEqual(len(self.f.native.get_conversation("one")["turns"]),2)
