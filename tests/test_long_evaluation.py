"""Two bounded Long Post stages: fake HTTPS only; no real source or key."""
import copy
import json
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from concurrent.futures import ThreadPoolExecutor

import test_long_posts as fixture
from src.writing_long import LongPosts, scripted
from src.writing_long_evaluation import LongPolicy, LongEvaluation, payload
from src.writing_evaluation import AttemptLedger
from src.posts import WritingStore
from test_writing_evaluation import FakeConnection


class LongEvaluationTests(unittest.TestCase):
    inputs = fixture.LongPostTests.inputs
    data = fixture.LongPostTests.data
    revoke = fixture.LongPostTests.revoke

    def setUp(self):
        # Fake transport tests pin pricing freshness; the explicit expiry regression overrides this.
        pricing = patch("src.writing_evaluation.Policy.is_current", return_value=True)
        pricing.start()
        self.addCleanup(pricing.stop)
        fixture.LongPostTests.setUp(self)
        self.credentials = Mock(return_value="fictional-credential")
        self.connections = []
        self.serial = 0

    def make_evaluation(self, *, armed=True, connect=None, receive=None, override=None):
        self.serial += 1
        ledgers = {stage: AttemptLedger(self.folder / (stage + str(self.serial) + ".sqlite3"),
                   LongPolicy(stage=stage, max_output_tokens=1200 if stage == "topics" else 4000)) for stage in ("topics", "draft")}
        def factory():
            class Dynamic(FakeConnection):
                def request(channel, method, path, *, body, headers):
                    wire = json.loads(body)
                    user = json.loads(wire["input"][1]["content"])
                    context = self.current_context
                    result = scripted(context["stage"], context["source"], context["guidance"], context["selected_topic"])
                    reply = {"model": "gpt-6.1-sol", "status": "completed", "usage": {"input_tokens": 1100, "output_tokens": 800, "total_tokens":1900},
                             "output":[{"type":"message","content":[{"type":"output_text","text":json.dumps(result)}]}]}
                    if override: override(reply)
                    channel.reply = reply
                    super().request(method, path, body=body, headers=headers)
            channel = Dynamic({}, connect=connect, receive=receive)
            self.connections.append(channel)
            return channel
        evaluation = LongEvaluation(self.db, ledgers, armed=armed, credentials=self.credentials, connection_factory=factory)
        service = LongPosts(self.db, evaluation=evaluation)
        return service, evaluation, ledgers

    def send(self, service, inputs=None, identifier="ai-topics"):
        inputs = inputs or self.inputs()
        self.current_context = service.prepare(inputs)
        return service.generate(self.data(inputs, service=service, identifier=identifier))

    def test_disabled_default_has_no_credential_transport_or_budget_use(self):
        service, evaluation, ledgers = self.make_evaluation(armed=False)
        self.assertEqual(self.send(service)["status"], "unavailable")
        self.assertEqual(self.connections, [])
        self.credentials.assert_not_called()
        self.assertEqual(sum(l.used() for l in ledgers.values()), 0)

    def test_two_exact_requests_separate_consent_tokens_usage_and_ai_provenance_survive_restart(self):
        service, evaluation, ledgers = self.make_evaluation()
        topics = self.send(service)
        self.assertEqual(topics["status"], "complete", topics)
        self.assertEqual(len(self.connections), 1)
        inputs = self.inputs(stage="draft", batch=topics)
        context = service.prepare(inputs)
        self.assertEqual(len(self.connections), 1)  # Selecting/reviewing never drafts.
        without_external = self.data(inputs, service=service, identifier="ai-draft")
        without_external["allow_external"] = False
        with self.assertRaises(ValueError): service.generate(without_external)
        draft_batch = self.send(service, inputs, "ai-draft")
        self.assertEqual(draft_batch["status"], "complete", draft_batch)
        self.assertEqual(len(self.connections), 2)
        for stage, channel in zip(("topics","draft"), self.connections):
            method, route, body, headers = channel.requests[0]
            wire = json.loads(body); user = json.loads(wire["input"][1]["content"])
            self.assertEqual(wire["max_output_tokens"], 1200 if stage == "topics" else 4000)
            self.assertFalse(wire["store"]); self.assertEqual(wire["truncation"], "disabled")
            self.assertEqual(wire["reasoning"], {"effort":"low"})
            self.assertEqual((method,route), ("POST","/v1/responses"))
            self.assertNotIn("ten million", body.decode())
            self.assertEqual([t["id"] for t in user["selected_user_messages"]], [t["id"] for t in self.source["turns"]])
            self.assertIn("Keep my uncertainty", user["writing_guidance"])
            self.assertEqual(ledgers[stage].used(), 1)
        self.assertEqual(json.loads(self.connections[1].requests[0][2]), context["evaluation"]["provider_request"])
        draft = self.store.get(draft_batch["items"][0]["draft_id"])
        self.assertEqual(draft["candidate_mode"], "ai")
        self.assertNotIn("Mock", draft["candidate_rationale"])
        reopened = fixture.Database(self.path)
        saved = WritingStore(reopened).save(draft["id"], {"revision":1,"text":"My own edits. " * 80})
        duplicate = WritingStore(reopened).duplicate(draft["id"], {"revision":2})
        self.assertEqual(duplicate["source_snapshot"], draft["source_snapshot"])
        self.assertEqual(saved["candidate_mode"], "ai")
        evidence = service.get(draft_batch["id"])["evaluation"]
        self.assertEqual(evidence["returned_model"], "gpt-6.1-sol")
        self.assertEqual(evidence["usage"]["output_tokens"], 800)
        for stage, ledger in ledgers.items():
            self.assertEqual(AttemptLedger(ledger.path, ledger.policy).used(), 1)
        self.assertEqual(service.generate(self.data(inputs, service=service, identifier="ai-draft"))["status"], "complete")
        self.assertEqual(len(self.connections), 2)

    def test_atomic_stage_budget_refuses_parallel_distinct_ids_without_second_connection(self):
        entered, release = threading.Event(), threading.Event()
        def connect():
            entered.set(); self.assertTrue(release.wait(10))
        service, evaluation, ledgers = self.make_evaluation(connect=connect)
        data = self.data(service=service, identifier="first")
        self.current_context = service.prepare(self.inputs())
        with ThreadPoolExecutor(2) as pool:
            first = pool.submit(service.generate, data)
            self.assertTrue(entered.wait(10))
            result = service.generate({**data, "request_id":"second"})
            self.assertEqual(result["status"], "unavailable")
            release.set()
            self.assertEqual(first.result()["status"], "complete")
        self.assertEqual(len(self.connections), 1)
        self.assertEqual(ledgers["topics"].used(), 1)
        self.assertEqual(ledgers["draft"].used(), 0)

    def test_revocation_between_tls_and_transmission_spends_attempt_without_reading_key_or_sending_words(self):
        service, evaluation, ledgers = self.make_evaluation(connect=self.revoke)
        batch = self.send(service)
        self.assertEqual(batch["status"], "failed")
        self.assertEqual(self.connections[0].requests, [])
        self.credentials.assert_not_called()
        self.assertEqual(ledgers["topics"].used(), 1)
        self.assertEqual(self.store.all(), [])

    def test_revocation_after_draft_transmission_prevents_stale_output_saving(self):
        service, evaluation, ledgers = self.make_evaluation()
        topics = self.send(service)
        service.evaluation.stages["draft"].connection_factory = lambda: FakeConnection(self.draft_reply(topics), receive=self.revoke)
        result = self.send(service, self.inputs(stage="draft", batch=topics), "revoked-draft")
        self.assertEqual(result["status"], "failed")
        self.assertEqual(self.store.all(), [])
        self.assertEqual(ledgers["draft"].used(), 1)

    def draft_reply(self, topics):
        context = self.service.prepare(self.inputs(stage="draft", batch=topics))
        result = scripted("draft", context["source"], context["guidance"], context["selected_topic"])
        return {"model":"gpt-6.1-sol","status":"completed","usage":{"input_tokens":1000,"output_tokens":800,"total_tokens":1800},
                "output":[{"type":"message","content":[{"type":"output_text","text":json.dumps(result)}]}]}

    def test_wrong_model_incomplete_invalid_and_over_budget_responses_have_no_partial_output_or_retry(self):
        overrides = [
            lambda reply: reply.update(model="unexpected-model"),
            lambda reply: reply.update(status="incomplete"),
            lambda reply: reply["usage"].update(output_tokens=1201),
            lambda reply: reply.update(output=[]),
        ]
        for i, override in enumerate(overrides):
            with self.subTest(case=i):
                service, evaluation, ledgers = self.make_evaluation(override=override)
                batch = self.send(service, identifier="failure-" + str(i))
                self.assertEqual(batch["status"], "failed")
                self.assertIsNone(batch["output"])
                count = len(self.connections)
                self.assertEqual(service.generate(self.data(service=service, identifier=batch["id"]))["status"], "failed")
                self.assertEqual(len(self.connections), count)
                self.assertEqual(ledgers["topics"].used(), 1)

    def test_policy_limits_cannot_expand_and_disclosure_input_and_topic_binding_are_exact(self):
        for kwargs in ({"model":"other"}, {"max_attempts":2}, {"max_output_tokens":8000}, {"max_input_bytes":20000}, {"stage":"newsletter"}):
            with self.assertRaises(ValueError): LongPolicy(**kwargs)
        service, evaluation, ledgers = self.make_evaluation()
        reviewed = service.prepare(self.inputs())
        self.assertEqual(reviewed["evaluation"]["max_attempts"], 1)
        self.assertEqual(reviewed["evaluation"]["maximum_estimate_usd"], .112)
        self.assertAlmostEqual(sum(c.policy.maximum_estimate() for c in evaluation.stages.values()), .252)
        huge = copy.deepcopy(reviewed)
        huge["source"]["selections"][0]["quote"] = "x" * 15904
        with self.assertRaises(ValueError): payload(huge, ledgers["topics"].policy)
        with self.assertRaises(ValueError): LongEvaluation(self.db, {"topics":ledgers["topics"], "draft":ledgers["topics"]})

    def test_expired_policy_prevents_credential_access_and_transmission(self):
        service, evaluation, ledgers = self.make_evaluation()
        with patch("src.writing_evaluation.Policy.is_current", return_value=False):
            self.assertEqual(self.send(service)["status"], "unavailable")
        self.credentials.assert_not_called()
        self.assertEqual(self.connections, [])

    def test_long_launcher_description_and_preparation_are_disabled_without_credentials(self):
        from tools.evaluate_writing_ai import main
        from io import StringIO
        with patch("tools.evaluate_writing_ai.read_hidden_key") as key, patch("tools.evaluate_writing_ai.approved_connection_factory") as factory:
            with patch("sys.stdout", new_callable=StringIO) as captured:
                main(["--format","long","--describe"])
            policy = json.loads(captured.getvalue())
            self.assertFalse(policy["paid_calls_enabled"])
            self.assertEqual(set(policy["policy"]), {"topics","draft"})
            self.assertEqual(policy["maximum_estimated_usd_before_taxes"], .252)
            with patch("tools.serve_shared_writing.verified_evaluation", return_value=self.db.path), \
                 patch("tools.evaluate_writing_ai.ledger_path", return_value=self.folder / "launcher" / "short-attempts.sqlite3"), \
                 patch("tools.evaluate_writing_ai.ThreadingHTTPServer") as host, patch("sys.stdout"):
                main(["--format","long","--backup-manifest","synthetic-manifest"])
                host.return_value.serve_forever.assert_called_once()
                host.return_value.server_close.assert_called_once()
            key.assert_not_called()
            factory.assert_not_called()
        self.assertFalse((self.folder / "launcher" / "short-attempts.sqlite3").exists())
        self.assertTrue((self.folder / "launcher" / "long-topics-attempts.sqlite3").exists())
        self.assertTrue((self.folder / "launcher" / "long-draft-attempts.sqlite3").exists())

    def test_runtime_allows_only_two_explicit_stage_ledgers_and_denies_unrelated_database(self):
        from tools.shared_writing_runtime import offline_runtime
        import sqlite3
        from contextlib import closing
        paths = [self.folder / "allowed-topics.sqlite3", self.folder / "allowed-draft.sqlite3"]
        with offline_runtime(self.path, evaluation_ledgers=paths):
            for path in paths:
                with closing(sqlite3.connect(path)) as con:
                    con.execute("SELECT 1")
            with self.assertRaises(RuntimeError): sqlite3.connect(self.folder / "unrelated.sqlite3")
            with self.assertRaises(RuntimeError): Path(".env").read_text(encoding="utf8")
        with self.assertRaises(ValueError):
            with offline_runtime(self.path, evaluation_ledgers=paths + [self.folder / "third.sqlite3"]): pass
