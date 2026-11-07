"""Production TODAY selection path; synthetic sources, owners and fake transport only."""
import copy
import hashlib
import json
import unittest
from datetime import datetime, timezone, timedelta
from types import SimpleNamespace
from unittest.mock import patch

import test_native_ai as native_fixtures
from src import local_git_adapter as git
from src.native_ai import NativeAI, canonical
from src.owner_config import digest, load_json
from src.today_project_context import TodayContextSelection, load_project_evidence, ProjectContextEnvelope


class TodaySelectionTests(unittest.TestCase):
    def setUp(self):
        self.f=native_fixtures.NativeAITests();self.f.setUp();self.addCleanup(self.f.doCleanups)
        self.now=datetime.now(timezone.utc);self.root=self.f.folder
        (self.root/"docs").mkdir();self.document=self.root/"docs/report.md"
        self.document.write_text("Synthetic implementation report. No actual acceptance claimed.",encoding="utf8")
        self.plan={"version":1,"kind":"today_context_selection","owner":"native","manifest_sha256":"a"*64,
            "project_owner":"history","project_id":"acc-fixture","authorization_revision":3,
            "expires_at":(self.now+timedelta(hours=1)).isoformat(),"max_age_seconds":300,"git_grant":None,
            "documents":[{"id":"report","source_ref":"docs/report.md","source_sha256":hashlib.sha256(self.document.read_bytes()).hexdigest(),
                "summary":"Editor persistence checks were reported passing; real usefulness is unknown.",
                "reported_at":(self.now-timedelta(days=2)).isoformat()}],"unknowns":["No independently verified business outcomes."]}
        self.plan_path=self.root/"today-plan.json"
        self.install()

    def install(self):
        self.plan_path.write_text(json.dumps(self.plan),encoding="utf8")
        self.selection=TodayContextSelection(self.plan,digest(self.plan),self.plan["manifest_sha256"],source_root=self.root,
            plan_reader=lambda:load_json(self.plan_path),clock=lambda:self.now)
        self.f.service.project_evidence=self.selection

    def add_git(self):
        self.plan["git_grant"]={"version":1,"source_id":"synthetic-git","project_owner":"history","project_id":"acc-fixture",
            "consumer_owner":"native","manifest_sha256":"a"*64,"authorization_revision":3,
            "repository_path":str(self.root/"synthetic-work"),"git_dir":str(self.root/"synthetic-common/worktrees/fixture"),
            "common_dir":str(self.root/"synthetic-common"),"purpose":"today_project_context",
            "scopes":["repository_metadata","working_tree_status"],
            "identities":{k:["1","2"] for k in ("repository","git_file","git_dir","common_dir")},
            "pointer_hashes":{k:"b"*64 for k in ("git_file","commondir","gitdir")}}
        self.install()

    def fake_capture(self,grant,check,*,hash_and_date_only):
        self.assertTrue(hash_and_date_only);self.assertTrue(check(grant.binding()))
        evidence={"repository":{"branch":"synthetic-current","detached_head":False,"head_commit":"d"*40,
            "latest_commit":{"hash":"d"*40,"timestamp":(self.now-timedelta(days=5)).isoformat()}},
            "working_tree":{"detection":"tracked_index_and_filesystem_metadata","clean":True,"change_count":0,
                "excluded_change_count":0,"excluded_tracked_path_count":0,"changes":[],"changes_omitted":0}}
        return {"provenance":{**{k:grant._value[k] for k in ("source_id","project_owner","project_id","consumer_owner","manifest_sha256","authorization_revision")},
            "observed_at":self.now.isoformat(),"captured_at":self.now.isoformat(),"evidence_sha256":digest(evidence),
            "grant_sha256":grant.sha256,"metadata_binding_sha256":"c"*64},"evidence":evidence}

    def prepare(self,identity="selected",**extra):
        return self.f.service.prepare(self.f.owner,"one",{"client_request_id":identity,"text":"  What have we built?\nWhat next?",
            "input_method":"text","project_context_plan_sha256":self.selection.sha256,**extra})

    def test_factory_and_status_never_collect_or_read_document_bodies(self):
        with patch.object(git,"collect_authorized_linked_git",side_effect=AssertionError("No collection")), \
                patch("src.today_context.verify_document_references",side_effect=AssertionError("No document read")):
            selection=load_project_evidence(self.plan,digest(self.plan),"a"*64,source_root=self.root,plan_reader=lambda:copy.deepcopy(self.plan))
            self.assertIsInstance(selection,TodayContextSelection)
            self.assertEqual(selection.option(self.f.owner)["plan_sha256"],digest(self.plan))
            self.assertIsNone(selection.option(SimpleNamespace(id="other")))
            self.f.service.project_evidence=selection
            self.assertIsNotNone(self.f.service.status(self.f.owner)["project_evidence"])
            p=self.f.prepare();self.assertNotIn("project_evidence",p["context"])
        self.f.key.assert_not_called();self.assertEqual(self.f.calls,[])

    def test_document_reports_reach_actual_request_and_saved_provenance_without_becoming_current_facts(self):
        p=self.prepare();e=p["context"]["project_evidence"]
        self.assertEqual(e["categories"]["reported_implementation"],["report:report"])
        self.assertEqual(e["categories"]["founder_confirmed_decisions"],[])
        self.assertEqual(e["entries"][0]["freshness"],"historical_or_stale")
        self.assertEqual(e["entries"][0]["observed_at"],self.plan["documents"][0]["reported_at"])
        self.assertEqual(e["entries"][0]["origin"]["document_sha256"],self.plan["documents"][0]["source_sha256"])
        wire=p["request_json"].encode();self.assertEqual(hashlib.sha256(wire).hexdigest(),p["ticket"]["request_sha256"])
        self.assertEqual(len(wire),p["request_bytes"]);self.f.key.assert_not_called()
        saved=self.f.send(p)["conversation"]
        self.assertEqual(saved["turns"][-1]["response_diagnostic"]["project_evidence"],e)
        self.assertNotIn("UNRELATED_PRIVATE_SENTINEL",canonical(self.f.calls))

    def test_reopening_prepared_review_never_reads_git_or_documents_and_send_still_validates(self):
        self.add_git()
        with patch.object(git,"collect_authorized_linked_git",side_effect=self.fake_capture), \
                patch.object(git,"revalidate_linked_git_snapshot",return_value=True):
            p=self.prepare()
        with patch.object(git,"collect_authorized_linked_git",side_effect=AssertionError("Page capture")), \
                patch.object(git,"revalidate_linked_git_snapshot",side_effect=AssertionError("Page Git read")), \
                patch("src.today_context.verify_document_references",side_effect=AssertionError("Page document read")):
            restored=self.f.service.preview(self.f.owner,p["ticket"],review_only=True)
            self.assertEqual(restored["request_json"],p["request_json"])
        self.document.write_text("Changed after review",encoding="utf8")
        with patch.object(git,"revalidate_linked_git_snapshot",return_value=True):
            with self.assertRaises(PermissionError):self.f.send(p)
        with self.assertRaises(BlockingIOError):self.f.service.preview(self.f.owner,p["ticket"],review_only=True)
        self.f.key.assert_not_called()

    def test_selected_git_capture_is_once_per_request_with_distinct_dated_report_and_stable_hash(self):
        self.add_git()
        with patch.object(git,"collect_authorized_linked_git",side_effect=self.fake_capture) as collect, \
                patch.object(git,"revalidate_linked_git_snapshot",return_value=True) as validate:
            p=self.prepare();again=self.prepare()
            self.assertEqual(p["ticket"],again["ticket"]);self.assertEqual(collect.call_count,1)
            e=p["context"]["project_evidence"]
            self.assertEqual(len(e["categories"]["observed_git_state"]),1)
            self.assertEqual(e["categories"]["reported_implementation"],["report:report"])
            self.assertNotIn("codex",[s["kind"] for s in e["sources"]])
            self.f.send(p);self.assertEqual(collect.call_count,1);self.assertGreater(validate.call_count,0)
            self.assertNotIn(str(self.root),p["request_json"])

    def test_wrong_plan_owner_revision_and_extra_request_fields_fail_before_capture(self):
        with patch.object(git,"collect_authorized_linked_git") as collect:
            with self.assertRaises(PermissionError):self.prepare(project_context_plan_sha256="0"*64)
            with self.assertRaises(ValueError):self.prepare(project_evidence_sha256="0"*64)
            with self.assertRaises(ValueError):self.prepare(repository_path="unapproved")
            with self.assertRaises(PermissionError):self.selection.capture_selection(SimpleNamespace(id="other"),self.selection.sha256)
            collect.assert_not_called()
        self.assertEqual(self.f.native.get_conversation("one")["turns"],[])
        self.add_git();changed=copy.deepcopy(self.plan);changed["git_grant"]["authorization_revision"]+=1
        with self.assertRaises(PermissionError):TodayContextSelection(changed,digest(changed),"a"*64,source_root=self.root,plan_reader=lambda:changed)

    def test_expired_git_blocks_send_then_explicit_retry_reuses_saved_user_turn(self):
        self.add_git()
        with patch.object(git,"collect_authorized_linked_git",side_effect=self.fake_capture) as collect, \
                patch.object(git,"revalidate_linked_git_snapshot",return_value=True):
            p=self.prepare();self.now+=timedelta(seconds=301)
            with self.assertRaises(BlockingIOError):self.f.send(p)
            self.f.key.assert_not_called();self.assertEqual(len(self.f.native.get_conversation("one")["turns"]),1)
            self.f.service.revoke(self.f.owner,"one",{"ticket_id":p["ticket"]["id"]})
            retry=self.f.service.prepare(self.f.owner,"one",{"client_request_id":"retry-selected","retry":True,
                "project_context_plan_sha256":self.selection.sha256})
            self.assertEqual(len(retry["conversation"]["turns"]),1);self.assertEqual(collect.call_count,2)
            self.assertEqual(retry["conversation"]["turns"][0]["text"],"  What have we built?\nWhat next?")

    def test_changed_document_or_source_authority_blocks_send_without_key_access(self):
        p=self.prepare();self.document.write_text("Changed since review",encoding="utf8")
        with self.assertRaises(PermissionError):self.f.send(p)
        self.f.key.assert_not_called()
        self.plan_path.unlink();self.assertIsNone(self.selection.option(self.f.owner))
        with self.assertRaises((PermissionError,BlockingIOError)):self.selection.selected(self.f.owner,p["ticket"]["project_evidence_sha256"])
        self.assertEqual(len(self.f.native.get_conversation("one")["turns"]),1)

    def test_inflight_source_change_discards_reply_and_preserves_exact_words(self):
        p=self.prepare()
        def transport(wire,fence):
            with fence():pass
            self.plan["authorization_revision"]+=1;self.plan_path.write_text(json.dumps(self.plan),encoding="utf8")
            return self.f.raw()
        self.f.service.transport=transport
        with self.assertRaises(RuntimeError):self.f.send(p)
        self.assertEqual(len(self.f.native.get_conversation("one")["turns"]),1)
        with self.f.ledger.locked() as state:self.assertEqual(self.f.ledger.used(state),1)

    def test_restart_loses_only_ephemeral_context_and_never_recaptures_or_resends(self):
        p=self.prepare();replacement=load_project_evidence(self.plan,digest(self.plan),"a"*64,source_root=self.root,
            plan_reader=lambda:load_json(self.plan_path))
        self.f.service.project_evidence=replacement
        with patch.object(git,"collect_authorized_linked_git") as collect:
            with self.assertRaises(BlockingIOError):self.f.service.preview(self.f.owner,p["ticket"])
            with self.assertRaises(BlockingIOError):self.f.send(p)
            collect.assert_not_called()
        self.f.service.revoke(self.f.owner,"one",{"ticket_id":p["ticket"]["id"]})
        self.assertEqual(self.f.native.get_conversation("one")["status"],"response_failed")
        self.assertEqual(len(self.f.native.get_conversation("one")["turns"]),1);self.f.key.assert_not_called()

    def test_capture_failure_preserves_saved_words_and_does_not_leave_a_prepared_request(self):
        self.add_git()
        with patch.object(git,"collect_authorized_linked_git",side_effect=RuntimeError("Synthetic unavailable source")) as collect:
            with self.assertRaises(RuntimeError):self.prepare()
            with self.assertRaises(BlockingIOError):self.prepare()
            self.assertEqual(collect.call_count,1)
        v=self.f.native.get_conversation("one");self.assertEqual(v["status"],"response_failed")
        self.assertEqual(v["turns"][0]["text"],"  What have we built?\nWhat next?");self.f.key.assert_not_called()

    def test_report_cannot_smuggle_founder_approval_or_codex_activity(self):
        p=self.prepare();e=copy.deepcopy(self.selection._envelopes[p["ticket"]["project_evidence_sha256"]]._value)
        e["records"][0]["kind"]="founder_decision"
        with self.assertRaises((ValueError,PermissionError)):
            ProjectContextEnvelope(e,check_source=lambda _:True,check_record=lambda *_:True,clock=lambda:self.now)
        for field,value in (("codex_threads",["historical-thread"]),("git_grant",{"paths":"arbitrary"})):
            changed=copy.deepcopy(self.plan);changed[field]=value
            with self.assertRaises((ValueError,PermissionError)):
                TodayContextSelection(changed,digest(changed),"a"*64,source_root=self.root,plan_reader=lambda:changed)

    def test_actual_collector_on_disposable_linked_repo_through_native_prepare(self):
        import test_linked_git_context as fixtures
        f=fixtures.LinkedGitTests();f.setUp();self.addCleanup(f.doCleanups)
        self.plan["git_grant"]={**f.value,"consumer_owner":"native"};self.install()
        # Actual collector timestamps use the system UTC clock, independently of fixture time.
        self.selection.clock=lambda:datetime.now(timezone.utc)
        with patch.object(git,"collect_authorized_linked_git",wraps=git.collect_authorized_linked_git) as collect:
            p=self.prepare();self.assertEqual(collect.call_count,1)
            evidence=p["context"]["project_evidence"]["entries"][0]
            self.assertEqual(evidence["data"]["repository"]["branch"],"current")
            self.assertEqual(set(evidence["data"]["repository"]["latest_commit"]),{"hash","timestamp"})
            self.assertNotIn("Synthetic initial observation",p["request_json"])
            self.assertEqual(self.f.calls,[]);self.f.key.assert_not_called()

    def test_guarded_launcher_injects_selection_without_startup_collection(self):
        import io
        from contextlib import redirect_stdout
        import test_owner_routing as fixtures
        from tools import private_acc
        from src.native_ai import Policy, AllowanceLedger
        from src.storage_owners import OwnerRegistry
        f=fixtures.OwnerRoutingTests();f.setUp();self.addCleanup(f.doCleanups)
        manifest=digest(f.manifest);self.plan.update(owner="early",manifest_sha256=manifest);self.install()
        policy=Policy({**self.f.policy.value,"owners":["early"],"manifest_sha256":manifest,
            "ledger":str(self.root/"launcher-allowance.json")})
        AllowanceLedger.create(policy)
        manifest_path=self.root/"owner-manifest.json";manifest_path.write_text(json.dumps(f.manifest),encoding="utf8")
        policy_path=self.root/"native-policy.json";policy_path.write_text(json.dumps(policy.value),encoding="utf8")
        args=SimpleNamespace(command="serve-owners",manifest=str(manifest_path),approve_manifest=manifest,
            native_ai_policy=str(policy_path),approve_native_ai=digest(policy.terms()),initialize_native_ai_ledger=False,
            today_evidence=str(self.plan_path),approve_today_evidence=digest(self.plan),
            learn_ai_policy=None,approve_learn_ai=None,initialize_learn_ai_ledger=False,
            posts_ai_policy=None,approve_posts_ai=None,port=18012)
        from src.owner_routes import make_owner_handler
        with patch.object(private_acc,"PrivateServer") as server, \
                patch.object(OwnerRegistry,"open_approved",return_value=f.registry), \
                patch("src.owner_routes.make_owner_handler",wraps=make_owner_handler) as handler, \
                patch.object(git,"collect_authorized_linked_git",side_effect=AssertionError("Startup capture")), \
                patch("src.today_context.verify_document_references",side_effect=AssertionError("Startup document read")), \
                redirect_stdout(io.StringIO()):
            private_acc.main_owners(args)
            ai=handler.call_args.kwargs["native_ai"]
            self.assertIsInstance(ai.project_evidence,TodayContextSelection)
            self.assertEqual(ai.project_evidence.owner,"early")
            self.assertEqual(ai.project_evidence.sha256,digest(self.plan))
            server.return_value.serve_forever.assert_called_once_with()
            server.return_value.server_close.assert_called_once_with()
        self.assertEqual(self.f.calls,[]);self.f.key.assert_not_called()

    def test_actual_owner_route_exposes_stale_context_and_cancels_without_losing_words(self):
        import test_owner_routing as fixtures
        from src.owner_routes import make_owner_handler
        from src.native_ai import Policy, AllowanceLedger
        f=fixtures.OwnerRoutingTests();f.setUp();self.addCleanup(f.doCleanups)
        manifest=digest(f.manifest);self.plan.update(owner="early",manifest_sha256=manifest);self.install()
        policy=Policy({**self.f.policy.value,"owners":["early"],"manifest_sha256":manifest,
            "ledger":str(self.root/"route-allowance.json")})
        AllowanceLedger.create(policy)
        ai=NativeAI(policy,AllowanceLedger(policy),key_reader=self.f.key,transport=self.f.transport,project_evidence=self.selection)
        f.host.RequestHandlerClass=make_owner_handler(f.registry,native_ai=ai)
        base="/api/brain-dump/threads/shared-native-id/ai"
        with patch.object(f.registry.owners["history"].db,"connect",side_effect=AssertionError("Cross-owner lookup")):
            code,p,_=f.request(base+"/prepare","early","POST",{"client_request_id":"http-context","text":"  Exact route words\n",
                "input_method":"text","project_context_plan_sha256":self.selection.sha256})
            self.assertEqual(code,200,p)
            self.plan_path.unlink()
            code,state,_=f.request(base,"early");self.assertEqual(code,200,state)
            self.assertIsNone(state["preview"]);self.assertEqual(state["stale_ticket"]["id"],p["ticket"]["id"])
            self.assertIsNone(state["status"]["project_evidence"])
            code,_,_=f.request(base+"/send","later","POST",{"ticket_id":p["ticket"]["id"],"request_sha256":p["ticket"]["request_sha256"],"consent":True})
            self.assertEqual(code,403)
            code,_,_=f.request(base+"/revoke","early","POST",{"ticket_id":p["ticket"]["id"]});self.assertEqual(code,200)
            code,retry,_=f.request(base+"/prepare","early","POST",{"client_request_id":"http-retry","retry":True})
            self.assertEqual(code,200,retry);self.assertNotIn("project_evidence",retry["context"])
            turns=retry["conversation"]["turns"]
            self.assertEqual(sum(t["text"]=="  Exact route words\n" for t in turns),1)
        self.assertEqual(self.f.calls,[]);self.f.key.assert_not_called()

    def test_omitted_selection_and_revoked_allowance_never_capture(self):
        self.add_git()
        with patch.object(git,"collect_authorized_linked_git",side_effect=AssertionError("Implicit capture")):
            p=self.f.prepare();self.assertNotIn("project_evidence",p["context"])
            self.f.service.revoke(self.f.owner,"one",{"ticket_id":p["ticket"]["id"]})
            self.f.service.revoke_allowance()
            with self.assertRaises(PermissionError):self.f.service.prepare(self.f.owner,"one",{
                "client_request_id":"revoked","retry":True,"project_context_plan_sha256":self.selection.sha256})
        self.assertEqual(len(self.f.native.get_conversation("one")["turns"]),1)

    def test_bounded_cache_eviction_does_not_recapture_and_document_limits_remain_enforced(self):
        first=self.selection.capture_selection(self.f.owner,self.selection.sha256)
        for _ in range(16):
            self.now+=timedelta(seconds=1)
            self.selection.capture_selection(self.f.owner,self.selection.sha256)
        self.assertEqual(len(self.selection._envelopes),16)
        with self.assertRaises(BlockingIOError):self.selection.selected(self.f.owner,first)
        self.document.write_bytes(b"x"*262145)
        with self.assertRaises(PermissionError):self.selection.capture_selection(self.f.owner,self.selection.sha256)


if __name__=="__main__":unittest.main()
