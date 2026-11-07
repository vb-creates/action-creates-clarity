"""Value-first LEARN: synthetic storage and mocked HTTPS only; no private records."""
import copy, json, sqlite3, tempfile, threading, unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager, nullcontext
from datetime import datetime, timezone, timedelta
from pathlib import Path
from unittest.mock import Mock
from src.db import Database
from src.contextual_learn import ContextualLearn, migrate
from src.learn_ai import LearnAI, LearnPolicy, MODEL, wire_for, parse_answer
from src.native_ai import AllowanceLedger
from src.native_brain_dump import NativeBrainDumpStore, install_native_schema
from src.owner_database import write_authorizer, schema_digest
from src.learn_context_http import post_route


def response():
    url="https://evidence.invalid/synthetic-documentation"
    claim={"text":"A synthetic explanation of the selected question, not real research.","kind":"sourced","citations":[url]}
    result={"knowledge_gap":"The synthetic distinction between evidence and an assumption.","explanation":[claim],
        "resources":[{"url":url,"why":"A fixture source relevant to this synthetic question."}],
        "applications":[{"text":"A hypothetical small experiment, not a real business claim.","kind":"inference","citations":[]}],
        "next_action":{"text":"Write down one assumption and identify how to check it.","kind":"inference","citations":[]},"follow_up":""}
    return {"status":"completed","model":MODEL,"usage":{"input_tokens":500,"output_tokens":350},"output":[
        {"type":"web_search_call","status":"completed","action":{"type":"search"}},
        {"type":"message","content":[{"type":"output_text","text":json.dumps(result),"annotations":[
            {"type":"url_citation","url":url,"title":"Synthetic documentation fixture"}]}]}]}


class ValueLearnTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.folder=Path(self.tmp.name)
        self.db=Database(self.folder/"synthetic.sqlite3")
        with self.db.connect() as con:
            install_native_schema(con);migrate(con)
        native=NativeBrainDumpStore(self.db,owner="native-later")
        native.create_brain_dump_thread({"id":"source-one","date":"2026-10-28","title":"Synthetic source"})
        with self.db.connect() as con:
            for sequence,identity,speaker,text in [(1,"user-one","user","I am unsure which problem to investigate."),
                (2,"assistant-one","assistant","ASSISTANT_ONLY_SENTINEL"),(3,"user-two","user","I want to check evidence before claiming a result.")]:
                con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at) VALUES(?,?,?,?,?,'text',?)",
                    (identity,"source-one",sequence,speaker,text,"2026-10-28T01:00:00Z"))
        self.key=Mock(return_value="synthetic-not-a-real-api-key");self.calls=[]
        self.transport_hook=None
        def transport(wire,fence):
            if self.transport_hook:return self.transport_hook(wire,fence)
            with fence():self.calls.append(json.loads(wire))
            return response()
        self.policy=LearnPolicy({"version":1,"allowance_id":"synthetic-learn","manifest_sha256":"a"*64,
            "owners":["native-later"],"model":MODEL,"max_attempts":1,"max_request_bytes":40000,
            "max_output_tokens":2400,"max_tool_calls":1,"max_total_estimate_usd":.10,
            "expires_at":(datetime.now(timezone.utc)+timedelta(hours=1)).isoformat(),
            "ledger":str(self.folder/"allowance.json"),"key_file":str(self.folder/"unused-key.txt")})
        AllowanceLedger.create(self.policy)
        self.adapter=LearnAI(self.policy,AllowanceLedger(self.policy),key_reader=self.key,transport=transport)
        self.service=ContextualLearn(self.db,answer_provider_for=lambda:self.adapter,answer_owner_for=lambda:"native-later")
        self.selector={"type":"brain_dump","id":"source-one","turn_ids":["user-one","user-two"]}

    def ask(self,private=False,identity="question-one"):
        selected=self.selector if private else {"type":"direct"}
        preview=self.service.preview({"source":selected}) if private else None
        return post_route(self.service,"/api/learn/context/ask",{"id":identity,"question":"How do I test this assumption?", "source":selected,
            "reviewed_source_hash":preview["source_hash"] if private else None,"allow_source":private})

    def prepare(self,state=None,request_id="answer-one"):
        state=state or self.service.get("question-one")
        inputs={"revision":state["revision"],"authorization_revision":state["permission"]["revision"]}
        prepared=self.service.value.prepare(state["id"],inputs)
        return {"id":request_id,**inputs,"request_sha256":prepared["request_sha256"],"allow_external":True},prepared

    def send(self,data=None):
        return self.service.value.answer("question-one",data or self.prepare()[0])

    def revoke(self):
        self.service.authorize("question-one",{"revision":1,"allowed":False,"source":None,"reviewed_source_hash":None})

    def test_direct_question_one_action_no_private_review_and_disabled_is_honest(self):
        disabled=ContextualLearn(self.db)
        state=post_route(disabled,"/api/learn/context/ask",{"id":"direct","question":"My natural question?","source":{"type":"direct"},"reviewed_source_hash":None,"allow_source":False})
        self.assertEqual(state["current"],{"question":"My natural question?","known":"","next_step":""})
        prepared=disabled.value.prepare(state["id"],{"revision":1,"authorization_revision":1})
        self.assertFalse(prepared["availability"]["enabled"])
        with self.assertRaises(PermissionError):disabled.value.answer(state["id"],{"id":"disabled","revision":1,"authorization_revision":1,"request_sha256":prepared["request_sha256"],"allow_external":True})
        self.key.assert_not_called();self.assertEqual(self.calls,[]);self.assertEqual(state["answers"],[])

    def test_answer_feedback_reopen_and_followup_preserve_schema_original_words_and_usage(self):
        with self.db.connect() as con:before=schema_digest(con);words=[tuple(r) for r in con.execute("SELECT * FROM conversation_turns")]
        state=self.ask(private=True);data,prepared=self.prepare(state)
        exposure=json.dumps(prepared["context"])
        self.assertNotIn("ASSISTANT_ONLY_SENTINEL",exposure)
        self.assertEqual([m["id"] for m in prepared["context"]["selected_user_messages"]],["user-one","user-two"])
        state=self.send(data);answer=state["answers"][0]
        self.assertEqual(answer["status"],"complete");self.assertEqual(answer["answer"]["usage"]["output_tokens"],350)
        self.assertEqual(answer["provenance"],prepared["context"]["selected_user_messages"])
        feedback={"id":"feedback","revision":state["revision"],"answer_id":"answer-one","verdict":"not_valuable","reason":"Needs a clearer example."}
        state=self.service.value.feedback(state["id"],feedback)
        reopened=ContextualLearn(Database(self.db.path)).get(state["id"])
        self.assertEqual(reopened["answers"],state["answers"])
        self.assertEqual(reopened["original"]["question"],"How do I test this assumption?")
        state=self.service.value.follow_up(state["id"],{"id":"follow-up","revision":state["revision"],"question":"Which assumption should I check first?"})
        _,follow=self.prepare(state,"second-answer")
        self.assertEqual(follow["context"]["prior_answers_in_this_activity"][0]["question"],"How do I test this assumption?")
        self.assertEqual(follow["context"]["question"],"Which assumption should I check first?")
        with self.db.connect() as con:
            self.assertEqual(schema_digest(con),before);self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0],9)
            self.assertEqual([tuple(r) for r in con.execute("SELECT * FROM conversation_turns")],words)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM learn_context_runs").fetchone()[0],0)

    def test_explicit_transmission_private_permission_and_stale_question_are_enforced(self):
        with self.assertRaises(PermissionError):self.service.value.ask({"id":"no-consent","question":"Question?","source":self.selector,"reviewed_source_hash":None,"allow_source":False})
        self.ask();data,_=self.prepare()
        with self.assertRaises(PermissionError):self.send({**data,"allow_external":False})
        self.service.value.follow_up("question-one",{"id":"correction","revision":1,"question":"A corrected question?"})
        with self.assertRaises(BlockingIOError):self.send(data)
        self.key.assert_not_called();self.assertFalse(self.calls)

    def test_revocation_before_send_prevents_credential_read_and_output(self):
        self.ask(private=True);data,_=self.prepare()
        def before(wire,fence):
            self.revoke()
            with fence():self.fail("withdrawn content transmitted")
        self.transport_hook=before
        state=self.send(data)
        self.key.assert_not_called();self.assertEqual(state["answers"][0]["status"],"failed")
        self.assertIsNone(state["answers"][0]["answer"])

    def delayed_change(self,change):
        self.ask(private=True);data,_=self.prepare(request_id="answer-"+change)
        def delayed(wire,fence):
            with fence():self.calls.append(json.loads(wire))
            if change=="revoke":self.revoke()
            else:
                with self.db.connect() as con:con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at) VALUES('new-correction','source-one',4,'user','My newer correction.','text','2026-10-28T02:00:00Z')")
            return response()
        self.transport_hook=delayed;state=self.send(data)
        self.assertEqual(state["answers"][-1]["status"],"failed");self.assertIsNone(state["answers"][-1]["answer"])

    def test_revocation_during_delayed_response_prevents_output_save(self):self.delayed_change("revoke")
    def test_source_correction_during_delayed_response_prevents_output_save(self):self.delayed_change("source")

    def test_duplicate_request_and_refresh_never_regenerate(self):
        self.ask();data,_=self.prepare();first=self.send(data);second=self.send(data)
        self.assertEqual(first["answers"],second["answers"]);self.assertEqual(len(self.calls),1)
        self.service.get("question-one");self.assertEqual(len(self.calls),1)
        with self.assertRaises(ValueError):self.service.value.feedback("question-one",{"id":"fake-feedback","revision":second["revision"],"answer_id":"missing","verdict":"valuable","reason":""})

    def test_concurrent_duplicate_reserves_one_attempt(self):
        self.ask();data,_=self.prepare();entered=threading.Event();release=threading.Event()
        def delayed(wire,fence):
            with fence():self.calls.append(json.loads(wire))
            entered.set();self.assertTrue(release.wait(5));return response()
        self.transport_hook=delayed
        with ThreadPoolExecutor(2) as pool:
            first=pool.submit(self.send,data);self.assertTrue(entered.wait(5))
            second=self.send(data);self.assertEqual(second["answers"][0]["status"],"pending_or_interrupted")
            release.set();self.assertEqual(first.result()["answers"][0]["status"],"complete")
        self.assertEqual(len(self.calls),1)

    def test_atomic_one_attempt_limit_survives_new_adapter_and_concurrency(self):
        wire=wire_for({"question":"Synthetic question"})
        def send(n):
            try:self.adapter.execute("native-later",str(n),wire,nullcontext);return True
            except PermissionError:return False
        with ThreadPoolExecutor(6) as pool:results=list(pool.map(send,range(6)))
        self.assertEqual(sum(results),1);self.assertEqual(len(self.calls),1)
        reopened=LearnAI(self.policy,AllowanceLedger(self.policy),key_reader=self.key,transport=lambda *_:self.fail("exhausted request sent"))
        self.assertFalse(reopened.availability("native-later")["enabled"])
        self.assertLess(self.policy.maximum(),.10)
        for payload in self.calls:
            self.assertEqual(payload["max_tool_calls"],1);self.assertEqual(payload["max_output_tokens"],2400);self.assertFalse(payload["store"])

    def test_invalid_citations_or_model_never_become_mock_or_offline_answers(self):
        self.ask();data,_=self.prepare()
        bad=response();bad["output"][-1]["content"][0]["annotations"]=[]
        def invalid(wire,fence):
            with fence():pass
            return bad
        self.transport_hook=invalid;state=self.send(data)
        self.assertEqual(state["answers"][0]["status"],"failed");self.assertIsNone(state["answers"][0]["answer"])
        bad=response();bad["model"]="unapproved-model"
        with self.assertRaises(ValueError):parse_answer(bad)
        self.assertTrue(json.loads(self.policy.ledger.read_text())["tickets"])

    def test_existing_write_scope_suffices_and_no_scope_or_other_owner_is_denied(self):
        class Guarded:
            def __init__(inner,permissions):inner.permissions=permissions
            @contextmanager
            def connect(inner):
                with self.db.connect() as con:
                    con.set_authorizer(write_authorizer(inner.permissions));yield con
        allowed=ContextualLearn(Guarded(frozenset({"learn_context_write"})))
        allowed.value.ask({"id":"scoped","question":"A local question?","source":{"type":"direct"},"reviewed_source_hash":None,"allow_source":False})
        with self.assertRaises(sqlite3.DatabaseError):ContextualLearn(Guarded(frozenset())).value.ask({"id":"denied","question":"Question?","source":{"type":"direct"},"reviewed_source_hash":None,"allow_source":False})
        with self.assertRaises(PermissionError):self.adapter.execute("native-early","wrong-owner",wire_for({"question":"Question"}),nullcontext)
        self.key.assert_not_called()

    def test_pending_crash_receipt_is_durable_without_retry_or_fake_feedback(self):
        self.ask();data,prepared=self.prepare()
        def stopped(wire,fence):raise KeyboardInterrupt("synthetic crash before transmission")
        self.transport_hook=stopped
        with self.assertRaises(KeyboardInterrupt):self.send(data)
        reopened=ContextualLearn(Database(self.db.path)).get("question-one")
        self.assertEqual(reopened["answers"][0]["status"],"pending_or_interrupted")
        self.assertEqual(self.calls,[])
        with self.assertRaises(ValueError):self.service.value.feedback("question-one",{"id":"no-value-yet","revision":reopened["revision"],"answer_id":"answer-one","verdict":"valuable","reason":""})

    def test_oversized_exact_request_rejects_without_clipping_or_provider(self):
        with self.assertRaises(ValueError):wire_for({"question":"💡"*12000})
        self.key.assert_not_called();self.assertEqual(self.calls,[])


class ValueLearnOwnerHTTPTests(unittest.TestCase):
    def test_existing_four_owner_handler_connects_ask_prepare_and_blocks_unapproved_generation(self):
        import test_owner_routing as fixtures
        from src.owner_config import digest
        from src.storage_owners import OwnerRegistry
        from src.owner_routes import make_owner_handler
        f=fixtures.OwnerRoutingTests();f.setUp();self.addCleanup(f.doCleanups)
        before=f.state()
        with f.databases["later"].connect() as con:migrate(con)
        spec=next(o for o in f.manifest["owners"] if o["id"]=="later")
        path=Path(spec["receipt"]);receipt=json.loads(path.read_text())
        with f.databases["later"].connect() as con:receipt["schema_sha256"]=schema_digest(con)
        receipt["permissions"].append("learn_context_write")
        receipt["receipt_sha256"]=digest({k:v for k,v in receipt.items() if k!="receipt_sha256"})
        path.write_text(json.dumps(receipt));spec["receipt_sha256"]=receipt["receipt_sha256"]
        registry=OwnerRegistry.open_approved(f.manifest);self.addCleanup(registry.owners["history"].db._readonly_pin.close)
        f.registry=registry;f.host.RequestHandlerClass=make_owner_handler(registry)
        base="/api/learn/context"
        payload={"id":"http-question","question":"One natural question?","source":{"type":"direct"},"reviewed_source_hash":None,"allow_source":False}
        status,state,_=f.request(base+"/ask","later","POST",payload)
        self.assertEqual(status,200,state);self.assertEqual(state["answers"],[])
        self.assertEqual(f.request(base+"/ask","early","POST",payload)[0],403)
        self.assertEqual(f.request(base+"/ask","history","POST",payload)[0],403)
        self.assertEqual(f.request(base+"/ask","writing","POST",payload)[0],403)
        status,prepared,_=f.request(base+"/activities/http-question/answer-prepare","later","POST",{"revision":1,"authorization_revision":1})
        self.assertEqual(status,200,prepared);self.assertFalse(prepared["availability"]["enabled"])
        status,_,_=f.request(base+"/activities/http-question/answer","later","POST",{"id":"no-live-call","revision":1,"authorization_revision":1,"request_sha256":prepared["request_sha256"],"allow_external":True})
        self.assertEqual(status,403)
        self.assertEqual(f.request(base+"/sources/build/"+f.project["id"],"later")[0],403)
        status,reopened,_=f.request(base+"/activities/http-question","later")
        self.assertEqual(status,200);self.assertEqual(reopened["current"]["question"],payload["question"])
        after=f.state()
        for owner in ("history","early","writing"):self.assertEqual(after[owner],before[owner])


if __name__=="__main__":unittest.main()
