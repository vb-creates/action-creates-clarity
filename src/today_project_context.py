"""Bounded TODAY envelopes and explicitly selected production evidence. No default sources."""
import copy
import hashlib
import json
import re
import threading
from datetime import datetime,timezone
from .owner_config import digest
from .connected_context_security import validate_connected_text, validate_transcript_text

MAX_RECORDS=20
MAX_BYTES=12000
MAX_TEXT=4000
KINDS={"git_observation","implementation_report","codex_report","external_report","reviewed_task","founder_decision","founder_achievement","approval_request","approval_decision","chatgpt_message","codex_message","notion_page","workspace_file"}
CATEGORIES={"git_observation":"observed_git_state","codex_report":"codex_reported_progress",
            "implementation_report":"reported_implementation",
            "external_report":"connector_reported_progress","reviewed_task":"reviewed_next_actions",
            "founder_decision":"founder_confirmed_decisions","founder_achievement":"founder_confirmed_achievements", "chatgpt_message":"gita_conversation_text", "codex_message":"codex_conversation_text", "notion_page":"notion_page_text"}
CATEGORIES['workspace_file']='current_workspace_file_text'


class ContextBudgetExceeded(ValueError):
    """Valid evidence must be reduced without reporting a source disconnect."""


def _date(value):
    if not isinstance(value,str):raise ValueError("Use an original timezone-aware source timestamp.")
    date=datetime.fromisoformat(value.replace("Z","+00:00"))
    if date.tzinfo is None:raise ValueError("Source timestamps must include their timezone.")
    return date


def _identifier(value):
    if not isinstance(value,str) or not re.fullmatch(r"[A-Za-z0-9_:.-]{1,100}",value):
        raise ValueError("Use a stable source or record identity.")
    return value


def _safe(value,depth=0):
    if depth>12:raise ValueError("Evidence nesting exceeds its limit.")
    if isinstance(value,str):validate_connected_text(value)
    elif isinstance(value,dict):
        for k,v in value.items():
            if not isinstance(k,str):raise ValueError("Use text evidence keys.")
            validate_connected_text(k);_safe(v,depth+1)
    elif isinstance(value,list):
        for item in value:_safe(item,depth+1)
    elif value is not None and type(value) not in (bool,int,float):raise ValueError("Use JSON evidence only.")


def git_context_record(snapshot):
    """Convert the collector's actual observation, not a prose completion report."""
    p=snapshot["provenance"];e=snapshot["evidence"]
    return {"id":"git:"+p["evidence_sha256"],"source_id":p["source_id"],"authorization_revision":p["authorization_revision"],
        "kind":"git_observation","observed_at":p["observed_at"],"captured_at":p["captured_at"],
        "text":"Observed Git metadata; feature completion, passing tests and business outcomes are not established.",
        "data":copy.deepcopy(e),"origin":{"record_id":p["evidence_sha256"],"grant_sha256":p["grant_sha256"],
            "metadata_binding_sha256":p["metadata_binding_sha256"]}}


class ProjectContextEnvelope:
    """Compatible with NativeAI's existing optional project_evidence interface.

    Only trusted collectors may construct this object. Both callbacks must attest
    exact bindings/records; an envelope hash or caller-supplied confirmed flag is
    never authorization. There is no browser endpoint or automatic installation.
    """
    def __init__(self,value,*,check_source,check_record,clock=None):
        fields={"version","owner","manifest_sha256","project_owner","project_id","sources","records","unknowns"}
        if not isinstance(value,dict) or set(value)!=fields or type(value["version"]) is not int or value["version"]!=1:
            raise ValueError("Use the exact TODAY project-context contract.")
        if not callable(check_source) or not callable(check_record):raise PermissionError("Live source and record checks are required.")
        self.clock=clock or (lambda:datetime.now(timezone.utc));self.check_source=check_source;self.check_record=check_record
        self.created=self.clock()
        if self.created.tzinfo is None:raise ValueError("Use an aware capture clock.")
        for key in ("owner","project_owner","project_id"):_identifier(value[key])
        if not isinstance(value["manifest_sha256"],str) or not re.fullmatch(r"[0-9a-f]{64}",value["manifest_sha256"]):raise ValueError("Pin the owner manifest.")
        self.owner=value["owner"];self._value=copy.deepcopy(value)
        sources=value["sources"]
        if not isinstance(sources,list) or not 1<=len(sources)<=8:raise ValueError("Select 1â€“8 explicit sources.")
        self.sources={}
        for source in sources:
            if not isinstance(source,dict) or set(source)!={"id","kind","origin_owner","authorization_revision","purpose","checked_at","max_age_seconds","historical_only"}:
                raise ValueError("Use exact source binding/freshness fields.")
            _identifier(source["id"]);_identifier(source["origin_owner"])
            if source["id"] in self.sources or source["kind"] not in {"local_git","reviewed_document","reviewed_contribution","codex","founder_review","build_history","chatgpt_history","codex_history","notion","workspace_files"}:raise ValueError("Unknown or duplicate source.")
            if source["purpose"]!="today_project_context" or type(source["authorization_revision"]) is not int or source["authorization_revision"]<0:raise PermissionError("Source purpose/revision is not explicit.")
            ceiling=300 if source["kind"]=="local_git" else 86400
            if type(source["max_age_seconds"]) is not int or not 1<=source["max_age_seconds"]<=ceiling or type(source["historical_only"]) is not bool:
                raise ValueError("Use bounded source freshness.")
            if _date(source["checked_at"])>self.created:raise ValueError("Future source checks are not evidence.")
            self.sources[source["id"]]=copy.deepcopy(source)
        records=value["records"]
        if not isinstance(records,list) or not 1<=len(records)<=MAX_RECORDS:raise ValueError("Select 1â€“20 source records.")
        self.records={}
        for record in records:
            required={"id","source_id","authorization_revision","kind","observed_at","captured_at","text","data","origin"}
            optional={"confirmation","relates_to"}
            if not isinstance(record,dict) or not required<=set(record) or set(record)-required-optional:raise ValueError("Use original record identity and provenance.")
            _identifier(record["id"])
            if record["id"] in self.records or record["source_id"] not in self.sources or record["kind"] not in KINDS:raise ValueError("Unknown/duplicate evidence record.")
            source=self.sources[record["source_id"]]
            if type(record["authorization_revision"]) is not int or record["authorization_revision"]!=source["authorization_revision"]:raise PermissionError("Record consent revision differs.")
            if not _date(record["observed_at"])<=_date(record["captured_at"])<=_date(source["checked_at"])<=self.created:raise ValueError("Source chronology is inconsistent.")
            if not isinstance(record["text"],str) or not 1<=len(record["text"])<=MAX_TEXT or not isinstance(record["data"],dict) or not isinstance(record["origin"],dict):raise ValueError("Bound source words and retain provenance.")
            if record["kind"]=="notion_page" and (source["kind"]!="notion" or record["data"].get("verification")!="current_source_text_not_verified_completion"):
                raise ValueError("Notion page text requires its authorized live source and reported-evidence label.")
            _identifier(record["origin"].get("record_id"))
            if record["kind"]=="git_observation":
                if source["kind"]!="local_git":raise ValueError("Only Git metadata can be an observed Git state.")
                data=record["data"]
                if set(data)!={"repository","working_tree"} or not isinstance(data["repository"],dict) or not isinstance(data["working_tree"],dict):
                    raise ValueError("Observed Git state admits only the collector's metadata contract.")
                repo=data["repository"];working=data["working_tree"]
                if (set(repo)!={"branch","detached_head","head_commit","latest_commit"} or not isinstance(repo["head_commit"],str)
                        or not re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}",repo["head_commit"]) or type(repo["detached_head"]) is not bool
                        or not isinstance(repo["latest_commit"],dict) or set(repo["latest_commit"]) not in ({"hash","message","timestamp"},{"hash","timestamp"})
                        or repo["latest_commit"]["hash"]!=repo["head_commit"]):raise ValueError("Keep actual Git commit provenance.")
                _date(repo["latest_commit"]["timestamp"])
                if (set(working)!={"detection","clean","change_count","excluded_change_count","excluded_tracked_path_count","changes","changes_omitted"}
                        or working["detection"]!="tracked_index_and_filesystem_metadata" or not isinstance(working["changes"],list) or len(working["changes"])>12):
                    raise ValueError("Bound Git evidence to existing tracked metadata.")
                if record["text"]!="Observed Git metadata; feature completion, passing tests and business outcomes are not established.":
                    raise ValueError("Git metadata cannot assert product or business outcomes.")
            if record["kind"]=="codex_report":
                if source["kind"]!="codex" or set(record["data"])!={"event_kind","verification"} or record["data"].get("verification")!="reported" or record["data"].get("event_kind") not in {"user_request","assistant_report","action_report"}:
                    raise ValueError("Codex activity remains a source-labelled report.")
            if record["kind"]=="implementation_report":
                if (source["kind"]!="reviewed_document" or set(record["data"])!={"verification"}
                        or record["data"]["verification"]!="reported"
                        or set(record["origin"])!={"record_id","source_ref","document_sha256"}
                        or not isinstance(record["origin"]["source_ref"],str)
                        or not re.fullmatch(r"[0-9a-f]{64}",record["origin"].get("document_sha256",""))):
                    raise ValueError("Implementation documents are attributed reports, never verified outcomes.")
            if source["kind"]=="reviewed_document" and record["kind"]!="implementation_report":
                raise ValueError("A document report cannot grant founder approval or become a Git observation.")
            if source["kind"]=="reviewed_contribution" and record["kind"] not in {"founder_decision","external_report","reviewed_task"}:
                raise ValueError("Connector contributions cannot become independently observed Git or verified achievements.")
            if record["kind"]=="external_report" and (source["kind"]!="reviewed_contribution" or
                    record["data"].get("verification")!="reported" or record["data"].get("source_kind") not in {"chatgpt_project","codex_project"}):
                raise ValueError("Connector reports need their original declared source and reported label.")
            if record["kind"]=="reviewed_task" and (source["kind"]!="reviewed_contribution" or record["data"].get("execution_authorized") is not False):
                raise ValueError("Reviewing a task never authorizes execution.")
            if source["kind"]=="codex":
                for key in ("thread_id","segment_id"):_identifier(record["origin"].get(key))
                if (type(record["origin"].get("line_number")) is not int or record["origin"]["line_number"]<1
                        or type(record["origin"].get("byte_offset")) is not int or record["origin"]["byte_offset"]<0
                        or not isinstance(record["origin"].get("record_sha256"),str) or not re.fullmatch(r"[0-9a-f]{64}",record["origin"]["record_sha256"])):
                    raise ValueError("Retain original Codex record locators and hash.")
            if record["kind"] in {"founder_decision","founder_achievement","approval_decision"}:
                c=record.get("confirmation")
                if (source["kind"] not in {"founder_review","reviewed_contribution","codex","build_history"} or not isinstance(c,dict)
                        or set(c)!={"actor","source_record_id","confirmed_at","scope"} or c["actor"]!="user"
                        or c["source_record_id"]!=record["origin"]["record_id"] or not isinstance(c["scope"],str) or not c["scope"].strip()
                        or not _date(record["observed_at"])<=_date(c["confirmed_at"])<=_date(source["checked_at"])):
                    raise PermissionError("Founder confirmation must cite an attested explicit user record and scope.")
            elif "confirmation" in record:raise ValueError("Reports cannot smuggle a confirmation.")
            if record["kind"]=="approval_request" and (not isinstance(record["data"].get("scope"),str) or not record["data"]["scope"].strip()):
                raise ValueError("Approval requests need an exact scope.")
            if record["kind"]=="approval_decision":
                _identifier(record.get("relates_to"))
                if record["data"].get("decision") not in {"approved","rejected","revoked"}:raise ValueError("Keep an explicit approval outcome.")
            elif "relates_to" in record:raise ValueError("Only an explicit approval decision resolves a request.")
            if record['kind']=='workspace_file':
                if (source['kind']!='workspace_files' or record['data'].get('verification')!='captured_file_text_not_verified_completion'
                        or not isinstance(record['origin'].get('source_ref'),str)
                        or not re.fullmatch(r'[0-9a-f]{64}',record['origin'].get('file_sha256',''))
                        or type(record['origin'].get('line_start')) is not int or record['origin']['line_start']<1
                        or type(record['origin'].get('line_end')) is not int or record['origin']['line_end']<record['origin']['line_start']):
                    raise ValueError('Current code/document evidence must retain file hashes, line bounds and its limited verification claim.')
                validate_transcript_text(record['text']);_safe({k:v for k,v in record.items() if k!='text'})
            elif record["kind"]=="notion_page":
                validate_transcript_text(record["text"])
                _safe({k:v for k,v in record.items() if k!="text"})
            elif record["kind"] in {"chatgpt_message", "codex_message"}:
                expected_kind, expected_project = ("chatgpt_history", "g-p-6a7be1ef8f388191a52ef9382cdd8b8a") if record["kind"] == "chatgpt_message" else ("codex_history", "b66ac642-e2d7-48df-b1f5-e36add6f9bd1")
                if (source["kind"] != expected_kind or record["data"].get("speaker") not in {"user", "assistant"}
                        or record["data"].get("verification") != "source_transcript"
                        or record["origin"].get("source_project_id") != expected_project):
                    raise ValueError("Gita history must retain source identity and speaker; it is not founder confirmation.")
                validate_transcript_text(record["text"])
                _safe({k:v for k,v in record.items() if k != "text"})
            else:
                if source["kind"] in {"chatgpt_history", "codex_history"}:raise ValueError("Conversation history cannot authorize work or assert independent observations.")
                _safe(record)
            self.records[record["id"]]=copy.deepcopy(record)
        unknowns=value["unknowns"]
        if not isinstance(unknowns,list) or len(unknowns)>12 or any(not isinstance(x,str) or not 1<=len(x)<=400 for x in unknowns):raise ValueError("Bound explicit missing information.")
        _safe(unknowns)
        self._verify()
        self._payload=self._assemble()
        if len(json.dumps(self._payload,ensure_ascii=False,allow_nan=False).encode())>MAX_BYTES:raise ContextBudgetExceeded("Project context exceeds its byte ceiling; select fewer records.")
        self.sha256=digest(self._payload)

    def _source_binding(self,source):
        return {**copy.deepcopy(source),"project_owner":self._value["project_owner"],"project_id":self._value["project_id"],
            "consumer_owner":self.owner,"manifest_sha256":self._value["manifest_sha256"]}

    def reduced_for_request(self):
        """Reduce optional exposure before ticketing, retaining original source checks."""
        value=copy.deepcopy(self._value)
        if len(value['records'])<=1:
            return {'kind':'source_budget_coverage','entries':[],
                'notice':'Optional source excerpts omitted to fit this request; source records are retained.',
                'omitted_envelope_sha256':self.sha256}
        value['records'].pop()
        notice='Lower-priority source excerpts omitted to fit this request; original source records and dates are retained.'
        if notice not in value['unknowns']:
            value['unknowns']=[*value['unknowns'][:11],notice]
        return ProjectContextEnvelope(value,check_source=self.check_source,check_record=self.check_record,clock=self.clock)

    def _verify(self):
        now=self.clock()
        if now.tzinfo is None or now<self.created:raise PermissionError("Context clock moved backwards.")
        for source in self.sources.values():
            if self.check_source(self._source_binding(source)) is not True:raise PermissionError("Source access or revision changed.")
            if not source["historical_only"] and (now-_date(source["checked_at"])).total_seconds()>source["max_age_seconds"]:
                raise BlockingIOError("Current-source check expired; capture/review fresh context.")
        for record in self.records.values():
            if self.check_record(copy.deepcopy(record),self._source_binding(self.sources[record["source_id"]])) is not True:
                raise PermissionError("Source record, confirmation or snapshot changed.")

    def _assemble(self):
        categories={name:[] for name in (*CATEGORIES.values(),"historical_or_stale","unknown_information","unresolved_approvals")}
        entries=[]
        for record in self.records.values():
            source=self.sources[record["source_id"]]
            historical=source["historical_only"] or (self.created-_date(record["observed_at"])).total_seconds()>source["max_age_seconds"]
            entry=copy.deepcopy(record);entry["evidence_class"]=CATEGORIES.get(record["kind"],record["kind"])
            entry["freshness"]="historical_or_stale" if historical else "recent_as_of_capture"
            entry.update(source_ref=source["id"]+":"+record["origin"]["record_id"],source_sha256=digest(record),summary=record["text"])
            entries.append(entry)
            if record["kind"] in CATEGORIES:categories[CATEGORIES[record["kind"]]].append(record["id"])
            if historical:categories["historical_or_stale"].append(record["id"])
            if record["kind"]=="approval_request":
                decisions=[d for d in self.records.values() if d["kind"]=="approval_decision" and d["relates_to"]==record["id"] and d["confirmation"]["scope"]==record["data"]["scope"] and _date(d["observed_at"])>=_date(record["observed_at"])]
                if not decisions:categories["unresolved_approvals"].append(record["id"])
        categories["unknown_information"]=copy.deepcopy(self._value["unknowns"])
        return {"version":1,"kind":"project_context_envelope","owner":self.owner,"manifest_sha256":self._value["manifest_sha256"],
            "project_owner":self._value["project_owner"],"project_id":self._value["project_id"],"as_of":self.created.isoformat(),
            "sources":copy.deepcopy(list(self.sources.values())),"entries":entries,"categories":categories,
            "missing_connections":copy.deepcopy(self._value["unknowns"]),
            "interpretation":"Observations, reports and explicit user confirmations remain distinct. Historical dates are not current progress. Unresolved means unresolved in available authorized evidence; unknown does not mean absent in reality."}

    def selected(self,owner,requested_sha256):
        if owner.id!=self.owner or requested_sha256!=self.sha256:raise PermissionError("Select this exact owner-bound context envelope.")
        self._verify()
        return self.review_copy(owner,requested_sha256)

    def review_copy(self,owner,requested_sha256):
        """Reopen frozen review without source access; send still uses selected()."""
        if owner.id!=self.owner or requested_sha256!=self.sha256:raise PermissionError("Select this exact owner-bound context envelope.")
        now=self.clock()
        if now.tzinfo is None or now<self.created:raise PermissionError("Context clock moved backwards.")
        for source in self.sources.values():
            if not source["historical_only"] and (now-_date(source["checked_at"])).total_seconds()>source["max_age_seconds"]:
                raise BlockingIOError("Current-source check expired; capture/review fresh context.")
        # Evidence-age category must never silently change after exact-request review.
        for entry in self._payload["entries"]:
            source=self.sources[entry["source_id"]]
            historical=source["historical_only"] or (self.clock()-_date(entry["observed_at"])).total_seconds()>source["max_age_seconds"]
            if historical!=(entry["freshness"]=="historical_or_stale"):raise BlockingIOError("Evidence freshness changed; review a fresh envelope.")
        return {"sha256":self.sha256,**copy.deepcopy(self._payload)}

    def option(self,owner):
        if owner.id!=self.owner:return None
        try:return self.selected(owner,self.sha256)
        except (PermissionError,BlockingIOError):return None


class TodayContextSelection:
    """One approved source plan, producing immutable request-local envelopes.

    Construction and option() never collect Git or read document bodies. The
    plan_reader is supplied by the guarded launcher, never an HTTP payload.
    Cached evidence is deliberately not restored or recaptured after restart.
    """
    def __init__(self,value,approved_sha256,manifest_sha256,*,source_root,plan_reader,clock=None):
        from .local_git_adapter import LinkedWorktreeGrant
        fields={"version","kind","owner","manifest_sha256","project_owner","project_id",
                "authorization_revision","expires_at","max_age_seconds","git_grant","documents","unknowns"}
        if (not isinstance(value,dict) or set(value)!=fields or type(value["version"]) is not int
                or value["version"]!=1 or value["kind"]!="today_context_selection"
                or digest(value)!=approved_sha256 or value["manifest_sha256"]!=manifest_sha256):
            raise PermissionError("Approve this exact TODAY source plan and owner manifest.")
        if not re.fullmatch(r"[0-9a-f]{64}",manifest_sha256):raise ValueError("Pin the owner manifest.")
        for name in ("owner","project_owner","project_id"):_identifier(value[name])
        if (type(value["authorization_revision"]) is not int or value["authorization_revision"]<0
                or type(value["max_age_seconds"]) is not int or not 1<=value["max_age_seconds"]<=300
                or not callable(plan_reader)):
            raise ValueError("Use explicit source authority and bounded freshness.")
        self.clock=clock or (lambda:datetime.now(timezone.utc))
        self.expiry=_date(value["expires_at"])
        if self.expiry<=self.clock():raise PermissionError("TODAY source authorization expired.")
        documents=value["documents"]
        if not isinstance(documents,list) or len(documents)>7:raise ValueError("Select at most seven reviewed documents.")
        seen=set()
        for doc in documents:
            if (not isinstance(doc,dict) or set(doc)!={"id","source_ref","source_sha256","summary","reported_at"}
                    or not isinstance(doc["source_sha256"],str) or not re.fullmatch(r"[0-9a-f]{64}",doc["source_sha256"])
                    or not isinstance(doc["summary"],str) or not 1<=len(doc["summary"])<=MAX_TEXT):
                raise ValueError("Approve exact document hashes, summaries and original report dates.")
            _identifier(doc["id"])
            if doc["id"] in seen or _date(doc["reported_at"])>self.clock():raise ValueError("Invalid document identity or date.")
            seen.add(doc["id"])
            from pathlib import PurePosixPath
            ref=doc["source_ref"]
            if (not isinstance(ref,str) or "\\" in ref or ":" in ref or not ref.startswith("docs/")
                    or ".." in PurePosixPath(ref).parts or PurePosixPath(ref).is_absolute()):
                raise ValueError("Select exact local documentation references only.")
        if (not isinstance(value["unknowns"],list) or len(value["unknowns"])>10
                or any(not isinstance(x,str) or not 1<=len(x)<=400 for x in value["unknowns"])):
            raise ValueError("Bound missing information explicitly.")
        _safe(value["unknowns"]);_safe(documents)
        if len(json.dumps(value,ensure_ascii=False,allow_nan=False).encode())>32768:raise ValueError("Source plan exceeds its limit.")
        grant=value["git_grant"]
        self.grant=LinkedWorktreeGrant(grant,digest(grant)) if grant is not None else None
        if self.grant:
            expected={"project_owner":value["project_owner"],"project_id":value["project_id"],
                      "consumer_owner":value["owner"],"manifest_sha256":manifest_sha256,
                      "authorization_revision":value["authorization_revision"]}
            if any(grant[k]!=v for k,v in expected.items()):raise PermissionError("Git grant belongs to another source binding.")
        if not self.grant and not documents:raise ValueError("Select at least one explicit source.")
        self.owner=value["owner"];self._value=copy.deepcopy(value);self.sha256=approved_sha256
        self.source_root=source_root;self.plan_reader=plan_reader
        self._envelopes={};self._lock=threading.RLock()

    def _check_plan(self):
        try:current=self.plan_reader()
        except (OSError,ValueError,RuntimeError):raise PermissionError("TODAY source approval is unavailable.") from None
        if digest(current)!=self.sha256 or self.clock()>=self.expiry:
            raise PermissionError("TODAY source permission changed or expired; no replacement was selected.")

    def validate_selection(self,owner,plan_sha256):
        if owner.id!=self.owner or plan_sha256!=self.sha256:raise PermissionError("Select this exact owner-bound source plan.")
        self._check_plan()

    def option(self,owner):
        if owner.id!=self.owner:return None
        try:self._check_plan()
        except PermissionError:return None
        return {"kind":"today_context_selection","plan_sha256":self.sha256,
                "git":self.grant is not None,"documents":[d["id"] for d in self._value["documents"]],
                "expires_at":self._value["expires_at"],"max_age_seconds":self._value["max_age_seconds"]}

    def capture_selection(self,owner,plan_sha256):
        from . import local_git_adapter as git
        from .today_context import verify_document_references
        self.validate_selection(owner,plan_sha256)
        with self._lock:
            sources=[];records=[];snapshots={};documents={}
            def authorized(binding):
                self._check_plan()
                return self.grant is not None and binding==self.grant.binding()
            if self.grant:
                snapshot=git.collect_authorized_linked_git(self.grant,authorized,hash_and_date_only=True)
                record=git_context_record(snapshot)
                records.append(record);snapshots[record["id"]]=copy.deepcopy(snapshot)
            verify_document_references(self._value["documents"],self.source_root)
            checked=self.clock().isoformat();revision=self._value["authorization_revision"]
            if self.grant:
                sources.append({"id":self.grant._value["source_id"],"kind":"local_git","origin_owner":self._value["project_owner"],
                    "authorization_revision":revision,"purpose":"today_project_context","checked_at":checked,
                    "max_age_seconds":self._value["max_age_seconds"],"historical_only":False})
            for doc in self._value["documents"]:
                sid="document:"+doc["id"]
                sources.append({"id":sid,"kind":"reviewed_document","origin_owner":self._value["project_owner"],
                    "authorization_revision":revision,"purpose":"today_project_context","checked_at":checked,
                    "max_age_seconds":86400,"historical_only":True})
                record={"id":"report:"+doc["id"],"source_id":sid,"authorization_revision":revision,
                    "kind":"implementation_report","observed_at":doc["reported_at"],"captured_at":checked,
                    "text":doc["summary"],"data":{"verification":"reported"},
                    "origin":{"record_id":doc["id"],"source_ref":doc["source_ref"],"document_sha256":doc["source_sha256"]}}
                records.append(record);documents[record["id"]]=copy.deepcopy(doc)
            value={"version":1,"owner":self.owner,"manifest_sha256":self._value["manifest_sha256"],
                "project_owner":self._value["project_owner"],"project_id":self._value["project_id"],
                "sources":sources,"records":records,"unknowns":self._value["unknowns"]+[
                    "Live Codex progress ingestion is disconnected; historical chat reports are not included.",
                    "Git metadata and implementation reports do not verify feature completion or business outcomes."]}
            expected_sources={s["id"]:{**s,"project_owner":value["project_owner"],"project_id":value["project_id"],
                "consumer_owner":self.owner,"manifest_sha256":value["manifest_sha256"]} for s in sources}
            expected_records={r["id"]:copy.deepcopy(r) for r in records}
            def check_source(binding):
                self._check_plan()
                return binding==expected_sources.get(binding.get("id"))
            def check_record(record,binding):
                if record!=expected_records.get(record["id"]) or not check_source(binding):return False
                if record["id"] in snapshots:
                    try:return git.revalidate_linked_git_snapshot(self.grant,snapshots[record["id"]],authorized)
                    except PermissionError:raise
                    except (OSError,RuntimeError):raise BlockingIOError("Reviewed Git context is unavailable or changed; prepare again.") from None
                verify_document_references([documents[record["id"]]],self.source_root)
                return True
            envelope=ProjectContextEnvelope(value,check_source=check_source,check_record=check_record,clock=self.clock)
            # Bounded process-local cache. Eviction/restart never triggers a recapture.
            if len(self._envelopes)>=16:self._envelopes.pop(next(iter(self._envelopes)))
            self._envelopes[envelope.sha256]=envelope
            return envelope.sha256

    def selected(self,owner,requested_sha256):
        envelope=self._cached(owner,requested_sha256)
        try:return envelope.selected(owner,requested_sha256)
        except (PermissionError,BlockingIOError):
            with self._lock:self._envelopes.pop(requested_sha256,None)
            raise

    def _cached(self,owner,requested_sha256):
        if owner.id!=self.owner:raise PermissionError("Project context belongs to another owner.")
        with self._lock:envelope=self._envelopes.get(requested_sha256)
        if envelope is None:raise BlockingIOError("Prepared project context is unavailable after expiry, eviction or restart; review again.")
        return envelope

    def review_copy(self,owner,requested_sha256):
        envelope=self._cached(owner,requested_sha256)
        self._check_plan()
        return envelope.review_copy(owner,requested_sha256)


def load_project_evidence(value,approved_sha256,manifest_sha256,*,source_root,plan_reader):
    """Launcher factory; plain legacy snapshots remain backwards compatible."""
    if isinstance(value,dict) and value.get("kind")=="today_context_selection":
        return TodayContextSelection(value,approved_sha256,manifest_sha256,source_root=source_root,plan_reader=plan_reader)
    from .today_context import ProjectEvidence
    return ProjectEvidence(value,approved_sha256,manifest_sha256,source_root=source_root)
