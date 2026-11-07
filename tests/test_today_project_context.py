"""Source-labelled envelope checks, with in-memory attestors and no source/database reads."""
import copy,hashlib,json,unittest
from datetime import datetime,timedelta,timezone
from types import SimpleNamespace
from unittest.mock import Mock
from src.today_project_context import ProjectContextEnvelope,git_context_record
from src.native_ai import NativeAI

NOW=datetime(2026,10,29,12,tzinfo=timezone.utc)
def stamp(seconds=0):return (NOW+timedelta(seconds=seconds)).isoformat()
def source(id,kind,historical=False):
    return {"id":id,"kind":kind,"origin_owner":"history" if historical else "filesystem",
        "authorization_revision":3,"purpose":"today_project_context","checked_at":stamp(),
        "max_age_seconds":300 if kind=="local_git" else 86400,"historical_only":historical}
def record(id,source,kind,seconds=0):
    value={"id":id,"source_id":source,"authorization_revision":3,"kind":kind,"observed_at":stamp(seconds),
        "captured_at":stamp(),"text":"Original authorized source wording.","data":{},"origin":{"record_id":id+"-original"}}
    if source=="codex":value["origin"].update(thread_id="thread",segment_id="segment",line_number=4,byte_offset=100,record_sha256="c"*64)
    if kind=="codex_report":value["data"]={"event_kind":"assistant_report","verification":"reported"}
    if kind in {"founder_decision","founder_achievement","approval_decision"}:
        value["confirmation"]={"actor":"user","source_record_id":id+"-original","confirmed_at":stamp(),"scope":"exact-one-response"}
    if kind=="approval_request":value["data"]={"scope":"exact-one-response"}
    return value

def git_record():
    data={"repository":{"branch":"current","detached_head":False,"head_commit":"d"*40,
            "latest_commit":{"hash":"d"*40,"message":"Source commit subject, not verified completion","timestamp":stamp(-100000)}},
        "working_tree":{"detection":"tracked_index_and_filesystem_metadata","clean":False,"change_count":1,
            "excluded_change_count":0,"excluded_tracked_path_count":0,"changes":[{"status":" M","paths":["README.md"]}],"changes_omitted":0}}
    return git_context_record({"provenance":{"source_id":"git","authorization_revision":3,"observed_at":stamp(),"captured_at":stamp(),
        "evidence_sha256":hashlib.sha256(json.dumps(data).encode()).hexdigest(),"grant_sha256":"a"*64,"metadata_binding_sha256":"b"*64},"evidence":data})


class EnvelopeTests(unittest.TestCase):
    def setUp(self):
        self.now=NOW;self.active=True;self.record_active=True
        self.value={"version":1,"owner":"native","manifest_sha256":"a"*64,"project_owner":"history","project_id":"acc",
            "sources":[source("git","local_git"),source("codex","codex"),source("founder","founder_review"),source("old","build_history",True)],
            "records":[git_record(),record("report","codex","codex_report",-172800),record("decision","founder","founder_decision"),
                record("achievement","founder","founder_achievement"),record("request","codex","approval_request"),record("older","old","founder_decision",-604800)],
            "unknowns":["Revenue, publishing and networking outcomes have no supplied authorized evidence."]}
        self.owner=SimpleNamespace(id="native")
        self.sources=[];self.records=[]
    def check_source(self,value):
        self.sources.append(value)
        return self.active and value["project_owner"]=="history" and value["project_id"]=="acc" and value["consumer_owner"]=="native" and value["manifest_sha256"]=="a"*64 and value["authorization_revision"]==3
    def check_record(self,value,source):
        self.records.append(value)
        return self.record_active and any(value==r for r in self.value["records"])
    def envelope(self):
        return ProjectContextEnvelope(self.value,check_source=self.check_source,check_record=self.check_record,clock=lambda:self.now)

    def test_labels_observations_reports_confirmations_history_unknowns_and_pending(self):
        e=self.envelope();value=e.selected(self.owner,e.sha256);categories=value["categories"]
        self.assertEqual(categories["codex_reported_progress"],["report"])
        self.assertEqual(categories["founder_confirmed_achievements"],["achievement"])
        self.assertIn("older",categories["founder_confirmed_decisions"])
        self.assertEqual(set(categories["historical_or_stale"]),{"report","older"})
        self.assertEqual(categories["unresolved_approvals"],["request"])
        self.assertEqual(value["entries"][1]["observed_at"],stamp(-172800))
        self.assertEqual(categories["unknown_information"],self.value["unknowns"])
        self.assertEqual(value["project_owner"],"history")

    def test_assistant_approval_claim_cannot_resolve_pending_founder_request(self):
        self.value["records"][1]["text"]="The founder approved this and it is complete."
        e=self.envelope();self.assertEqual(e.selected(self.owner,e.sha256)["categories"]["unresolved_approvals"],["request"])
        decision=record("approval","founder","approval_decision");decision.update(relates_to="request");decision["data"]={"decision":"approved"}
        self.value["records"].append(decision)
        e=self.envelope();self.assertEqual(e.selected(self.owner,e.sha256)["categories"]["unresolved_approvals"],[])
        decision["confirmation"]["scope"]="unrelated-purpose"
        e=self.envelope();self.assertEqual(e.selected(self.owner,e.sha256)["categories"]["unresolved_approvals"],["request"])

    def test_no_forged_confirmations_or_git_product_outcomes(self):
        self.value["records"][2]["confirmation"]["actor"]="assistant"
        with self.assertRaises(PermissionError):self.envelope()
        self.value["records"][2]["confirmation"]["actor"]="user"
        self.value["records"][0]["data"]["revenue"]=100000
        with self.assertRaises(ValueError):self.envelope()

    def test_wrong_owner_revision_purpose_or_record_attestation_fails_closed(self):
        e=self.envelope()
        with self.assertRaises(PermissionError):e.selected(SimpleNamespace(id="other"),e.sha256)
        with self.assertRaises(PermissionError):e.selected(self.owner,"0"*64)
        self.record_active=False
        with self.assertRaises(PermissionError):e.selected(self.owner,e.sha256)
        self.record_active=True;self.value["records"][1]["authorization_revision"]=2
        with self.assertRaises(PermissionError):self.envelope()
        self.value["records"][1]["authorization_revision"]=3;self.value["sources"][1]["purpose"]="BUILD-only"
        with self.assertRaises(PermissionError):self.envelope()

    def test_revocation_after_preview_and_freshness_expiry_require_new_review(self):
        e=self.envelope();self.active=False
        self.assertIsNone(e.option(self.owner))
        with self.assertRaises(PermissionError):e.selected(self.owner,e.sha256)
        self.active=True;self.now+=timedelta(seconds=301)
        with self.assertRaises(BlockingIOError):e.selected(self.owner,e.sha256)

    def test_freshness_category_does_not_change_silently_inside_a_reviewed_request(self):
        self.value["records"][0]["observed_at"]=stamp(-299)
        e=self.envelope();self.now+=timedelta(seconds=2)
        with self.assertRaises(BlockingIOError):e.selected(self.owner,e.sha256)

    def test_immutable_payload_stable_dates_and_hash_no_private_content_expansion(self):
        e=self.envelope();a=e.selected(self.owner,e.sha256);self.now+=timedelta(seconds=1)
        self.assertEqual(a,e.selected(self.owner,e.sha256))
        a["entries"][0]["text"]="changed by caller"
        self.assertNotEqual(a,e.selected(self.owner,e.sha256))
        self.assertEqual(e.selected(self.owner,e.sha256)["as_of"],stamp())
        self.value["records"][1]["text"]="api_key = never-transmit-this"
        with self.assertRaises(ValueError):self.envelope()

    def test_limits_future_dates_and_missing_provenance_are_rejected(self):
        original=copy.deepcopy(self.value)
        self.value["records"][1]["text"]="x"*4001
        with self.assertRaises(ValueError):self.envelope()
        self.value=copy.deepcopy(original);self.value["records"][1]["observed_at"]=stamp(100)
        with self.assertRaises(ValueError):self.envelope()
        self.value=copy.deepcopy(original);del self.value["records"][1]["origin"]["thread_id"]
        with self.assertRaises(ValueError):self.envelope()
        self.value=copy.deepcopy(original);self.value["records"]*=4
        with self.assertRaises(ValueError):self.envelope()

    def test_actual_native_request_assembly_accepts_optional_envelope_without_source_reads(self):
        e=self.envelope()
        user={"id":"message","speaker":"user","text":"Where are we with ACC?","created_at":stamp()}
        native=SimpleNamespace(get_conversation=Mock(return_value={"status":"thinking","turns":[user],"date":"2026-10-29"}),
            brain_dump_context=Mock(side_effect=lambda *a,**k:{"recent_turns":[{"turn_id":"message","text":user["text"]}],"historical_user_statements":[],"context_limits":{"discovery_review_epoch":0}}))
        names=("storage_owner","role","native_brain_dump","native_write","build_read","build_mutations","writing_workspace","writing_write","long_storage","newsletter_storage","contextual_learn","contextual_learn_write","connected_ingestion")
        cap={k:False for k in names};cap.update(storage_owner="native",role="native",native_brain_dump=True,native_write=True,writing_workspace="full")
        owner=SimpleNamespace(id="native",role="native",permissions={"native_write"},native=native,capabilities=lambda:cap)
        policy=SimpleNamespace(value={"owners":["native"],"manifest_sha256":"a"*64,"max_output_tokens":1600,"max_request_bytes":40000})
        ai=NativeAI(policy,None,project_evidence=e)
        wire=ai.snapshot(owner,"conversation",e.sha256)[2];data=json.loads(json.loads(wire)["input"][1]["content"])
        self.assertEqual(data["conversation_context"]["project_evidence"]["kind"],"project_context_envelope")
        self.assertEqual(data["conversation_context"]["project_evidence"]["categories"]["unresolved_approvals"],["request"])
        self.active=False
        with self.assertRaises(PermissionError):ai.snapshot(owner,"conversation",e.sha256)
        ai=NativeAI(policy,None)
        self.assertNotIn("project_evidence",ai.snapshot(owner,"conversation")[1])


if __name__=='__main__':unittest.main()
