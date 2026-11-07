"""Fake-HTTPS Newsletter provider path. No real source records, keys or networking."""
import copy
import json
import unittest
from unittest.mock import Mock,patch

import test_newsletter as fixture
from test_writing_evaluation import FakeConnection
from src.newsletter import Newsletter,scripted
from src.newsletter_evaluation import NewsletterEvaluation,NewsletterPolicy,payload
from src.writing_evaluation import AttemptLedger


class NewsletterProviderTests(unittest.TestCase):
    inputs=fixture.NewsletterTests.inputs
    data=fixture.NewsletterTests.data
    revoke=fixture.NewsletterTests.revoke

    def setUp(self):
        fixture.NewsletterTests.setUp(self)
        current=patch("src.writing_evaluation.Policy.is_current",return_value=True)
        current.start();self.addCleanup(current.stop)
        self.credential=Mock(return_value="fictional-not-a-key")
        self.connections=[];self.serial=0

    def evaluation(self,*,armed=True,connect=None,receive=None,override=None):
        self.serial+=1
        ledgers={stage:AttemptLedger(self.folder/(stage+str(self.serial)+".sqlite3"),
                    NewsletterPolicy(stage=stage,max_output_tokens=1800 if stage=="topics" else 6000)) for stage in ("topics","draft")}
        def factory():
            class Channel(FakeConnection):
                def request(channel,method,path,*,body,headers):
                    context=self.current_context
                    output=scripted(context["stage"],context["sources"],context["guidance"],context["selected_topic"])
                    reply={"model":"gpt-6.1-sol","status":"completed","usage":{"input_tokens":2100,"output_tokens":1000,"total_tokens":3100},
                           "output":[{"type":"message","content":[{"type":"output_text","text":json.dumps(output)}]}]}
                    if override:override(reply)
                    channel.reply=reply
                    super().request(method,path,body=body,headers=headers)
            channel=Channel({},connect=connect,receive=receive);self.connections.append(channel);return channel
        evaluation=NewsletterEvaluation(self.db,ledgers,armed=armed,credentials=self.credential,connection_factory=factory)
        return Newsletter(self.db,evaluation=evaluation,clock=lambda:self.now),ledgers

    def send(self,service,inputs=None,identifier="ai-topics"):
        inputs=inputs or self.inputs()
        self.current_context=service.prepare(inputs)
        return service.generate(self.data(inputs,identifier=identifier,service=service))

    def test_disabled_default_never_reads_credentials_connects_or_reserves_budget(self):
        service,ledgers=self.evaluation(armed=False)
        self.assertEqual(self.send(service)["status"],"unavailable")
        self.credential.assert_not_called();self.assertEqual(self.connections,[])
        self.assertEqual(sum(l.used() for l in ledgers.values()),0)

    def test_real_transport_path_binds_multi_source_payload_choice_consent_tokens_usage_and_saved_provenance(self):
        service,ledgers=self.evaluation()
        topics=self.send(service)
        self.assertEqual(topics["status"],"complete",topics)
        inputs=self.inputs("draft",topics)
        reviewed=service.prepare(inputs);self.assertEqual(len(self.connections),1)
        missing=self.data(inputs,service=service,identifier="ai-issue");missing["allow_external"]=False
        with self.assertRaises(ValueError):service.generate(missing)
        result=self.send(service,inputs,identifier="ai-issue")
        self.assertEqual(result["status"],"complete",result)
        self.assertEqual(len(self.connections),2)
        for stage,channel in zip(("topics","draft"),self.connections):
            method,route,body,headers=channel.requests[0]
            wire=json.loads(body);user=json.loads(wire["input"][1]["content"])
            self.assertEqual((method,route),("POST","/v1/responses"));self.assertFalse(wire["store"])
            self.assertEqual(wire["max_output_tokens"],1800 if stage=="topics" else 6000)
            self.assertEqual(wire["truncation"],"disabled")
            self.assertEqual({s["conversation_id"] for s in user["sources"]},{"brain-0","brain-1","brain-2"})
            self.assertNotIn("ten million",body.decode());self.assertNotIn("unselected history",body.decode())
            self.assertEqual(ledgers[stage].used(),1)
        self.assertEqual(json.loads(self.connections[-1].requests[0][2]),reviewed["evaluation"]["provider_request"])
        draft=self.store.get(result["items"][0]["draft_id"])
        self.assertEqual(draft["candidate_mode"],"ai")
        self.assertEqual(len(draft["source_snapshot"]["sources"]),3)
        self.assertEqual(result["evaluation"]["usage"]["output_tokens"],1000)
        self.assertFalse(service.list()["cycle_due"])
        self.assertTrue(self.service.list()["cycle_due"])  # mock clock is independent
        reopened=Newsletter(fixture.Database(self.path),evaluation=service.evaluation,clock=lambda:self.now)
        self.assertEqual(reopened.get(result["id"])["evaluation"],result["evaluation"])
        self.assertEqual(AttemptLedger(ledgers["draft"].path,ledgers["draft"].policy).used(),1)

    def test_revocation_after_tls_but_before_send_burns_attempt_without_key_read_or_content_transmission(self):
        service,ledgers=self.evaluation(connect=self.revoke)
        result=self.send(service)
        self.assertEqual(result["status"],"failed")
        self.assertEqual(self.connections[0].requests,[]);self.credential.assert_not_called()
        self.assertEqual(ledgers["topics"].used(),1);self.assertEqual(self.store.all(),[])

    def test_revocation_while_draft_response_pending_retains_usage_but_saves_no_issue(self):
        service,ledgers=self.evaluation()
        topics=self.send(service)
        original=service.evaluation.stages["draft"].connection_factory
        def factory():
            channel=original();channel.on_receive=self.revoke;return channel
        service.evaluation.stages["draft"].connection_factory=factory
        result=self.send(service,self.inputs("draft",topics),identifier="revoked-ai")
        self.assertEqual(result["status"],"failed")
        self.assertEqual(ledgers["draft"].used(),1)
        self.assertEqual(result["evaluation"]["usage"]["output_tokens"],1000)
        self.assertEqual(self.store.all(),[])

    def test_stage_budget_is_atomic_and_cannot_be_bypassed_with_different_request_ids_or_restart(self):
        service,ledgers=self.evaluation()
        topics=self.send(service)
        self.assertEqual(self.send(service,identifier="second-topics")["status"],"unavailable")
        self.assertEqual(len(self.connections),1)
        self.assertEqual(AttemptLedger(ledgers["topics"].path,ledgers["topics"].policy).used(),1)
        self.assertEqual(ledgers["draft"].used(),0)

    def test_wrong_model_partial_malformed_or_over_limit_output_never_saves_partial_result_or_retries(self):
        for i,override in enumerate((lambda r:r.update(model="other"),
                                     lambda r:r.update(status="incomplete"),
                                     lambda r:r["usage"].update(output_tokens=1801),
                                     lambda r:r.update(output=[]))):
            service,ledgers=self.evaluation(override=override)
            data=self.data(service=service,identifier="bad-"+str(i))
            self.current_context=service.prepare(self.inputs())
            result=service.generate(data);self.assertEqual(result["status"],"failed")
            count=len(self.connections)
            self.assertEqual(service.generate(data)["status"],"failed")
            self.assertEqual(len(self.connections),count);self.assertEqual(ledgers["topics"].used(),1)

    def test_model_caps_payload_ceiling_and_expired_policy_fail_closed(self):
        for kwargs in ({"model":"other"},{"max_attempts":2},{"max_output_tokens":9000},{"max_input_bytes":99000}):
            with self.assertRaises(ValueError):NewsletterPolicy(**kwargs)
        service,ledgers=self.evaluation()
        context=service.prepare(self.inputs())
        huge=copy.deepcopy(context);huge["sources"][0]["selections"][0]["quote"]="x"*31904
        with self.assertRaises(ValueError):payload(huge,ledgers["topics"].policy)
        with patch("src.writing_evaluation.Policy.is_current",return_value=False):
            self.assertEqual(self.send(service)["status"],"unavailable")
        self.credential.assert_not_called();self.assertEqual(self.connections,[])

    def test_newsletter_launcher_is_preparation_only_and_refuses_live_flag_before_credentials(self):
        from tools.evaluate_writing_ai import main
        from io import StringIO
        with patch("tools.evaluate_writing_ai.read_hidden_key") as key,patch("tools.evaluate_writing_ai.approved_connection_factory") as factory:
            with patch("sys.stdout",new_callable=StringIO) as captured:main(["--format","newsletter","--describe"])
            described=json.loads(captured.getvalue())
            self.assertFalse(described["paid_calls_enabled"])
            self.assertEqual(described["policy"]["draft"]["max_output_tokens"],6000)
            with patch("sys.stderr",new_callable=StringIO):
                with self.assertRaises(SystemExit):main(["--format","newsletter","--allow-live-writing"])
            with patch("tools.serve_shared_writing.verified_evaluation",return_value=self.path), \
                 patch("tools.evaluate_writing_ai.ledger_path",return_value=self.folder/"launcher"/"short.sqlite3"), \
                 patch("tools.evaluate_writing_ai.ThreadingHTTPServer") as host,patch("sys.stdout"):
                main(["--format","newsletter","--backup-manifest","synthetic-manifest"])
                host.return_value.serve_forever.assert_called_once()
            key.assert_not_called();factory.assert_not_called()
        self.assertFalse((self.folder/"launcher"/"short.sqlite3").exists())
        self.assertTrue((self.folder/"launcher"/"newsletter-topics-attempts.sqlite3").exists())
        self.assertTrue((self.folder/"launcher"/"newsletter-draft-attempts.sqlite3").exists())
