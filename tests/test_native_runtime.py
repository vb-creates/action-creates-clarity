"""Native V2 integration: synthetic owners only, no genuine database access."""
import copy
import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from http.server import ThreadingHTTPServer

from src.db import Database
from src.native_brain_dump import NativeBrainDumpStore, install_native_schema
from src import processing, brain_dump_conversation, brain_dump_discoveries
from src.shared_writing import fingerprint, SharedWritingDatabase
from src.posts import WritingStore
from src.reading import ReadingStore
from src.writing_conversations import ConversationWritingSources
from src import writing_native, writing_generation
from tools.private_acc_host import make_handler
from tools.shared_writing_runtime import offline_runtime
from test_reading import request, source_request
from test_native_writing import output as mock_writing


class NativeRuntimeTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name) / "synthetic.sqlite3"
        self.db = Database(self.path)
        with self.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            install_native_schema(con)
        self.native = NativeBrainDumpStore(self.db, owner="synthetic-native-owner")
        self.thread = self.create("native-one")
        self.hosts = []

    def create(self, identity):
        return self.native.create_brain_dump_thread({"id":identity,"title":"Synthetic native conversation","date":"2026-10-27"})

    def state(self):
        with self.db.connect() as con:
            return fingerprint(con)

    def host(self, native=True):
        host = ThreadingHTTPServer(("127.0.0.1",0), make_handler(self.db,native_brain_dump=self.native if native else None))
        threading.Thread(target=host.serve_forever,daemon=True).start()
        self.addCleanup(host.server_close)
        self.addCleanup(host.shutdown)
        return host

    def send(self, text, identity="native-one"):
        return processing.submit_conversation_turn(self.native,identity,text,"text")

    def proposal(self, user):
        return {"statement":"I prefer a smaller first experiment.","status":"tentative",
                "sources":[{"conversation_id":user["conversation_id"],"turn_id":user["id"],"quote":user["text"],"text_start":0,"text_end":len(user["text"])}]}

    def test_adapter_has_no_initializer_and_requires_existing_native_storage_and_explicit_owner(self):
        before = self.state()
        with patch.object(Database,"__init__",side_effect=AssertionError("No initialization")):
            reopened = NativeBrainDumpStore(self.db,owner="same-owner")
            self.assertEqual(reopened.get_brain_dump_thread("native-one")["id"],"native-one")
        self.assertEqual(self.state(),before)
        with self.assertRaises(ValueError):
            NativeBrainDumpStore(self.db,owner="")
        other = Database(Path(self.tmp.name)/"no-native.sqlite3")
        with other.connect() as con:before=fingerprint(con)
        with self.assertRaisesRegex(RuntimeError,"missing"):
            NativeBrainDumpStore(other,owner="missing")
        with other.connect() as con:self.assertEqual(fingerprint(con),before)

    def test_native_creation_is_atomic_idempotent_and_never_adopts_legacy_or_build_ids(self):
        self.assertEqual(self.create("native-one")["id"],"native-one")
        self.db.create_conversation({"id":"legacy","date":"2026-10-27","title":"Legacy"})
        build=self.db.get_or_create_build_exploration("2026-10-27")
        for identity in ("legacy",build["id"]):
            before=self.state()
            with self.assertRaises(KeyError):self.create(identity)
            with self.assertRaises(KeyError):self.native.get_brain_dump_thread(identity)
            with self.assertRaises(KeyError):self.native.start_conversation_turn(identity,"Do not adopt","text")
            self.assertEqual(self.state(),before)

    def test_actual_guarded_routes_create_resume_and_keep_owner_ids_and_user_words(self):
        host=self.host()
        before=self.state()
        self.assertTrue(request(host,"/api/capabilities")[1]["native_brain_dump"])
        self.assertEqual(request(host,"/api/private-status")[1]["native_storage_owner"],self.native.owner)
        self.assertEqual(request(host,"/api/brain-dump/threads")[1]["total"],1)
        self.assertEqual(request(host,"/api/brain-dump/threads/native-one")[1]["storage_owner"],self.native.owner)
        self.assertEqual(self.state(),before)
        exact="  My synthetic thought.\nI have not decided yet."
        status,result=request(host,"/api/brain-dump/threads/native-one/turns","POST",{"text":exact,"input_method":"text"})
        self.assertEqual(status,200)
        self.assertEqual(result["conversation"]["turns"][0]["text"],exact)
        self.assertFalse(result["response"]["ready_to_finalize"])
        self.assertIn("unavailable offline",result["response"]["reply"])
        saved=request(host,"/api/brain-dump/threads/native-one")[1]
        self.assertEqual(saved["turns"],result["conversation"]["turns"])
        self.assertEqual(saved["discoveries"],[])

    def test_pause_reopen_restart_preserve_real_saved_turn_ids_order_and_timestamps(self):
        self.send("Earlier I chose the large experiment.")
        self.send("Correction: I have not committed; I prefer a smaller test.")
        saved=self.native.set_brain_dump_paused("native-one",True)
        with self.assertRaises(BlockingIOError):self.send("Not while paused")
        reopened=NativeBrainDumpStore(self.db,owner=self.native.owner)
        self.assertEqual(reopened.get_brain_dump_thread("native-one"),saved)
        resumed=reopened.set_brain_dump_paused("native-one",False)
        self.assertEqual(resumed["turns"],saved["turns"])
        self.assertEqual([x["sequence"] for x in resumed["turns"]],[1,2,3,4])

    def test_failure_saves_user_first_and_explicit_retry_does_not_duplicate_it(self):
        host=self.host()
        with patch.object(processing,"offline_conversation_response",side_effect=RuntimeError("synthetic failure")):
            status,_=request(host,"/api/brain-dump/threads/native-one/turns","POST",{"text":"Saved before failed reply.","input_method":"text"})
        self.assertEqual(status,503)
        saved=self.native.get_brain_dump_thread("native-one")
        self.assertEqual(saved["status"],"response_failed")
        self.assertEqual(len(saved["turns"]),1)
        status,retried=request(host,"/api/brain-dump/threads/native-one/retry","POST",{})
        self.assertEqual(status,200)
        self.assertEqual(len([x for x in retried["conversation"]["turns"] if x["speaker"]=="user"]),1)

    def test_response_attempt_fence_rejects_stale_success_and_failure(self):
        first=self.native.start_conversation_turn("native-one","Exact words","text")
        expected={"attempt_id":first["response_attempt_id"],"user_turn_id":first["turns"][-1]["id"]}
        self.native.mark_conversation_response_failed("native-one",expected_response=expected)
        newer=self.native.begin_conversation_retry("native-one")
        with self.assertRaises(BlockingIOError):
            self.native.save_conversation_assistant_turn("native-one","Old response",expected_response=expected)
        self.assertIsNone(self.native.mark_conversation_response_failed("native-one",expected_response=expected))
        self.assertEqual(self.native.get_brain_dump_thread("native-one")["response_attempt_id"],newer["response_attempt_id"])

    def test_native_context_uses_owner_snapshot_and_never_build_legacy_or_post_guidance(self):
        self.send("I am trying a small paper sketch for the editor.")
        self.db.create_conversation({"id":"legacy","date":"2026-10-27","title":"Legacy"})
        self.db.start_conversation_turn("legacy","LEGACY_PRIVATE_SENTINEL","text")
        build=self.db.get_or_create_build_exploration("2026-10-27")
        self.db.start_conversation_turn(build["id"],"BUILD_PRIVATE_SENTINEL","text")
        context=self.native.brain_dump_context("native-one")
        self.assertNotIn("LEGACY_PRIVATE_SENTINEL",json.dumps(context))
        self.assertNotIn("BUILD_PRIVATE_SENTINEL",json.dumps(context))
        self.assertEqual(context["recent_turns"][0]["conversation_id"],"native-one")

    def test_context_is_database_local_even_when_another_explicit_owner_has_related_words(self):
        other=Database(Path(self.tmp.name)/"other-owner.sqlite3")
        with other.connect() as con:install_native_schema(con)
        native=NativeBrainDumpStore(other,owner="other")
        native.create_brain_dump_thread({"id":"other-thread","date":"2026-10-27","title":"Other"})
        processing.submit_conversation_turn(native,"other-thread","OTHER_OWNER_SENTINEL editor sketch","text")
        self.send("Can we pick up the editor sketch?")
        self.assertNotIn("OTHER_OWNER_SENTINEL",json.dumps(self.native.brain_dump_context("native-one")))

    def test_real_native_request_assembly_uses_native_prompt_parser_and_bounded_saved_context(self):
        self.send("I am trying a paper sketch; I am not certain it will help.")
        response={"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":json.dumps({"reply":"We can continue with the paper sketch you mentioned.","follow_up_question":None})}]}]}
        handle=Mock()
        handle.__enter__=Mock(return_value=handle);handle.__exit__=Mock(return_value=False)
        handle.read.return_value=json.dumps(response).encode()
        with patch.dict("os.environ",{"OPENAI_API_KEY":"synthetic-not-a-credential"}),patch.object(processing.urllib.request,"urlopen",return_value=handle) as call:
            parsed,_=processing.call_conversation_response(self.native.get_brain_dump_thread("native-one"),{"untrusted":"DO_NOT_USE"},db=self.native)
        payload=json.loads(call.call_args.args[0].data)
        self.assertEqual(payload["input"][0]["content"],brain_dump_conversation.PROMPT)
        self.assertNotIn("DO_NOT_USE",json.dumps(payload))
        self.assertEqual(payload["text"]["format"]["name"],"brain_dump_turn")
        self.assertIn("paper sketch",json.dumps(payload))
        self.assertEqual(parsed["reply"],"We can continue with the paper sketch you mentioned.")

    def test_native_parser_rejects_duplicate_members_and_invented_source_quotes(self):
        with self.assertRaises(brain_dump_conversation.DuplicateObjectKeyError):
            brain_dump_conversation.parse_response('{"reply":"One","reply":"Two","follow_up_question":null}')
        self.send("I prefer a smaller test.")
        user=self.native.get_brain_dump_thread("native-one")["turns"][0]
        proposal=self.proposal(user);proposal["sources"][0]["quote"]="Invented source"
        with self.assertRaises(ValueError):
            with self.db.connect() as con:
                brain_dump_discoveries.validate_sources(con,proposal["sources"])

    def test_discovery_review_is_tentative_source_linked_and_does_not_grant_posts_permission(self):
        pending=self.native.start_conversation_turn("native-one","I prefer a smaller first experiment.","text")
        user=pending["turns"][0]
        expected={"attempt_id":pending["response_attempt_id"],"user_turn_id":user["id"]}
        saved=self.native.save_conversation_assistant_turn("native-one","A tentative observation.",expected_response=expected,insight_proposal=self.proposal(user),expected_discovery_epoch=0)
        item=saved["discoveries"][0]
        self.assertEqual(item["status"],"tentative")
        updated=self.native.review_brain_dump_discovery(item["id"],{"revision":item["revision"],"action":"confirm"})
        self.assertEqual(updated["status"],"confirmed")
        self.assertFalse(ConversationWritingSources(self.db).get("native-one")["permission"]["content_allowed"])

    def test_review_during_response_invalidates_stale_discovery_epoch(self):
        pending=self.native.start_conversation_turn("native-one","I prefer a smaller first experiment.","text")
        user=pending["turns"][0]
        saved=self.native.save_conversation_assistant_turn("native-one","Tentative.",insight_proposal=self.proposal(user),expected_discovery_epoch=0)
        next_turn=self.native.start_conversation_turn("native-one","Can we continue?","text")
        item=saved["discoveries"][0]
        self.native.review_brain_dump_discovery(item["id"],{"revision":item["revision"],"action":"reject"})
        with self.assertRaises(BlockingIOError):
            self.native.save_conversation_assistant_turn("native-one","Stale answer",expected_discovery_epoch=0)

    def test_source_updates_invalidate_writing_permission_without_altering_saved_drafts(self):
        for text in ("I sketched before coding.","One tester missed my button.","I have not chosen the next experiment."):
            self.send(text)
        source=ConversationWritingSources(self.db).authorize("native-one",{"revision":0,"allow_content":True})
        inputs={"source":{"type":writing_native.NATIVE_TYPE,"conversation_id":"native-one","authorization_revision":1,"preference_revision":None,
                "selections":[{"turn_id":t["id"],"start":0,"end":len(t["text"]),"expected_text_sha256":writing_native.text_hash(t["text"])} for t in source["turns"]]},"guidance":"Keep uncertainty."}
        gen=writing_generation.WritingGeneration(self.db,mock_provider=mock_writing)
        batch=gen.generate({**inputs,"request_id":"native-writing","allow_external":False,"context_sha256":gen.prepare_native(inputs)["context_sha256"]})
        draft=WritingStore(self.db).get(batch["items"][0]["draft_id"])
        self.send("A newly saved correction.")
        self.assertTrue(ConversationWritingSources(self.db).get("native-one")["needs_reauthorization"])
        self.assertEqual(WritingStore(self.db).get(draft["id"]),draft)

    def test_reading_and_native_records_coexist_without_implicit_source_transfer(self):
        self.send("My native words.")
        before=self.native.get_brain_dump_thread("native-one")
        activity=ReadingStore(self.db).create(source_request())["activity"]
        self.assertIsNone(activity["last_confirmed_position"])
        self.assertEqual(self.native.get_brain_dump_thread("native-one"),before)

    def test_guarded_native_routes_keep_build_legacy_ingestion_origin_and_daily_finalization_blocked(self):
        host=self.host()
        for path in ("/api/conversations","/api/conversations/native-one/turns","/api/conversations/native-one/finalize","/api/build/projects","/api/brain-dump/threads/native-one/handoffs"):
            self.assertEqual(request(host,path,"POST",{})[0],403)
        self.assertEqual(request(host,"/api/brain-dump/threads",origin="https://example.invalid")[0],403)
        self.assertEqual(request(host,"/api/brain-dump/threads/native-one/reopen","POST",{"unexpected":True})[0],400)
        self.assertEqual(request(host,"/api/brain-dump/threads?limit=1&limit=2")[0],400)

    def test_no_native_owner_is_enabled_implicitly_and_shared_writer_authorizer_is_not_elevated(self):
        host=self.host(native=False)
        self.assertFalse(request(host,"/api/private-status")[1]["native_brain_dump_continuation"])
        self.assertEqual(request(host,"/api/brain-dump/threads")[0],403)
        shared=SharedWritingDatabase(self.path)
        native=NativeBrainDumpStore(shared,owner="protected-read-only-native")
        before=self.state()
        with self.assertRaises(sqlite3.DatabaseError):native.start_conversation_turn("native-one","Not authorized","text")
        self.assertEqual(self.state(),before)

    def test_export_includes_native_owner_and_existing_discovery_history_without_claiming_full_build_export(self):
        self.send("Exact synthetic words.")
        host=self.host()
        data=request(host,"/api/export")[1]
        self.assertEqual(data["scope"],"posts-reading-and-native-v2")
        self.assertEqual(data["brain_dump_v2"]["owner"],self.native.owner)
        self.assertEqual(data["brain_dump_v2"]["conversations"][0]["id"],"native-one")

    def test_private_runtime_still_denies_credential_provider_and_ingestion_access(self):
        with offline_runtime(self.path):
            from src import server
            for action in (lambda:processing.call_conversation_response({},{}),
                           lambda:server.catch_up_codex(self.db),
                           lambda:Path.cwd().joinpath(".env").read_text()):
                with self.assertRaises(RuntimeError):action()

    def test_future_owner_schema_is_refused_without_any_initializer_or_recovery(self):
        with self.db.connect() as con:con.execute("PRAGMA user_version=10")
        before=self.state()
        with self.assertRaisesRegex(RuntimeError,"schema-9"):
            NativeBrainDumpStore(self.db,owner="future")
        self.assertEqual(self.state(),before)

    def test_actual_guarded_app_process_restart_resumes_same_saved_native_identity_without_migration(self):
        import socket,subprocess,sys,time
        self.send("Exact native words before the process restarts.")
        saved=self.native.set_brain_dump_paused("native-one",True)
        before=self.state()
        with socket.socket() as reserve:
            reserve.bind(("127.0.0.1",0));port=reserve.getsockname()[1]
        code = """
import sys
from pathlib import Path
sys.path.insert(0,str(Path.cwd()/'tests'))
from tools.shared_writing_runtime import offline_runtime
with offline_runtime(Path(sys.argv[1])):
    from test_native_runtime import ExistingSyntheticOwner
    from src.native_brain_dump import NativeBrainDumpStore
    from tools.private_acc_host import make_handler
    from tools.private_acc import PrivateServer
    owner=ExistingSyntheticOwner(sys.argv[1])
    native=NativeBrainDumpStore(owner,owner='synthetic-native-owner')
    host=PrivateServer(('127.0.0.1',int(sys.argv[2])),make_handler(owner,native_brain_dump=native))
    try:host.serve_forever()
    finally:host.server_close()
"""
        def start():
            child=subprocess.Popen([sys.executable,"-B","-c",code,str(self.path),str(port)],
                                   cwd=Path(__file__).resolve().parent.parent,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,text=True)
            for _ in range(100):
                if child.poll() is not None:self.fail(child.communicate()[1])
                try:
                    if request(port,"/api/config")[0]==200:return child
                except OSError:pass
                time.sleep(.05)
            child.terminate();child.communicate(timeout=10)
            self.fail("Native test process did not become ready.")
        def stop(child):
            if child.poll() is None:child.terminate()
            child.communicate(timeout=10)
        first=start()
        try:
            self.assertEqual(request(port,"/api/brain-dump/threads/native-one")[1],saved)
            self.assertEqual(self.state(),before)
            request(port,"/api/brain-dump/threads/native-one/reopen","POST",{})
            status,result=request(port,"/api/brain-dump/threads/native-one/turns","POST",{"text":"An actual synthetic continuation.","input_method":"text"})
            self.assertEqual(status,200)
            continued=result["conversation"]
        finally:stop(first)
        after=self.state()
        second=start()
        try:
            self.assertEqual(request(port,"/api/brain-dump/threads/native-one")[1],continued)
            self.assertEqual(self.state(),after)
            self.assertEqual(continued["turns"][:len(saved["turns"])],saved["turns"])
        finally:stop(second)


class ExistingSyntheticOwner(Database):
    """Test-only connector: an existing fixture, without the ordinary initializer."""
    def __init__(self,path):
        self.path=Path(path)
        if not self.path.is_file() or not self.path.resolve().is_relative_to((Path(__file__).resolve().parent.parent/".test-tmp").resolve()):
            raise RuntimeError("Only existing synthetic fixtures are permitted.")
        self.reading_storage_enabled=True

    def connect(self):
        from contextlib import contextmanager
        @contextmanager
        def connection():
            con=sqlite3.connect(self.path.as_uri()+"?mode=rw",uri=True)
            con.row_factory=sqlite3.Row
            con.execute("PRAGMA foreign_keys=ON")
            try:
                with con:yield con
            finally:con.close()
        return connection()
