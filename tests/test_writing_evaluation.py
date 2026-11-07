"""Bounded real-provider path: fake HTTPS, disposable V2 data, no credentials."""
import copy
import json
import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path
from unittest.mock import Mock, patch

from src.db import Database
from src.posts import WritingStore
from src.writing_conversations import ConversationWritingSources
from src import writing_evaluation as evaluation
from src.writing_evaluation import Policy, AttemptLedger, EvaluationGeneration
from test_writing_conversations import seed
from test_native_writing import output


class FakeConnection:
    def __init__(self, reply, *, status=200, connect=None, send=None, receive=None):
        self.reply, self.status = reply, status
        self.on_connect, self.on_send, self.on_receive = connect, send, receive
        self.requests, self.closed = [], False

    def connect(self):
        if self.on_connect:
            self.on_connect()

    def request(self, method, path, *, body, headers):
        self.requests.append((method, path, body, headers))
        if self.on_send:
            self.on_send()

    def getresponse(self):
        if self.on_receive:
            self.on_receive()
        return self

    def read(self, limit):
        raw = self.reply if isinstance(self.reply, bytes) else json.dumps(self.reply).encode()
        return raw[:limit]

    def close(self):
        self.closed = True


class WritingEvaluationTests(unittest.TestCase):
    def setUp(self):
        from datetime import datetime, timezone
        class PricingClock:
            @staticmethod
            def now(tz):
                return datetime.fromisoformat(evaluation.PRICE_DATE).replace(tzinfo=timezone.utc)
        clock = patch.object(evaluation, "datetime", PricingClock)
        clock.start()
        self.addCleanup(clock.stop)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name)
        self.db = Database(self.folder / "source.sqlite3")
        seed(self.db)
        self.sources = ConversationWritingSources(self.db)
        self.source = self.sources.authorize("saved-brain-dump", {"revision": 0, "allow_content": True})
        self.before = self.db.get_conversation("saved-brain-dump")
        self.policy = Policy()
        self.inputs = {"source": {"type": "brain_dump_conversation", "conversation_id": self.source["id"],
            "authorization_revision": self.source["permission"]["revision"], "preference_revision": None,
            "selections": [{"turn_id": t["id"], "start": 0, "end": len(t["text"]),
                           "expected_text_sha256": evaluation.hashlib.sha256(t["text"].encode()).hexdigest()} for t in self.source["turns"]]},
            "guidance": "Preserve uncertainty, no generic hooks."}
        self.credential = Mock(return_value="fictional-test-credential")
        self.serial = 0
        self.service, self.connection = self.make_service()

    def reply(self):
        from src.writing_native import prepare
        context = prepare(self.db, self.inputs)
        result = output(context["source"], context["guidance"])
        return {"id": "synthetic-response", "status": "completed", "model": "gpt-6.1-sol",
            "usage": {"input_tokens": 1000, "output_tokens": 300, "total_tokens": 1300,
                      "input_tokens_details": {"cached_tokens": 100, "cache_write_tokens": 0},
                      "output_tokens_details": {"reasoning_tokens": 100}},
            "output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(result)}]}]}

    def make_service(self, *, reply=None, armed=True, connect=None, send=None, receive=None, status=200, policy=None):
        self.serial += 1
        policy = policy or self.policy
        ledger = AttemptLedger(self.folder / ("attempts-" + str(self.serial) + ".sqlite3"), policy)
        connection = FakeConnection(reply if reply is not None else self.reply(), status=status, connect=connect, send=send, receive=receive)
        factory = Mock(return_value=connection)
        service = EvaluationGeneration(self.db, ledger, policy=policy, armed=armed,
            credentials=self.credential, connection_factory=factory)
        service.factory = factory
        return service, connection

    def data(self, service=None, identifier="selected-request"):
        service = service or self.service
        prepared = service.prepare_native(self.inputs)
        return {**copy.deepcopy(self.inputs), "request_id": identifier, "allow_external": True,
                "context_sha256": prepared["context_sha256"]}

    def drafts(self):
        return WritingStore(self.db).all()

    def test_disabled_default_never_reads_credentials_connects_or_spends(self):
        service, connection = self.make_service(armed=False)
        self.assertFalse(service.availability()["available"])
        batch = service.generate(self.data(service))
        self.assertEqual(batch["status"], "unavailable")
        self.assertEqual(service.ledger.used(), 0)
        service.factory.assert_not_called()
        self.credential.assert_not_called()
        self.assertEqual(connection.requests, [])
        self.assertEqual(self.drafts(), [])

    def test_exact_https_request_only_selected_user_words_guidance_metadata_and_token_controls(self):
        prepared = self.service.prepare_native(self.inputs)
        batch = self.service.generate(self.data())
        self.assertEqual(batch["status"], "complete")
        self.assertEqual(len(batch["items"]), 3)
        method, path, body, headers = self.connection.requests[0]
        request = json.loads(body)
        self.assertEqual((method, path), ("POST", "/v1/responses"))
        self.assertEqual(evaluation.hashlib.sha256(body).hexdigest(), prepared["evaluation"]["request_sha256"])
        self.assertEqual(request, prepared["evaluation"]["provider_request"])
        self.assertEqual(request["model"], self.policy.model)
        self.assertEqual(request["reasoning"], {"effort": "low"})
        self.assertEqual(request["max_output_tokens"], 2400)
        self.assertEqual(request["service_tier"], "default")
        self.assertFalse(request["store"])
        self.assertEqual(request["truncation"], "disabled")
        self.assertFalse({"tools", "previous_response_id", "conversation"} & set(request))
        user = json.loads(request["input"][1]["content"])
        self.assertEqual([x["message_id"] for x in user["selected_user_messages"]], [t["id"] for t in self.source["turns"]])
        self.assertNotIn("ten million", body.decode())
        self.assertNotIn("authorized_source_hash", body.decode())
        self.assertNotIn("fictional-test-credential", body.decode())
        self.assertEqual(batch["model"], self.policy.model)
        self.assertEqual(batch["prompt_version"], evaluation.EVALUATION_PROMPT_VERSION)
        self.assertEqual(batch["evaluation"]["returned_model"], self.policy.model)
        self.assertAlmostEqual(batch["evaluation"]["usage"]["estimated_cost_usd"], .00481)
        self.assertEqual(batch["evaluation"]["usage"]["reasoning_tokens"], 100)
        self.assertEqual(self.db.get_conversation("saved-brain-dump"), self.before)
        self.assertEqual(self.db.list_sessions(), [])
        self.assertTrue(self.connection.closed)

    def test_missing_external_permission_and_changed_selection_guidance_or_terms_never_admit(self):
        data = self.data()
        with self.assertRaises(ValueError):
            self.service.generate({**data, "allow_external": False})
        for changed in (
            {**data, "guidance": "Make me sound certain."},
            {**data, "source": {**data["source"], "selections": data["source"]["selections"][:1]}},
        ):
            with self.assertRaises(BlockingIOError):
                self.service.generate(changed)
        altered, connection = self.make_service(policy=Policy(max_output_tokens=1200))
        with self.assertRaises(BlockingIOError):
            altered.generate(data)
        self.assertEqual(self.service.ledger.used(), 0)
        self.assertEqual(altered.ledger.used(), 0)
        self.credential.assert_not_called()

    def test_byte_limit_and_model_validation_are_local_before_credential_or_transport_access(self):
        for kwargs in ({"model": "other-model"}, {"max_attempts": 2}, {"max_attempts": True},
                       {"max_output_tokens": 2401}, {"max_input_bytes": 15905}):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                Policy(**kwargs)
        source = self.service.prepare_native(self.inputs)["source"]
        with self.assertRaises(ValueError):
            evaluation.payload(source, "x" * 20000, self.policy)
        self.credential.assert_not_called()
        self.service.factory.assert_not_called()
        self.assertEqual(self.policy.maximum_estimate(), .124)

    def test_atomic_single_admission_survives_concurrent_connections_and_restart_without_reset(self):
        context = self.service.prepare_native(self.inputs)
        ledger = self.service.ledger
        barrier = threading.Barrier(8)
        def admit(index):
            barrier.wait()
            try:
                ledger.reserve("attempt-" + str(index), context, .01)
                return True
            except RuntimeError:
                return False
        with ThreadPoolExecutor(max_workers=8) as pool:
            self.assertEqual(sum(pool.map(admit, range(8))), 1)
        reopened = AttemptLedger(ledger.path, self.policy)
        self.assertEqual(reopened.used(), 1)
        with self.assertRaises(RuntimeError):
            reopened.reserve("after-restart", context, .01)
        with self.assertRaises(RuntimeError):
            AttemptLedger(ledger.path, Policy(max_output_tokens=1200))

    def test_timeout_failure_consumes_attempt_with_no_provider_resend_or_fallback(self):
        def timeout():
            raise TimeoutError("fictional transport detail must not be saved")
        service, connection = self.make_service(receive=timeout)
        data = self.data(service)
        batch = service.generate(data)
        self.assertEqual(batch["status"], "failed")
        self.assertEqual(batch["evaluation"]["status"], "failed")
        self.assertIsNone(batch["evaluation"]["usage"])
        self.assertEqual(service.generate(data), batch)
        service.generate(self.data(service, "new-identifier"))
        self.assertEqual(len(connection.requests), 1)
        self.assertEqual(service.ledger.used(), 1)
        self.assertEqual(self.drafts(), [])
        self.assertNotIn(b"fictional transport detail", service.ledger.path.read_bytes())
        self.assertNotIn(b"fictional-test-credential", service.ledger.path.read_bytes())

    def test_incomplete_rejected_redirect_bad_json_wrong_model_or_repeated_evidence_persist_usage_without_drafts(self):
        replies = []
        incomplete = self.reply()
        incomplete["status"] = "incomplete"
        replies.append((200, incomplete))
        wrong = self.reply()
        wrong["model"] = "unexpected-model"
        replies.append((200, wrong))
        repeated = self.reply()
        result = json.loads(repeated["output"][0]["content"][0]["text"])
        result["posts"][1]["source_quote"] = result["posts"][0]["source_quote"]
        repeated["output"][0]["content"][0]["text"] = json.dumps(result)
        replies.append((200, repeated))
        replies.extend([(429, self.reply()), (307, self.reply()), (200, b'{"status":"completed","status":"incomplete"}')])
        for index, (status, reply) in enumerate(replies):
            with self.subTest(index=index):
                service, connection = self.make_service(reply=reply, status=status)
                batch = service.generate(self.data(service, "bad-response-" + str(index)))
                self.assertEqual(batch["status"], "failed")
                self.assertEqual(service.ledger.used(), 1)
                self.assertEqual(len(connection.requests), 1)
                self.assertEqual(self.drafts(), [])
                self.assertEqual(batch["evaluation"]["http_status"], status)
                if isinstance(reply, dict):
                    self.assertEqual(batch["evaluation"]["usage"]["output_tokens"], 300)

    def test_revocation_during_tls_prevents_transmission_and_credential_read(self):
        def revoke():
            self.sources.authorize("saved-brain-dump", {"revision": 1, "allow_content": False})
        service, connection = self.make_service(connect=revoke)
        batch = service.generate(self.data(service))
        self.assertEqual(batch["status"], "failed")
        self.assertEqual(service.ledger.used(), 1)
        self.assertEqual(connection.requests, [])
        self.credential.assert_not_called()
        self.assertEqual(self.drafts(), [])

    def test_revocation_waits_for_send_but_not_response_and_stale_outputs_never_save(self):
        sending, release_send, waiting, release_response, revoked = [threading.Event() for _ in range(5)]
        def send():
            sending.set()
            if not release_send.wait(5):
                raise TimeoutError()
        def receive():
            waiting.set()
            if not release_response.wait(5):
                raise TimeoutError()
        service, connection = self.make_service(send=send, receive=receive)
        data = self.data(service)
        result, errors = [], []
        def generate():
            try:
                result.append(service.generate(data))
            except Exception as exc:
                errors.append(type(exc).__name__)
        task = threading.Thread(target=generate)
        task.start()
        self.assertTrue(sending.wait(5))
        def revoke():
            self.sources.authorize("saved-brain-dump", {"revision": 1, "allow_content": False})
            revoked.set()
        revoke_task = threading.Thread(target=revoke)
        revoke_task.start()
        try:
            self.assertFalse(revoked.wait(.1))
            release_send.set()
            self.assertTrue(waiting.wait(5))
            self.assertTrue(revoked.wait(5))
        finally:
            release_send.set()
            release_response.set()
            task.join(10)
            revoke_task.join(10)
        self.assertFalse(errors)
        self.assertEqual(result[0]["status"], "failed")
        self.assertEqual(result[0]["evaluation"]["usage"]["total_tokens"], 1300)
        self.assertEqual(len(connection.requests), 1)
        self.assertEqual(self.drafts(), [])

    def test_style_reset_while_waiting_retains_billed_usage_but_no_drafts(self):
        preference = self.sources.save_preferences({"revision": 0, "enabled": True, "text": "Keep uncertainty.",
            "conversation_id": "saved-brain-dump", "authorization_revision": 1})
        self.inputs["source"]["preference_revision"] = preference["revision"]
        def reset():
            self.sources.save_preferences({"revision": preference["revision"], "enabled": False, "text": "",
                "conversation_id": None, "authorization_revision": None})
        service, connection = self.make_service(receive=reset)
        batch = service.generate(self.data(service))
        self.assertEqual(batch["status"], "failed")
        self.assertEqual(batch["evaluation"]["usage"]["input_tokens"], 1000)
        self.assertEqual(self.drafts(), [])

    def test_ai_usage_provenance_edit_duplicate_export_and_restart_remain_exact(self):
        data = self.data()
        batch = self.service.generate(data)
        store = WritingStore(self.db)
        identifier = batch["items"][0]["draft_id"]
        draft = store.get(identifier)
        self.assertEqual(draft["candidate_mode"], "ai")
        exact = "  Saved AI-path fixture edit.\r\nStill uncertain? 😀\n"
        saved = store.save(identifier, {"revision": 1, "text": exact})
        duplicate = store.duplicate(identifier, {"revision": 2})
        reopened = EvaluationGeneration(Database(self.db.path), AttemptLedger(self.service.ledger.path), armed=False)
        self.assertEqual(store.get(identifier), saved)
        self.assertEqual(WritingStore(reopened.db).get(duplicate["id"])["text"], exact)
        self.assertEqual(duplicate["source_snapshot"], draft["source_snapshot"])
        self.assertEqual(reopened.get(batch["id"])["evaluation"], batch["evaluation"])
        self.assertEqual(reopened.export()[0]["evaluation"]["usage"]["total_tokens"], 1300)
        self.assertEqual(self.service.generate(data)["status"], "complete")
        self.assertEqual(len(self.connection.requests), 1)
        self.assertEqual(self.db.get_conversation("saved-brain-dump"), self.before)

    def test_usage_absence_is_unknown_not_zero_and_cache_write_estimate_is_conservative(self):
        missing = evaluation.usage_record({}, self.policy)
        self.assertIsNone(missing["input_tokens"])
        self.assertIsNone(missing["estimated_cost_usd"])
        raw = {"usage": {"input_tokens": 1000, "output_tokens": 300}}
        self.assertEqual(evaluation.usage_record(raw, self.policy)["estimated_cost_usd"], .008)
        raw["usage"]["input_tokens_details"] = {"cached_tokens": 100, "cache_write_tokens": 200}
        self.assertEqual(evaluation.usage_record(raw, self.policy)["estimated_cost_usd"], .00541)

    def test_changed_user_messages_require_new_content_permission_before_any_admission(self):
        data = self.data()
        with self.db.connect() as con:
            con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at) "
                        "VALUES('new-words','saved-brain-dump',5,'user','New unapproved words','text','synthetic')")
        with self.assertRaises(BlockingIOError):
            self.service.generate(data)
        self.assertEqual(self.service.ledger.used(), 0)
        self.credential.assert_not_called()

    def test_destination_capsule_rejects_other_hosts_before_dns_or_socket_use(self):
        from tools.evaluate_writing_ai import approved_connection_factory
        with patch("socket.getaddrinfo") as resolver, patch("socket.socket.connect") as connector:
            connection = approved_connection_factory()()
            try:
                with self.assertRaises(RuntimeError):
                    connection._create_connection(("example.invalid", 443))
            finally:
                connection.close()
            resolver.assert_not_called()
            connector.assert_not_called()

    def test_guarded_shared_http_review_and_usage_export_use_the_same_real_provider_path(self):
        import http.client
        from http.server import ThreadingHTTPServer
        from tools.serve_shared_writing import make_handler
        from tools.shared_writing_runtime import offline_runtime
        with offline_runtime(self.db.path, evaluation_ledger=self.service.ledger.path):
            host = ThreadingHTTPServer(("127.0.0.1", 0), make_handler(self.db, generation=self.service,
                                       evaluation_notice="Synthetic HTTPS evaluation; no real calls."))
            thread = threading.Thread(target=host.serve_forever, daemon=True)
            thread.start()
            def request(path, method="GET", body=None):
                connection = http.client.HTTPConnection("127.0.0.1", host.server_address[1], timeout=5)
                connection.request(method, path, body=json.dumps(body) if body is not None else None,
                                   headers={"Content-Type": "application/json"})
                response = connection.getresponse()
                data = json.loads(response.read())
                status = response.status
                connection.close()
                return status, data
            try:
                status, reviewed = request("/api/posts/brain-dumps/saved-brain-dump/prepare-writing", "POST", self.inputs)
                self.assertEqual((status, reviewed["evaluation"]["model"]), (200, self.policy.model))
                data = {**self.inputs, "request_id": "http-evaluation", "allow_external": True,
                        "context_sha256": reviewed["context_sha256"]}
                status, batch = request("/api/writing-generation", "POST", data)
                self.assertEqual((status, batch["status"]), (200, "complete"))
                self.assertEqual(batch["evaluation"]["usage"]["total_tokens"], 1300)
                self.assertEqual(request("/api/writing-generation/http-evaluation")[1], batch)
                exported = request("/api/export")[1]
                self.assertEqual(exported["writing_generations"][0]["evaluation"], batch["evaluation"])
                self.assertFalse(request("/api/posts/brain-dumps/saved-brain-dump/writing-generations")[1]["availability"]["available"])
            finally:
                host.shutdown()
                host.server_close()
                thread.join(5)

    def test_launcher_describe_and_invalid_live_combinations_never_prompt_or_open_source(self):
        from tools.evaluate_writing_ai import main
        from io import StringIO
        with patch("tools.evaluate_writing_ai.read_hidden_key") as credential:
            with patch("sys.stdout", new_callable=StringIO) as captured:
                main(["--describe"])
            self.assertFalse(json.loads(captured.getvalue())["paid_calls_enabled"])
            with patch("sys.stderr", new_callable=StringIO):
                with self.assertRaises(SystemExit):
                    main(["--describe", "--allow-live-writing"])
            credential.assert_not_called()

    def test_launcher_preparation_does_not_read_credentials_or_create_provider_connections(self):
        from tools.evaluate_writing_ai import main
        with patch("tools.serve_shared_writing.verified_evaluation", return_value=self.db.path), \
             patch("tools.evaluate_writing_ai.ledger_path", return_value=self.folder / "launch-ledger.sqlite3"), \
             patch("tools.evaluate_writing_ai.ThreadingHTTPServer") as host, \
             patch("tools.evaluate_writing_ai.read_hidden_key") as key, \
             patch("tools.evaluate_writing_ai.approved_connection_factory") as factory, \
             patch("sys.stdout"):
            main(["--backup-manifest", "synthetic-manifest"])
            key.assert_not_called()
            factory.assert_not_called()
            host.return_value.serve_forever.assert_called_once()
            host.return_value.server_close.assert_called_once()

    def test_occupied_evaluation_port_stops_before_any_live_credential_access(self):
        from tools.evaluate_writing_ai import main
        with patch("tools.serve_shared_writing.verified_evaluation", return_value=self.db.path), \
             patch("tools.evaluate_writing_ai.ThreadingHTTPServer", side_effect=OSError("occupied")), \
             patch("tools.evaluate_writing_ai.read_hidden_key") as key, \
             patch("tools.evaluate_writing_ai.approved_connection_factory") as factory:
            with self.assertRaises(OSError):
                main(["--backup-manifest", "synthetic-manifest", "--allow-live-writing"])
            key.assert_not_called()
            factory.assert_not_called()

    def test_expired_policy_disables_admission_without_credentials_or_network(self):
        from datetime import datetime, timezone
        class Expired:
            @staticmethod
            def now(tz):
                return datetime(2099, 1, 1, tzinfo=timezone.utc)
        with patch.object(evaluation, "datetime", Expired):
            self.assertFalse(self.service.availability()["available"])
            self.assertEqual(self.service.generate(self.data())["status"], "unavailable")
        self.assertEqual(self.service.ledger.used(), 0)
        self.credential.assert_not_called()
        self.service.factory.assert_not_called()
