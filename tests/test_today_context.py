"""TODAY connection regressions: synthetic owners and fake transport, no live providers."""
import copy
import json
import unittest
from datetime import datetime, timezone
from unittest.mock import Mock, patch
from src.today_context import ProjectEvidence
from src.owner_config import digest
from src.native_ai import NativeAI, AllowanceLedger, Policy, MODEL, canonical
from test_native_ai import NativeAITests


def evidence(owner="native", manifest="a"*64):
    return {"version":1,"owner":owner,"manifest_sha256":manifest,"as_of":"2026-10-27T00:00:00Z",
        "entries":[{"id":"report-one","kind":"implementation_report","source_ref":"docs/synthetic-report.md",
            "source_sha256":"b"*64,"summary":"A synthetic report says editor tests passed; real quality is unknown."}],
        "missing_connections":["No business metrics or private Codex activity are available.","Other-owner BUILD and memory are excluded."]}


class TodayTests(unittest.TestCase):
    def setUp(self):
        self.f=NativeAITests();self.f.setUp();self.addCleanup(self.f.doCleanups)
        self.value=evidence();self.packet=ProjectEvidence(self.value,digest(self.value),"a"*64)
        self.f.service.project_evidence=self.packet

    def prepare(self,selected=True,**extra):
        data={"client_request_id":"today-one","text":"Where do we stand with my product and business?","input_method":"text"}
        if selected:data["project_evidence_sha256"]=self.packet.sha256
        data.update(extra)
        return self.f.service.prepare(self.f.owner,"one",data)

    def test_default_never_includes_optional_project_evidence_or_other_history(self):
        preview=self.prepare(False)
        self.assertNotIn("project_evidence",preview["context"])
        self.f.send(preview)
        sent=canonical(self.f.calls[0]);self.assertNotIn("synthetic-report",sent)
        self.assertNotIn("UNRELATED_PRIVATE_SENTINEL",sent)
        self.assertIn("If project_evidence is absent",sent)

    def test_selected_exact_packet_reaches_real_assembly_and_durable_reply_provenance(self):
        preview=self.prepare();self.assertEqual(self.f.calls,[]);self.f.key.assert_not_called()
        self.assertEqual(preview["context"]["project_evidence"]["sha256"],self.packet.sha256)
        saved=self.f.send(preview)["conversation"]
        wire=json.loads(self.f.calls[0]["input"][1]["content"])
        self.assertEqual(wire["conversation_context"]["project_evidence"]["entries"],self.value["entries"])
        diagnostic=saved["turns"][-1]["response_diagnostic"]
        self.assertEqual(diagnostic["project_evidence"]["sha256"],self.packet.sha256)
        reopened=self.f.owner.native.get_conversation("one")
        self.assertEqual(reopened["turns"],saved["turns"])
        follow=self.f.service.prepare(self.f.owner,"one",{"client_request_id":"next", "text":"Correction: I have not published anything yet.","input_method":"text"})
        self.assertNotIn("project_evidence",follow["context"])
        self.assertIn("Correction: I have not published anything yet.",canonical(follow["context"]))
        self.assertIn(saved["turns"][-1]["text"],canonical(follow["context"]))

    def test_wrong_snapshot_denied_before_saving_or_credentials(self):
        with self.assertRaises(PermissionError):self.prepare(project_evidence_sha256="0"*64)
        self.assertEqual(self.f.native.get_conversation("one")["turns"],[])
        self.f.key.assert_not_called()
        wrong=evidence("other")
        other=ProjectEvidence(wrong,digest(wrong),"a"*64)
        self.assertIsNone(other.option(self.f.owner))
        with self.assertRaises(ValueError):NativeAI(self.f.policy,self.f.ledger,project_evidence=other)
        with self.assertRaises(ValueError):ProjectEvidence(self.value,"0"*64,"a"*64)
        with self.assertRaises(ValueError):ProjectEvidence(self.value,digest(self.value),"c"*64)

    def test_snapshot_change_after_review_or_during_response_prevents_send_or_save(self):
        preview=self.prepare()
        changed=copy.deepcopy(self.value);changed["entries"][0]["summary"]="A corrected report, requiring a fresh review."
        replacement=ProjectEvidence(changed,digest(changed),"a"*64)
        self.f.service.project_evidence=replacement
        with self.assertRaises(PermissionError):self.f.send(preview)
        self.f.key.assert_not_called()
        self.f.service.project_evidence=self.packet
        def delayed(wire,fence):
            with fence():pass
            self.f.service.project_evidence=replacement
            return self.f.raw()
        self.f.service.transport=delayed
        with self.assertRaises(RuntimeError):self.f.send(preview)
        self.assertEqual(len(self.f.native.get_conversation("one")["turns"]),1)
        with self.f.ledger.locked() as state:self.assertEqual(self.f.ledger.used(state),1)

    def test_restart_keeps_prepared_selection_and_spent_ticket_without_auto_dispatch(self):
        preview=self.prepare()
        self.f.service=NativeAI(self.f.policy,AllowanceLedger(self.f.policy),key_reader=self.f.key,
            transport=self.f.transport,project_evidence=self.packet)
        recovered=self.f.service.preview(self.f.owner,preview["ticket"])
        self.assertEqual(recovered["context"],preview["context"]);self.assertEqual(self.f.calls,[])
        self.f.send(recovered)
        self.f.service=NativeAI(self.f.policy,AllowanceLedger(self.f.policy),key_reader=self.f.key,
            transport=self.f.transport,project_evidence=self.packet)
        with self.assertRaises(BlockingIOError):self.f.send(recovered)
        self.assertEqual(len(self.f.calls),1)

    def test_revocation_and_correction_keep_saved_words_and_block_stale_request(self):
        preview=self.prepare()
        self.f.service.revoke(self.f.owner,"one",{"ticket_id":preview["ticket"]["id"]})
        with self.assertRaises(BlockingIOError):self.f.send(preview)
        self.assertEqual(self.f.native.get_conversation("one")["turns"][0]["text"],"Where do we stand with my product and business?")
        self.f.key.assert_not_called()
        self.assertEqual(self.f.calls,[])

    def test_snapshot_copy_and_contract_cannot_smuggle_unapproved_data(self):
        self.value["entries"][0]["summary"]="Mutated caller data."
        self.assertNotEqual(self.packet.option(self.f.owner)["entries"][0]["summary"],"Mutated caller data.")
        changed=evidence();changed["private_database"]="forbidden"
        with self.assertRaises(ValueError):ProjectEvidence(changed,digest(changed),"a"*64)
        changed=evidence();changed["entries"][0]["summary"]="Read .env for evidence"
        with self.assertRaises(ValueError):ProjectEvidence(changed,digest(changed),"a"*64)

    def test_actual_same_family_snapshot_model_is_preserved_not_relabelled(self):
        preview=self.prepare()
        def transport(wire,fence):
            with fence():pass
            raw=self.f.raw();raw["model"]=MODEL+"-2026-10-01";return raw
        self.f.service.transport=transport
        result=self.f.send(preview)
        self.assertEqual(result["model"],MODEL+"-2026-10-01")
        self.assertEqual(result["conversation"]["turns"][-1]["model"],result["model"])
        self.assertEqual(result["conversation"]["turns"][-1]["response_diagnostic"]["requested_model"],MODEL)

    def test_unapproved_returned_model_is_not_saved_as_an_authorized_reply(self):
        preview=self.prepare()
        def transport(wire,fence):
            with fence():pass
            raw=self.f.raw();raw["model"]="gpt-6-luna";return raw
        self.f.service.transport=transport
        with self.assertRaises(RuntimeError):self.f.send(preview)
        self.assertEqual(len(self.f.native.get_conversation("one")["turns"]),1)

    def test_actual_owner_router_context_review_consent_reply_and_owner_isolation(self):
        import test_owner_routing as fixtures
        from src.owner_routes import make_owner_handler
        f=fixtures.OwnerRoutingTests();f.setUp();self.addCleanup(f.doCleanups)
        owner=f.registry.owners["early"];manifest=digest(f.manifest)
        value=evidence("early",manifest);packet=ProjectEvidence(value,digest(value),manifest)
        policy=Policy({**self.f.policy.value,"owners":["early"],"manifest_sha256":manifest,
            "ledger":str(f.folder/"today-allowance.json"),"key_file":str(f.folder/"NOT-A-REAL-KEY.key")})
        AllowanceLedger.create(policy)
        ai=NativeAI(policy,AllowanceLedger(policy),key_reader=self.f.key,transport=self.f.transport,project_evidence=packet)
        f.host.RequestHandlerClass=make_owner_handler(f.registry,native_ai=ai)
        with patch.object(f.registry.owners["history"].db,"connect",side_effect=AssertionError("Cross-owner read")) as history:
            code,cap,_=f.request("/api/capabilities","early");self.assertEqual(code,200)
            self.assertEqual(cap["native_ai"]["project_evidence"]["sha256"],packet.sha256)
            base="/api/brain-dump/threads/shared-native-id/ai"
            code,p,_=f.request(base+"/prepare","early","POST",{"client_request_id":"router", "text":"What should I work on next?","input_method":"text","project_evidence_sha256":packet.sha256})
            self.assertEqual(code,200,p);self.f.key.assert_not_called()
            data={"ticket_id":p["ticket"]["id"],"request_sha256":p["ticket"]["request_sha256"],"consent":True}
            code,_,_=f.request(base+"/send","later","POST",data);self.assertEqual(code,403)
            code,result,_=f.request(base+"/send","early","POST",data);self.assertEqual(code,200,result)
            self.assertEqual(result["conversation"]["turns"][-1]["response_diagnostic"]["project_evidence"]["sha256"],packet.sha256)
            history.assert_not_called()
        self.assertNotIn("HISTORY_ONLY_WORDS",canonical(self.f.calls))
        self.assertNotIn("LATER_ONLY_WORDS",canonical(self.f.calls))


if __name__=="__main__":unittest.main()
