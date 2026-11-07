"""Local reading acceptance. Synthetic authorized sources; no providers or real databases."""
import copy
import http.client
import json
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import Mock, patch
from http.server import ThreadingHTTPServer

from src.db import Database
from src.posts import WritingStore
from src.reading import ReadingStore
from src import reading
from src.shared_writing import SharedWritingDatabase, fingerprint
import test_writing_conversations as conversations


def source_request(identifier="start", complete=True):
    return {"request_id": identifier, "source": {"type":"manual","title":"Synthetic reading source, NOT a real book",
        "reference":"fixture:reading-edition-one","edition":"Fictional edition 1"},
        "catalog":[{"label":"Chapter 1 · verse 1","excerpt":"Synthetic passage A."},
                   {"label":"Chapter 1 · verse 2","excerpt":"Synthetic passage B."},
                   {"label":"Chapter 2 · section 1","excerpt":"Synthetic passage C."}],
        "catalog_complete":complete,"allow_local":True,"activity_title":"My synthetic reading"}


def seed_recommendation(db):
    with db.connect() as con:
        con.execute("INSERT INTO learn_runs(id,status,context_snapshot,created_at) VALUES('learn-run','complete','{}','2026-10-20T00:00:00+00:00')")
        con.execute("INSERT INTO learn_recommendations(id,run_id,rank,title,source_title,source_url,publisher,item_type,why_this_matters_now,takeaway,connection_to_user,question_to_consider,source_metadata,created_at) VALUES('recommendation','learn-run',1,'Synthetic recommendation','Exact source edition title','https://example.invalid/reading','Fictional publisher','article','Synthetic relevance','Not user belief','Synthetic context','A source question','{}','2026-10-20T00:00:00+00:00')")


def request(host, path, method="GET", data=None, raw=None, origin=None):
    port = host.server_address[1] if hasattr(host,"server_address") else host
    connection=http.client.HTTPConnection("127.0.0.1",port,timeout=10)
    headers={"Content-Type":"application/json"}
    if origin:headers["Origin"]=origin
    connection.request(method,path,body=raw if raw is not None else json.dumps(data) if data is not None else None,headers=headers)
    response=connection.getresponse();body=response.read()
    result=json.loads(body) if "application/json" in response.getheader("Content-Type","") else body.decode()
    status=response.status;connection.close()
    return status,result


class ReadingTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.path=Path(self.tmp.name)/"synthetic.sqlite3";self.db=Database(self.path);self.store=ReadingStore(self.db)
        self.created=self.store.create(source_request());self.activity=self.created["activity"]
        self.id=self.activity["id"];self.positions=self.activity["positions"];self.serial=0

    def event(self, kind="progress", *, position=0, **values):
        self.serial+=1
        view=self.store.get(self.id)
        data={"request_id":"event-"+str(self.serial),"revision":view["revision"],
              "authorization_revision":view["source"]["authorization"]["revision"],"kind":kind}
        if kind in ("progress","correction"):
            data.update(position=position if isinstance(position,dict) else {"id":self.positions[position]["id"],"label":None},read=True,discussed=False)
        elif kind=="note":
            data.update(position={"id":self.positions[position]["id"],"label":None} if position is not None else None,note_kind="note",text="My own source-linked words.")
        data.update(values)
        return data

    def save(self,kind="progress",**values):
        return self.store.record(self.id,self.event(kind,**values))

    def test_open_list_passage_and_export_are_read_only_and_never_complete_anything(self):
        with self.db.connect() as con:before=fingerprint(con)
        for _ in range(2):
            view=self.store.get(self.id);self.store.list();self.store.export()
        self.assertIsNone(view["last_confirmed_position"])
        self.assertEqual(view["next_unread"]["label"],self.positions[0]["label"])
        self.assertFalse(any(p["read"] or p["discussed"] for p in view["positions"]))
        with self.db.connect() as con:self.assertEqual(fingerprint(con),before)

    def test_read_and_discussed_are_separate_explicit_claims_and_notes_do_not_imply_completion(self):
        self.save("note",note_kind="reflection",text="Maybe this changes how I think.")
        self.save("note",note_kind="question",text="What does this actually mean?")
        view=self.store.get(self.id)
        self.assertIsNone(view["last_confirmed_position"]);self.assertEqual(len(view["unresolved_questions"]),1)
        self.save(read=False,discussed=True)
        view=self.store.get(self.id)
        self.assertTrue(view["positions"][0]["discussed"]);self.assertFalse(view["positions"][0]["read"])
        with self.assertRaises(ValueError):self.store.record(self.id,self.event(read=False,discussed=False))

    def test_next_unread_uses_catalog_gaps_not_arithmetic_or_highest_confirmed_position(self):
        self.save(position=2)
        view=self.store.get(self.id)
        self.assertEqual(view["last_confirmed_position"]["id"],self.positions[2]["id"])
        self.assertEqual(view["next_unread"]["id"],self.positions[0]["id"])
        self.save(position=0);self.save(position=1)
        view=self.store.get(self.id)
        self.assertIsNone(view["next_unread"])
        self.assertEqual(view["last_confirmed_position"]["id"],self.positions[1]["id"])
        self.assertIn("explicitly confirmed",view["next_notice"])

    def test_newer_correction_overrules_older_higher_position_without_deleting_its_history(self):
        old=self.save(position=2,discussed=True)
        corrected=self.save("correction",position=0,target_event_id=old["event_id"],reason="I confused a displayed passage with what I actually read.",read=True,discussed=False)
        view=corrected["activity"]
        self.assertEqual(view["last_confirmed_position"]["id"],self.positions[0]["id"])
        self.assertEqual(view["next_unread"]["id"],self.positions[1]["id"])
        self.assertFalse(view["positions"][2]["read"]);self.assertFalse(view["positions"][2]["discussed"])
        self.assertEqual(len(view["history"]),2)
        self.assertEqual(view["history"][1]["target_event_id"],old["event_id"])
        self.assertEqual(view["history"][0]["position_id"],self.positions[2]["id"])
        self.assertEqual(view["source"]["id"],self.activity["source"]["id"])

    def test_correction_replaces_flags_and_cannot_correct_an_already_superseded_event(self):
        first=self.save(position=0,discussed=True)
        self.save("correction",position=0,target_event_id=first["event_id"],reason="I have not read this yet.",read=False,discussed=False)
        view=self.store.get(self.id)
        self.assertIsNone(view["last_confirmed_position"]);self.assertFalse(view["positions"][0]["discussed"])
        with self.assertRaises(BlockingIOError):
            self.store.record(self.id,self.event("correction",target_event_id=first["event_id"],reason="An old stale change."))
        self.save(position=2)
        second=self.save(position=1)
        self.save("correction",position=2,target_event_id=second["event_id"],reason="Neither passage was actually read.",read=False,discussed=False)
        self.assertIsNone(self.store.get(self.id)["last_confirmed_position"])

    def test_partial_catalog_abstains_from_exact_next_unread_and_retains_known_labels(self):
        data=source_request("partial",complete=False);data["source"]["edition"]="Fictional partial edition"
        partial=self.store.create(data)["activity"]
        self.assertIsNone(partial["next_unread"])
        self.assertEqual(partial["next_known_listed"]["label"],"Chapter 1 · verse 1")
        self.assertIn("unknown",partial["next_notice"])
        self.assertFalse(partial["source"]["catalog_complete"])

    def test_unknown_source_can_retain_user_reported_exact_locator_without_inventing_a_successor(self):
        data=source_request("unstructured");data.update(catalog=[],catalog_complete=False)
        data["source"]["edition"]="Unstructured edition"
        view=self.store.create(data)["activity"]
        saved=self.store.record(view["id"],{"request_id":"page17","revision":1,"authorization_revision":1,"kind":"progress",
            "position":{"id":None,"label":"Page 17, paragraph 3"},"read":True,"discussed":False})["activity"]
        self.assertEqual(saved["last_confirmed_position"]["label"],"Page 17, paragraph 3")
        self.assertIsNone(saved["next_unread"]);self.assertIsNone(saved["next_known_listed"])
        with self.assertRaises(ValueError):
            self.store.record(self.id,self.event(position={"id":None,"label":"Imagined chapter 99"}))

    def test_questions_resolve_and_reopen_explicitly_preserving_user_words_and_history(self):
        question=self.save("note",note_kind="question",text="  My actual question?\r\nStill uncertain. 😀")
        self.save("question_status",question_id=question["event_id"],resolved=True,reason="I recorded an answer elsewhere; no answer is invented here.")
        self.assertEqual(self.store.get(self.id)["unresolved_questions"],[])
        self.save("question_status",question_id=question["event_id"],resolved=False,reason="I am uncertain again.")
        view=self.store.get(self.id)
        self.assertEqual(view["unresolved_questions"][0]["text"],"  My actual question?\r\nStill uncertain. 😀")
        self.assertEqual(len(view["history"]),3)
        self.assertIsNone(view["last_confirmed_position"])

    def test_source_permission_is_local_separate_revocable_and_revision_fenced(self):
        data=self.event("note")
        source=self.activity["source"]
        revoked=self.store.authorize(source["id"],{"request_id":"revoke","revision":1,"allowed":False})
        self.assertFalse(revoked["allowed"])
        with self.assertRaises(BlockingIOError):self.store.record(self.id,data)
        retained=self.store.get(self.id)
        self.assertFalse(retained["source"]["authorization"]["allowed"])
        self.store.authorize(source["id"],{"request_id":"renew","revision":2,"allowed":True})
        with self.assertRaises(BlockingIOError):self.store.record(self.id,data)
        self.save("note",text="Saved only after explicit renewed authorization.")
        self.assertEqual(len(self.store.get(self.id)["authorization_history"]),3)

    def test_stale_tab_revision_and_wrong_activity_source_or_question_are_rejected(self):
        old=self.event("note")
        self.save("note",text="A newer note.")
        with self.assertRaises(BlockingIOError):self.store.record(self.id,old)
        other_data=source_request("other");other_data["source"]["edition"]="Other edition"
        other=self.store.create(other_data)["activity"]
        with self.assertRaises(ValueError):self.store.record(self.id,self.event(position={"id":other["positions"][0]["id"],"label":None}))
        with self.assertRaises(ValueError):self.store.record(self.id,self.event("question_status",question_id="missing",resolved=True,reason=""))

    def test_idempotent_create_and_event_retry_cannot_duplicate_activity_or_progress(self):
        self.assertTrue(self.store.create(source_request())["replayed"])
        self.assertEqual(len(self.store.list()),1)
        data=self.event();first=self.store.record(self.id,data)
        repeat=self.store.record(self.id,data)
        self.assertTrue(repeat["replayed"]);self.assertEqual(repeat["event_id"],first["event_id"])
        self.assertEqual(len(repeat["activity"]["history"]),1)
        with self.assertRaises(BlockingIOError):self.store.record(self.id,{**data,"read":False,"discussed":True})

    def test_exact_source_identity_and_catalog_cannot_be_silently_overwritten(self):
        invalid=source_request("changed");invalid["catalog"][1]["label"]="Replacement invented position"
        with self.assertRaises(BlockingIOError):self.store.create(invalid)
        self.assertEqual(self.store.get(self.id)["source"],self.activity["source"])
        with self.assertRaises(ValueError):self.store.create({**source_request("no-permission"),"allow_local":False})

    def test_recommendation_source_uses_saved_citation_and_does_not_open_discussion_or_mark_read(self):
        seed_recommendation(self.db)
        source=self.store.recommendation("recommendation")
        self.assertEqual(source["source_title"],"Exact source edition title")
        data=source_request("from-citation")
        data.update(source={"type":"recommendation","recommendation_id":"recommendation"},catalog=[],catalog_complete=False)
        view=self.store.create(data)["activity"]
        self.assertEqual(view["source"]["title"],source["source_title"])
        self.assertEqual(view["source"]["reference"],source["source_url"])
        self.assertEqual(view["source"]["citation"]["run_id"],"learn-run")
        self.assertIsNone(view["last_confirmed_position"])
        with self.db.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM conversation_learn_items").fetchone()[0],0)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM conversation_sessions").fetchone()[0],0)

    def test_new_notes_are_not_automatically_added_to_ai_memory_build_or_learn_prompts(self):
        marker="PRIVATE-READING-NOTE-NOT-FOR-AI"
        self.save("note",text=marker)
        self.assertNotIn(marker,json.dumps(self.db.learn_context()))
        with self.db.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM memories").fetchone()[0],0)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM connected_context_items").fetchone()[0],0)

    def test_restart_and_export_keep_exact_notes_questions_correction_and_source_excerpts(self):
        old=self.save(position=2)
        self.save("correction",position=0,target_event_id=old["event_id"],reason="Newer correction is authoritative.")
        exact="  My reflection.\r\nNo invented conclusions. 😀\n"
        self.save("note",note_kind="reflection",text=exact)
        self.save("note",note_kind="question",text="Still unresolved?")
        expected=self.store.get(self.id)
        reopened=Database(self.path);store=ReadingStore(reopened)
        self.assertEqual(store.get(self.id),expected)
        self.assertEqual(reopened.export()["reading_activities"][0],expected)
        self.assertEqual(expected["positions"][0]["excerpt"],"Synthetic passage A.")

    def test_failed_request_transaction_rolls_back_event_position_and_revision(self):
        before=self.store.get(self.id)
        with patch.object(self.store,"_remember",side_effect=RuntimeError("Synthetic write failure")):
            with self.assertRaises(RuntimeError):self.save("note",text="Not committed.")
        self.assertEqual(self.store.get(self.id),before)

    def test_strict_fields_limits_bool_revisions_and_missing_positions(self):
        for change in ({"extra":True},{"revision":True},{"read":1},{"authorization_revision":0}):
            with self.assertRaises(ValueError):self.store.record(self.id,{**self.event(),**change})
        with self.assertRaises(ValueError):self.store.record(self.id,self.event("note",text="a"*10001))
        with self.assertRaises(ValueError):self.store.record(self.id,self.event(position={"id":"missing","label":None}))
        duplicate=source_request("duplicate")
        duplicate["catalog"][1]["label"]=duplicate["catalog"][0]["label"]
        with self.assertRaises(ValueError):self.store.create(duplicate)

    def test_immutable_history_fk_integrity_and_schema_v9(self):
        event=self.save()
        with self.db.connect() as con:
            for sql in ("UPDATE learn_reading_events SET payload_json='{}'","DELETE FROM learn_reading_events",
                        "UPDATE learn_reading_sources SET title='different'","UPDATE learn_reading_positions SET label='invented'",
                        "UPDATE learn_reading_authorizations SET allowed=0","DELETE FROM learn_reading_requests"):
                with self.assertRaises(sqlite3.IntegrityError):con.execute(sql)
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0],9)
            self.assertEqual(con.execute("PRAGMA integrity_check").fetchone()[0],"ok")
            self.assertEqual(con.execute("PRAGMA foreign_key_check").fetchall(),[])

    def test_actual_http_routes_are_strict_local_and_gets_never_mutate_progress(self):
        from src.server import make_handler
        host=ThreadingHTTPServer(("127.0.0.1",0),make_handler(self.db))
        threading.Thread(target=host.serve_forever,daemon=True).start()
        self.addCleanup(host.server_close);self.addCleanup(host.shutdown)
        self.assertEqual(request(host,"/learn-reading.js")[0],200)
        self.assertIn("/learn-reading.js",request(host,"/")[1])
        self.assertEqual(request(host,"/api/learn/reading")[0],200)
        path="/api/learn/reading/"+self.id
        before=request(host,path)[1]
        self.assertEqual(request(host,path)[1],before)
        self.assertEqual(request(host,path+"/events","POST",self.event("note"))[0],200)
        self.assertEqual(request(host,path+"/events","POST",raw='{"kind":"progress","kind":"note"}')[0],400)
        self.assertEqual(request(host,path+"/events","POST",self.event(),origin="https://evil.invalid")[0],403)
        self.assertEqual(request(host,"/api/learn/reading/missing")[0],404)
        self.assertEqual(request(host,"/api/learn")[1],[])
        self.assertEqual(len(request(host,"/api/export")[1]["reading_activities"]),1)

    def test_concurrent_same_request_and_stale_tab_cannot_duplicate_or_overwrite_progress(self):
        from concurrent.futures import ThreadPoolExecutor
        data=self.event("note",text="One exact saved note.")
        with ThreadPoolExecutor(2) as pool:
            results=list(pool.map(lambda _:self.store.record(self.id,data),range(2)))
        self.assertEqual({r["event_id"] for r in results},{results[0]["event_id"]})
        self.assertEqual(len(self.store.get(self.id)["history"]),1)
        first=self.event("note",text="Competing tab one.")
        second={**first,"request_id":"competing-tab","text":"Competing tab two."}
        def attempt(value):
            try:self.store.record(self.id,value);return "saved"
            except BlockingIOError:return "stale"
        with ThreadPoolExecutor(2) as pool:outcomes=list(pool.map(attempt,(first,second)))
        self.assertEqual(sorted(outcomes),["saved","stale"])
        self.assertEqual(len(self.store.get(self.id)["history"]),2)

    def test_failed_source_creation_leaves_no_partial_activity_positions_or_permission(self):
        with self.db.connect() as con:before=fingerprint(con)
        data=source_request("failed-source");data["source"]["edition"]="Other distinct edition"
        with patch.object(self.store,"_remember",side_effect=RuntimeError("Synthetic request-ledger failure")):
            with self.assertRaises(RuntimeError):self.store.create(data)
        with self.db.connect() as con:self.assertEqual(fingerprint(con),before)


class ReadingMigrationTests(unittest.TestCase):
    def test_additive_migration_preserves_populated_v9_posts_build_checkpoints_consents_and_learn(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/"old.sqlite3"
            with patch("src.db.migrate_reading"):db=Database(path)
            conversations.seed(db)
            seed_recommendation(db)
            db.create_session({"id":"daily","date":"2026-10-27","title":"Synthetic","raw_brain_dump":"Original source words.","networking_input":""})
            drafts=[WritingStore(db).create("daily",{"format":"builder_journal","source_kind":"raw_session","source_quote":"Original source words."}) for _ in range(3)]
            with db.connect() as con:
                con.execute("INSERT INTO build_projects(id,name,created_at,updated_at,git_authorization_revision,codex_authorization_revision) VALUES('build','Synthetic','then','then',7,11)")
                con.execute("INSERT INTO connected_sources(id,source_key,kind,label,permissions,registered_at,updated_at) VALUES('source','fixture','codex','Fixture','{}','then','then')")
                con.execute("INSERT INTO connected_source_projects VALUES('source','build','then')")
                con.execute("INSERT INTO connected_codex_checkpoints(source_id,thread_id,revision,version,byte_offset,line_number,file_identity,anchor_hash,header_hash,checked_at,isolation_version) VALUES('source','thread',11,1,321,7,'identity','anchor','header','then',2)")
                before=fingerprint(con)
            migrated=Database(path)
            with migrated.connect() as con:
                after=fingerprint(con)
                for name,value in before["tables"].items():self.assertEqual(after["tables"][name],value,name)
                for name,value in before["objects"].items():self.assertEqual(after["objects"][name],value,name)
                self.assertEqual(after["user_version"],9);self.assertEqual(after["foreign_keys"],[])
            for draft in drafts:self.assertEqual(WritingStore(migrated).get(draft["id"]),draft)

    def test_failed_migration_rolls_back_and_refuses_future_feature_downgrade(self):
        with tempfile.TemporaryDirectory() as folder:
            with patch("src.db.migrate_reading"):db=Database(Path(folder)/"migration.sqlite3")
            with db.connect() as con:before=fingerprint(con)
            with patch.object(reading,"STATEMENTS",reading.STATEMENTS[:3]+["SELECT invalid_reading_migration_column"]):
                with self.assertRaises(sqlite3.OperationalError):
                    with db.connect() as con:reading.migrate(con)
            with db.connect() as con:self.assertEqual(fingerprint(con),before)
            with db.connect() as con:reading.migrate(con)
            with db.connect() as con:
                con.execute("UPDATE learn_reading_features SET version=2")
            with self.assertRaises(RuntimeError):
                with db.connect() as con:reading.migrate(con)

    def test_shared_database_attachment_is_refused_without_any_schema_or_source_change(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/"shared-fixture.sqlite3"
            with patch("src.db.migrate_reading"):db=Database(path)
            conversations.seed(db)
            shared=SharedWritingDatabase(path)
            with shared.connect() as con:before=fingerprint(con)
            for action in (lambda:ReadingStore(shared).list(),lambda:ReadingStore(shared).create(source_request())):
                with self.assertRaisesRegex(RuntimeError,"shared-database"):action()
            with shared.connect() as con:self.assertEqual(fingerprint(con),before)


class ReadingProcessTests(unittest.TestCase):
    def test_application_process_restart_reopens_same_database_and_latest_corrected_position(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/"restart.sqlite3"
            root=Path(__file__).resolve().parent.parent
            code = """import sys
from http.server import ThreadingHTTPServer
from tools.rehearsal_runtime import offline_runtime
with offline_runtime():
    from src.db import Database
    from src.server import make_handler
    db=Database(sys.argv[1])
    server=ThreadingHTTPServer(('127.0.0.1',0),make_handler(db))
    print(server.server_address[1],flush=True)
    server.serve_forever()
"""
            def launch():
                process=subprocess.Popen([sys.executable,"-B","-u","-c",code,str(path)],cwd=root,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True)
                def close():
                    if process.poll() is None:process.terminate()
                    process.wait(timeout=10)
                    process.stdout.close()
                self.addCleanup(close)
                first=process.stdout.readline()
                if not first.strip().isdigit():
                    close();self.fail("Synthetic integrated server did not start: "+first)
                return process,int(first)
            process,port=launch()
            status,response=request(port,"/api/learn/reading","POST",source_request())
            self.assertEqual(status,201)
            activity=response["activity"];identifier=activity["id"];positions=activity["positions"]
            base="/api/learn/reading/"+identifier
            event={"request_id":"old","revision":1,"authorization_revision":1,"kind":"progress",
                   "position":{"id":positions[2]["id"],"label":None},"read":True,"discussed":True}
            old=request(port,base+"/events","POST",event)[1]
            correction={**event,"request_id":"new","revision":2,"kind":"correction","target_event_id":old["event_id"],
                        "position":{"id":positions[0]["id"],"label":None},"reason":"The older high position was mistaken."}
            corrected=request(port,base+"/events","POST",correction)[1]["activity"]
            note={"request_id":"question","revision":3,"authorization_revision":1,"kind":"note",
                  "position":{"id":positions[0]["id"],"label":None},"note_kind":"question","text":"  My exact unresolved question?\r\n"}
            expected=request(port,base+"/events","POST",note)[1]["activity"]
            process.terminate();process.wait(timeout=10)
            second,new_port=launch()
            reopened=request(new_port,base)[1]
            self.assertEqual(reopened,expected)
            self.assertEqual(reopened["last_confirmed_position"]["id"],positions[0]["id"])
            self.assertEqual(reopened["next_unread"]["id"],positions[1]["id"])
            self.assertEqual(reopened["unresolved_questions"][0]["text"],note["text"])
            second.terminate();second.wait(timeout=10)
