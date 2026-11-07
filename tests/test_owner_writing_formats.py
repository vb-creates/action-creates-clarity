"""Actual guarded owner routes; synthetic databases and explicit mock transports only."""
import copy
import json
import unittest
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import Mock, patch

import test_owner_routing as fixtures
from test_long_posts import PASSAGES
from test_native_writing import output as short_output
from src import processing, writing_long, newsletter
from src.owner_config import digest
from src.owner_database import schema_digest
from src.owner_routes import make_owner_handler
from src.storage_owners import OwnerRegistry
from src.shared_writing import fingerprint
from src.writing_conversations import ConversationWritingSources
from src.writing_format_storage import readiness, SHORT_TABLES, LONG_TABLES, NEWSLETTER_TABLES
from src.writing_native import text_hash
from src.writing_evaluation import AttemptLedger
from src.writing_long_evaluation import LongEvaluation, LongPolicy
from src.newsletter_evaluation import NewsletterEvaluation, NewsletterPolicy
from test_writing_evaluation import FakeConnection


class OwnerWritingFormatsTests(unittest.TestCase):
    def setUp(self):
        self.fixture=fixtures.OwnerRoutingTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.db=self.fixture.databases["early"]
        self.short=Mock(side_effect=short_output)
        self.long=Mock(side_effect=writing_long.scripted)
        self.news=Mock(side_effect=newsletter.scripted)

    def request(self,path,method="GET",data=None,owner="early"):
        return self.fixture.request(path,owner,method,data)

    def repin(self,permissions=None):
        spec=next(s for s in self.fixture.manifest["owners"] if s["id"]=="early")
        path=Path(spec["receipt"])
        receipt=json.loads(path.read_text(encoding="utf8"))
        with self.db.connect() as con:receipt["schema_sha256"]=schema_digest(con)
        if permissions is not None:receipt["permissions"]=permissions
        receipt["receipt_sha256"]=digest({k:v for k,v in receipt.items() if k!="receipt_sha256"})
        path.write_text(json.dumps(receipt),encoding="utf8")
        spec["receipt_sha256"]=receipt["receipt_sha256"]
        registry=OwnerRegistry.open_approved(self.fixture.manifest)
        self.addCleanup(registry.owners["history"].db._readonly_pin.close)
        self.fixture.registry=registry
        self.handler()
        return registry

    def handler(self,mocked=True):
        kwargs={"writing_mock_provider":self.short,"long_mock_provider":self.long,"newsletter_mock_provider":self.news} if mocked else {}
        self.fixture.host.RequestHandlerClass=make_owner_handler(self.fixture.registry,**kwargs)

    def install(self,include_news=True):
        with self.db.connect() as con:
            before=fingerprint(con)
            writing_long.migrate(con)
            if include_news:newsletter.migrate(con)
            after=fingerprint(con)
            self.assertEqual(after["user_version"],9)
            self.assertEqual(after["integrity"],["ok"])
            self.assertEqual(after["foreign_keys"],[])
            for name,value in before["tables"].items():
                if name!="posts_storage_features":self.assertEqual(after["tables"][name],value)
            for name,value in before["objects"].items():self.assertEqual(after["objects"][name],value)
        self.repin()

    def seed_sources(self,count=3):
        native=self.fixture.registry.owners["early"].native
        self.sources=[]
        for i in range(count):
            identifier="shared-native-id" if i==0 else "format-brain-"+str(i)
            if i: native.create_brain_dump_thread({"id":identifier,"date":"2026-10-20","title":"Synthetic saved source "+str(i)})
            texts=PASSAGES if i==0 else [PASSAGES[i%3]+"\n\n"+PASSAGES[(i+1)%3]]
            for text in texts:processing.submit_conversation_turn(native,identifier,text,"text")
            # Explicit synthetic fixture time, never an operation exposed by the app.
            with self.db.connect() as con:
                con.execute("UPDATE conversation_sessions SET created_at=? WHERE id=?",
                    ((datetime.now(timezone.utc)-timedelta(days=4)).isoformat(),identifier))
            code,view,_=self.request("/api/brain-dump/threads/"+identifier)
            self.assertEqual(code,200)
            code,source,_=self.request("/api/posts/brain-dumps/"+identifier+"/permission","POST",
                {"revision":0,"allow_content":True,"reviewed_source_hash":view["posts_source_review"]["source_hash"]})
            self.assertEqual(code,200)
            self.sources.append(source)
        return self.sources

    def source_input(self,source,short=False):
        turns=source["turns"][-3:] if source["id"]=="shared-native-id" else source["turns"]
        return {"type":"brain_dump_conversation","conversation_id":source["id"],
                "authorization_revision":source["permission"]["revision"],"preference_revision":None,
                "selections":[{"turn_id":t["id"],"start":0,"end":min(150,len(t["text"])) if short else len(t["text"]),
                    "expected_text_sha256":text_hash(t["text"])} for t in turns]}

    def inputs(self,format,stage="topics",parent=None):
        data={"guidance":"Keep my uncertainty and actual words.","stage":stage,
              "topic_batch_id":parent["id"] if parent else None,
              "topic_id":parent["output"]["topics"][1]["id"] if parent else None}
        if format=="long":data["source"]=self.source_input(self.sources[0])
        else:data.update(sources=[self.source_input(s) for s in self.sources],preference_revision=None)
        return data

    def generate(self,format,data,identifier,external=False):
        prepare="/api/posts/brain-dumps/shared-native-id/long-posts/prepare" if format=="long" else "/api/newsletter/prepare"
        code,context,_=self.request(prepare,"POST",data)
        self.assertEqual(code,200,context)
        self.current_context=context
        endpoint="/api/long-posts" if format=="long" else "/api/newsletter"
        code,result,_=self.request(endpoint,"POST",{**copy.deepcopy(data),"request_id":identifier,
                "context_sha256":context["context_sha256"],"allow_external":external})
        self.assertEqual(code,200,result)
        return result

    def assert_editor(self,batch,format):
        path="/api/writing/"+batch["items"][0]["draft_id"]
        code,draft,_=self.request(path)
        self.assertEqual(code,200);self.assertEqual(draft["format"],format)
        snapshot=copy.deepcopy(draft["source_snapshot"])
        self.assertEqual(draft["candidate_mode"],"offline")
        text=draft["text"]+"\n\nA saved synthetic editorial correction."
        code,saved,_=self.request(path,"PATCH",{"revision":1,"text":text})
        self.assertEqual(code,200);self.assertEqual(saved["revision"],2)
        self.assertEqual(self.request(path,"PATCH",{"revision":1,"text":"Stale"})[0],409)
        code,duplicate,_=self.request(path+"/duplicate","POST",{"revision":2})
        self.assertEqual(code,201);self.assertEqual(duplicate["text"],text)
        self.assertEqual(duplicate["duplicated_from"],draft["id"])
        self.assertEqual(duplicate["source_snapshot"],snapshot)
        self.assertEqual(self.request(path,owner="later")[0],404)
        self.repin()
        self.assertEqual(self.request(path)[1]["text"],text)
        self.assertEqual(self.request(path)[1]["source_snapshot"],snapshot)
        self.assertEqual(self.request("/api/writing/"+duplicate["id"])[1]["text"],text)
        exported=self.request("/api/export")[1]["writing_drafts"]
        self.assertTrue(any(d["id"]==draft["id"] and d["source_snapshot"]==snapshot for d in exported))
        return draft

    def test_incomplete_or_unversioned_format_contract_never_advertises_ready(self):
        features={"conversation_writing":1,"long_posts":1,"newsletter":1}
        tables=SHORT_TABLES|LONG_TABLES|NEWSLETTER_TABLES
        self.assertEqual(readiness(tables,features),{"short":True,"long":True,"newsletter":True})
        for table in tables:
            state=readiness(tables-{table},features)
            self.assertFalse(state["newsletter"])
            if table in LONG_TABLES:self.assertFalse(state["long"])
        for feature in features:
            missing={k:v for k,v in features.items() if k!=feature}
            self.assertFalse(readiness(tables,missing)["newsletter"])
        cap=self.request("/api/capabilities")[1]
        self.assertFalse(cap["long_storage"]);self.assertFalse(cap["newsletter_storage"])
        for path in ("/api/long-posts","/api/newsletter","/api/newsletter/prepare"):
            self.assertEqual(self.request(path,"POST",{})[0],403)

    def test_additive_format_contracts_preserve_v9_existing_records_and_scope(self):
        self.install()
        cap=self.request("/api/capabilities")[1]
        self.assertTrue(cap["long_storage"]);self.assertTrue(cap["newsletter_storage"])
        self.assertFalse(cap["reading"]);self.assertFalse(cap["build_mutations"])
        self.assertEqual(self.fixture.registry.owners["early"].permissions,{"native_write","writing_write"})
        with self.db.connect() as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM long_post_batches").fetchone()[0],0)
            self.assertEqual(con.execute("SELECT COUNT(*) FROM newsletter_batches").fetchone()[0],0)
        self.long.assert_not_called();self.news.assert_not_called()

    def test_long_topics_choice_draft_editor_restart_and_same_owner_provenance(self):
        self.install();self.seed_sources(1)
        self.assertEqual(self.request("/api/posts/brain-dumps/shared-native-id/long-posts")[1]["batches"],[])
        self.long.assert_not_called()
        bad=self.inputs("long","draft",{"id":"missing","output":{"topics":[{}, {"id":"invented"}]}})
        self.assertEqual(self.request("/api/posts/brain-dumps/shared-native-id/long-posts/prepare","POST",bad)[0],400)
        parent=self.generate("long",self.inputs("long"),"long-topics")
        self.assertEqual(parent["status"],"complete");self.assertEqual(len(parent["output"]["topics"]),3)
        self.assertEqual(parent["items"],[])
        self.assertEqual(self.request("/api/long-posts/"+parent["id"])[0],200)
        self.assertEqual(self.long.call_count,1)
        batch=self.generate("long",self.inputs("long","draft",parent),"long-draft")
        self.assertEqual(batch["status"],"complete");self.assertEqual(len(batch["items"]),1)
        self.generate("long",self.inputs("long","draft",parent),"long-draft")
        self.assertEqual(self.long.call_count,2)
        draft=self.assert_editor(batch,"long_post")
        self.assertEqual(draft["conversation_id"],"shared-native-id")
        self.assertEqual(draft["source_snapshot"]["selected_topic"]["id"],parent["output"]["topics"][1]["id"])

    def test_newsletter_due_three_distinct_sources_topic_choice_draft_and_persistence(self):
        self.install();self.seed_sources()
        state=self.request("/api/newsletter")[1]
        self.assertTrue(state["ready"]);self.assertEqual(state["eligible_count"],3)
        self.news.assert_not_called()
        parent=self.generate("news",self.inputs("news"),"news-topics")
        self.assertEqual(parent["status"],"complete");self.assertEqual(len(parent["output"]["topics"]),3)
        self.assertTrue(self.request("/api/newsletter")[1]["cycle_due"])
        batch=self.generate("news",self.inputs("news","draft",parent),"news-draft")
        self.assertEqual(batch["status"],"complete");self.assertEqual(len(batch["items"]),1)
        draft=self.assert_editor(batch,"newsletter")
        self.assertEqual({s["conversation_id"] for s in draft["source_snapshot"]["sources"]},{s["id"] for s in self.sources})
        self.assertFalse(self.request("/api/newsletter")[1]["cycle_due"])
        # Identical retry after cycle advance returns the same issue, with no provider call.
        request=copy.deepcopy(batch["request"])
        request.update(request_id=batch["id"],context_sha256=batch["request_hash"],allow_external=False)
        self.assertEqual(self.request("/api/newsletter","POST",request)[1]["id"],batch["id"])
        self.assertEqual(self.news.call_count,2)
        self.assertEqual(self.request("/api/newsletter/"+batch["id"])[0],200)

    def test_newsletter_both_conditions_and_distinct_conversation_minimum_are_enforced(self):
        self.install();self.seed_sources(1)
        state=self.request("/api/newsletter")[1]
        self.assertEqual(state["eligible_count"],1);self.assertTrue(state["cycle_due"]);self.assertFalse(state["ready"])
        self.assertEqual(self.request("/api/newsletter/prepare","POST",self.inputs("news"))[0],409)
        self.news.assert_not_called()
        # Three whole messages in this one source still count as one Brain Dump.
        self.assertGreaterEqual(len(self.sources[0]["turns"]),3)

    def test_no_scope_no_owner_or_wrong_owner_never_generates(self):
        self.install();self.seed_sources()
        for owner in (None,"history","later","writing"):
            for path in ("/api/long-posts","/api/newsletter","/api/newsletter/prepare"):
                self.assertEqual(self.request(path,"POST",{},owner=owner)[0],403)
        self.repin(permissions=["native_write"])
        for path in ("/api/long-posts","/api/newsletter","/api/newsletter/prepare"):
            self.assertEqual(self.request(path,"POST",{})[0],403)
        self.long.assert_not_called();self.news.assert_not_called()

    def test_default_host_rejects_paid_generation_before_any_batch_or_draft_write(self):
        self.install();self.seed_sources()
        self.handler(mocked=False)
        before=self.fixture.state()
        for path in ("/api/long-posts","/api/newsletter","/api/writing-generation"):
            self.assertEqual(self.request(path,"POST",{"allow_external":True})[0],403)
        self.assertEqual(self.fixture.state(),before)
        self.long.assert_not_called();self.news.assert_not_called();self.short.assert_not_called()

    def test_revoked_or_corrected_source_cannot_dispatch_prepared_formats(self):
        self.install();self.seed_sources()
        routes=(("long","/api/long-posts","/api/posts/brain-dumps/shared-native-id/long-posts/prepare"),
                ("news","/api/newsletter","/api/newsletter/prepare"))
        for change in ("revoke","correction"):
            pending=[]
            for format,path,prepare in routes:
                inputs=self.inputs(format)
                code,context,_=self.request(prepare,"POST",inputs);self.assertEqual(code,200)
                pending.append((path,{**inputs,"request_id":format+"-"+change,
                    "context_sha256":context["context_sha256"],"allow_external":False}))
            if change=="revoke":
                self.request("/api/posts/brain-dumps/shared-native-id/permission","POST",{"revision":1,"allow_content":False})
            else:
                processing.submit_conversation_turn(self.fixture.registry.owners["early"].native,
                    "shared-native-id","A newer synthetic correction.","text")
            for path,data in pending:self.assertIn(self.request(path,"POST",data)[0],(400,409))
            if change=="revoke":
                view=self.request("/api/brain-dump/threads/shared-native-id")[1]
                self.request("/api/posts/brain-dumps/shared-native-id/permission","POST",{"revision":2,"allow_content":True,
                    "reviewed_source_hash":view["posts_source_review"]["source_hash"]})
                self.sources[0]=self.request("/api/posts/brain-dumps/shared-native-id")[1]
        self.long.assert_not_called();self.news.assert_not_called()

    def test_revocation_during_long_topic_response_discards_output(self):
        self.install();self.seed_sources()
        def revoke(stage,source,guidance,topic):
            result=writing_long.scripted(stage,source,guidance,topic)
            ConversationWritingSources(self.fixture.registry.owners["early"].db).authorize("shared-native-id",{"revision":1,"allow_content":False})
            return result
        self.long.side_effect=revoke
        batch=self.generate("long",self.inputs("long"),"long-revoked")
        self.assertEqual(batch["status"],"failed");self.assertEqual(batch["items"],[])
        self.assertIsNone(batch["output"])
        self.assertEqual(self.request("/api/writing")[1],[])

    def test_three_formats_share_existing_source_permissions_history_and_editor(self):
        self.install();self.seed_sources()
        data={"source":self.source_input(self.sources[0],short=True),"guidance":"Keep actual wording."}
        code,context,_=self.request("/api/posts/brain-dumps/shared-native-id/prepare-writing","POST",data)
        self.assertEqual(code,200)
        code,batch,_=self.request("/api/writing-generation","POST",{**data,"request_id":"short-format","context_sha256":context["context_sha256"],"allow_external":False})
        self.assertEqual(code,200);self.assertEqual(batch["status"],"complete");self.assertEqual(len(batch["items"]),3)
        parent=self.generate("long",self.inputs("long"),"all-long-topics")
        self.generate("long",self.inputs("long","draft",parent),"all-long-draft")
        parent=self.generate("news",self.inputs("news"),"all-news-topics")
        self.generate("news",self.inputs("news","draft",parent),"all-news-draft")
        drafts=self.request("/api/writing")[1]
        self.assertEqual({d["format"] for d in drafts},{"x","long_post","newsletter"})
        self.assertEqual(len(drafts),5)
        self.assertTrue(all(d["candidate_mode"]=="offline" for d in drafts))
        self.assertEqual(self.request("/api/writing",owner="later")[1],[])

    def test_revocation_during_newsletter_response_preserves_sources_without_saving_issue(self):
        self.install();self.seed_sources()
        parent=self.generate("news",self.inputs("news"),"withdraw-news-topics")
        def revoke(stage,sources,guidance,topic):
            result=newsletter.scripted(stage,sources,guidance,topic)
            ConversationWritingSources(self.fixture.registry.owners["early"].db).authorize("format-brain-1",{"revision":1,"allow_content":False})
            return result
        self.news.side_effect=revoke
        result=self.generate("news",self.inputs("news","draft",parent),"withdraw-news-draft")
        self.assertEqual(result["status"],"failed");self.assertEqual(result["items"],[])
        self.assertIsNone(result["output"])
        self.assertEqual(self.request("/api/writing")[1],[])
        self.assertEqual(self.request("/api/newsletter")[1]["eligible_count"],2)

    def test_newsletter_cycle_and_duplicate_source_rejection_through_owner_routes(self):
        self.install();self.seed_sources()
        recent=(datetime.now(timezone.utc)-timedelta(hours=71)).isoformat()
        with self.db.connect() as con:con.execute("UPDATE conversation_sessions SET created_at=?",(recent,))
        state=self.request("/api/newsletter")[1]
        self.assertEqual(state["eligible_count"],3);self.assertFalse(state["cycle_due"]);self.assertFalse(state["ready"])
        self.assertEqual(self.request("/api/newsletter/prepare","POST",self.inputs("news"))[0],409)
        due=(datetime.now(timezone.utc)-timedelta(hours=73)).isoformat()
        with self.db.connect() as con:con.execute("UPDATE conversation_sessions SET created_at=?",(due,))
        data=self.inputs("news");data["sources"]=[data["sources"][0]]*3
        self.assertEqual(self.request("/api/newsletter/prepare","POST",data)[0],400)
        self.news.assert_not_called()

    def test_insufficient_newsletter_material_retains_outline_and_questions_without_fake_issue(self):
        self.install();self.seed_sources()
        self.news.side_effect=lambda *args:{"outcome":"insufficient","explanation":"The chosen sources leave an open question.",
            "outline":["Compare the actual observations."],"questions":["What did you observe next?"],"topics":[]}
        result=self.generate("news",self.inputs("news"),"insufficient-news")
        self.assertEqual(result["status"],"insufficient");self.assertEqual(result["items"],[])
        self.assertEqual(result["output"]["outline"],["Compare the actual observations."])
        self.assertEqual(result["output"]["questions"],["What did you observe next?"])
        self.assertEqual(self.request("/api/writing")[1],[])
        self.assertTrue(self.request("/api/newsletter")[1]["cycle_due"])

    def evaluation(self,format,armed=True,db=None):
        db=db or self.fixture.registry.owners["early"].db
        policy=LongPolicy if format=="long" else NewsletterPolicy
        adapter=LongEvaluation if format=="long" else NewsletterEvaluation
        limits={"topics":1200,"draft":4000} if format=="long" else {"topics":1800,"draft":6000}
        ledgers={stage:AttemptLedger(self.fixture.folder/(format+"-"+stage+".sqlite3"),
                    policy(stage=stage,max_output_tokens=limit)) for stage,limit in limits.items()}
        credential=Mock(return_value="fictional-fixture-only")
        connections=[]
        def factory():
            class Channel(FakeConnection):
                def request(channel,method,path,*,body,headers):
                    context=self.current_context
                    result=(writing_long.scripted(context["stage"],context["source"],context["guidance"],context["selected_topic"])
                        if format=="long" else newsletter.scripted(context["stage"],context["sources"],context["guidance"],context["selected_topic"]))
                    channel.reply={"model":"gpt-6.1-sol","status":"completed",
                        "usage":{"input_tokens":1100,"output_tokens":800,"total_tokens":1900},
                        "output":[{"type":"message","content":[{"type":"output_text","text":json.dumps(result)}]}]}
                    super().request(method,path,body=body,headers=headers)
            channel=Channel({});connections.append(channel);return channel
        evaluation=adapter(db,ledgers,armed=armed,credentials=credential,connection_factory=factory)
        return evaluation,ledgers,credential,connections

    def test_owner_bound_real_adapters_use_fake_https_exact_consent_and_independent_stage_budgets(self):
        self.install();self.seed_sources()
        with patch("src.writing_evaluation.Policy.is_current",return_value=True):
            long_eval,long_ledgers,long_key,long_channels=self.evaluation("long")
            news_eval,news_ledgers,news_key,news_channels=self.evaluation("news")
            self.fixture.host.RequestHandlerClass=make_owner_handler(self.fixture.registry,
                long_evaluations={"early":long_eval},newsletter_evaluations={"early":news_eval})
            for format,path,prepare,ledgers,channels in (
                ("long","/api/long-posts","/api/posts/brain-dumps/shared-native-id/long-posts/prepare",long_ledgers,long_channels),
                ("news","/api/newsletter","/api/newsletter/prepare",news_ledgers,news_channels)):
                inputs=self.inputs(format)
                code,context,_=self.request(prepare,"POST",inputs);self.assertEqual(code,200)
                data={**inputs,"request_id":format+"-ai-topics","context_sha256":context["context_sha256"],"allow_external":False}
                self.assertEqual(self.request(path,"POST",data)[0],400)
                self.assertEqual(sum(l.used() for l in ledgers.values()),0)
                parent=self.generate(format,inputs,format+"-ai-topics",external=True)
                self.assertEqual(parent["status"],"complete",parent)
                result=self.generate(format,self.inputs(format,"draft",parent),format+"-ai-draft",external=True)
                self.assertEqual(result["status"],"complete",result)
                self.assertEqual(len(channels),2)
                self.assertEqual(result["evaluation"]["usage"]["output_tokens"],800)
                self.assertEqual([l.used() for l in ledgers.values()],[1,1])
                draft=self.request("/api/writing/"+result["items"][0]["draft_id"])[1]
                self.assertEqual(draft["candidate_mode"],"ai")
                self.assertEqual(draft["source_type"],"brain_dump_conversation" if format=="long" else "brain_dump_collection")
                wire=json.loads(channels[-1].requests[0][2])
                self.assertEqual(wire,self.current_context["evaluation"]["provider_request"])
                self.assertFalse(wire["store"])
                self.assertNotIn("EARLY_ONLY_WORDS",channels[-1].requests[0][2].decode())
                self.assertNotIn("LATER_ONLY_WORDS",channels[-1].requests[0][2].decode())
            self.assertEqual(long_key.call_count,2);self.assertEqual(news_key.call_count,2)

    def test_provider_binding_rejects_wrong_owner_or_mock_mixing_before_dispatch(self):
        self.install();self.seed_sources()
        evaluation,ledgers,key,channels=self.evaluation("long",armed=False,
            db=self.fixture.registry.owners["later"].db)
        with self.assertRaises(ValueError):make_owner_handler(self.fixture.registry,long_evaluations={"early":evaluation})
        with self.assertRaises(ValueError):make_owner_handler(self.fixture.registry,long_evaluations={"unknown":evaluation})
        with self.assertRaises(ValueError):make_owner_handler(self.fixture.registry,long_mock_provider=self.long,
            long_evaluations={"early":evaluation})
        key.assert_not_called();self.assertEqual(channels,[])
        self.assertEqual(sum(l.used() for l in ledgers.values()),0)

    def test_explicit_unarmed_owner_adapter_never_uses_even_fixture_credentials_or_transport(self):
        self.install();self.seed_sources(1)
        with patch("src.writing_evaluation.Policy.is_current",return_value=True):
            evaluation,ledgers,key,channels=self.evaluation("long",armed=False)
            self.fixture.host.RequestHandlerClass=make_owner_handler(self.fixture.registry,long_evaluations={"early":evaluation})
            availability=self.request("/api/posts/brain-dumps/shared-native-id/long-posts")[1]["availability"]
            self.assertFalse(availability["available"])
            result=self.generate("long",self.inputs("long"),"unarmed-owner",external=True)
            self.assertEqual(result["status"],"unavailable")
            key.assert_not_called();self.assertEqual(channels,[])
            self.assertEqual(sum(l.used() for l in ledgers.values()),0)
