"""Four-store private routing. All sources/backups are synthetic temporary fixtures."""
import copy
import hashlib
import http.client
import json
import socket
import sqlite3
import tempfile
import threading
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from http.server import ThreadingHTTPServer
from src.db import Database
from src import processing
from src.owner_config import digest,validate_manifest,manifest_summary
from src.owner_database import schema_digest,identity
from src.private_storage import code_hashes,READING_TABLES
from src.shared_writing import WRITING_TABLES,fingerprint
from src.storage_owners import OwnerRegistry
from src.owner_routes import make_owner_handler
from src.native_brain_dump import NativeBrainDumpStore,install_native_schema
from src.posts import WritingStore
from test_reading import seed_recommendation

def drop_features(path,removed):
    with closing(sqlite3.connect(path)) as con,con:
        con.execute("PRAGMA foreign_keys=OFF")
        for kind,name,parent,sql in con.execute("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE type IN ('trigger','index') AND sql IS NOT NULL").fetchall():
            if parent in removed or any(table in sql for table in removed):
                con.execute('DROP '+kind.upper()+' "'+name+'"')
        for name in removed:con.execute('DROP TABLE IF EXISTS "'+name+'"')

class OwnerRoutingTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup);self.folder=Path(self.tmp.name)
        self.databases={key:Database(self.folder/(key+".sqlite3")) for key in ("history","early","later","writing")}
        history=self.databases["history"]
        history.create_session({"id":"daily-history","date":"2026-10-27","title":"Synthetic history","raw_brain_dump":"HISTORY_ONLY_WORDS","networking_input":""})
        exploration=history.get_or_create_build_exploration("2026-10-27")
        processing.submit_conversation_turn(history,exploration["id"],"Synthetic project discussion.","text")
        self.project=history.create_build_project_from_exploration(exploration["id"],"Synthetic project","A fixture, not founder work")
        seed_recommendation(history)
        writing=self.databases["writing"]
        writing.create_session({"id":"writing-source","date":"2026-10-21","title":"Synthetic writing","raw_brain_dump":"WRITING_ONLY_WORDS","networking_input":""})
        self.draft=WritingStore(writing).create("writing-source",{"format":"builder_journal","source_kind":"raw_session","source_quote":"WRITING_ONLY_WORDS"})
        self.native={}
        for key in ("early","later"):
            db=self.databases[key]
            with db.connect() as con:install_native_schema(con)
            native=NativeBrainDumpStore(db,owner=key)
            native.create_brain_dump_thread({"id":"shared-native-id","date":"2026-10-27","title":"Synthetic native"})
            processing.submit_conversation_turn(native,"shared-native-id",key.upper()+"_ONLY_WORDS","text")
            self.native[key]=native
        drop_features(history.path,set(WRITING_TABLES)|set(READING_TABLES))
        drop_features(writing.path,(set(WRITING_TABLES)-{"writing_drafts"})|set(READING_TABLES))
        long_news={t for t in WRITING_TABLES if t.startswith(("long_post_","newsletter_"))}
        drop_features(self.databases["early"].path,long_news|set(READING_TABLES))
        with self.databases["early"].connect() as con:con.execute("DELETE FROM posts_storage_features WHERE name IN ('long_posts','newsletter')")
        drop_features(self.databases["later"].path,set(WRITING_TABLES)|set(READING_TABLES))
        self.manifest={"version":1,"primary_owner":"history","owners":[]}
        permissions={"history":[],"early":["native_write","writing_write"],"later":["native_write"],"writing":["writing_write"]}
        for key,db in self.databases.items():
            backup=self.folder/(key+"-backup.sqlite3")
            with closing(sqlite3.connect(db.path)) as src,closing(sqlite3.connect(backup)) as dest:
                src.backup(dest)
                self.assertEqual(fingerprint(src),fingerprint(dest))
            role="native" if key in ("early","later") else key
            with db.connect() as con:schema=schema_digest(con)
            receipt={"version":1,"state":"approved-owner-access","owner":key,"role":role,"source":str(db.path),
                     "source_identity":identity(db.path),"backup":str(backup),"backup_sha256":hashlib.sha256(backup.read_bytes()).hexdigest(),
                     "schema_sha256":schema,"code_hashes":code_hashes(),"permissions":permissions[key]}
            receipt["receipt_sha256"]=digest(receipt)
            receipt_path=self.folder/(key+"-access.json");receipt_path.write_text(json.dumps(receipt),encoding="utf8")
            self.manifest["owners"].append({"id":key,"label":key.title(),"role":role,"source":str(db.path),"receipt":str(receipt_path),"receipt_sha256":receipt["receipt_sha256"]})
        self.registry=OwnerRegistry.open_approved(self.manifest)
        self.addCleanup(self.registry.owners["history"].db._readonly_pin.close)
        self.host=ThreadingHTTPServer(("127.0.0.1",0),make_owner_handler(self.registry))
        threading.Thread(target=self.host.serve_forever,daemon=True).start()
        self.addCleanup(self.host.server_close);self.addCleanup(self.host.shutdown)

    def state(self):
        result={}
        for key,db in self.databases.items():
            target=self.registry.owners[key].db
            with target.connect(readonly=True) as con:result[key]=fingerprint(con)
        return result

    def request(self,path,owner=None,method="GET",data=None,stamp=None,origin=None):
        con=http.client.HTTPConnection("127.0.0.1",self.host.server_address[1],timeout=10)
        headers={"Content-Type":"application/json"}
        if owner is not None:
            headers["X-ACC-Storage-Owner"]=owner
            headers["X-ACC-Ownership-Manifest"]=stamp or digest(self.manifest)
        if origin:headers["Origin"]=origin
        con.request(method,path,body=json.dumps(data) if data is not None else None,headers=headers)
        response=con.getresponse();body=response.read();tag=response.getheader("X-ACC-Storage-Owner")
        result=json.loads(body) if "application/json" in response.getheader("Content-Type","") else body.decode()
        status=response.status;con.close();return status,result,tag

    def test_original_history_immutable_reads_create_no_sidecars_and_exclude_writers(self):
        path=self.databases["history"].path
        def files():
            return {s:(Path(str(path)+s).read_bytes(),Path(str(path)+s).stat().st_mtime_ns)
                    if Path(str(path)+s).exists() else None for s in ("","-wal","-shm","-journal")}
        before=files()
        self.assertEqual(before[""][0][18:20],bytes([2,2]))
        self.assertEqual(self.request("/api/sessions","history")[0],200)
        self.assertEqual(self.request("/api/build/projects/"+self.project["id"],"history")[0],200)
        self.assertEqual(self.request("/api/learn","history")[0],200)
        self.assertEqual(files(),before)
        # SQLite may silently fall back to a read-only handle; test the OS write
        # exclusion directly instead of assuming sqlite3.connect must fail.
        import ctypes
        from ctypes import wintypes
        kernel=ctypes.WinDLL("kernel32",use_last_error=True)
        create=kernel.CreateFileW
        create.argtypes=[wintypes.LPCWSTR,wintypes.DWORD,wintypes.DWORD,wintypes.LPVOID,wintypes.DWORD,wintypes.DWORD,wintypes.HANDLE]
        create.restype=wintypes.HANDLE
        handle=create(str(path),0x40000000,3,None,3,0x80,None)
        if handle!=ctypes.c_void_p(-1).value:
            kernel.CloseHandle.argtypes=[wintypes.HANDLE]
            kernel.CloseHandle(handle)
            self.fail("Pinned original source allowed an OS write handle")
        self.assertEqual(ctypes.get_last_error(),32)
        self.assertEqual(files(),before)

    def test_pending_wal_original_is_refused_without_changing_any_file(self):
        from src.owner_database import _ReadOnlyOwnerPin
        path=self.folder/"pending-original.sqlite3"
        with closing(sqlite3.connect(path)) as con:
            con.executescript("PRAGMA journal_mode=WAL; CREATE TABLE synthetic(id INTEGER);")
        wal=Path(str(path)+"-wal");wal.write_bytes(b"synthetic pending WAL")
        before=(path.read_bytes(),wal.read_bytes())
        with self.assertRaisesRegex(RuntimeError,"pending WAL"):
            _ReadOnlyOwnerPin(path)
        self.assertEqual((path.read_bytes(),wal.read_bytes()),before)
        self.assertFalse(Path(str(path)+"-shm").exists())

    def test_explicit_catalog_and_header_selection_never_fall_back_to_primary_or_evaluation(self):
        before=self.state()
        status,catalog,_=self.request("/api/storage-owners")
        self.assertEqual(status,200);self.assertIsNone(catalog["default_selection"]);self.assertEqual(catalog["primary_owner"],"history")
        for owner in (None,"missing"):
            self.assertEqual(self.request("/api/sessions",owner)[0],403)
        self.assertEqual(self.request("/api/sessions","history",stamp="0"*64)[0],403)
        self.assertEqual(self.request("/api/sessions","history",origin="https://example.invalid")[0],403)
        self.assertEqual(self.state(),before)

    def test_manifest_validation_is_non_opening_and_rejects_evaluation_primary_role(self):
        with patch("sqlite3.connect",side_effect=AssertionError("No database access")):
            self.assertFalse(manifest_summary(self.manifest)["database_files_opened"])
            bad=copy.deepcopy(self.manifest);bad["primary_owner"]="early"
            with self.assertRaises(ValueError):validate_manifest(bad)
            bad=copy.deepcopy(self.manifest)
            bad["owners"][0]["source"]=str(self.folder/"brain-dump-ai-evaluation"/"example"/"evaluation.sqlite3")
            with self.assertRaises(ValueError):validate_manifest(bad)

    def test_each_owner_returns_only_its_records_even_when_native_ids_collide(self):
        early=self.request("/api/brain-dump/threads/shared-native-id","early")
        later=self.request("/api/brain-dump/threads/shared-native-id","later")
        self.assertEqual((early[0],later[0]),(200,200))
        self.assertEqual(early[1]["turns"][0]["text"],"EARLY_ONLY_WORDS")
        self.assertEqual(later[1]["turns"][0]["text"],"LATER_ONLY_WORDS")
        self.assertEqual(early[2],"early");self.assertEqual(later[2],"later")
        self.assertEqual(self.request("/api/sessions","history")[1][0]["id"],"daily-history")
        self.assertEqual(self.request("/api/sessions","early")[1],[])
        self.assertEqual(self.request("/api/writing/"+self.draft["id"],"early")[0],404)

    def test_parallel_request_context_does_not_leak_between_owners(self):
        from concurrent.futures import ThreadPoolExecutor
        def read(key):
            for _ in range(4):
                status,view,tag=self.request("/api/brain-dump/threads/shared-native-id",key)
                self.assertEqual(status,200);self.assertEqual(tag,key)
                self.assertEqual(view["storage_owner"],key)
                self.assertEqual(view["turns"][0]["text"],key.upper()+"_ONLY_WORDS")
        with ThreadPoolExecutor(max_workers=2) as pool:list(pool.map(read,["early","later"]))
        with self.assertRaises(PermissionError):self.registry.require()

    def test_original_build_and_legacy_reads_perform_no_refresh_discovery_or_write(self):
        before=self.state()
        with patch("src.server.refresh_codex_activity",side_effect=AssertionError("No ingestion")),patch("src.server.open_build_project",side_effect=AssertionError("No connected refresh")):
            status,projects,_=self.request("/api/build/projects","history")
            self.assertEqual(status,200);self.assertEqual(projects[0]["id"],self.project["id"])
            status,project,_=self.request("/api/build/projects/"+self.project["id"],"history")
            self.assertEqual(status,200);self.assertTrue(project["private_read_only"])
            status,conversation,_=self.request("/api/conversations/"+self.project["conversation"]["id"],"history")
            self.assertEqual(status,200);self.assertTrue(conversation["private_read_only"])
        self.assertEqual(self.request("/api/build/projects","early")[0],403)
        self.assertEqual(self.state(),before)

    def test_all_build_and_legacy_mutations_remain_denied_under_every_owner(self):
        before=self.state()
        for key in self.databases:
            for path in ("/api/build/projects","/api/build/explorations","/api/conversations",
                         "/api/conversations/shared-native-id/turns","/api/build/projects/"+self.project["id"]+"/codex/ingest"):
                self.assertEqual(self.request(path,key,"POST",{})[0],403)
            self.assertEqual(self.request("/api/build/projects/"+self.project["id"],key,"PATCH",{"name":"No change"})[0],403)
        self.assertEqual(self.state(),before)

    def test_legacy_founder_draft_edit_duplicate_and_reopen_need_no_new_format_tables(self):
        before=self.state()
        self.assertEqual(len(self.request("/api/writing","writing")[1]),1)
        path="/api/writing/"+self.draft["id"]
        status,saved,_=self.request(path,"writing","PATCH",{"revision":1,"text":"Exact revised synthetic writing."})
        self.assertEqual(status,200);self.assertEqual(saved["revision"],2)
        self.assertEqual(self.request(path,"writing","PATCH",{"revision":1,"text":"Stale"})[0],409)
        status,duplicate,_=self.request(path+"/duplicate","writing","POST",{"revision":2})
        self.assertEqual(status,201);self.assertEqual(duplicate["duplicated_from"],self.draft["id"])
        self.assertEqual(self.request("/api/writing/"+duplicate["id"],"writing")[1]["text"],saved["text"])
        after=self.state()
        for key in ("history","early","later"):self.assertEqual(after[key],before[key])
        self.assertEqual(set(after["writing"]["tables"]),set(before["writing"]["tables"]))

    def test_native_writes_and_recovery_are_scoped_to_selected_owner_and_never_call_provider(self):
        before_later=self.native["later"].get_brain_dump_thread("shared-native-id")
        pending=self.native["early"].start_conversation_turn("shared-native-id","Interrupted synthetic words.","text")
        payload={"attempt_id":pending["response_attempt_id"],"user_turn_id":pending["turns"][-1]["id"]}
        status,recovered,_=self.request("/api/brain-dump/threads/shared-native-id/recover","early","POST",payload)
        self.assertEqual(status,200);self.assertEqual(recovered["status"],"response_failed")
        self.assertEqual(recovered["turns"],pending["turns"])
        self.assertEqual(self.request("/api/brain-dump/threads/shared-native-id/recover","early","POST",payload)[0],200)
        self.assertEqual(self.native["later"].get_brain_dump_thread("shared-native-id"),before_later)
        self.assertEqual(self.request("/api/brain-dump/threads/shared-native-id/recover","later","POST",payload)[0],409)
        self.assertEqual(self.request("/api/brain-dump/threads/shared-native-id/recover","writing","POST",payload)[0],403)

    def test_source_permissions_and_installed_learn_states_remain_distinct(self):
        self.assertEqual(self.request("/api/learn","history")[1][0]["id"],"learn-run")
        self.assertEqual(self.request("/api/learn/reading","history")[0],503)
        before=self.state()
        self.assertEqual(self.request("/api/posts/brain-dumps/shared-native-id","early")[1]["permission"]["revision"],0)
        reviewed=self.request("/api/brain-dump/threads/shared-native-id","early")[1]["posts_source_review"]["source_hash"]
        status,source,_=self.request("/api/posts/brain-dumps/shared-native-id/permission","early","POST",{"revision":0,"allow_content":True,"reviewed_source_hash":reviewed})
        self.assertEqual(status,200);self.assertTrue(source["permission"]["content_allowed"])
        self.assertEqual(self.request("/api/writing-generation","early","POST",{})[0],403)
        after=self.state()
        self.assertEqual(after["history"],before["history"]);self.assertEqual(after["later"],before["later"])
        self.assertEqual(after["writing"],before["writing"])

    def test_source_authorizers_block_ddl_build_and_cross_domain_writes(self):
        history=self.registry.owners["history"].db
        early=self.registry.owners["early"].db
        writing=self.registry.owners["writing"].db
        for db,sql in ((history,"UPDATE build_projects SET name='No'"),(early,"UPDATE build_projects SET name='No'"),
                       (early,"UPDATE conversation_turns SET text='No'"),(writing,"UPDATE daily_sessions SET status='complete'"),
                       (writing,"DELETE FROM writing_drafts"),(early,"CREATE TABLE unauthorized(id)"),(early,"PRAGMA foreign_keys=OFF"),
                       (early,"ATTACH DATABASE ':memory:' AS other")):
            with self.subTest(sql=sql),self.assertRaises(sqlite3.DatabaseError):
                with db.connect() as con:con.execute(sql)

    def test_receipt_tampering_and_schema_drift_refuse_without_repair(self):
        spec=copy.deepcopy(self.manifest["owners"][0]);receipt=json.loads(Path(spec["receipt"]).read_text())
        receipt["permissions"]=["reading_write"];Path(spec["receipt"]).write_text(json.dumps(receipt))
        with self.assertRaises(RuntimeError):OwnerRegistry.open_approved(self.manifest)
        self.assertEqual(self.request("/api/build/projects","history")[0],200)

    def test_scoped_export_keeps_owner_identity_and_does_not_combine_stores(self):
        data=self.request("/api/export","writing")[1]
        self.assertEqual(data["storage_owner"],"writing");self.assertEqual(data["scope"],"selected-storage-owner")
        self.assertEqual(len(data["writing_drafts"]),1);self.assertNotIn("brain_dump_v2",data)
        native=self.request("/api/export","early")[1]
        self.assertEqual(native["brain_dump_v2"]["conversations"][0]["id"],"shared-native-id")
        self.assertNotIn("LATER_ONLY_WORDS",json.dumps(native))

    def test_four_store_runtime_denies_unlisted_databases_credentials_and_providers(self):
        from tools.private_owners_runtime import offline_runtime
        backups=[json.loads(Path(s["receipt"]).read_text())["backup"] for s in self.manifest["owners"]]
        with offline_runtime([db.path for db in self.databases.values()],backups=backups):
            for action in (lambda:sqlite3.connect(str(self.folder/"unlisted.sqlite3")),
                           lambda:processing.call_conversation_response({},{}),
                           lambda:Path.cwd().joinpath(".env").read_text(),
                           lambda:socket.getaddrinfo("example.com",443)):
                with self.assertRaises(RuntimeError):action()
        self.assertFalse((self.folder/"unlisted.sqlite3").exists())

    def test_cancelled_attempt_cannot_save_or_fail_after_an_explicit_retry(self):
        native=self.native["early"]
        pending=native.start_conversation_turn("shared-native-id","Keep this saved user message.","text")
        user=pending["turns"][-1];expected={"attempt_id":pending["response_attempt_id"],"user_turn_id":user["id"]}
        self.request("/api/brain-dump/threads/shared-native-id/recover","early","POST",expected)
        status,result,_=self.request("/api/brain-dump/threads/shared-native-id/retry","early","POST",{})
        self.assertEqual(status,200);before=self.state()
        with self.assertRaises((ValueError,BlockingIOError)):
            native.save_conversation_assistant_turn("shared-native-id","Late obsolete response",expected_response=expected)
        self.assertIsNone(native.mark_conversation_response_failed("shared-native-id",expected_response=expected))
        self.assertEqual(self.state(),before)
        users=[t for t in result["conversation"]["turns"] if t["speaker"]=="user"]
        self.assertEqual([t["id"] for t in users].count(user["id"]),1)

    def test_recovery_refuses_completed_or_changed_attempts_without_altering_any_messages(self):
        before=self.state()
        self.assertEqual(self.request("/api/brain-dump/threads/shared-native-id/recover","early","POST",{"attempt_id":"old","user_turn_id":"old-user"})[0],409)
        self.assertEqual(self.state(),before)
        pending=self.native["early"].start_conversation_turn("shared-native-id","Still waiting.","text")
        before=self.state()
        self.assertEqual(self.request("/api/brain-dump/threads/shared-native-id/recover","early","POST",{"attempt_id":pending["response_attempt_id"],"user_turn_id":"wrong-user"})[0],409)
        self.assertEqual(self.state(),before)

    def test_reopening_owner_bundle_never_recovers_thinking_implicitly(self):
        pending=self.native["early"].start_conversation_turn("shared-native-id","Interrupted but not cancelled.","text")
        before=self.state();reopened=OwnerRegistry.open_approved(self.manifest)
        self.assertEqual(reopened.owners["early"].native.get_brain_dump_thread("shared-native-id"),pending)
        self.assertEqual(self.state(),before)

    def test_owners_check_is_non_opening_and_old_stage1_receipts_cannot_activate(self):
        from tools.private_acc import main
        path=self.folder/"ownership.json";path.write_text(json.dumps(self.manifest),encoding="utf8")
        with patch("sqlite3.connect",side_effect=AssertionError("No SQLite during config validation")):
            main(["owners-check","--manifest",str(path)])
        spec=self.manifest["owners"][0]
        Path(spec["receipt"]).write_text(json.dumps({"source":spec["source"],"plan_sha256":"old-stage-one"}))
        with patch("sqlite3.connect",side_effect=AssertionError("No SQLite for unapproved receipts")):
            with self.assertRaises(RuntimeError):OwnerRegistry.open_approved(self.manifest)

    def test_actual_four_owner_startup_is_migration_free_and_requires_explicit_selection(self):
        import subprocess,sys,time
        path=self.folder/"ownership.json";path.write_text(json.dumps(self.manifest),encoding="utf8")
        before=self.state()
        with socket.socket() as reserve:
            reserve.bind(("127.0.0.1",0));port=reserve.getsockname()[1]
        command=[sys.executable,"-B","tools/private_acc.py","serve-owners","--manifest",str(path),
                 "--approve-manifest",digest(self.manifest),"--approve-private-use","--port",str(port)]
        child=subprocess.Popen(command,cwd=Path(__file__).resolve().parent.parent,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,text=True)
        previous=self.host
        from types import SimpleNamespace
        self.host=SimpleNamespace(server_address=("127.0.0.1",port))
        try:
            for _ in range(100):
                if child.poll() is not None:self.fail(child.communicate()[1])
                try:
                    if self.request("/api/storage-owners")[0]==200:break
                except OSError:pass
                time.sleep(.05)
            else:self.fail("Four-owner startup did not become ready")
            self.assertEqual(self.request("/api/sessions")[0],403)
            self.assertEqual(self.request("/api/sessions","history")[0],200)
            self.assertEqual(self.request("/api/brain-dump/threads/shared-native-id","early")[0],200)
            self.assertEqual(self.request("/api/writing/"+self.draft["id"],"writing")[0],200)
            self.assertEqual(self.state(),before)
        finally:
            if child.poll() is None:child.terminate()
            child.communicate(timeout=10);self.host=previous
