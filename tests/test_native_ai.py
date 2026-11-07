"""Native AI gate: synthetic storage and mocked transport only."""
import copy,json,sqlite3,tempfile,threading,unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime,timezone,timedelta
from pathlib import Path
from unittest.mock import Mock,patch
from src.db import Database
from src.native_brain_dump import NativeBrainDumpStore,install_native_schema
from src.storage_owners import StorageOwner
from src.native_ai import NativeAI,Policy,AllowanceLedger,MODEL,canonical
from src.owner_config import digest
from src import processing

class NativeAITests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.folder=Path(self.tmp.name)
        self.db=Database(self.folder/"synthetic.sqlite3");self.db.permissions=frozenset({"native_write"})
        with self.db.connect() as con:install_native_schema(con)
        self.owner=StorageOwner("native","Synthetic native","native",self.db)
        self.native=self.owner.native
        for cid in ("one","other"):
            self.native.create_brain_dump_thread({"id":cid,"date":"2026-10-27","title":"Synthetic conversation"})
        processing.submit_conversation_turn(self.native,"other","I want public daily posts. UNRELATED_PRIVATE_SENTINEL.","text")
        self.policy=Policy({"version":1,"allowance_id":"synthetic-only","manifest_sha256":"a"*64,"owners":["native"],"model":MODEL,
            "max_attempts":4,"max_request_bytes":40000,"max_output_tokens":1600,"max_total_estimate_usd":1.24,
            "expires_at":(datetime.now(timezone.utc)+timedelta(hours=1)).isoformat(),
            "ledger":str(self.folder/"allowance.json"),"key_file":str(self.folder/"NOT-A-REAL-KEY.key")})
        AllowanceLedger.create(self.policy);self.ledger=AllowanceLedger(self.policy)
        self.key=Mock(return_value="synthetic-key-never-transmitted");self.calls=[]
        self.service=NativeAI(self.policy,self.ledger,key_reader=self.key,transport=self.transport)

    def raw(self,reply="You prefer a private reflection before deciding what to share."):
        return {"status":"completed","model":MODEL,"usage":{"input_tokens":600,"output_tokens":100,"total_tokens":700},
            "output":[{"type":"message","content":[{"type":"output_text","text":json.dumps({"reply":reply,"follow_up_question":None,"insight_proposal":None})}]}]}

    def transport(self,wire,fence):
        with fence() as key:self.calls.append(json.loads(wire));self.assertEqual(key,"synthetic-key-never-transmitted")
        return self.raw()

    def prepare(self,cid="one",nonce="first"):
        return self.service.prepare(self.owner,cid,{"client_request_id":nonce,"text":"My correction: I want private reflection, not public daily posts. I may change my mind.","input_method":"text"})

    def send(self,preview,**extra):
        return self.service.send(self.owner,preview["ticket"]["conversation_id"],
            {"ticket_id":preview["ticket"]["id"],"request_sha256":preview["ticket"]["request_sha256"],"consent":True,**extra})

    def test_prepare_saves_exact_user_words_without_credentials_or_transport(self):
        p=self.prepare();self.assertEqual(self.calls,[]);self.key.assert_not_called()
        self.assertEqual(p["conversation"]["status"],"thinking")
        self.assertEqual(p["conversation"]["turns"][-1]["text"],"My correction: I want private reflection, not public daily posts. I may change my mind.")
        self.assertNotIn("UNRELATED_PRIVATE_SENTINEL",canonical(p["context"]))
        self.assertTrue(all(t["conversation_id"]=="one" for t in p["context"]["recent_turns"]+p["context"]["historical_user_statements"]))
        self.assertNotIn("private reflection",(self.folder/"allowance.json").read_text())

    def test_retry_runtime_facts_use_response_attempt_time_and_keep_original_message_date(self):
        old="2026-10-30T00:00:00+00:00"
        with patch("src.native_brain_dump.now",return_value=old):
            self.native.create_brain_dump_thread({"id":"past","date":"2026-10-30","title":"Earlier conversation"})
            self.prepare(cid="past")
        with self.db.connect() as con:
            con.execute("UPDATE conversation_sessions SET status='response_failed',response_attempt_id=NULL WHERE id='past'")
        preview=self.service.prepare(self.owner,"past",{"client_request_id":"fresh-retry","retry":True})
        current=preview["conversation"]["updated_at"]
        self.assertNotEqual(current,old)
        self.assertEqual(preview["context"]["runtime_facts"]["as_of"],current)
        self.assertEqual(preview["context"]["recent_turns"][-1]["created_at"],old)
        result=self.send(preview)
        self.assertEqual(result["conversation"]["turns"][-1]["response_diagnostic"]["runtime_facts"]["as_of"],current)

    def test_send_reuses_real_parser_saves_model_usage_provenance_and_reopens(self):
        p=self.prepare();result=self.send(p);self.assertEqual(result["mode"],"ai")
        saved=result["conversation"];self.assertEqual(saved["turns"][-1]["model"],MODEL)
        self.assertEqual(saved["turns"][-1]["api_usage"]["input_tokens"],600)
        self.assertEqual(saved["turns"][-1]["response_diagnostic"]["request_sha256"],p["ticket"]["request_sha256"])
        self.assertEqual(len(saved["turns"]),2);self.assertEqual(len(self.calls),1)
        reopened=NativeBrainDumpStore(Database(self.db.path),owner="native").get_conversation("one")
        self.assertEqual(reopened["turns"],saved["turns"])
        self.assertNotIn("UNRELATED_PRIVATE_SENTINEL",canonical(self.calls[0]))
        self.assertFalse(self.calls[0]["store"]);self.assertEqual(self.calls[0]["max_output_tokens"],1600)

    def test_consent_and_hash_required_before_any_key_or_provider_access(self):
        p=self.prepare()
        for consent,sha in ((False,p["ticket"]["request_sha256"]),(True,"0"*64)):
            with self.assertRaises(PermissionError):self.service.send(self.owner,"one",{"ticket_id":p["ticket"]["id"],"request_sha256":sha,"consent":consent})
        self.key.assert_not_called();self.assertEqual(self.calls,[])

    def test_prepare_idempotency_and_restarted_ledger_prevent_duplicate_turn_or_spend(self):
        p=self.prepare();again=self.prepare();self.assertEqual(p["ticket"],again["ticket"])
        self.assertEqual(len(self.native.get_conversation("one")["turns"]),1)
        self.send(p)
        self.service=NativeAI(self.policy,AllowanceLedger(self.policy),key_reader=self.key,transport=self.transport)
        with self.assertRaises(BlockingIOError):self.send(p)
        self.assertEqual(len(self.calls),1)
        with self.assertRaises(ValueError):AllowanceLedger.create(self.policy)

    def test_wrong_owner_cannot_use_or_spend_ticket(self):
        p=self.prepare();other=StorageOwner("different","Different","native",self.db)
        with self.assertRaises(PermissionError):self.service.send(other,"one",{"ticket_id":p["ticket"]["id"],"request_sha256":p["ticket"]["request_sha256"],"consent":True})
        self.key.assert_not_called()

    def test_revoke_before_send_preserves_user_and_refuses_transport(self):
        p=self.prepare();self.service.revoke(self.owner,"one",{"ticket_id":p["ticket"]["id"]})
        with self.assertRaises(BlockingIOError):self.send(p)
        self.assertEqual(self.native.get_conversation("one")["status"],"response_failed")
        self.assertEqual(len(self.native.get_conversation("one")["turns"]),1);self.key.assert_not_called()

    def test_inflight_revocation_discards_reply_but_records_spent_attempt(self):
        p=self.prepare();entered=threading.Event();release=threading.Event();errors=[]
        def transport(wire,fence):
            with fence():entered.set()
            release.wait(5);return self.raw()
        self.service.transport=transport
        def run():
            try:self.send(p)
            except RuntimeError as e:errors.append(str(e))
        thread=threading.Thread(target=run);thread.start();self.assertTrue(entered.wait(3))
        self.service.revoke(self.owner,"one",{"ticket_id":p["ticket"]["id"]});release.set();thread.join(5)
        self.assertTrue(errors);self.assertEqual(len(self.native.get_conversation("one")["turns"]),1)
        with self.ledger.locked() as state:self.assertEqual(self.ledger.used(state),1)

    def test_changed_attempt_prevents_stale_send(self):
        p=self.prepare();self.native.recover_interrupted_reply("one",{"attempt_id":p["ticket"]["attempt_id"],"user_turn_id":p["ticket"]["user_turn_id"]})
        self.native.begin_conversation_retry("one")
        with self.assertRaises(BlockingIOError):self.send(p)
        self.key.assert_not_called()

    def test_failure_keeps_user_and_retry_does_not_duplicate_it_or_reset_budget(self):
        p=self.prepare()
        def fail(wire,fence):
            with fence():pass
            raise TimeoutError("synthetic transport failure")
        self.service.transport=fail
        with self.assertRaises(RuntimeError):self.send(p)
        self.assertEqual(len(self.native.get_conversation("one")["turns"]),1)
        retry=self.service.prepare(self.owner,"one",{"client_request_id":"retry-explicit","retry":True})
        self.service.transport=self.transport;self.send(retry)
        self.assertEqual([t["speaker"] for t in self.native.get_conversation("one")["turns"]],["user","assistant"])
        with self.ledger.locked() as state:self.assertEqual(self.ledger.used(state),2)

    def test_invalid_model_output_and_ungrounded_discovery_never_save(self):
        p=self.prepare()
        def invalid(wire,fence):
            with fence():pass
            value=self.raw();value["model"]="different-model";return value
        self.service.transport=invalid
        with self.assertRaises(RuntimeError):self.send(p)
        self.assertEqual(len(self.native.get_conversation("one")["turns"]),1)
        p=self.service.prepare(self.owner,"one",{"client_request_id":"invalid-output","retry":True})
        def ungrounded(wire,fence):
            with fence():pass
            value=self.raw()
            value["output"][0]["content"][0]["text"]=json.dumps({"reply":"A tentative idea.","follow_up_question":None,
                "insight_proposal":{"statement":"Unsupported.","sources":[{"conversation_id":"other","turn_id":"missing","quote":"invented"}]}})
            return value
        self.service.transport=ungrounded
        with self.assertRaises(RuntimeError):self.send(p)
        self.assertEqual(len(self.native.get_conversation("one")["turns"]),1)

    def test_atomic_allowance_limit_with_concurrent_sends(self):
        value=copy.deepcopy(self.policy.value);value.update(ledger=str(self.folder/"one-call.json"),max_attempts=1)
        policy=Policy(value);AllowanceLedger.create(policy)
        service=NativeAI(policy,AllowanceLedger(policy),key_reader=self.key,transport=self.transport)
        previews=[]
        for cid in ("one","other"):
            previews.append(service.prepare(self.owner,cid,{"client_request_id":cid,"text":"A genuine synthetic correction.","input_method":"text"}))
        def run(p):
            try:return service.send(self.owner,p["ticket"]["conversation_id"],{"ticket_id":p["ticket"]["id"],"request_sha256":p["ticket"]["request_sha256"],"consent":True})
            except PermissionError:return None
        with ThreadPoolExecutor(max_workers=2) as executor:results=list(executor.map(run,previews))
        self.assertEqual(sum(r is not None for r in results),1);self.assertEqual(len(self.calls),1)

    def test_revoke_allowance_expiry_and_input_ceiling_fail_closed(self):
        p=self.prepare();self.service.revoke_allowance()
        with self.assertRaises(PermissionError):self.send(p)
        self.key.assert_not_called()
        value=copy.deepcopy(self.policy.value);value["expires_at"]=(datetime.now(timezone.utc)-timedelta(seconds=1)).isoformat()
        with self.assertRaises(PermissionError):Policy(value).active()
        self.assertEqual(self.policy.maximum()*4,.94592)
        self.assertLess(self.policy.maximum()*4,1.25)
        with self.assertRaises(ValueError):Policy({**self.policy.value,"model":"unapproved"})
        self.policy.value["max_request_bytes"]=1
        with self.assertRaises(ValueError):self.service.snapshot(self.owner,"one")


    def test_latest_message_is_not_silently_clipped(self):
        text="I am uncertain about sharing this. " * 100
        p=self.service.prepare(self.owner,"one",{"client_request_id":"long-latest","text":text,"input_method":"text"})
        latest=p["context"]["recent_turns"][-1]
        self.assertEqual(latest["text"],text);self.assertEqual(latest["text_start"],0)
        self.assertEqual(latest["text_end"],len(text));self.assertFalse(latest["text_truncated"])

    def test_actual_transport_is_one_fixed_post_without_redirect_retry(self):
        from contextlib import contextmanager
        from unittest.mock import patch
        from src.native_ai import provider_transport
        raw=json.dumps(self.raw()).encode()
        connection=Mock();response=Mock();response.status=200;response.read.return_value=raw
        connection.getresponse.return_value=response
        @contextmanager
        def fence():yield "synthetic-only"
        with patch("src.native_ai.http.client.HTTPSConnection",return_value=connection) as factory:
            value=provider_transport(b"{} ",fence)
        factory.assert_called_once_with("api.openai.com",443,timeout=60)
        connection.request.assert_called_once()
        self.assertEqual(connection.request.call_args.args,("POST","/v1/responses"))
        self.assertEqual(value["model"],MODEL)
        connection.reset_mock();response.status=302
        with patch("src.native_ai.http.client.HTTPSConnection",return_value=connection):
            with self.assertRaises(RuntimeError):provider_transport(b"{}",fence)
        connection.request.assert_called_once()

    def test_actual_owner_http_route_requires_selected_native_owner_and_exact_consent(self):
        from test_owner_routing import OwnerRoutingTests
        from src.owner_routes import make_owner_handler
        fixture=OwnerRoutingTests();fixture.setUp();self.addCleanup(fixture.doCleanups)
        value=copy.deepcopy(self.policy.value)
        value.update(owners=["early"],manifest_sha256=digest(fixture.manifest),ledger=str(self.folder/"http-allowance.json"))
        policy=Policy(value);AllowanceLedger.create(policy)
        service=NativeAI(policy,AllowanceLedger(policy),key_reader=self.key,transport=self.transport)
        path="/api/brain-dump/threads/shared-native-id/ai"
        self.assertEqual(fixture.request(path,"early")[0],403) # default host remains unarmed
        fixture.host.RequestHandlerClass=make_owner_handler(fixture.registry,native_ai=service)
        self.assertEqual(fixture.request(path)[0],403)
        self.assertEqual(fixture.request(path,"later")[0],403)
        self.assertEqual(fixture.request(path,"history")[0],403)
        self.assertEqual(fixture.request(path+"/prepare","early","POST",{})[0],400)
        status,p,_=fixture.request(path+"/prepare","early","POST",{"client_request_id":"http-one","text":"I want to think this through privately.","input_method":"text"})
        self.assertEqual(status,200);self.key.assert_not_called()
        payload={"ticket_id":p["ticket"]["id"],"request_sha256":p["ticket"]["request_sha256"],"consent":False}
        self.assertEqual(fixture.request(path+"/send","early","POST",payload)[0],403)
        self.assertEqual(fixture.request(path+"/send","early","POST",{**payload,"consent":True})[0],200)
        self.assertEqual(fixture.request("/api/writing-generation","early","POST",{})[0],403)

    def test_native_network_scope_cannot_enable_unrelated_hosts_or_ports(self):
        import socket
        from unittest.mock import patch
        from test_owner_routing import OwnerRoutingTests
        from tools.private_owners_runtime import offline_runtime,native_provider_network
        fixture=OwnerRoutingTests();fixture.setUp();self.addCleanup(fixture.doCleanups)
        paths=[s["source"] for s in fixture.manifest["owners"]]
        backups=[json.loads(Path(s["receipt"]).read_text())["backup"] for s in fixture.manifest["owners"]]
        answer=[(socket.AF_INET,socket.SOCK_STREAM,6,"",("203.0.113.10",443))]
        with patch.object(socket,"getaddrinfo",return_value=answer),patch.object(socket.socket,"connect",return_value=None) as connect:
            with offline_runtime(paths,backups=backups):
                with self.assertRaises(RuntimeError):
                    with native_provider_network():pass
            with offline_runtime(paths,backups=backups,allow_native_ai=True):
                with self.assertRaises(RuntimeError):socket.getaddrinfo("api.openai.com",443)
                with native_provider_network():
                    self.assertEqual(socket.getaddrinfo("api.openai.com",443),answer)
                    with socket.socket() as sock:
                        sock.connect(("203.0.113.10",443))
                        with self.assertRaises(RuntimeError):sock.connect(("203.0.113.10",80))
                        with self.assertRaises(RuntimeError):sock.connect(("203.0.113.11",443))
                    with self.assertRaises(RuntimeError):socket.getaddrinfo("example.invalid",443)
                    with self.assertRaises(RuntimeError):socket.getaddrinfo("api.openai.com",80)
                connect.assert_called_once()

    def test_allowance_reservation_is_serialized_across_processes(self):
        import subprocess,sys
        policy_path=self.folder/"policy.json";policy_path.write_text(json.dumps(self.policy.value),encoding="utf8")
        code="""import json,sys
from pathlib import Path
from src.native_ai import Policy,AllowanceLedger
policy=Policy(json.loads(Path(sys.argv[1]).read_text()))
ledger=AllowanceLedger(policy)
with ledger.locked() as state:
 if ledger.used(state)<policy.value['max_attempts']:
  state['tickets'][sys.argv[2]]={'spent':True,'reserved_estimate_usd':policy.maximum()}
"""
        commands=[[sys.executable,"-B","-c",code,str(policy_path),str(i)] for i in range(8)]
        children=[subprocess.Popen(c,cwd=Path(__file__).resolve().parent.parent,stdout=subprocess.PIPE,stderr=subprocess.PIPE) for c in commands]
        for child in children:
            out,err=child.communicate(timeout=15);self.assertEqual(child.returncode,0,err.decode())
        with AllowanceLedger(self.policy).locked() as state:
            self.assertEqual(self.ledger.used(state),4)
            self.assertEqual(self.ledger.reserved_estimate(state),.94592)


    def test_revocation_during_prepare_cannot_be_overwritten_by_late_prepare(self):
        from unittest.mock import patch
        entered=threading.Event();release=threading.Event();errors=[]
        original=self.native.start_conversation_turn
        def delayed(*args):
            view=original(*args);entered.set();release.wait(5);return view
        def run():
            try:self.prepare(nonce="prepare-race")
            except PermissionError:errors.append("revoked")
        with patch.object(self.native,"start_conversation_turn",side_effect=delayed):
            thread=threading.Thread(target=run);thread.start();self.assertTrue(entered.wait(3))
            self.service.revoke(self.owner,"one",{"ticket_id":"prepare-race"});release.set();thread.join(5)
        self.assertEqual(errors,["revoked"]);self.key.assert_not_called()
        self.assertEqual(len(self.native.get_conversation("one")["turns"]),1)
        self.assertEqual(self.native.get_conversation("one")["status"],"response_failed")
        with self.ledger.locked() as state:self.assertEqual(state["tickets"]["prepare-race"]["status"],"revoked")

    def test_continuation_after_reopen_keeps_same_ids_and_latest_correction_in_next_request(self):
        p=self.prepare();saved=self.send(p)["conversation"]
        original_ids=[t["id"] for t in saved["turns"]]
        reopened=NativeBrainDumpStore(self.db,owner="native")
        self.owner._native=reopened
        self.service=NativeAI(self.policy,AllowanceLedger(self.policy),key_reader=self.key,transport=self.transport)
        next_request=self.service.prepare(self.owner,"one",{"client_request_id":"continue-later","text":"Can we pick up where we left off? Keep the reflection private.","input_method":"text"})
        context=canonical(next_request["context"])
        self.assertIn("I may change my mind.",context)
        self.assertIn("You prefer a private reflection",context)
        self.assertNotIn("UNRELATED_PRIVATE_SENTINEL",context)
        final=self.send(next_request)["conversation"]
        self.assertEqual(final["id"],"one")
        self.assertEqual([t["id"] for t in final["turns"][:2]],original_ids)
        self.assertEqual(len(final["turns"]),4)
        self.assertNotIn("discovery_review_epoch",self.calls[-1]["input"][1]["content"])


    def test_saved_reply_remains_successful_if_completion_bookkeeping_fails(self):
        import os
        from unittest.mock import patch
        p=self.prepare();replace=os.replace;calls=[]
        def write_once_then_fail(*args):
            calls.append(args)
            if len(calls)==2:raise OSError("Synthetic completion bookkeeping failure")
            return replace(*args)
        with patch("src.native_ai.os.replace",side_effect=write_once_then_fail):
            result=self.send(p)
        self.assertEqual(result["mode"],"ai");self.assertIn("remains spent",result["notice"])
        self.assertEqual(len(self.native.get_conversation("one")["turns"]),2)
        with self.ledger.locked() as state:self.assertEqual(self.ledger.used(state),1)
        with self.assertRaises(BlockingIOError):self.send(p)


    def test_reopened_ui_ignores_stale_prepared_ticket_after_explicit_attempt_recovery(self):
        p=self.prepare(nonce="zzzz-old-ticket")
        self.native.recover_interrupted_reply("one",{"attempt_id":p["ticket"]["attempt_id"],"user_turn_id":p["ticket"]["user_turn_id"]})
        newer=self.service.prepare(self.owner,"one",{"client_request_id":"aaaa-new-ticket","retry":True})
        status=self.service.status(self.owner,"one")
        self.assertEqual(status["pending"]["id"],newer["ticket"]["id"])
        self.assertEqual(status["remaining"],4)
        self.key.assert_not_called()


    def test_revised_limits_reject_fifth_attempt_and_higher_policies(self):
        for patch_value in ({"max_attempts":5},{"max_attempts":8},{"max_request_bytes":40001},
                            {"max_output_tokens":1601},{"max_total_estimate_usd":1.25},
                            {"max_total_estimate_usd":1.50}):
            with self.subTest(patch_value=patch_value),self.assertRaises(ValueError):
                Policy({**self.policy.value,**patch_value})
        self.assertEqual(self.policy.maximum(),.23648)
        self.assertEqual(self.policy.maximum()*4,.94592)
        self.assertFalse(self.policy.terms()["dollar_billing_cap_guaranteed"])
        self.assertEqual(self.policy.terms()["max_billable_input_tokens_estimate"],44096)

    def test_four_attempts_remain_spent_across_restart_and_block_concurrent_fifth(self):
        previews=[]
        for i in range(7):
            cid="quota-"+str(i)
            self.native.create_brain_dump_thread({"id":cid,"date":"2026-10-27","title":"Synthetic quota fixture"})
            previews.append(self.prepare(cid=cid,nonce=cid))
        def call(p):
            try:return self.send(p)
            except PermissionError:return None
        with ThreadPoolExecutor(max_workers=7) as executor:results=list(executor.map(call,previews))
        self.assertEqual(sum(result is not None for result in results),4)
        self.assertEqual(len(self.calls),4);self.assertEqual(self.key.call_count,4)
        reopened=AllowanceLedger(self.policy)
        with reopened.locked() as state:
            self.assertEqual(reopened.used(state),4)
            self.assertEqual(reopened.reserved_estimate(state),.94592)
            self.assertTrue(all(t["reserved_estimate_usd"]==.23648 for t in state["tickets"].values() if t["spent"]))
        self.service=NativeAI(self.policy,reopened,key_reader=self.key,transport=self.transport)
        rejected=next(p for p in previews if not any(r and r["conversation"]["id"]==p["ticket"]["conversation_id"] for r in results))
        with self.assertRaises(PermissionError):self.send(rejected)
        self.assertEqual(len(self.calls),4)

    def test_utf8_wire_limit_is_checked_before_transmission_and_output_cap_is_1600(self):
        text="My private thought 😀 — still uncertain. "*70
        p=self.service.prepare(self.owner,"one",{"client_request_id":"utf8-budget","text":text,"input_method":"text"})
        _,_,wire=self.service.snapshot(self.owner,"one")
        self.assertGreater(len(wire),len(wire.decode("utf8")))
        self.assertEqual(json.loads(wire)["max_output_tokens"],1600)
        self.assertEqual(json.loads(wire)["model"],MODEL)
        self.assertEqual(json.loads(wire)["service_tier"],"default")
        self.assertNotIn("tools",json.loads(wire))
        self.policy.value["max_request_bytes"]=len(wire)
        self.assertEqual(self.service.snapshot(self.owner,"one")[2],wire)
        self.policy.value["max_request_bytes"]=len(wire)-1
        with self.assertRaises(ValueError):self.service.snapshot(self.owner,"one")
        self.key.assert_not_called();self.assertEqual(self.calls,[])

    def test_billable_categories_are_disjoint_and_reasoning_is_not_double_charged(self):
        raw=self.raw()
        raw["usage"]={"input_tokens":12000,"output_tokens":1600,"total_tokens":13600,
            "input_tokens_details":{"cached_tokens":4000,"cache_write_tokens":7000,
                "cache_write_tokens_details":{"ttl_30m_tokens":3000,"ttl_12h_tokens":4000}},
            "output_tokens_details":{"reasoning_tokens":1024}}
        usage=self.service.usage(raw)
        self.assertEqual(usage["ordinary_input_tokens"],1000)
        self.assertEqual(usage["reasoning_tokens"],1024)
        self.assertEqual(usage["estimated_cost_usd"],.0459)
        self.assertEqual(usage["conservative_estimated_cost_usd"],.076)

    def test_incomplete_reasoning_response_retains_usage_and_consumes_attempt(self):
        p=self.prepare()
        def incomplete(wire,fence):
            with fence():pass
            raw=self.raw();raw["status"]="incomplete"
            raw["usage"]={"input_tokens":1000,"output_tokens":1600,"total_tokens":2600,
                "output_tokens_details":{"reasoning_tokens":1600}}
            return raw
        self.service.transport=incomplete
        with self.assertRaises(RuntimeError):self.send(p)
        with self.ledger.locked() as state:
            t=state["tickets"][p["ticket"]["id"]]
            self.assertTrue(t["spent"]);self.assertEqual(t["usage"]["reasoning_tokens"],1600)
            self.assertEqual(t["usage"]["conservative_estimated_cost_usd"],.021)
        self.assertEqual(len(self.native.get_conversation("one")["turns"]),1)

    def test_24_hour_expiry_is_strict_and_does_not_renew_on_reopen(self):
        from unittest.mock import patch
        fixed=datetime.now(timezone.utc)
        value={**self.policy.value,"expires_at":(fixed+timedelta(hours=24)).isoformat()}
        with patch("src.native_ai.stamp",return_value=fixed):
            exact=Policy(value)
            with self.assertRaises(ValueError):Policy({**value,"expires_at":(fixed+timedelta(hours=24,seconds=1)).isoformat()})
        with patch("src.native_ai.stamp",return_value=fixed+timedelta(hours=24)):
            with self.assertRaises(PermissionError):exact.active()

