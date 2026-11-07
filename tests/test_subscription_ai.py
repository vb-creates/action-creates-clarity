"""Synthetic subscription admission, exact-input consent and real native persistence."""
import copy
import hashlib
import io
import json
import queue
import tempfile
import unittest
from contextlib import redirect_stdout
from types import SimpleNamespace
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import Mock, patch

from src.db import Database
from src.native_brain_dump import install_native_schema
from src.storage_owners import StorageOwner
from src.owner_config import digest
from src.native_ai import AllowanceLedger, MODEL, canonical
from src.subscription_ai import SubscriptionAI, SubscriptionPolicy, quota_view
from src.codex_plan_runtime import (CodexPlanRuntime, StdioRPC, CONFIG, CONFIG_TEXT, PlanLimitError,
                                   CodexOperationError, CodexProtocolError, check_inference_protocol)
from src.codex_plan_runtime import PERMISSION_PROFILE


def policy_value(folder, owner="native", manifest="a" * 64):
    home = folder / "isolated-codex"
    return {"version": 1, "allowance_id": "synthetic-subscription", "manifest_sha256": manifest,
            "owners": [owner], "model": MODEL, "max_attempts": 10, "max_request_bytes": 40000,
            "expires_at": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
            "ledger": str(folder / "subscription.json"), "executable": str(folder / "codex.exe"),
            "executable_sha256": hashlib.sha256(b"synthetic binary; never execute").hexdigest(),
            "runtime_home": str(home), "runtime_config_sha256": hashlib.sha256(CONFIG_TEXT.encode()).hexdigest(),
            "workspace": "synthetic-workspace", "expected_email": "founder@example.test",
            "credit_overflow_disabled_confirmed": True, "allow_web_search": True, "quota_limit_id": "codex"}


def quota(percent=25):
    return {"accountId": "synthetic-workspace", "ordinaryUsageAllowed": True,
            "rateLimitsByLimitId": {"codex": {"primary": {"usedPercent": percent, "windowDurationMins": 300,
            "resetsAt": int(datetime.now(timezone.utc).timestamp()) + 3600}, "secondary": None}}}


class FakeRPC:
    def __init__(self, policy):
        self.calls = []
        self.email = policy.value["expected_email"]
        self.mode = "chatgpt"
        self.limits = quota()
        self.events = []
        self.closed = False
        self.status = "completed"
        self.before_result = False
        self.injected = None
        self.instruction_sources = []
        self.cwd = str(policy.runtime_home / "workspace")
        self.profile = {"id": PERMISSION_PROFILE, "extends": None}

    def verify_inference_protocol(self):
        pass  # Capability exercised separately using the installed binary's generated schema.

    def request(self, method, params=None, *, on_event=None):
        self.calls.append((method, copy.deepcopy(params)))
        if method == "account/read":
            return {"account": {"type": self.mode, "email": self.email, "planType": "plus"}}
        if method == "model/list":
            return {"data": [{"model": MODEL}]}
        if method == "account/rateLimits/read":
            if isinstance(self.limits, Exception):
                raise self.limits
            return self.limits
        if method == "account/login/start":
            return {"type": "chatgpt", "authUrl": "https://auth.openai.com/oauth/authorize?state=synthetic", "loginId": "login"}
        if method == "thread/start":
            # Enforce the installed protocol, rather than accepting arbitrary fields.
            if params.get("permissions") != PERMISSION_PROFILE or "sandbox" in params:
                raise CodexOperationError(method, -32602)
            return {"model": MODEL, "modelProvider": "openai", "instructionSources": self.instruction_sources,
                    "activePermissionProfile": self.profile, "approvalPolicy": "never", "cwd": self.cwd,
                    "thread": {"id": "thread", "ephemeral": True}}
        if method == "turn/start":
            if params.get("permissions") != PERMISSION_PROFILE or "sandboxPolicy" in params:
                raise CodexOperationError(method, -32602)
            text = canonical({"reply": "We can use your saved words to decide what to build next.",
                              "follow_up_question": None, "insight_proposal": None})
            events = [{"method": "item/completed", "params": {"threadId": "thread", "turnId": "turn", "item": {
                "id": "message", "type": "agentMessage", "text": text}}},
                {"method": "turn/completed", "params": {"threadId": "thread", "turn": {"id": "turn", "status": self.status}}}]
            if self.injected:
                events.insert(0, self.injected)
            if self.before_result:
                for event in events:
                    on_event(event)
            else:
                self.events.extend(events)
            return {"turn": {"id": "turn"}}
        raise AssertionError("Unexpected RPC: " + method)

    def receive(self, timeout=20):
        if not self.events:
            raise RuntimeError("Synthetic interrupted stream")
        return self.events.pop(0)

    def close(self):
        self.closed = True


class SubscriptionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name)
        self.value = policy_value(self.folder)
        self.policy = SubscriptionPolicy(self.value)
        AllowanceLedger.create(self.policy)
        self.ledger = AllowanceLedger(self.policy)
        self.db = Database(self.folder / "native.sqlite3")
        self.db.permissions = frozenset({"native_write"})
        with self.db.connect() as con:
            install_native_schema(con)
        self.owner = StorageOwner("native", "Synthetic", "native", self.db)
        self.owner.native.create_brain_dump_thread({"id": "one", "date": "2026-10-30", "title": "Synthetic"})
        self.factory = Mock(side_effect=FakeRPC)
        self.runtime = CodexPlanRuntime(self.policy, rpc_factory=self.factory)
        self.service = SubscriptionAI(self.policy, self.ledger, self.runtime)
        self.secret = patch("src.native_ai.credential_reader", side_effect=AssertionError("No API key access"))
        self.secret.start()
        self.addCleanup(self.secret.stop)

    def connect(self):
        self.service.connection_action(self.owner, {"action": "connect"})
        return self.runtime.rpc

    def prepare(self, **extra):
        return self.service.prepare(self.owner, "one", {"client_request_id": "request", "text": "My exact business words.", "input_method": "text", **extra})

    def send(self, preview, **extra):
        return self.service.send(self.owner, "one", {"ticket_id": preview["ticket"]["id"],
            "request_sha256": preview["ticket"]["request_sha256"], "consent": True, **extra})

    def test_status_and_construction_are_cached_and_do_not_start_or_sign_in(self):
        result = self.service.status(self.owner)
        self.assertFalse(result["available"])
        self.assertEqual(result["subscription"]["quota"]["state"], "unavailable")
        self.factory.assert_not_called()

    def test_daily_mode_keeps_exact_hash_consent_and_original_word_guards(self):
        value={**self.value,"version":2,"experience":"daily","ledger":str(self.folder/"daily.json")}
        policy=SubscriptionPolicy(value);AllowanceLedger.create(policy)
        self.policy=policy;self.ledger=AllowanceLedger(policy)
        self.runtime=CodexPlanRuntime(policy,rpc_factory=self.factory)
        self.service=SubscriptionAI(policy,self.ledger,self.runtime)
        self.assertEqual(self.service.status(self.owner)["experience"],"daily")
        self.factory.assert_not_called()
        rpc=self.connect();preview=self.prepare()
        with self.assertRaises(PermissionError):self.send(preview,consent=False)
        wrong=copy.deepcopy(preview);wrong["ticket"]["request_sha256"]="0"*64
        with self.assertRaises(PermissionError):self.send(wrong)
        self.assertNotIn("turn/start",[m for m,_ in rpc.calls])
        result=self.send(preview)
        self.assertEqual(result["conversation"]["turns"][0]["text"],"My exact business words.")
        self.assertEqual(len(result["conversation"]["turns"]),2)

    def test_builtin_provider_is_not_overridden_and_internal_retry_boundary_is_disclosed(self):
        import tomllib
        config = tomllib.loads(CONFIG_TEXT)
        self.assertEqual(config["model_provider"], "openai")
        self.assertNotIn("openai", config.get("model_providers", {}))
        self.assertIs(config["features"]["hooks"], False)
        self.assertNotIn("sandbox_mode", config)
        self.assertEqual(config["default_permissions"], PERMISSION_PROFILE)
        self.assertEqual(config["permissions"][PERMISSION_PROFILE], CONFIG["permissions"][PERMISSION_PROFILE])
        self.assertEqual(self.policy.terms()["automatic_retries_scope"], "ACC turn submission only")
        self.connect()
        preview = self.prepare()
        self.assertIn("internal transport retries", preview["preview_notice"])

    def test_missing_included_usage_permission_blocks_send_and_keeps_saved_words(self):
        rpc = self.connect()
        preview = self.prepare()
        rpc.limits.pop("ordinaryUsageAllowed")
        with self.assertRaises(PermissionError):
            self.send(preview)
        self.assertFalse(self.runtime.status()["ready"])
        self.assertEqual(len(self.owner.native.get_conversation("one")["turns"]), 1)
        self.assertNotIn("turn/start", [name for name, _ in rpc.calls])

    def test_backend_denial_blocks_send_even_with_remaining_percentage(self):
        rpc = self.connect()
        preview = self.prepare()
        rpc.limits["ordinaryUsageAllowed"] = False
        with self.assertRaises(PermissionError):
            self.send(preview)
        self.assertTrue(self.runtime.status()["limit_reached"])
        self.assertEqual(len(self.owner.native.get_conversation("one")["turns"]), 1)
        self.assertNotIn("turn/start", [name for name, _ in rpc.calls])

    def test_usage_workspace_mismatch_cannot_authorize_inference(self):
        rpc = self.connect()
        preview = self.prepare()
        rpc.limits["accountId"] = "another-workspace"
        with self.assertRaises(PermissionError):
            self.send(preview)
        self.assertIsNone(self.runtime.account)
        self.assertEqual(len(self.owner.native.get_conversation("one")["turns"]), 1)
        self.assertNotIn("turn/start", [name for name, _ in rpc.calls])

    def test_real_ticket_flow_saves_words_preview_and_completed_reply_without_key_access(self):
        rpc = self.connect()
        preview = self.prepare()
        self.assertEqual(self.owner.native.get_conversation("one")["turns"][-1]["text"], "My exact business words.")
        self.assertFalse(any(m == "turn/start" for m, _ in rpc.calls))
        payload = json.loads(preview["request_json"])
        self.assertNotIn("max_output_tokens", payload)
        self.assertEqual(payload["context"]["conversation_context"]["recent_turns"][-1]["text"], "My exact business words.")
        self.assertIn("not its final HTTP request", preview["preview_notice"])
        self.assertIsNone(preview["maximum_estimate_usd"])
        self.send(preview)
        turns = self.owner.native.get_conversation("one")["turns"]
        self.assertEqual(len(turns), 2)
        self.assertEqual(turns[-1]["response_diagnostic"]["billing"], "chatgpt_subscription")
        self.assertIsNone(turns[-1]["api_usage"]["estimated_cost_usd"])
        self.assertEqual(sum(m == "turn/start" for m, _ in rpc.calls), 1)
        with self.assertRaises(BlockingIOError):
            self.send(preview)
        self.assertEqual(sum(m == "turn/start" for m, _ in rpc.calls), 1)

    def test_missing_consent_or_wrong_hash_cannot_even_refresh_metadata(self):
        rpc = self.connect()
        preview = self.prepare()
        before = len(rpc.calls)
        for change in ({"consent": False}, {"request_sha256": "0" * 64}):
            with self.assertRaises(PermissionError):
                self.send(preview, **change)
        self.assertEqual(len(rpc.calls), before)

    def test_api_auth_wrong_account_or_account_change_never_starts_inference(self):
        rpc = self.connect()
        preview = self.prepare()
        rpc.mode = "apikey"
        with self.assertRaises(PermissionError):
            self.send(preview)
        self.assertFalse(any(m == "turn/start" for m, _ in rpc.calls))
        self.assertEqual(len(self.owner.native.get_conversation("one")["turns"]), 1)
        rpc.mode, rpc.email = "chatgpt", "other@example.test"
        with self.assertRaises(PermissionError):
            self.runtime.refresh()

    def test_quota_warnings_do_not_stop_requests_and_actual_limit_cannot_fall_back(self):
        rpc = self.connect()
        for percent, state in ((80, "warning"), (90, "critical")):
            rpc.limits = quota(percent)
            self.runtime.refresh()
            status = self.service.status(self.owner)
            self.assertTrue(status["available"])
            self.assertEqual(status["subscription"]["quota"]["state"], state)
        preview = self.prepare()
        rpc.limits = quota(100)
        with self.assertRaises(PermissionError):
            self.send(preview)
        rpc.limits = RuntimeError("metadata unavailable")
        self.runtime.refresh()
        self.assertTrue(self.runtime.limit_latched)
        self.assertFalse(self.service.status(self.owner)["available"])
        self.assertFalse(any(m == "turn/start" for m, _ in rpc.calls))

    def test_expired_or_changed_policy_retains_pending_words_and_blocks_connection_and_send(self):
        self.connect()
        preview = self.prepare()
        self.policy.expiry = datetime.now(timezone.utc) - timedelta(seconds=1)
        for action in (lambda: self.send(preview), lambda: self.service.connection_action(self.owner, {"action": "sign_in"})):
            with self.assertRaises(PermissionError):
                action()
        self.assertEqual(self.owner.native.get_conversation("one")["turns"][-1]["text"], "My exact business words.")
        policy = SubscriptionPolicy(self.value, reader=lambda: {**self.value, "allow_web_search": False})
        with self.assertRaises(PermissionError):
            policy.active()

    def test_early_completion_events_are_not_lost_and_web_research_requires_opt_in(self):
        rpc = self.connect()
        rpc.before_result = True
        preview = self.prepare(online_research=True)
        self.assertTrue(json.loads(preview["request_json"])["web_search"])
        self.send(preview)
        started = next(p for m, p in rpc.calls if m == "thread/start")
        self.assertEqual(started["config"]["web_search"], "live")
        self.assertTrue(started["ephemeral"])

    def test_interrupted_reply_retains_user_words_and_does_not_retry(self):
        rpc = self.connect()
        rpc.status = "interrupted"
        preview = self.prepare()
        with self.assertRaisesRegex(RuntimeError, "No paid API fallback"):
            self.send(preview)
        self.assertEqual(self.owner.native.get_conversation("one")["status"], "response_failed")
        self.assertEqual(len(self.owner.native.get_conversation("one")["turns"]), 1)
        self.assertEqual(sum(m == "turn/start" for m, _ in rpc.calls), 1)
        self.assertTrue(rpc.closed)

    def test_unsupported_protocol_blocks_before_spending_or_submitting_and_keeps_preview(self):
        rpc = self.connect()
        preview = self.prepare()
        rpc.verify_inference_protocol = Mock(side_effect=CodexProtocolError())
        with self.assertRaisesRegex(RuntimeError, "restricted file-read scope"):
            self.send(preview)
        with self.ledger.locked() as state:
            ticket = state["tickets"][preview["ticket"]["id"]]
            self.assertFalse(ticket["spent"])
            self.assertEqual(ticket["status"], "prepared")
        self.assertFalse(self.service.status(self.owner)["available"])
        self.assertEqual(self.owner.native.get_conversation("one")["turns"][-1]["text"], "My exact business words.")
        self.assertNotIn("thread/start", [m for m, _ in rpc.calls])
        self.assertNotIn("turn/start", [m for m, _ in rpc.calls])

    def test_rpc_failure_records_safe_stage_code_and_preserves_spent_budget_without_retry(self):
        rpc = self.connect()
        preview = self.prepare()
        original = rpc.request
        def reject(method, params=None, **kwargs):
            if method == "thread/start":
                rpc.calls.append((method, params))
                raise CodexOperationError(method, -32602)
            return original(method, params, **kwargs)
        rpc.request = reject
        with self.assertRaisesRegex(RuntimeError, "thread creation .*JSON-RPC -32602"):
            self.send(preview)
        expected = {"stage": "thread_start", "kind": "rpc_rejected", "operation": "thread/start", "rpc_code": -32602}
        self.assertEqual(self.runtime.status()["failure"], expected)
        with self.ledger.locked() as state:
            ticket = state["tickets"][preview["ticket"]["id"]]
            self.assertTrue(ticket["spent"])
            self.assertEqual(ticket["status"], "failed")
            self.assertEqual(ticket["subscription_failure"], expected)
        view = self.owner.native.get_conversation("one")
        self.assertEqual(len(view["turns"]), 1)
        self.assertEqual(view["status"], "response_failed")
        self.assertEqual(sum(m == "thread/start" for m, _ in rpc.calls), 1)
        self.assertNotIn("turn/start", [m for m, _ in rpc.calls])
        self.assertTrue(rpc.closed)

    def test_unexpected_permission_profile_never_starts_model_turn(self):
        rpc = self.connect()
        rpc.profile = {"id": ":read-only", "extends": None}
        with self.assertRaisesRegex(RuntimeError, "thread validation"):
            self.send(self.prepare())
        self.assertNotIn("turn/start", [m for m, _ in rpc.calls])

    def test_owner_isolation_and_purchase_actions_are_denied(self):
        other = StorageOwner("other", "Other", "native", self.db)
        with self.assertRaises(PermissionError):
            self.service.connection_action(other, {"action": "sign_in"})
        with self.assertRaises(ValueError):
            self.service.connection_action(self.owner, {"action": "buy_credits"})
        self.factory.assert_not_called()

    def test_instruction_sources_or_unapproved_tools_fail_closed(self):
        rpc = self.connect()
        rpc.instruction_sources = ["unapproved/AGENTS.md"]
        preview = self.prepare()
        with self.assertRaises(RuntimeError):
            self.send(preview)
        self.assertFalse(any(m == "turn/start" for m, _ in rpc.calls))

    def test_last_allowed_success_is_saved_even_when_its_usage_reaches_the_limit(self):
        rpc = self.connect()
        rpc.injected = {"method": "account/rateLimits/updated", "params": quota(100)}
        result = self.send(self.prepare())
        self.assertEqual(len(result["conversation"]["turns"]), 2)
        self.assertTrue(self.runtime.limit_latched)
        self.assertFalse(self.service.status(self.owner)["available"])

    def test_unrelated_quota_bucket_does_not_disable_the_reviewed_model(self):
        rpc = self.connect()
        rpc.limits["rateLimitsByLimitId"]["unrelated"] = quota(100)["rateLimitsByLimitId"]["codex"]
        self.runtime.refresh()
        self.assertTrue(self.runtime.status()["ready"])

    def test_commentary_is_not_parsed_as_the_structured_final_reply(self):
        rpc = self.connect()
        rpc.injected = {"method": "item/completed", "params": {"threadId": "thread", "turnId": "turn", "item": {
            "id": "commentary", "type": "agentMessage", "phase": "commentary", "text": "I will consider your context."}}}
        result = self.send(self.prepare())
        self.assertNotIn("I will consider", result["conversation"]["turns"][-1]["text"])

    def test_selected_dated_report_uses_existing_evidence_fence_and_revocation_keeps_words(self):
        rpc = self.connect()
        snapshot = {"sha256": "b" * 64, "as_of": "2026-10-29T10:00:00+00:00", "kind": "project_context_envelope",
                    "entries": [{"kind": "implementation_report", "evidence_class": "reported_implementation",
                                 "observed_at": "2026-10-27", "source_ref": "synthetic-reported-work", "summary": "Codex reported implementation."}]}
        selected = Mock(return_value=snapshot)
        self.service.project_evidence = SimpleNamespace(owner="native", _value={"manifest_sha256": "a" * 64},
            option=lambda owner: snapshot, selected=selected)
        preview = self.prepare(project_evidence_sha256="b" * 64)
        self.assertIn("reported_implementation", preview["request_json"])
        self.assertIn("2026-10-27", preview["request_json"])
        selected.side_effect = PermissionError("Source revoked")
        before = len(rpc.calls)
        with self.assertRaises(PermissionError):
            self.send(preview)
        self.assertEqual(len(rpc.calls), before)
        self.assertEqual(len(self.owner.native.get_conversation("one")["turns"]), 1)


class QuotaTests(unittest.TestCase):
    def test_missing_stale_invalid_and_reset_windows_are_not_zero_or_unlimited(self):
        now = datetime.now(timezone.utc)
        observed = now.isoformat()
        self.assertEqual(quota_view(None, observed_at=observed)["state"], "unavailable")
        self.assertEqual(quota_view(quota(), observed_at=(now - timedelta(minutes=3)).isoformat())["state"], "stale")
        for invalid in (True, float("nan"), -1, 101):
            self.assertEqual(quota_view(quota(invalid), observed_at=observed)["state"], "unavailable")
        raw = quota()
        raw["rateLimitsByLimitId"]["codex"]["primary"]["resetsAt"] = 1
        self.assertEqual(quota_view(raw, observed_at=observed)["state"], "unavailable")

    def test_multi_bucket_worst_window_and_legacy_fallback(self):
        raw = quota(20)
        raw["rateLimitsByLimitId"]["other"] = quota(93)["rateLimitsByLimitId"]["codex"]
        self.assertEqual(quota_view(raw, observed_at=datetime.now(timezone.utc).isoformat())["state"], "critical")
        self.assertEqual(quota_view({"rateLimits": raw["rateLimitsByLimitId"]["codex"]},
            observed_at=datetime.now(timezone.utc).isoformat())["windows"][0]["remaining_percent"], 80)


class InferenceProtocolTests(unittest.TestCase):
    def bundle(self):
        return json.loads((Path(__file__).parent / "fixtures" / "codex-2993767bd1dfb009-inference-scope.json").read_text())

    def runner(self, bundle):
        def generate(command, **kwargs):
            self.assertEqual(command[1:4], ["app-server", "generate-json-schema", "--experimental"])
            self.assertNotIn("OPENAI_API_KEY", kwargs["env"])
            self.assertEqual(Path(kwargs["env"]["CODEX_HOME"]), Path(kwargs["cwd"]))
            self.assertEqual(list(Path(kwargs["cwd"]).iterdir()), [])
            output = Path(command[-1]) / "v2"
            output.mkdir(parents=True)
            for name in ("ThreadStartParams", "TurnStartParams", "ThreadStartResponse"):
                (output / (name + ".json")).write_text(json.dumps(bundle[name]), encoding="utf8")
            return SimpleNamespace(returncode=0)
        return generate

    def test_installed_protocol_snapshot_requires_profiles_instead_of_unsupported_access(self):
        bundle = self.bundle()
        self.assertNotIn("readOnly", bundle["ThreadStartParams"]["definitions"]["SandboxMode"]["enum"])
        policy = next(v for v in bundle["TurnStartParams"]["definitions"]["SandboxPolicy"]["oneOf"]
                      if v["properties"]["type"]["enum"] == ["readOnly"])
        self.assertNotIn("access", policy["properties"])
        check_inference_protocol("synthetic.exe", runner=self.runner(bundle))

    def test_profile_inputs_and_provenance_are_required_and_no_auth_home_is_inherited(self):
        with patch.dict("os.environ", {"OPENAI_API_KEY": "never-copy", "CODEX_HOME": "never-inspect"}):
            check_inference_protocol("synthetic.exe", runner=self.runner(self.bundle()))
        for name in ("ThreadStartParams", "TurnStartParams", "ThreadStartResponse"):
            bad = self.bundle()
            bad[name]["properties"].pop("activePermissionProfile" if name == "ThreadStartResponse" else "permissions")
            with self.assertRaises(CodexProtocolError):
                check_inference_protocol("synthetic.exe", runner=self.runner(bad))

    def test_missing_malformed_or_timed_out_schema_fails_closed_without_raw_errors(self):
        import subprocess
        for outcome in (OSError("secret"), subprocess.TimeoutExpired("secret", 20), SimpleNamespace(returncode=1),
                        SimpleNamespace(returncode=0)):
            runner = Mock(side_effect=outcome) if isinstance(outcome, Exception) else Mock(return_value=outcome)
            with self.assertRaises(CodexProtocolError) as caught:
                check_inference_protocol("synthetic.exe", runner=runner)
            self.assertNotIn("secret", str(caught.exception))
            runner.assert_called_once()


class StdioTests(unittest.TestCase):
    def test_daily_policy_requires_separate_hashed_terms_and_does_not_extend_old_permissions(self):
        with tempfile.TemporaryDirectory() as temporary:
            value=policy_value(Path(temporary))
            original=SubscriptionPolicy(value)
            daily={**value,"version":2,"experience":"daily"}
            policy=SubscriptionPolicy(daily,reader=lambda:daily)
            self.assertNotIn("send_action",original.terms())
            self.assertEqual(policy.terms()["default_workspace"],value["owners"][0])
            self.assertNotEqual(digest(original.terms()),digest(policy.terms()))
            for invalid in ({**value,"experience":"daily"},{**value,"version":2},{**daily,"experience":"review"}):
                with self.assertRaises(ValueError):SubscriptionPolicy(invalid)
            daily["experience"]="review"
            with self.assertRaises(PermissionError):policy.active()

    def test_rpc_error_never_retains_raw_message_data_or_arbitrary_codes(self):
        rpc = StdioRPC.__new__(StdioRPC)
        rpc.serial = 0
        rpc._write = Mock()
        for code, expected in ((-32602, -32602), ("secret-in-code", None), (True, None)):
            rpc.receive = Mock(side_effect=lambda timeout: {"id": rpc.serial, "error": {
                "code": code, "message": "secret raw error", "data": {"token": "secret-data"}}})
            with self.assertRaises(CodexOperationError) as caught:
                rpc.request("thread/start", {})
            self.assertEqual(caught.exception.rpc_code, expected)
            self.assertNotIn("secret", str(caught.exception))
            self.assertNotIn("secret", repr(vars(caught.exception)))

    def test_actual_bounded_rpc_launch_uses_only_pinned_binary_isolated_home_and_no_keys(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            value = policy_value(folder)
            home = Path(value["runtime_home"])
            (home / "workspace").mkdir(parents=True)
            (home / "config.toml").write_bytes(CONFIG_TEXT.encode())
            Path(value["executable"]).write_bytes(b"synthetic binary; never execute")
            process = Mock()
            process.poll.return_value = None
            process.stdout = io.BytesIO((canonical({"id": 1, "result": {}}) + "\n" +
                canonical({"id": 2, "result": {"config": {**CONFIG, "forced_chatgpt_workspace_id": value["workspace"]}}}) + "\n").encode())
            process.stdin = io.BytesIO()
            factory = Mock(return_value=process)
            rpc = StdioRPC(SubscriptionPolicy(value), process_factory=factory)
            args, kwargs = factory.call_args
            self.assertEqual(args[0][0], value["executable"])
            self.assertEqual(kwargs["cwd"], str(home / "workspace"))
            self.assertEqual(kwargs["env"]["CODEX_HOME"], str(home))
            self.assertNotIn("OPENAI_API_KEY", kwargs["env"])
            self.assertIs(json.loads(process.stdin.getvalue().splitlines()[0])["params"]["capabilities"]["experimentalApi"], True)
            for forbidden in ("account/sendAddCreditsNudgeEmail", "account/rateLimitResetCredit/consume", "thread/read", "account/logout"):
                with self.assertRaises(PermissionError):
                    rpc.request(forbidden)
            rpc.close()
            self.assertEqual(process.terminate.call_count, 1)

    def test_effective_profile_accepts_unset_defaults_but_rejects_extra_roots_and_legacy_override(self):
        with tempfile.TemporaryDirectory() as temporary:
            folder = Path(temporary)
            value = policy_value(folder)
            home = Path(value["runtime_home"])
            (home / "workspace").mkdir(parents=True)
            (home / "config.toml").write_bytes(CONFIG_TEXT.encode())
            Path(value["executable"]).write_bytes(b"synthetic binary; never execute")
            for variant in ("null_defaults", "extra_root", "legacy_override"):
                actual = copy.deepcopy(CONFIG)
                actual["forced_chatgpt_workspace_id"] = value["workspace"]
                profile = actual["permissions"][PERMISSION_PROFILE]
                profile.update(description=None, extends=None, workspace_roots=None)
                profile["filesystem"]["glob_scan_max_depth"] = None
                if variant == "extra_root":
                    profile["filesystem"][str(folder / "private-unapproved")] = "read"
                if variant == "legacy_override":
                    actual["sandbox_mode"] = "read-only"
                process = Mock()
                process.poll.return_value = None
                process.stdout = io.BytesIO((canonical({"id": 1, "result": {}}) + "\n" +
                    canonical({"id": 2, "result": {"config": actual}}) + "\n").encode())
                process.stdin = io.BytesIO()
                if variant == "null_defaults":
                    rpc = StdioRPC(SubscriptionPolicy(value), process_factory=Mock(return_value=process))
                    rpc.close()
                else:
                    with self.assertRaises(PermissionError):
                        StdioRPC(SubscriptionPolicy(value), process_factory=Mock(return_value=process))
                process.terminate.assert_called_once()

    def test_policy_rejects_credit_overflow_unconfirmed_and_old_api_key_fields(self):
        with tempfile.TemporaryDirectory() as temporary:
            value = policy_value(Path(temporary))
            with self.assertRaises(ValueError):
                SubscriptionPolicy({**value, "credit_overflow_disabled_confirmed": False})
            with self.assertRaises(ValueError):
                SubscriptionPolicy({**value, "key_file": "never-read.key"})


class SubscriptionHTTPTests(unittest.TestCase):
    def test_daily_catalog_names_only_the_reviewed_owner_without_selecting_or_changing_stores(self):
        import test_owner_routing as fixtures
        from src.owner_routes import make_owner_handler
        fixture=fixtures.OwnerRoutingTests()
        with patch.object(fixtures,"ThreadingHTTPServer"):
            fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        value={**policy_value(fixture.folder,"later",digest(fixture.manifest)),"version":2,"experience":"daily"}
        policy=SubscriptionPolicy(value)
        AllowanceLedger.create(policy)
        service=SubscriptionAI(policy,AllowanceLedger(policy),CodexPlanRuntime(policy,rpc_factory=FakeRPC))
        before=fixture.state()
        handler_type=make_owner_handler(fixture.registry,native_ai=service)
        handler=handler_type.__new__(handler_type)
        handler.path="/api/storage-owners";handler.safe_origin=lambda:True
        handler.respond=lambda status,data:(status,data)
        status,catalog=handler.do_GET()
        self.assertEqual(status,200)
        self.assertEqual(catalog["daily_workspace"],{"owner":"later","label":"My ACC"})
        self.assertIsNone(catalog["default_selection"])
        with self.assertRaises(PermissionError):fixture.registry.require()
        self.assertEqual(before,fixture.state())
        self.assertIsNone(service.runtime.rpc)

    def test_actual_owner_route_requires_owner_and_explicit_action_and_never_sends_model_request(self):
        import test_owner_routing as fixtures
        from src.owner_routes import make_owner_handler
        fixture = fixtures.OwnerRoutingTests()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        policy = SubscriptionPolicy(policy_value(fixture.folder, "early", digest(fixture.manifest)))
        AllowanceLedger.create(policy)
        runtime = CodexPlanRuntime(policy, rpc_factory=FakeRPC)
        service = SubscriptionAI(policy, AllowanceLedger(policy), runtime)
        fixture.host.RequestHandlerClass = make_owner_handler(fixture.registry, native_ai=service)
        path = "/api/brain-dump/ai/subscription"
        for owner in (None, "history", "later"):
            self.assertEqual(fixture.request(path, owner, "POST", {"action": "sign_in"})[0], 403)
        self.assertEqual(fixture.request(path, "early", "POST", {"action": "buy"})[0], 400)
        self.assertIsNone(runtime.rpc)
        status, _, _ = fixture.request(path, "early", "POST", {"action": "sign_in"})
        self.assertEqual(status, 200)
        self.assertEqual([m for m, _ in runtime.rpc.calls], ["account/login/start"])


class SubscriptionLauncherTests(unittest.TestCase):
    def setUp(self):
        import test_owner_routing as fixtures
        self.fixture = fixtures.OwnerRoutingTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.manifest = self.fixture.folder / "synthetic-manifest.json"
        self.manifest.write_text(canonical(self.fixture.manifest), encoding="utf8")
        self.value = policy_value(self.fixture.folder, "early", digest(self.fixture.manifest))
        self.policy = SubscriptionPolicy(self.value)
        self.policy_path = self.fixture.folder / "subscription-policy.json"
        self.policy_path.write_text(canonical(self.value), encoding="utf8")
        AllowanceLedger.create(self.policy)
        self.args = SimpleNamespace(command="serve-owners", manifest=str(self.manifest), approve_manifest=digest(self.fixture.manifest),
            native_ai_policy=None, approve_native_ai=None, initialize_native_ai_ledger=False,
            subscription_policy=str(self.policy_path), approve_subscription=digest(self.policy.terms()), initialize_subscription_ledger=False,
            today_evidence=None, approve_today_evidence=None, learn_ai_policy=None, approve_learn_ai=None,
            initialize_learn_ai_ledger=False, posts_ai_policy=None, approve_posts_ai=None, port=18012,
            project_bridge_policy=None, approve_project_bridge_policy=None)

    def test_guarded_launcher_builds_subscription_service_without_starting_child_or_collection(self):
        from tools import private_acc
        from src.owner_routes import make_owner_handler
        from src.storage_owners import OwnerRegistry
        with patch.object(private_acc, "ROOT", self.fixture.folder / "synthetic-repository"), \
                patch.object(private_acc, "PrivateServer") as server, \
                patch.object(OwnerRegistry, "open_approved", return_value=self.fixture.registry), \
                patch("src.owner_routes.make_owner_handler", wraps=make_owner_handler) as handler, \
                patch("src.codex_plan_runtime.StdioRPC", side_effect=AssertionError("Startup must not start Codex")), \
                patch("src.codex_plan_runtime.subprocess.Popen", side_effect=AssertionError("No real child")), redirect_stdout(io.StringIO()):
            private_acc.main_owners(self.args)
            service = handler.call_args.kwargs["native_ai"]
            self.assertIsInstance(service, SubscriptionAI)
            self.assertIsNone(service.runtime.rpc)
            server.return_value.serve_forever.assert_called_once_with()

    def test_mixed_billing_or_changed_policy_rejected_before_server_or_database_open(self):
        from tools import private_acc
        from src.storage_owners import OwnerRegistry
        for key, value in (("native_ai_policy", "forbidden-api-policy.json"), ("approve_subscription", "0" * 64)):
            args = copy.copy(self.args)
            setattr(args, key, value)
            with patch.object(private_acc, "PrivateServer") as server, patch.object(OwnerRegistry, "open_approved") as owner_open:
                with self.assertRaises(RuntimeError):
                    private_acc.main_owners(args)
                server.assert_not_called()
                owner_open.assert_not_called()
