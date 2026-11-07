"""POSTS-only activation and native handoff, synthetic owners/mocked writing only."""
import copy,hashlib,json,sqlite3,unittest
from contextlib import closing
from unittest.mock import patch
from pathlib import Path

import test_owner_routing as owner_fixtures
from test_native_writing import output
from src import processing
from src.owner_config import digest
from src.owner_database import schema_digest
from src.owner_routes import make_owner_handler
from src.storage_owners import OwnerRegistry
from src.shared_writing import fingerprint
from src.posts_storage_activation import install,plan,TABLES

class PostsHandoffTests(unittest.TestCase):
    def setUp(self):
        self.fixture=owner_fixtures.OwnerRoutingTests();self.fixture.setUp();self.addCleanup(self.fixture.doCleanups)
        self.path=self.fixture.databases["later"].path
        self.calls=[]
    def state(self):
        with closing(sqlite3.connect(self.path)) as con:return fingerprint(con)
    def activate(self,grant=True):
        with closing(sqlite3.connect(self.path)) as con:install(con)
        spec=next(s for s in self.fixture.manifest["owners"] if s["id"]=="later")
        path=Path(spec["receipt"]);r=json.loads(path.read_text(encoding="utf8"))
        with closing(sqlite3.connect(self.path)) as con:r["schema_sha256"]=schema_digest(con)
        if grant:r["permissions"]=["native_write","writing_write"]
        r["receipt_sha256"]=digest({k:v for k,v in r.items() if k!="receipt_sha256"})
        path.write_text(json.dumps(r),encoding="utf8");spec["receipt_sha256"]=r["receipt_sha256"]
        registry=OwnerRegistry.open_approved(self.fixture.manifest)
        self.addCleanup(registry.owners["history"].db._readonly_pin.close)
        self.fixture.registry=registry
        def provider(source,guidance):
            self.calls.append((source,guidance));return output(source,guidance)
        self.fixture.host.RequestHandlerClass=make_owner_handler(registry,writing_mock_provider=provider)
        return registry.owners["later"].native
    def request(self,path,method="GET",data=None,owner="later"):
        return self.fixture.request(path,owner,method,data)
    def review(self):
        status,view,_=self.request("/api/brain-dump/threads/shared-native-id")
        self.assertEqual(status,200)
        return view,view["posts_source_review"]["source_hash"]
    def allow(self):
        view,reviewed=self.review()
        s,source,_=self.request("/api/posts/brain-dumps/shared-native-id/permission","POST",
            {"revision":0,"allow_content":True,"reviewed_source_hash":reviewed})
        self.assertEqual(s,200);return source
    def source_data(self,source,preferences=None):
        turns=source["turns"][-3:]
        return {"source":{"type":"brain_dump_conversation","conversation_id":source["id"],
            "authorization_revision":source["permission"]["revision"],"preference_revision":preferences,
            "selections":[{"turn_id":t["id"],"start":0,"end":len(t["text"]),"expected_text_sha256":hashlib.sha256(t["text"].encode()).hexdigest()} for t in turns]},
            "guidance":"Keep the concrete details."}
    def prepare(self,data):
        s,prepared,_=self.request("/api/posts/brain-dumps/shared-native-id/prepare-writing","POST",data)
        self.assertEqual(s,200);return prepared
    def seed_ideas(self,native):
        for text in ("I tested the additive migration before changing the real store.",
                     "I checked which words were mine before choosing writing sources.",
                     "I kept the first draft and made a separate duplicate for reuse."):
            processing.submit_conversation_turn(native,"shared-native-id",text,"text")

    def test_installer_adds_exactly_ten_tables_with_no_existing_rows_or_versions_changed(self):
        before=self.state()
        with closing(sqlite3.connect(self.path)) as con:
            objects=install(con)
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0],9)
            self.assertEqual(con.execute("PRAGMA integrity_check").fetchall(),[("ok",)])
            self.assertEqual(con.execute("PRAGMA foreign_key_check").fetchall(),[])
            self.assertEqual(con.execute("SELECT name,version FROM posts_storage_features").fetchall(),[("conversation_writing",1)])
        after=self.state()
        self.assertEqual(set(after["tables"])-set(before["tables"]),TABLES)
        for name,body in before["tables"].items():self.assertEqual(after["tables"][name],body)
        for name,body in before["objects"].items():self.assertEqual(after["objects"][name],body)
        self.assertEqual({o["name"] for o in objects if o["type"]=="table"},TABLES)
        self.assertEqual(after["tables"]["posts_conversation_authorizations"]["count"],0)
        self.assertEqual(after["tables"]["posts_voice_preferences"]["count"],0)
    def test_installer_rolls_back_all_objects_if_existing_source_write_is_attempted(self):
        before=self.state()
        extra={"type":"trigger","name":"bad","table":"conversation_writing_drafts","sql":"UPDATE conversation_turns SET text='unapproved'"}
        with patch("src.posts_storage_activation.plan",return_value=plan()+[extra]):
            with closing(sqlite3.connect(self.path)) as con:
                with self.assertRaises(sqlite3.DatabaseError):install(con)
        self.assertEqual(self.state(),before)
    def test_installer_refuses_partial_or_existing_posts_storage_without_repair(self):
        self.activate()
        before=self.state()
        with closing(sqlite3.connect(self.path)) as con:
            with self.assertRaises(RuntimeError):install(con)
        self.assertEqual(self.state(),before)
    def test_storage_activation_alone_does_not_grant_writing_or_content_permission(self):
        self.activate(grant=False)
        self.assertEqual(self.request("/api/posts/brain-dumps/shared-native-id/permission","POST",{"revision":0,"allow_content":True})[0],403)
        self.assertEqual(self.request("/api/writing-generation","POST",{})[0],403)
    def test_review_before_consent_has_only_native_user_words_and_stale_review_is_refused(self):
        native=self.activate()
        s,locked,_=self.request("/api/posts/brain-dumps/shared-native-id")
        self.assertEqual(s,200);self.assertEqual(locked["turns"],[])
        view,old=self.review()
        self.assertEqual(view["posts_source_review"]["user_message_count"],1)
        processing.submit_conversation_turn(native,"shared-native-id","Correction: keep this thought tentative.","text")
        grant={"revision":0,"allow_content":True,"reviewed_source_hash":old}
        self.assertEqual(self.request("/api/posts/brain-dumps/shared-native-id/permission","POST",grant)[0],409)
        self.assertEqual(self.request("/api/posts/brain-dumps/shared-native-id/permission","POST",{"revision":0,"allow_content":True})[0],400)
        self.assertEqual(self.allow()["permission"]["revision"],1)
        self.assertEqual(self.calls,[])
    def test_full_owner_handoff_guidance_generation_edit_duplicate_reopen_and_provenance(self):
        native=self.activate();self.seed_ideas(native);source=self.allow()
        s,prefs,_=self.request("/api/posts/voice-preferences","POST",{"revision":0,"enabled":True,
            "text":"Keep my uncertainty; avoid generic hooks.","conversation_id":source["id"],"authorization_revision":1})
        self.assertEqual(s,200)
        data=self.source_data(source,prefs["revision"]);prepared=self.prepare(data)
        self.assertIn("Keep my uncertainty",prepared["guidance"]);self.assertIn("Keep the concrete details",prepared["guidance"])
        self.assertNotIn("EARLY_ONLY_WORDS",prepared["guidance"]);self.assertEqual(self.calls,[])
        send={**data,"request_id":"handoff-batch","context_sha256":prepared["context_sha256"],"allow_external":False}
        s,batch,_=self.request("/api/writing-generation","POST",send)
        self.assertEqual(s,200);self.assertEqual(batch["status"],"complete")
        self.assertEqual(batch["provider"],"mock");self.assertEqual(len(batch["items"]),3)
        self.assertEqual(len(self.calls),1);self.assertEqual(self.request("/api/writing-generation","POST",send)[0],200)
        self.assertEqual(len(self.calls),1)
        draft_id=batch["items"][0]["draft_id"];path="/api/writing/"+draft_id
        s,draft,_=self.request(path);self.assertEqual(s,200)
        original_source=copy.deepcopy(draft["source_snapshot"])
        self.assertEqual(draft["conversation_id"],source["id"])
        self.assertEqual(draft["candidate_mode"],"offline")
        s,saved,_=self.request(path,"PATCH",{"revision":1,"text":"Edited synthetic post; original words stay attributed."})
        self.assertEqual(s,200);self.assertEqual(saved["revision"],2)
        self.assertEqual(self.request(path,"PATCH",{"revision":1,"text":"Stale"})[0],409)
        s,duplicate,_=self.request(path+"/duplicate","POST",{"revision":2})
        self.assertEqual(s,201);self.assertEqual(duplicate["duplicated_from"],draft_id)
        self.assertEqual(self.request(path)[1]["text"],saved["text"])
        self.assertEqual(self.request("/api/writing/"+duplicate["id"])[1]["text"],saved["text"])
        self.assertEqual(self.request(path)[1]["source_snapshot"],original_source)
        self.assertEqual(self.request(path,owner="early")[0],404)
        # Fresh approved adapters/handler, same files; no initializer or source rewrite.
        registry=OwnerRegistry.open_approved(self.fixture.manifest)
        self.addCleanup(registry.owners["history"].db._readonly_pin.close)
        self.fixture.host.RequestHandlerClass=make_owner_handler(registry)
        self.assertEqual(self.request(path)[1]["text"],saved["text"])
        self.assertEqual(self.request("/api/writing-generation","POST",send)[0],403)
    def test_withdrawal_and_new_user_corrections_block_prepared_generation(self):
        native=self.activate();self.seed_ideas(native);source=self.allow()
        data=self.source_data(source);prepared=self.prepare(data)
        send={**data,"request_id":"revoked-batch","context_sha256":prepared["context_sha256"],"allow_external":False}
        self.assertEqual(self.request("/api/posts/brain-dumps/shared-native-id/permission","POST",{"revision":1,"allow_content":False})[0],200)
        self.assertEqual(self.request("/api/writing-generation","POST",send)[0],400)
        self.assertEqual(self.calls,[])
        view,hash_now=self.review()
        s,source,_=self.request("/api/posts/brain-dumps/shared-native-id/permission","POST",{"revision":2,"allow_content":True,"reviewed_source_hash":hash_now})
        self.assertEqual(s,200);data=self.source_data(source);prepared=self.prepare(data)
        processing.submit_conversation_turn(native,"shared-native-id","New correction changes my writing permission snapshot.","text")
        self.assertEqual(self.request("/api/writing-generation","POST",{**data,"request_id":"changed-source","context_sha256":prepared["context_sha256"],"allow_external":False})[0],409)
        self.assertEqual(self.calls,[])
    def test_assistant_and_other_owner_sources_never_enter_generation(self):
        native=self.activate();self.seed_ideas(native);source=self.allow()
        data=self.source_data(source)
        view,_=self.review();assistant=next(t for t in view["turns"] if t["speaker"]=="assistant")
        bad=copy.deepcopy(data);bad["source"]["selections"][0]["turn_id"]=assistant["id"]
        self.assertEqual(self.request("/api/posts/brain-dumps/shared-native-id/prepare-writing","POST",bad)[0],400)
        self.assertIn(self.request("/api/posts/brain-dumps/shared-native-id/prepare-writing","POST",data,owner="early")[0],(400,403,409))
        for owner in ("history","writing"):
            self.assertNotEqual(self.request("/api/posts/brain-dumps/shared-native-id",owner=owner)[0],200)
        self.assertEqual(self.calls,[])

