"""Newsletter acceptance on disposable saved V2 records. No real histories or providers."""
import copy
import json
import re
import sqlite3
import tempfile
import threading
import unittest
from datetime import datetime,timedelta,timezone
from pathlib import Path
from unittest.mock import Mock,patch
from concurrent.futures import ThreadPoolExecutor
from http.server import ThreadingHTTPServer

from src.db import Database
from src.posts import WritingStore
from src.newsletter import Newsletter
from src import newsletter as news
from src.writing_native import text_hash
from src.writing_conversations import ConversationWritingSources
from src.shared_writing import SharedWritingDatabase,fingerprint,assert_preserved
from src.writing_long import LongPosts,scripted as long_scripted
import test_writing_conversations as conversation_fixture
import test_long_posts as long_fixture
import test_shared_writing as shared_fixture


def seed(db):
    for index in range(3):
        identifier="brain-"+str(index)
        conversation_fixture.seed(db,identifier=identifier)
        text=long_fixture.PASSAGES[index]+"\n\n"+long_fixture.PASSAGES[(index+1)%3]
        with db.connect() as con:
            con.execute("UPDATE conversation_sessions SET created_at=? WHERE id=?",("2026-10-20T08:00:00+00:00",identifier))
            con.execute("UPDATE conversation_turns SET text=? WHERE id=?",(text,identifier+"-turn-1"))


class NewsletterTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.addCleanup(self.tmp.cleanup)
        self.folder=Path(self.tmp.name);self.path=self.folder/"synthetic.sqlite3";self.db=Database(self.path)
        seed(self.db)
        self.now=datetime(2026,10,26,12,tzinfo=timezone.utc)
        self.sources=ConversationWritingSources(self.db)
        self.allowed=[self.sources.authorize("brain-"+str(i),{"revision":0,"allow_content":True}) for i in range(3)]
        self.provider=Mock(side_effect=news.scripted)
        self.service=Newsletter(self.db,mock_provider=self.provider,clock=lambda:self.now)
        self.store=WritingStore(self.db)
        self.originals={s["id"]:self.db.get_conversation(s["id"]) for s in self.allowed}

    def inputs(self,stage="topics",parent=None):
        return {"sources":[{"type":"brain_dump_conversation","conversation_id":s["id"],
            "authorization_revision":s["permission"]["revision"],"preference_revision":None,
            "selections":[{"turn_id":t["id"],"start":0,"end":len(t["text"]),"expected_text_sha256":text_hash(t["text"])} for t in s["turns"]]}
            for s in self.allowed],"guidance":"Keep my uncertainty and plain language.","preference_revision":None,
            "stage":stage,"topic_batch_id":parent["id"] if parent else None,"topic_id":parent["output"]["topics"][1]["id"] if parent else None}

    def data(self,inputs=None,identifier="topics",service=None):
        inputs=inputs or self.inputs();service=service or self.service
        return {**copy.deepcopy(inputs),"request_id":identifier,"allow_external":service.mock_provider is None,
                "context_sha256":service.prepare(inputs)["context_sha256"]}

    def topics(self):
        result=self.service.generate(self.data())
        self.assertEqual(result["status"],"complete",result)
        return result

    def draft(self):
        parent=self.topics()
        result=self.service.generate(self.data(self.inputs("draft",parent),identifier="draft"))
        self.assertEqual(result["status"],"complete",result)
        return result

    def revoke(self):
        return self.sources.authorize("brain-1",{"revision":1,"allow_content":False})

    def test_readiness_and_history_are_read_only_and_never_prepare_or_generate(self):
        with self.db.connect() as con: before=fingerprint(con)
        state=self.service.list()
        self.assertEqual(state["eligible_count"],3);self.assertTrue(state["cycle_due"]);self.assertTrue(state["ready"])
        self.assertEqual(state["batches"],[])
        self.assertNotIn("text",state["catalog"][0]);self.provider.assert_not_called()
        with self.db.connect() as con:self.assertEqual(fingerprint(con),before)

    def test_both_three_day_due_and_three_distinct_authorized_sources_are_required(self):
        self.revoke()
        state=self.service.list()
        self.assertEqual(state["eligible_count"],2);self.assertTrue(state["cycle_due"]);self.assertFalse(state["ready"])
        with self.assertRaises(BlockingIOError):self.service.prepare(self.inputs())
        self.provider.assert_not_called()
        self.sources.authorize("brain-1",{"revision":2,"allow_content":True})
        with self.db.connect() as con:
            con.execute("UPDATE conversation_sessions SET created_at=?",((self.now-timedelta(hours=71,minutes=59,seconds=59)).isoformat(),))
        state=self.service.list()
        self.assertEqual(state["eligible_count"],3);self.assertFalse(state["cycle_due"]);self.assertFalse(state["ready"])
        self.now+=timedelta(seconds=1)
        self.assertTrue(self.service.list()["ready"])

    def test_messages_or_repeated_conversation_ids_never_count_as_three_brain_dumps(self):
        inputs=self.inputs();inputs["sources"]=[inputs["sources"][0]]*3
        with self.assertRaisesRegex(ValueError,"Three messages"):self.service.prepare(inputs)
        inputs["sources"]=inputs["sources"][:1]
        with self.assertRaises(ValueError):self.service.prepare(inputs)
        self.provider.assert_not_called()

    def test_busy_unauthorized_daily_and_build_conversations_are_ineligible(self):
        self.db.create_conversation({"id":"ordinary","title":"Ordinary daily","date":"2026-10-20"})
        project=self.db.get_or_create_build_exploration("2026-10-26")
        with self.db.connect() as con:
            con.execute("UPDATE conversation_sessions SET status='thinking' WHERE id='brain-0'")
        state=self.service.list()
        self.assertEqual(state["eligible_count"],2)
        self.assertNotIn(project["id"],[s["id"] for s in state["catalog"]])
        self.assertNotIn("ordinary",[s["id"] for s in state["catalog"]])

    def test_topics_are_three_multi_source_choices_and_selecting_reading_never_drafts(self):
        topics=self.topics()
        self.assertEqual(len(topics["output"]["topics"]),3);self.assertEqual(topics["items"],[])
        for topic in topics["output"]["topics"]:
            self.assertEqual({c["conversation_id"] for c in topic["evidence"]},{"brain-0","brain-1","brain-2"})
        self.service.get(topics["id"]);self.service.prepare(self.inputs("draft",topics))
        self.assertEqual(self.provider.call_count,1)
        bad=self.inputs("draft",topics);bad["topic_id"]="invented"
        with self.assertRaises(ValueError):self.service.prepare(bad)

    def test_issue_save_edit_duplicate_revision_reopen_export_restart_preserve_multi_source_attribution(self):
        batch=self.draft();draft=self.store.get(batch["items"][0]["draft_id"])
        self.assertEqual(draft["source_type"],"brain_dump_collection");self.assertEqual(draft["format"],"newsletter")
        self.assertEqual(len(draft["source_snapshot"]["sources"]),3)
        exact="My own edited issue. 😀\r\n"+("My words remain my words. "*850)
        saved=self.store.save(draft["id"],{"revision":1,"text":exact})
        duplicate=self.store.duplicate(draft["id"],{"revision":2})
        reopened=Database(self.path);store=WritingStore(reopened)
        self.assertEqual(store.get(draft["id"]),saved);self.assertEqual(store.get(duplicate["id"])["text"],exact)
        self.assertEqual(duplicate["source_snapshot"],draft["source_snapshot"]);self.assertEqual(duplicate["candidate_mode"],"offline")
        self.assertIn("NOT AI-written",duplicate["candidate_rationale"])
        self.assertEqual(len(reopened.export()["newsletter_generations"]),2)
        self.assertEqual(len(reopened.export()["newsletter_drafts"]),2)
        for item in draft["source_snapshot"]["post_evidence"]:
            original=next(t for t in self.originals[item["conversation_id"]]["turns"] if t["id"]==item["id"])
            self.assertEqual(original["text"][item["start"]:item["end"]],item["quote"])
            self.assertEqual(original["created_at"],item["created_at"])
        for identifier,before in self.originals.items():self.assertEqual(reopened.get_conversation(identifier),before)
        self.assertEqual(reopened.list_sessions(),[])
        with self.assertRaises(BlockingIOError):store.save(draft["id"],{"revision":1,"text":"Stale."})
        with self.assertRaises(BlockingIOError):store.duplicate(draft["id"],{"revision":1})
        with self.assertRaises(ValueError):store.save(draft["id"],{"revision":2,"text":"x"*40001})

    def test_only_successful_issue_advances_cycle_edits_and_duplicates_do_not_and_mock_never_consumes_ai_cycle(self):
        batch=self.draft()
        state=self.service.list()
        self.assertFalse(state["ready"]);self.assertEqual(news.utc(state["due_at"]),self.now+timedelta(days=3))
        self.now+=timedelta(hours=2)
        draft=self.store.get(batch["items"][0]["draft_id"])
        self.store.save(draft["id"],{"revision":1,"text":"New wording."});self.store.duplicate(draft["id"],{"revision":2})
        self.assertEqual(self.service.list()["due_at"],state["due_at"])
        ai=Newsletter(self.db,clock=lambda:self.now)
        self.assertTrue(ai.list()["ready"]);self.assertFalse(ai.availability()["available"])
        self.now=news.utc(state["due_at"])
        self.assertTrue(self.service.list()["ready"])

    def test_identical_issue_retry_returns_saved_result_after_clock_advanced_without_new_provider_call(self):
        topics=self.topics();inputs=self.inputs("draft",topics);data=self.data(inputs,identifier="issue")
        issue=self.service.generate(data);calls=self.provider.call_count
        self.assertFalse(self.service.list()["ready"])
        self.assertEqual(self.service.generate(data),issue);self.assertEqual(self.provider.call_count,calls)
        with self.assertRaises(BlockingIOError):self.service.generate({**data,"guidance":"Other guidance."})

    def test_pending_double_click_retries_dispatch_once_and_restart_reads_pending_without_retry(self):
        entered,release=threading.Event(),threading.Event()
        def delayed(*args):
            entered.set();self.assertTrue(release.wait(10));return news.scripted(*args)
        self.provider.side_effect=delayed;data=self.data()
        with ThreadPoolExecutor(2) as pool:
            first=pool.submit(self.service.generate,data);self.assertTrue(entered.wait(10))
            self.assertEqual(self.service.generate(data)["status"],"pending")
            fresh=Newsletter(Database(self.path),mock_provider=self.provider,clock=lambda:self.now)
            self.assertEqual(fresh.get(data["request_id"])["status"],"pending")
            release.set();self.assertEqual(first.result()["status"],"complete")
        self.assertEqual(self.provider.call_count,1)

    def test_competing_issue_requests_can_save_only_one_issue_for_same_cycle(self):
        topics=self.topics();inputs=self.inputs("draft",topics)
        entered,release=threading.Barrier(2),threading.Event()
        def delayed(*args):
            entered.wait(10);self.assertTrue(release.wait(10));return news.scripted(*args)
        self.provider.side_effect=delayed
        a=self.data(inputs,identifier="issue-a");b=self.data(inputs,identifier="issue-b")
        with ThreadPoolExecutor(2) as pool:
            first=pool.submit(self.service.generate,a);second=pool.submit(self.service.generate,b)
            release.set();results=[first.result(),second.result()]
        self.assertEqual(sorted(r["status"] for r in results),["complete","failed"])
        self.assertEqual(len(self.store.all()),1)

    def test_revoked_selected_source_during_topics_or_drafting_saves_no_unauthorized_result(self):
        topics=self.topics();data=self.data(self.inputs("draft",topics),identifier="revoked")
        self.provider.side_effect=lambda *args:(self.revoke(),news.scripted(*args))[1]
        result=self.service.generate(data)
        self.assertEqual(result["status"],"failed");self.assertIsNone(result["output"]);self.assertEqual(self.store.all(),[])
        self.assertTrue(Newsletter(self.db,mock_provider=self.provider,clock=lambda:self.now).list()["cycle_due"])
        self.assertEqual(self.service.list()["eligible_count"],2)

    def test_changed_selected_words_need_new_content_permission_before_request(self):
        data=self.data()
        with self.db.connect() as con:con.execute("UPDATE conversation_turns SET text=text||' Changed.' WHERE id='brain-1-turn-1'")
        with self.assertRaises(BlockingIOError):self.service.generate(data)
        self.provider.assert_not_called()

    def test_opt_in_style_revision_and_guidance_are_bound_and_revocable(self):
        self.sources.save_preferences({"revision":0,"enabled":True,"text":"Keep pauses and uncertainty.",
            "conversation_id":"brain-0","authorization_revision":1})
        plain=self.service.prepare(self.inputs());self.assertNotIn("Keep pauses",plain["guidance"])
        inputs=self.inputs();inputs["preference_revision"]=1
        topics=self.service.generate(self.data(inputs))
        self.assertIn("Keep pauses",topics["guidance"])
        request={**inputs,"stage":"draft","topic_batch_id":topics["id"],"topic_id":topics["output"]["topics"][0]["id"]}
        data=self.data(request,identifier="style-draft")
        self.sources.save_preferences({"revision":1,"enabled":False,"text":"","conversation_id":None,"authorization_revision":None})
        with self.assertRaises(BlockingIOError):self.service.generate(data)
        self.assertEqual(self.provider.call_count,1)

    def test_insufficient_material_persists_supported_outline_questions_without_issue_or_clock_advance(self):
        topics=self.topics();inputs=self.inputs("draft",topics)
        self.provider.side_effect=lambda *args:{"outcome":"insufficient","explanation":"The connection needs more actual detail.",
            "outline":["What the three experiences leave unresolved."],"questions":["What changed your mind, if anything?"],
            "text":"","evidence":[]}
        result=self.service.generate(self.data(inputs,identifier="outline"))
        self.assertEqual(result["status"],"insufficient");self.assertEqual(result["items"],[])
        self.assertEqual(self.store.all(),[]);self.assertTrue(self.service.list()["ready"])
        restarted=Newsletter(Database(self.path),mock_provider=self.provider,clock=lambda:self.now)
        self.assertEqual(restarted.get("outline")["output"]["questions"],result["output"]["questions"])

    def test_invalid_topics_evidence_partial_issues_and_repeated_angles_are_rejected(self):
        context=self.service.prepare(self.inputs());valid=news.scripted("topics",context["sources"],context["guidance"],None)
        for kind in ("two","same_angle","fake_quote","wrong_message","missing_source"):
            value=copy.deepcopy(valid)
            if kind=="two":value["topics"].pop()
            elif kind=="same_angle":value["topics"][1]["angle"]=value["topics"][0]["angle"]
            elif kind=="fake_quote":value["topics"][0]["evidence"][0]["quote"]="I made a million dollars."
            elif kind=="wrong_message":value["topics"][0]["evidence"][0]["turn_id"]="assistant-not-evidence"
            else:value["topics"][0]["evidence"].pop()
            with self.assertRaises(ValueError):news.validate(value,context)
        topics=self.topics();context=self.service.prepare(self.inputs("draft",topics))
        value=news.scripted("draft",context["sources"],context["guidance"],context["selected_topic"])
        value["text"]="Too short."
        with self.assertRaises(ValueError):news.validate(value,context)
        value.update(outcome="insufficient",explanation="No detail.")
        with self.assertRaises(ValueError):news.validate(value,context)

    def test_missing_source_wrong_topic_changed_guidance_and_strict_json_fail_without_dispatch(self):
        topics=self.topics()
        inputs=self.inputs("draft",topics);inputs["guidance"]="Different writing."
        with self.assertRaises(BlockingIOError):self.service.prepare(inputs)
        data=self.data(identifier="other")
        for mutation in ({"extra":True},{"allow_external":1},{"context_sha256":"bad"}):
            with self.assertRaises((ValueError,BlockingIOError)):self.service.generate({**data,**mutation})
        missing=self.inputs();missing["sources"][0]["conversation_id"]="not-saved"
        with self.assertRaises(KeyError):self.service.prepare(missing)

    def test_assistant_words_and_unselected_spans_never_become_authorized_evidence(self):
        inputs=self.inputs();original=self.originals["brain-0"]["turns"][1]
        inputs["sources"][0]["selections"]=[{"turn_id":original["id"],"start":0,"end":len(original["text"]),"expected_text_sha256":text_hash(original["text"])}]
        with self.assertRaises(ValueError):self.service.prepare(inputs)
        inputs=self.inputs();inputs["sources"][0]["selections"]=inputs["sources"][0]["selections"][:1]
        inputs["sources"][0]["selections"][0]["end"]=30
        context=self.service.prepare(inputs)
        self.assertNotIn("ten million",json.dumps(context))
        self.assertEqual(context["sources"][0]["quote"],self.allowed[0]["turns"][0]["text"][:30])

    def test_output_failure_rolls_back_draft_and_issue_clock_with_no_retry(self):
        topics=self.topics();data=self.data(self.inputs("draft",topics),identifier="disk-failure")
        with patch.object(news,"insert_draft",side_effect=RuntimeError("Synthetic write failure")):
            self.assertEqual(self.service.generate(data)["status"],"failed")
        self.assertEqual(self.store.all(),[]);self.assertTrue(self.service.list()["ready"])
        calls=self.provider.call_count
        self.assertEqual(self.service.generate(data)["status"],"failed");self.assertEqual(self.provider.call_count,calls)

    def test_storage_foreign_keys_and_immutable_evidence_and_schema_v9(self):
        batch=self.draft()
        with self.db.connect() as con:
            for sql in ("UPDATE newsletter_selections SET quote='fake'","DELETE FROM newsletter_batch_sources",
                        "UPDATE newsletter_drafts SET source_json='{}'","UPDATE newsletter_batches SET sources_json='[]'",
                        "UPDATE newsletter_batches SET output_json='{}'"):
                with self.assertRaises(sqlite3.IntegrityError):con.execute(sql)
            self.assertEqual(con.execute("PRAGMA foreign_key_check").fetchall(),[])
            self.assertEqual(con.execute("PRAGMA integrity_check").fetchone()[0],"ok")
            self.assertEqual(con.execute("PRAGMA user_version").fetchone()[0],9)

    def test_http_newsletter_uses_existing_editor_routes_exports_and_origin_boundary(self):
        from tools.serve_shared_writing import make_handler
        host=ThreadingHTTPServer(("127.0.0.1",0),make_handler(self.db,newsletter=self.service))
        threading.Thread(target=host.serve_forever,daemon=True).start()
        self.addCleanup(host.server_close);self.addCleanup(host.shutdown)
        request=lambda path,**kw:shared_fixture.SharedWritingTests.request(self,host,path,**kw)
        self.assertEqual(request("/newsletter.js")[0],200)
        self.assertEqual(request("/api/newsletter")[1]["eligible_count"],3)
        status,reviewed=request("/api/newsletter/prepare",method="POST",data=self.inputs());self.assertEqual(status,200)
        status,topics=request("/api/newsletter",method="POST",data=self.data());self.assertEqual(status,200)
        data=self.data(self.inputs("draft",topics),identifier="http-issue")
        status,batch=request("/api/newsletter",method="POST",data=data);self.assertEqual(status,200)
        identifier=batch["items"][0]["draft_id"]
        self.assertEqual(request("/api/writing/"+identifier)[0],200)
        self.assertEqual(request("/api/writing/"+identifier,method="PATCH",data={"revision":1,"text":"Edited Newsletter. "*1000})[0],200)
        self.assertEqual(request("/api/writing/"+identifier+"/duplicate",method="POST",data={"revision":2})[0],201)
        self.assertEqual(len(request("/api/export")[1]["newsletter_generations"]),2)
        self.assertEqual(request("/api/newsletter",method="POST",raw='{"stage":"topics","stage":"draft"}')[0],400)
        self.assertEqual(request("/api/newsletter",method="POST",data=data,origin="https://evil.example")[0],403)
        self.assertEqual(request("/api/conversations",method="POST",data={})[0],403)

    def test_four_or_more_selected_conversations_are_all_synthesized_and_attributed(self):
        conversation_fixture.seed(self.db,identifier="brain-3")
        with self.db.connect() as con:
            con.execute("UPDATE conversation_turns SET text=? WHERE id='brain-3-turn-1'",(long_fixture.PASSAGES[0]+"\n\n"+long_fixture.PASSAGES[2],))
            con.execute("UPDATE conversation_sessions SET created_at='2026-10-20T08:00:00+00:00' WHERE id='brain-3'")
        self.allowed.append(self.sources.authorize("brain-3",{"revision":0,"allow_content":True}))
        self.assertEqual(self.service.list()["eligible_count"],4)
        batch=self.draft()
        draft=self.store.get(batch["items"][0]["draft_id"])
        self.assertEqual({s["conversation_id"] for s in draft["source_snapshot"]["sources"]},{"brain-0","brain-1","brain-2","brain-3"})
        self.assertEqual({t["conversation_id"] for t in draft["source_snapshot"]["post_evidence"]},{"brain-0","brain-1","brain-2","brain-3"})

    def test_revocation_during_topic_response_saves_no_stale_topic_set(self):
        data=self.data()
        self.provider.side_effect=lambda *args:(self.revoke(),news.scripted(*args))[1]
        result=self.service.generate(data)
        self.assertEqual(result["status"],"failed")
        self.assertIsNone(result["output"])
        self.assertEqual(self.store.all(),[])

    def test_voice_preference_reset_while_drafting_cannot_save_an_issue_even_with_content_permission_intact(self):
        self.sources.save_preferences({"revision":0,"enabled":True,"text":"Keep my pauses.",
            "conversation_id":"brain-0","authorization_revision":1})
        inputs=self.inputs();inputs["preference_revision"]=1
        topics=self.service.generate(self.data(inputs))
        inputs.update(stage="draft",topic_batch_id=topics["id"],topic_id=topics["output"]["topics"][0]["id"])
        data=self.data(inputs,identifier="revoked-style")
        def reset(*args):
            self.sources.save_preferences({"revision":1,"enabled":False,"text":"","conversation_id":None,"authorization_revision":None})
            return news.scripted(*args)
        self.provider.side_effect=reset
        result=self.service.generate(data)
        self.assertEqual(result["status"],"failed")
        self.assertEqual(self.store.all(),[])
        self.assertEqual(self.service.list()["eligible_count"],3)
        self.assertTrue(self.service.list()["ready"])


class NewsletterMigrationTests(unittest.TestCase):
    def test_additive_populated_v9_preserves_old_drafts_conversations_build_records_revisions_and_objects(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/"old.sqlite3"
            with patch("src.db.migrate_newsletter"):db=Database(path)
            seed(db)
            with db.connect() as con:
                con.execute("UPDATE conversation_turns SET text=text||? WHERE id='brain-0-turn-1'", ("\n\n"+long_fixture.PASSAGES[2],))
            db.create_session({"id":"daily","date":"2026-10-21","title":"Synthetic","raw_brain_dump":"Original words.","networking_input":""})
            old=[WritingStore(db).create("daily",{"format":"x","source_kind":"raw_session","source_quote":"Original words."}) for _ in range(10)]
            sources=ConversationWritingSources(db);source=sources.authorize("brain-0",{"revision":0,"allow_content":True})
            def old_provider(stage,source,guidance,topic):
                if stage=="draft":return long_scripted(stage,source,guidance,topic)
                text=source["selections"][0]["quote"]
                words=list(re.finditer(r"\S+",text));size=len(words)//3
                quotes=[text[words[i*size].start():words[(i+1)*size-1].end()] for i in range(3)]
                return long_scripted(stage,{"selections":[{"quote":q} for q in quotes]},guidance,topic)
            service=LongPosts(db,mock_provider=old_provider)
            inputs={"source":{"type":"brain_dump_conversation","conversation_id":source["id"],"authorization_revision":1,"preference_revision":None,
                "selections":[{"turn_id":t["id"],"start":0,"end":len(t["text"]),"expected_text_sha256":text_hash(t["text"])} for t in source["turns"]]},
                "guidance":"","stage":"topics","topic_batch_id":None,"topic_id":None}
            topics=service.generate({**inputs,"request_id":"old-long","allow_external":False,"context_sha256":service.prepare(inputs)["context_sha256"]})
            chosen={**inputs,"stage":"draft","topic_batch_id":topics["id"],"topic_id":topics["output"]["topics"][0]["id"]}
            old_batch=service.generate({**chosen,"request_id":"old-long-draft","allow_external":False,"context_sha256":service.prepare(chosen)["context_sha256"]})
            self.assertEqual(old_batch["status"],"complete",old_batch)
            old_long=WritingStore(db).get(old_batch["items"][0]["draft_id"])
            from src.writing_generation import WritingGeneration
            from src.writing_native import prepare
            old_input={"source":inputs["source"],"guidance":""}
            short=WritingGeneration(db,mock_provider=lambda src,guide:{"outcome":"ready","explanation":"","posts":[
                {"text":t["quote"][:120],"angle":"Old distinct idea "+str(i),"source_quote":t["quote"][:120]} for i,t in enumerate(src["selections"])]})
            old_short_batch=short.generate({**old_input,"request_id":"old-short","allow_external":False,"context_sha256":prepare(db,old_input)["context_sha256"]})
            self.assertEqual(old_short_batch["status"],"complete",old_short_batch)
            old_short=[WritingStore(db).get(t["draft_id"]) for t in old_short_batch["items"]]
            with db.connect() as con:
                con.execute("INSERT INTO build_projects(id,name,created_at,updated_at,git_authorization_revision,codex_authorization_revision) VALUES('build','Synthetic','then','then',7,11)")
                con.execute("INSERT INTO connected_sources(id,source_key,kind,label,permissions,registered_at,updated_at) VALUES('source','fixture','codex','Fixture','{}','then','then')")
                con.execute("INSERT INTO connected_source_projects VALUES('source','build','then')")
                con.execute("INSERT INTO connected_codex_checkpoints(source_id,thread_id,revision,version,byte_offset,line_number,file_identity,anchor_hash,header_hash,checked_at,isolation_version) VALUES('source','thread',11,1,321,7,'identity','anchor','header','then',2)")
                before=fingerprint(con)
            migrated=SharedWritingDatabase(path)
            with migrated.connect() as con:
                after=fingerprint(con);assert_preserved(before,after)
                for name,value in before["tables"].items():
                    if name!="posts_storage_features":self.assertEqual(after["tables"][name],value,name)
                for name,obj in before["objects"].items():self.assertEqual(after["objects"][name],obj,name)
                with self.assertRaises(sqlite3.DatabaseError):con.execute("UPDATE conversation_turns SET text='overwrite'")
                with self.assertRaises(sqlite3.DatabaseError):con.execute("UPDATE build_projects SET name='overwrite'")
            for draft in old:self.assertEqual(WritingStore(migrated).get(draft["id"]),draft)
            self.assertEqual(LongPosts(migrated).get("old-long")["status"],"complete")
            for draft in [old_long]+old_short:self.assertEqual(WritingStore(migrated).get(draft["id"]),draft)
            self.assertEqual(len(WritingStore(migrated).all()),14)
            WritingStore(migrated).save(old_long["id"],{"revision":1,"text":"Still editable as a Long Post."})
            WritingStore(migrated).save(old_short[0]["id"],{"revision":1,"text":"Still editable as a short post."})

    def test_migration_failure_rolls_back_feature_schema_and_retries_safely(self):
        with tempfile.TemporaryDirectory() as folder:
            with patch("src.db.migrate_newsletter"):db=Database(Path(folder)/"rollback.sqlite3")
            with db.connect() as con:before=fingerprint(con)
            with patch.object(news,"STATEMENTS",news.STATEMENTS[:3]+["SELECT invalid_migration_column"]):
                with self.assertRaises(sqlite3.OperationalError):
                    with db.connect() as con:news.migrate(con)
            with db.connect() as con:self.assertEqual(fingerprint(con),before)
            with db.connect() as con:news.migrate(con)
            with db.connect() as con:news.migrate(con)
