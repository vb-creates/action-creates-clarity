"""Connected LEARN: synthetic saved sources, fake evidence, no external networking."""
import copy,json,sqlite3,tempfile,threading,unittest
from pathlib import Path
from unittest.mock import Mock,patch
from http.server import ThreadingHTTPServer
from src.db import Database
from src import processing,contextual_learn as learn
from src.contextual_learn import ContextualLearn
from src.learn_context_sources import digest
from src.learn_context_research import validate
from src.native_brain_dump import NativeBrainDumpStore,install_native_schema
from src.shared_writing import fingerprint
from src.server import make_handler
from test_reading import seed_recommendation
import test_owner_routing as owner_fixture
from src.owner_config import digest as owner_digest
from src.owner_database import schema_digest
from src.storage_owners import OwnerRegistry
from src.owner_routes import make_owner_handler


def research(request):
    q=request["context"]["question"]
    evidence={"id":"source-a","title":"Synthetic project evidence","url":"https://evidence.invalid/fixture","publisher":"Fixture only",
        "retrieved_at":"2026-10-28T00:00:00Z","verification":"primary_evidence",
        "excerpts":["Example Lab offers a paid tool for teachers."],
        "supports":["identity","problem","audience","offering","distribution","business_model","earning_pathway","revenue_claim"]}
    claim={"text":"Example Lab's fictional offering", "evidence":[{"source_id":"source-a","quote":evidence["excerpts"][0]}]}
    opportunity={"id":"opportunity-a","gap_ids":["gap-a"],"why_now":"A fictional example to investigate for this question.",
        **{k:copy.deepcopy(claim) for k in ("identity","problem","audience","offering","distribution","business_model","earning_pathway")},
        "revenue":{"status":"unknown","text":"","evidence":[]}}
    return {"evidence":[evidence],"result":{"gaps":[{"id":"gap-a","question":q,"why_now":"Needed for the explicitly stated next step."}],
        "resources":[{"id":"resource-a","source_id":"source-a","format":"documentation","gap_ids":["gap-a"],"why_now":"Addresses the selected question."}],
        "opportunities":[opportunity]}}


class ContextualLearnTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.path=Path(self.tmp.name)/"synthetic.sqlite3";self.db=Database(self.path)
        with self.db.connect() as con:install_native_schema(con)
        self.native=NativeBrainDumpStore(self.db,owner="synthetic")
        self.native.create_brain_dump_thread({"id":"native-source","date":"2026-10-28","title":"Synthetic question"})
        processing.submit_conversation_turn(self.native,"native-source","How could I help teachers organize their notes? I have not tested any business idea.","text")
        processing.submit_conversation_turn(self.native,"native-source","I know how to build a basic editor; I do not know how teachers currently work.","text")
        with self.db.connect() as con:learn.migrate(con)
        self.provider=Mock(side_effect=research);self.service=ContextualLearn(self.db,mock_provider=self.provider)
        self.selector={"type":"brain_dump","id":"native-source","turn_ids":[t["id"] for t in self.service.source_messages("brain_dump","native-source")["turns"]]}
    def create(self,source=None,identity="activity-a"):
        source=self.selector if source is None else source
        preview=self.service.preview({"source":source})
        return self.service.create({"id":identity,"question":"Which evidence would help me choose the next experiment?","known":"I can build an editor.",
            "next_step":"Understand the actual problem before building.","source":source,"reviewed_source_hash":preview["source_hash"],"allow_local":True})
    def data(self,state=None,identifier="research-a"):
        state=state or self.service.get("activity-a")
        request={"revision":state["revision"],"authorization_revision":state["permission"]["revision"],"reference_ids":[]}
        prepared=self.service.prepare(state["id"],request)
        return {"id":identifier,**request,"request_sha256":prepared["request_sha256"],"allow_external":False}
    def result(self):
        self.create();result=self.service.run("activity-a",self.data());self.assertEqual(result["status"],"complete",result)
        return result
    def revoke(self):
        return self.service.authorize("activity-a",{"revision":1,"allowed":False,"source":None,"reviewed_source_hash":None})
    def test_native_exact_selection_before_consent_no_posts_permission_or_assistant_reuse(self):
        preview=self.service.preview({"source":self.selector})
        self.assertEqual([t["id"] for t in preview["turns"]],self.selector["turn_ids"])
        self.assertTrue(all(t["input_method"]=="text" for t in preview["turns"]))
        with self.db.connect() as con:self.assertEqual(con.execute("SELECT COUNT(*) FROM posts_conversation_authorizations").fetchone()[0],0)
        stale={**self.selector,"turn_ids":self.selector["turn_ids"][:1]}
        with self.assertRaises(BlockingIOError):self.service.create({"id":"bad","question":"Question","known":"","next_step":"","source":stale,"reviewed_source_hash":preview["source_hash"],"allow_local":True})
        self.create();self.provider.assert_not_called()
        request=self.service.prepare("activity-a",{"revision":1,"authorization_revision":1,"reference_ids":[]})["context"]
        self.assertEqual(request["source"]["turns"],preview["turns"])
        self.assertNotIn("assistant",json.dumps(request))
    def test_direct_question_preserves_original_corrections_notes_and_restart(self):
        state=self.create({"type":"direct"})
        state=self.service.record(state["id"],{"id":"correction","revision":1,"kind":"amend","payload":{"question":"A corrected narrower question?","known":"I was mistaken earlier.","next_step":"Check one uncertainty."}})
        state=self.service.record(state["id"],{"id":"note","revision":2,"kind":"note","payload":{"text":"Still unresolved; I have not read the suggested source."}})
        reopened=ContextualLearn(Database(self.path)).get(state["id"])
        self.assertEqual(reopened,state|{"availability":ContextualLearn(self.db).availability()})
        self.assertNotEqual(reopened["original"]["question"],reopened["current"]["question"])
        self.assertEqual(reopened["events"][-1]["payload"]["text"],"Still unresolved; I have not read the suggested source.")
        with self.db.connect() as con:self.assertEqual(con.execute("SELECT COUNT(*) FROM learn_reading_events").fetchone()[0],0)
    def test_research_resource_opportunity_selection_rejection_and_durable_return(self):
        result=self.result();state=self.service.get("activity-a")
        for i,choice in enumerate(("saved","rejected","selected")):
            state=self.service.record(state["id"],{"id":"decision-"+str(i),"revision":state["revision"],"kind":"decision",
                "payload":{"run_id":result["id"],"kind":"opportunity","item_id":"opportunity-a","choice":choice,"reason":"My explicit choice."}})
        self.assertEqual(list(state["choices"].values())[0]["choice"],"selected")
        self.assertEqual(len([e for e in state["events"] if e["kind"]=="decision"]),3)
        self.assertEqual(ContextualLearn(Database(self.path),mock_provider=self.provider).get(state["id"]),state)
        self.assertEqual(self.provider.call_count,1)
    def test_offline_unavailable_is_honest_but_keeps_explicit_saved_references(self):
        self.create();seed_recommendation(self.db)
        service=ContextualLearn(self.db)
        ref=service.references()[0]["id"]
        data={"revision":1,"authorization_revision":1,"reference_ids":[ref]}
        prepared=service.prepare("activity-a",data)
        result=service.run("activity-a",{**data,"id":"offline","request_sha256":prepared["request_sha256"],"allow_external":False})
        self.assertEqual(result["status"],"unavailable");self.assertEqual(result["result"]["opportunities"],[])
        self.assertEqual(result["result"]["sources"][0]["verification"],"saved_reference")
        self.assertEqual(result["result"]["resources"][0]["legacy_recommendation_id"],ref)
        self.provider.assert_not_called()
    def test_idempotency_double_click_and_stale_revisions_prevent_duplicates(self):
        self.create();data=self.data()
        first=self.service.run("activity-a",data)
        self.assertEqual(self.service.run("activity-a",data),first);self.assertEqual(self.provider.call_count,1)
        event={"id":"note","revision":1,"kind":"note","payload":{"text":"My note."}}
        self.service.record("activity-a",event);self.service.record("activity-a",event)
        with self.assertRaises(BlockingIOError):self.service.record("activity-a",{**event,"id":"stale-note"})
        with self.assertRaises(BlockingIOError):self.service.run("activity-a",{**data,"id":"stale-run"})
    def test_revocation_source_append_and_corrections_fence_requests_and_outputs(self):
        self.create();data=self.data();self.revoke()
        with self.assertRaises(BlockingIOError):self.service.run("activity-a",data)
        self.assertEqual(self.service.get("activity-a")["source"]["turns"],[])
        preview=self.service.preview({"source":self.selector})
        self.service.authorize("activity-a",{"revision":2,"allowed":True,"source":self.selector,"reviewed_source_hash":preview["source_hash"]})
        data=self.data(identifier="new-run")
        processing.submit_conversation_turn(self.native,"native-source","Correction: I no longer want to build for teachers.","text")
        with self.assertRaises(BlockingIOError):self.service.run("activity-a",data)
        self.provider.assert_not_called()
    def test_inflight_revocation_discards_all_result_and_retry_does_not_research(self):
        self.create()
        def callback(request):
            result=research(request);self.revoke();return result
        self.provider.side_effect=callback
        data=self.data();result=self.service.run("activity-a",data)
        self.assertEqual(result["status"],"failed");self.assertIsNone(result["result"])
        self.assertEqual(self.service.run("activity-a",data),result);self.assertEqual(self.provider.call_count,1)
    def test_hallucinated_links_evidence_and_revenue_promotion_are_rejected(self):
        response=research({"context":{"question":"A question?"}})
        value={**response["result"],"sources":response["evidence"]}
        for mutate in (
            lambda v:v["resources"][0].update(source_id="invented-link"),
            lambda v:v["sources"][0].update(url="javascript:alert(1)"),
            lambda v:v["opportunities"][0]["identity"]["evidence"][0].update(quote="Invented quotation"),
            lambda v:v["opportunities"][0].update(revenue={"status":"demonstrated","text":"One million","evidence":[{"source_id":"source-a","quote":"Example Lab offers a paid tool for teachers."}]})):
            bad=copy.deepcopy(value);mutate(bad)
            with self.assertRaises(ValueError):validate(bad)
    def test_revenue_claim_estimate_and_primary_demonstration_remain_distinct(self):
        response=research({"context":{"question":"What is supported?"}})
        value={**response["result"],"sources":response["evidence"]}
        evidence=[{"source_id":"source-a","quote":"Example Lab offers a paid tool for teachers."}]
        value["opportunities"][0]["revenue"]={"status":"reported_claim","text":"An unverified claim from the source.","evidence":evidence}
        validate(value)
        value["opportunities"][0]["revenue"]["status"]="demonstrated"
        with self.assertRaises(ValueError):validate(value)
        value["sources"][0]["supports"].append("revenue_demonstrated");validate(value)
        value["sources"][0]["verification"]="secondary_evidence"
        with self.assertRaises(ValueError):validate(value)
    def test_missing_source_or_reference_does_not_invent_context_or_dispatch(self):
        self.create()
        with self.assertRaises(KeyError):self.service.prepare("activity-a",{"revision":1,"authorization_revision":1,"reference_ids":["absent-reference"]})
        with patch("src.contextual_learn.resolve",side_effect=KeyError("Source missing")):
            state=self.service.get("activity-a");self.assertEqual(state["source_state"],"missing_or_changed");self.assertEqual(state["source"]["turns"],[])
            with self.assertRaises(BlockingIOError):self.service.prepare("activity-a",{"revision":1,"authorization_revision":1,"reference_ids":[]})
        self.provider.assert_not_called()
    def test_changed_question_cannot_reuse_findings_or_handoff_and_no_auto_destination(self):
        result=self.result()
        state=self.service.record("activity-a",{"id":"amend","revision":1,"kind":"amend","payload":{"question":"A different question?","known":"","next_step":""}})
        with self.assertRaises(BlockingIOError):self.service.handoff("activity-a",{"id":"packet","revision":state["revision"],"run_id":result["id"],"kind":"opportunity","item_id":"opportunity-a","destination":"build","approve":True})
        self.assertEqual(self.db.list_build_projects(),[])
    def test_approved_packet_is_explicit_non_executing_and_withdrawal_disables_replay(self):
        result=self.result();data={"id":"packet","revision":1,"run_id":result["id"],"kind":"resource","item_id":"resource-a","destination":"posts","approve":True}
        packet=self.service.handoff("activity-a",data)
        self.assertEqual(packet["destination_status"],"not_connected");self.assertFalse(packet["external_transmission"])
        self.assertEqual(self.service.handoff("activity-a",data),packet)
        self.revoke()
        with self.assertRaises(BlockingIOError):self.service.handoff("activity-a",data)
        self.assertEqual(self.service.get("activity-a")["events"][-1]["payload"]["status"],"inactive_source_permission_changed")
        preview=self.service.preview({"source":self.selector})
        self.service.authorize("activity-a",{"revision":2,"allowed":True,"source":self.selector,"reviewed_source_hash":preview["source_hash"]})
        with self.assertRaises(BlockingIOError):self.service.handoff("activity-a",data)
    def test_permitted_local_build_context_contains_only_selected_user_discussion(self):
        exploration=self.db.get_or_create_build_exploration("2026-10-28")
        processing.submit_conversation_turn(self.db,exploration["id"],"I want to test whether a smaller editor solves the actual problem.","text")
        project=self.db.create_build_project_from_exploration(exploration["id"],"Synthetic project","Explicit project direction")
        words=self.service.source_messages("build",project["id"])
        selector={"type":"build","id":project["id"],"turn_ids":[t["id"] for t in words["turns"]]}
        state=self.create(selector)
        self.assertEqual(state["source"]["project_id"],project["id"])
        self.assertNotIn("connected_context",json.dumps(state["source"]))
    def test_concurrent_duplicate_research_dispatches_once(self):
        from concurrent.futures import ThreadPoolExecutor
        self.create();data=self.data();entered=threading.Event();release=threading.Event()
        def callback(request):
            entered.set();self.assertTrue(release.wait(5));return research(request)
        self.provider.side_effect=callback
        with ThreadPoolExecutor(2) as pool:
            first=pool.submit(self.service.run,"activity-a",data)
            self.assertTrue(entered.wait(5))
            second=self.service.run("activity-a",data)
            self.assertEqual(second["status"],"pending")
            release.set();self.assertEqual(first.result()["status"],"complete")
        self.assertEqual(self.provider.call_count,1)
    def test_invalid_result_never_becomes_offline_replacement_or_partial_findings(self):
        self.create();self.provider.return_value={"result":{"gaps":[],"resources":[{"id":"invented","url":"https://invented.invalid"}],"opportunities":[]},"evidence":[]}
        self.provider.side_effect=None
        result=self.service.run("activity-a",self.data())
        self.assertEqual(result["status"],"failed");self.assertIsNone(result["result"])

    def test_existing_http_reports_missing_storage_and_busy_sources_without_generic_errors(self):
        from test_reading import request
        other=Database(Path(self.tmp.name)/"unactivated.sqlite3")
        def serve(db):
            host=ThreadingHTTPServer(("127.0.0.1",0),make_handler(db))
            threading.Thread(target=host.serve_forever,daemon=True).start()
            self.addCleanup(host.server_close);self.addCleanup(host.shutdown);return host
        self.assertEqual(request(serve(other),"/api/learn/context")[0],503)
        host=serve(self.db)
        with self.db.connect() as con:con.execute("UPDATE conversation_sessions SET status='thinking' WHERE id='native-source'")
        self.assertEqual(request(host,"/api/learn/context/sources/brain_dump/native-source")[0],409)
        self.assertEqual(request(host,"/api/learn/context/preview","POST",{"source":{"type":"direct"},"unexpected":True})[0],400)

    def test_additive_migration_preserves_populated_v9_and_rollback(self):
        from src.posts import WritingStore
        old=Database(Path(self.tmp.name)/"populated.sqlite3")
        old.create_session({"id":"old-session","date":"2026-10-20","title":"Synthetic old writing","raw_brain_dump":"Original synthetic words.","networking_input":""})
        draft=WritingStore(old).create("old-session",{"format":"builder_journal","source_kind":"raw_session","source_quote":"Original synthetic words."})
        seed_recommendation(old)
        with old.connect() as con:
            install_native_schema(con)
            con.execute("INSERT INTO build_projects(id,name,created_at,updated_at,git_authorization_revision,codex_authorization_revision) VALUES('old-build','Synthetic project','then','then',7,11)")
            con.execute("INSERT INTO connected_sources(id,source_key,kind,label,permissions,registered_at,updated_at) VALUES('old-context','fixture','codex','Fixture','{}','then','then')")
            con.execute("INSERT INTO connected_source_projects VALUES('old-context','old-build','then')")
            con.execute("INSERT INTO connected_codex_checkpoints(source_id,thread_id,revision,version,byte_offset,line_number,file_identity,anchor_hash,header_hash,checked_at,isolation_version) VALUES('old-context','old-thread',11,1,321,7,'identity','anchor','header','then',2)")
        native=NativeBrainDumpStore(old,owner='synthetic')
        native.create_brain_dump_thread({'id':'retained-native','date':'2026-10-28','title':'Retained synthetic thinking'})
        processing.submit_conversation_turn(native,'retained-native','My original synthetic question and uncertainty.','text')
        with old.connect() as con:before=fingerprint(con)
        with patch.object(learn,"STATEMENTS",learn.STATEMENTS+["INVALID SCHEMA STATEMENT"]):
            with old.connect() as con:
                with self.assertRaises(sqlite3.DatabaseError):learn.migrate(con)
        with old.connect() as con:
            self.assertEqual(fingerprint(con),before)
            learn.migrate(con);after=fingerprint(con)
            self.assertEqual(set(after["tables"])-set(before["tables"]),learn.TABLES)
            self.assertEqual(after["user_version"],9);self.assertEqual(after["foreign_keys"],[])
            for name,value in before["tables"].items():self.assertEqual(after["tables"][name],value)
            for name,value in before["objects"].items():self.assertEqual(after["objects"][name],value)
        self.assertEqual(WritingStore(old).get(draft["id"]),draft)
        self.create()
        with self.db.connect() as con:
            with self.assertRaises(sqlite3.IntegrityError):con.execute("UPDATE learn_context_events SET payload_json='{}'")



class ContextualProcessTests(unittest.TestCase):
    def test_existing_app_process_restart_reopens_same_learning_activity_and_correction(self):
        import subprocess,sys
        from test_reading import request
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/"learning.sqlite3"
            db=Database(path)
            with db.connect() as con:learn.migrate(con)
            service=ContextualLearn(db);source={"type":"direct"};preview=service.preview({"source":source})
            state=service.create({"id":"persistent-question","question":"Which source would answer my question?","known":"Not enough evidence yet.","next_step":"Find a credible source.","source":source,"reviewed_source_hash":preview["source_hash"],"allow_local":True})
            code="""import sys
from http.server import ThreadingHTTPServer
from tools.rehearsal_runtime import offline_runtime
with offline_runtime():
 from src.db import Database
 from src.server import make_handler
 db=Database(sys.argv[1])
 host=ThreadingHTTPServer(('127.0.0.1',0),make_handler(db))
 print(host.server_address[1],flush=True)
 host.serve_forever()
"""
            def launch():
                child=subprocess.Popen([sys.executable,"-B","-u","-c",code,str(path)],cwd=Path(__file__).resolve().parent.parent,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
                def close():
                    if child.poll() is None:child.terminate()
                    child.wait(timeout=10);child.stdout.close()
                self.addCleanup(close)
                line=child.stdout.readline();self.assertTrue(line.strip().isdigit(),line)
                return child,int(line)
            child,port=launch();base="/api/learn/context/activities/persistent-question"
            status,state=request(port,base+"/events","POST",{"id":"correction","revision":1,"kind":"amend","payload":{"question":"My corrected smaller question?","known":"I have not verified it.","next_step":"Look for evidence."}})
            self.assertEqual(status,200)
            status,state=request(port,base+"/events","POST",{"id":"note","revision":2,"kind":"note","payload":{"text":"Unresolved question retained exactly."}})
            self.assertEqual(status,200)
            child.terminate();child.wait(timeout=10)
            second,new_port=launch()
            status,reopened=request(new_port,base)
            self.assertEqual(status,200);self.assertEqual(reopened,state)


class ContextualOwnerTests(unittest.TestCase):
    def setUp(self):
        self.f=owner_fixture.OwnerRoutingTests();self.f.setUp();self.addCleanup(self.f.doCleanups)
    def activate(self,grant=True):
        with self.f.databases["early"].connect() as con:learn.migrate(con)
        spec=next(s for s in self.f.manifest["owners"] if s["id"]=="early")
        path=Path(spec["receipt"]);receipt=json.loads(path.read_text())
        with self.f.databases["early"].connect() as con:receipt["schema_sha256"]=schema_digest(con)
        if grant:receipt["permissions"].append("learn_context_write")
        receipt["receipt_sha256"]=owner_digest({k:v for k,v in receipt.items() if k!="receipt_sha256"})
        path.write_text(json.dumps(receipt));spec["receipt_sha256"]=receipt["receipt_sha256"]
        registry=OwnerRegistry.open_approved(self.f.manifest);self.addCleanup(registry.owners["history"].db._readonly_pin.close)
        self.f.registry=registry;self.f.host.RequestHandlerClass=make_owner_handler(registry,learn_mock_provider=research)
    def test_no_activation_or_scope_does_not_install_on_requests(self):
        before=self.f.state()
        self.assertEqual(self.f.request("/api/learn/context","early")[0],503)
        self.assertEqual(self.f.request("/api/learn/context","early","POST",{})[0],403)
        self.assertEqual(self.f.state(),before)
        self.activate(grant=False)
        self.assertEqual(self.f.request("/api/learn/context","early","POST",{})[0],403)
    def test_actual_owner_routes_direct_activity_research_save_reopen_and_isolation(self):
        self.activate()
        def request(path,method="GET",data=None):
            code,body,_=self.f.request(path,"early",method,data);self.assertEqual(code,200,body);return body
        source={"type":"direct"};preview=request("/api/learn/context/preview","POST",{"source":source})
        state=request("/api/learn/context","POST",{"id":"owner-learn","question":"How do I test the problem?","known":"I can build.","next_step":"Speak with a user.","source":source,"reviewed_source_hash":preview["source_hash"],"allow_local":True})
        inputs={"revision":1,"authorization_revision":1,"reference_ids":[]}
        prepared=request("/api/learn/context/activities/owner-learn/prepare","POST",inputs)
        result=request("/api/learn/context/activities/owner-learn/research","POST",{**inputs,"id":"owner-research","request_sha256":prepared["request_sha256"],"allow_external":False})
        self.assertEqual(result["status"],"complete")
        state=request("/api/learn/context/activities/owner-learn/events","POST",{"id":"choose","revision":1,"kind":"decision","payload":{"run_id":"owner-research","kind":"opportunity","item_id":"opportunity-a","choice":"exploring","reason":"Investigate, not a promise."}})
        self.assertEqual(request("/api/learn/context/activities/owner-learn"),state)
        self.assertEqual(self.f.request("/api/learn/context/activities/owner-learn","later")[0],503)
        self.assertEqual(self.f.request("/api/learn/context/sources/build/"+self.f.project["id"],"early")[0],403)
        self.assertEqual(self.f.request("/api/learn/context/preview","early","POST",{"source":{"type":"build","id":self.f.project["id"],"turn_ids":["unrelated"]}})[0],403)
        self.assertEqual(self.f.request("/api/build/projects","history","POST",{})[0],403)
