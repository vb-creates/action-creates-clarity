"""Explicit native-conversation AI allowance; no credentials or networking at import."""
import hashlib
import http.client
import json
import os
import re
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone, timedelta
from pathlib import Path

from . import brain_dump_conversation
from .owner_config import digest, load_json
from .today_context import TODAY_PROMPT

MODEL = "gpt-6.1-sol"
PRICE_VALID_UNTIL = "2026-11-01"
INPUT_RATE, CACHED_RATE, CACHE_WRITE_30M_RATE, CACHE_WRITE_CEILING, OUTPUT_RATE = 2.0, 0.1, 2.5, 5.0, 10.0
MAX_ATTEMPTS, MAX_REQUEST_BYTES, MAX_OUTPUT_TOKENS = 4, 40000, 1600
MAX_ESTIMATE_USD = 1.24  # Internal estimate threshold, never a provider billing guarantee.
FRAMING_TOKENS = 4096
_fields = {"version","allowance_id","manifest_sha256","owners","model","max_attempts",
           "max_request_bytes","max_output_tokens","max_total_estimate_usd","expires_at","ledger","key_file"}
_locks = {}
_locks_guard = threading.Lock()


def canonical(value):
    return json.dumps(value,sort_keys=True,separators=(",",":"),ensure_ascii=False)


def stamp():
    return datetime.now(timezone.utc)


def path_only(value):
    p=Path(value).absolute()
    if not Path(value).is_absolute() or any(q.is_symlink() or q.is_junction() or q.resolve()!=q.absolute() for q in (p,*p.parents)):
        raise ValueError("Explicit non-redirected private paths are required.")
    return p


class Policy:
    def __init__(self,value):
        if not isinstance(value,dict) or set(value)!=_fields or type(value["version"]) is not int or value["version"]!=1:
            raise ValueError("Provide an exact native AI allowance policy.")
        if (not isinstance(value["allowance_id"],str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}",value["allowance_id"])
                or not re.fullmatch(r"[0-9a-f]{64}",value["manifest_sha256"]) or value["model"]!=MODEL):
            raise ValueError("Unsupported allowance/model/manifest.")
        owners=value["owners"]
        if not isinstance(owners,list) or not owners or len(owners)!=len(set(owners)) or any(not isinstance(o,str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}",o) for o in owners):
            raise ValueError("Select explicit native owners.")
        for key,ceiling in (("max_attempts",MAX_ATTEMPTS),("max_request_bytes",MAX_REQUEST_BYTES),("max_output_tokens",MAX_OUTPUT_TOKENS)):
            if type(value[key]) is not int or not 1<=value[key]<=ceiling:raise ValueError("Allowance limit is unsupported.")
        if type(value["max_total_estimate_usd"]) not in (int,float) or not 0<value["max_total_estimate_usd"]<=MAX_ESTIMATE_USD:
            raise ValueError("Use an estimate threshold no greater than USD 1.24; this is not a billing cap.")
        self.value=dict(value)
        self.expiry=datetime.fromisoformat(value["expires_at"])
        if self.expiry.tzinfo is None or self.expiry>stamp()+timedelta(hours=24):
            raise ValueError("Use an explicit allowance expiry within 24 hours.")
        self.ledger=path_only(value["ledger"]);self.key_file=path_only(value["key_file"])
        if self.ledger.suffix!=".json" or self.ledger==self.key_file:raise ValueError("Use separate allowance JSON and credential files.")
        if self.maximum()*value["max_attempts"]>value["max_total_estimate_usd"]:raise ValueError("The allowance does not cover its conservative request ceilings.")

    def maximum(self):
        return round(((self.value["max_request_bytes"]+FRAMING_TOKENS)*CACHE_WRITE_CEILING+self.value["max_output_tokens"]*OUTPUT_RATE)/1_000_000,6)

    def active(self):
        if stamp()>=self.expiry or stamp().date().isoformat()>PRICE_VALID_UNTIL:raise PermissionError("Native AI allowance/pricing expired; no request permitted.")

    def terms(self):
        return {**self.value,"endpoint":"https://api.openai.com/v1/responses","scope":"current-native-conversation-only",
                "store":False,"reasoning":"low","service_tier":"default","automatic_retries":0,
                "maximum_estimate_per_attempt_usd":self.maximum(),"pricing_valid_until":PRICE_VALID_UNTIL,
                "input_rate_per_million":INPUT_RATE,"output_rate_per_million":OUTPUT_RATE,
                "cached_rate_per_million":CACHED_RATE,"cache_write_30m_rate_per_million":CACHE_WRITE_30M_RATE,
                "max_billable_input_tokens_estimate":self.value["max_request_bytes"]+FRAMING_TOKENS,
                "dollar_billing_cap_guaranteed":False,
                "cache_write_ceiling_per_million":CACHE_WRITE_CEILING}


class AllowanceLedger:
    """Existing metadata-only JSON + stable OS lock; never resets on startup."""
    @staticmethod
    def create(policy):
        policy.active()
        path=policy.ledger
        if not path.parent.is_dir():raise ValueError("A private existing allowance directory is required.")
        lock=path.with_suffix(".lock")
        if path.exists() or lock.exists():raise ValueError("Existing allowance must never be replaced or reset.")
        with lock.open("xb") as f:f.write(b"0")
        with path.open("x",encoding="utf8") as f:
            json.dump({"policy_sha256":digest(policy.terms()),"revoked":False,"tickets":{}},f)

    def __init__(self,policy):
        self.policy=policy;self.path=policy.ledger;self.lock_path=self.path.with_suffix(".lock")
        if not self.path.is_file() or not self.lock_path.is_file():raise ValueError("Existing approved allowance ledger/lock required; no automatic creation.")
        with _locks_guard:self.thread_lock=_locks.setdefault(str(self.path),threading.RLock())
        with self.locked():pass

    @contextmanager
    def locked(self):
        import msvcrt
        with self.thread_lock,self.lock_path.open("r+b") as lock:
            deadline=time.monotonic()+5
            while True:
                try:lock.seek(0);msvcrt.locking(lock.fileno(),msvcrt.LK_NBLCK,1);break
                except OSError:
                    if time.monotonic()>=deadline:raise RuntimeError("Allowance is busy; nothing was resent.")
                    time.sleep(.02)
            try:
                state=load_json(self.path)
                if set(state)!={"policy_sha256","revoked","tickets"} or state["policy_sha256"]!=digest(self.policy.terms()) or type(state["revoked"]) is not bool or not isinstance(state["tickets"],dict):
                    raise PermissionError("Allowance metadata changed or is invalid.")
                before=canonical(state)
                yield state
                if canonical(state)!=before:
                    temp=self.path.with_name(self.path.name+"."+uuid.uuid4().hex+".tmp")
                    with temp.open("x",encoding="utf8") as f:
                        f.write(canonical(state));f.flush();os.fsync(f.fileno())
                    os.replace(temp,self.path)
            finally:
                lock.seek(0);msvcrt.locking(lock.fileno(),msvcrt.LK_UNLCK,1)

    def check(self,state):
        self.policy.active()
        if state["revoked"]:raise PermissionError("Native AI permission was revoked.")

    def used(self,state):
        return sum(bool(t.get("spent")) for t in state["tickets"].values())

    def reserved_estimate(self,state):
        # Do not trust editable per-ticket cost values to replenish the allowance.
        return round(self.used(state)*self.policy.maximum(),6)


def credential_reader(path):
    # Called only inside a separately armed, explicitly consented send fence.
    value=path_only(str(path)).read_text(encoding="utf8").strip()
    if not value or len(value)>1000 or any(c.isspace() for c in value):raise ValueError("A valid private API key file is required.")
    return value


def provider_transport(wire,send_fence):
    """One fixed HTTPS POST; no redirects, tools, SDK retries or proxy inheritance."""
    con=http.client.HTTPSConnection("api.openai.com",443,timeout=60)
    try:
        con.connect()
        with send_fence() as key:
            con.request("POST","/v1/responses",body=wire,headers={"Content-Type":"application/json","Authorization":"Bearer "+key})
        response=con.getresponse()
        raw=response.read(131073)
        if response.status!=200 or len(raw)>131072:raise RuntimeError("Native AI returned an HTTP or response-size failure; attempt remains spent.")
        return json.loads(raw.decode("utf8"))
    finally:con.close()


class NativeAI:
    def __init__(self,policy,ledger,*,key_reader=None,transport=provider_transport,network_scope=None,project_evidence=None,project_history=None,codex_history=None,notion_context=None,workspace_context=None):
        self.policy,self.ledger=policy,ledger
        self.project_evidence=project_evidence
        self.project_history=project_history
        self.codex_history=codex_history
        self.notion_context=notion_context
        self.workspace_context=workspace_context
        for history in (project_history,codex_history,notion_context,workspace_context):
            if history and (history.owner not in policy.value["owners"] or history.manifest_sha256 != policy.value["manifest_sha256"]):
                raise PermissionError("Project history must match the selected native owner and manifest.")
        if project_evidence and (project_evidence.owner not in policy.value["owners"]
                or project_evidence._value["manifest_sha256"]!=policy.value["manifest_sha256"]):
            raise ValueError("TODAY evidence is outside the approved native allowance.")
        self.key_reader=key_reader or (lambda:credential_reader(policy.key_file))
        self.transport=transport;self.network_scope=network_scope or __import__("contextlib").nullcontext

    def require_owner(self,owner):
        if owner.id not in self.policy.value["owners"] or owner.role!="native" or "native_write" not in owner.permissions:
            raise PermissionError("This owner is not authorized for native AI.")

    def request_payload(self, exposure):
        return {"model":MODEL,"store":False,"max_output_tokens":self.policy.value["max_output_tokens"],
                "reasoning":{"effort":"low"},"service_tier":"default","truncation":"disabled",
                "input":[{"role":"system","content":brain_dump_conversation.PROMPT+TODAY_PROMPT},{"role":"user","content":canonical(exposure)}],
                "text":{"format":{"type":"json_schema","name":"brain_dump_turn","strict":True,"schema":brain_dump_conversation.SCHEMA}}}

    def before_send(self):
        """Backend admission before spending a ticket; never a model request."""

    def reply_diagnostics(self):
        return {}

    def failure_diagnostics(self):
        return {}

    def failure_notice(self):
        return "AI reply was not saved. Your words remain saved; the attempt is spent. No automatic retry."

    def status(self,owner,conversation_id=None):
        self.require_owner(owner)
        with self.ledger.locked() as state:
            try:self.ledger.check(state);available=True
            except PermissionError:available=False
            candidates=[dict(t) for t in state["tickets"].values() if t["owner"]==owner.id and t["conversation_id"]==conversation_id and t["status"]=="prepared"]
            if conversation_id is not None:
                view=owner.native.get_conversation(conversation_id)
                latest=view["turns"][-1]["id"] if view["turns"] else None
                candidates=[t for t in candidates if view["status"]=="thinking"
                            and t.get("attempt_id")==view["response_attempt_id"] and t.get("user_turn_id")==latest]
            return {"available":available and self.ledger.used(state)<self.policy.value["max_attempts"],"model":MODEL,"remaining":self.policy.value["max_attempts"]-self.ledger.used(state),
                    "maximum_estimate_usd":self.policy.maximum(),"scope":"Selected owner's saved conversation, authorized relevant native memory and separately authorized source excerpts; no other owner records.",
                    "project_evidence":self.project_evidence.option(owner) if self.project_evidence else None,
                    "project_history":self.project_history.option(owner) if self.project_history else None,
                    "codex_history":self.codex_history.option(owner) if self.codex_history else None,
                    "image_attachments":bool(self.policy.value.get("allow_image_attachments")),
                    "native_memory":bool(self.policy.value.get("remember_native_history")),
                    "notion_context":self.notion_context.option(owner) if self.notion_context else None,
                    "workspace_context":self.workspace_context.option(owner) if self.workspace_context else None,
                    "pending":candidates[-1] if candidates else None}

    def snapshot(self,owner,cid,project_evidence_sha256=None,*,review_only=False,online_research=False,frozen_sources=False):
        self.require_owner(owner)
        view=owner.native.get_conversation(cid)
        if view["status"]!="thinking" or not view["turns"] or view["turns"][-1]["speaker"]!="user":
            raise BlockingIOError("This conversation no longer has the pending user message.")
        self.policy.active()
        memory=bool(self.policy.value.get("remember_native_history",False))
        context=owner.native.brain_dump_context(cid,current_thread_only=not memory,recall_recent=memory,
            history_cutoff=view.get("updated_at") if memory else None)
        if online_research:
            if not self.policy.value.get("allow_web_search"):raise PermissionError("Online research is not authorized for this backend.")
            context["online_research"]=True
        user=view["turns"][-1]
        from .chat_images import saved_images, image_refs
        images = saved_images(user)
        if images:
            if not self.policy.value.get("allow_image_attachments"):
                raise PermissionError("Screenshot transmission is not authorized for this connection.")
            context["user_images"] = images
            context["user_image_refs"] = image_refs(images)
        image_wire_bytes = len(canonical(images).encode("utf8")) if images else 0
        request_ceiling = self.policy.value["max_request_bytes"] + image_wire_bytes
        recent=next((t for t in context["recent_turns"] if t["turn_id"]==user["id"]),None)
        if recent is None:raise ValueError("The latest saved words are absent from context.")
        # Never send only a clipped tail of the just-submitted message.
        recent.update(text=user["text"],text_start=0,text_end=len(user["text"]),text_truncated=False)
        from .today_actions import TodayActions, available as actions_available
        if actions_available(owner):
            context['approved_business_action'] = TodayActions(owner).current()
            if getattr(self, 'today_marketing', False):
                if not memory:
                    raise PermissionError('Shared TODAY priorities need the existing authorized native memory scope; no scope was enabled automatically.')
                from .today_marketing import TodayMarketing
                context['today_marketing'] = TodayMarketing(owner, getattr(self,'today_marketing_bridge',None)).view()
        if self.project_history:
            context["authorized_project_history"]=self.project_history.for_request(owner,{**user,"response_attempt_id":view["response_attempt_id"]},review_only=review_only)
        if self.codex_history:
            context["authorized_codex_history"]=self.codex_history.for_request(owner,{**user,"response_attempt_id":view["response_attempt_id"]},review_only=review_only)
        if self.notion_context:
            context["authorized_notion_context"]=self.notion_context.for_request(owner,{**user,"response_attempt_id":view["response_attempt_id"]},review_only=review_only or frozen_sources)
        if self.workspace_context:
            recent_user_words=[turn['text'] for turn in view['turns'][:-1] if turn['speaker']=='user'][-2:]
            context['authorized_workspace_context']=self.workspace_context.for_request(owner,{**user,'response_attempt_id':view['response_attempt_id'],
                'recent_user_words':recent_user_words},review_only=review_only or frozen_sources)
        if project_evidence_sha256 is not None:
            if not self.project_evidence:raise PermissionError("No project snapshot was approved at startup.")
            select=self.project_evidence.selected
            if review_only and hasattr(self.project_evidence,"review_copy"):select=self.project_evidence.review_copy
            context["project_evidence"]=select(owner,project_evidence_sha256)
        # Current-process permissions/storage facts are available without another
        # owner lookup. They describe available routes, never completed work or traction.
        cap=owner.capabilities()
        names=("storage_owner","role","native_brain_dump","native_write","build_read","build_mutations",
               "writing_workspace","writing_write","long_storage","newsletter_storage","contextual_learn",
               "contextual_learn_write","connected_ingestion")
        context["runtime_facts"]={"source_id":"runtime-owner:"+owner.id,"as_of":view.get("updated_at",user["created_at"]),
            "time_basis":"saved-response-attempt; source message dates remain separate",
            "scope":"Selected owner in this process; availability and permission facts only.",
            "capabilities":{key:cap[key] for key in names},
            "external_context":{"live_git":False,"codex_activity":False,"other_owner_history":False,
                                "business_accounts":False,"external_research":False},
            "supplied_context":{"native_memory_enabled":memory,
                "codex_captured_reports":bool(context.get("authorized_codex_history",{}).get("entries")),
                "codex_event_excerpts":any(e.get("data",{}).get("capture_mode")=="captured_event" for e in context.get("authorized_codex_history",{}).get("entries",[])),
                "notion_page_excerpts":bool(context.get("authorized_notion_context",{}).get("entries")),
                "current_code_document_excerpts":bool(context.get('authorized_workspace_context',{}).get('entries')),
                "interpretation":"Live process/tool activity remains unavailable; supplied dated reports/pages and native words are separate evidence."},
            "interpretation":"These facts do not prove successful use, implementation quality, progress, publication or revenue."}
        if "project_evidence" in context:
            evidence=context["project_evidence"]
            context["runtime_facts"]["selected_project_context"]={"sha256":evidence["sha256"],
                "as_of":evidence["as_of"],"kind":evidence.get("kind","frozen_document_snapshot"),
                "interpretation":"An explicitly selected observation/report, not continuous live activity."}
        # Spend the one existing request budget across memory and source
        # envelopes. Never silently clip the latest saved words or alter a
        # source envelope/hash. Drop lower-priority native excerpts first.
        def serialize():
            transmitted=json.loads(canonical(context))
            transmitted["context_limits"].pop("discovery_review_epoch",None)
            exposure={"date":view["date"],"request_created_at":user["created_at"],"conversation_id":cid,"conversation_context":transmitted}
            return canonical(self.request_payload(exposure)).encode("utf8")
        wire=serialize()
        if memory:
            while len(wire)>request_ceiling:
                if context.get("historical_assistant_replies"):
                    context.pop("historical_assistant_replies")
                elif context["historical_user_statements"]:
                    context["historical_user_statements"].pop()
                    context["context_limits"]["cross_session_memory"]=any(t["conversation_id"]!=cid for t in context["historical_user_statements"])
                elif len(context["recent_turns"])>1:
                    context["recent_turns"].pop(0)
                    context["context_limits"]["older_turns_omitted"]+=1
                else:break
                context["context_limits"]["request_budget_omissions"]=context["context_limits"].get("request_budget_omissions",0)+1
                wire=serialize()
        # All sources share the existing request ceiling. Reduce their frozen
        # optional exposure only during preparation, never after a ticket exists.
        if not review_only and not frozen_sources:
            reduced_any=False
            sources=(('authorized_notion_context',self.notion_context),('authorized_project_history',self.project_history),
                     ('authorized_workspace_context',self.workspace_context),('authorized_codex_history',self.codex_history))
            while len(wire)>request_ceiling:
                reduced=False
                multiple=[(field,source) for field,source in sources if len(context.get(field,{}).get('entries',[]))>1]
                for field,source in multiple or sources:
                    if source and source.reduce_request(owner,{**user,'response_attempt_id':view['response_attempt_id']}):
                        context[field]=source.for_request(owner,{**user,'response_attempt_id':view['response_attempt_id']},review_only=True)
                        wire=serialize();reduced=True;reduced_any=True;break
                if not reduced:break
            if reduced_any:
                # Rebuild native-memory selection against the final frozen source
                # sizes, so later preview/send checks produce identical bytes.
                return self.snapshot(owner,cid,project_evidence_sha256,review_only=False,
                    online_research=online_research,frozen_sources=False)
        if len(wire)>request_ceiling:raise ValueError("Saved words/context exceed the approved input ceiling; no AI request was made.")
        return view,context,wire

    def matches(self,ticket,owner,cid,*,review_only=False):
        view,context,wire=self.snapshot(owner,cid,ticket.get("project_evidence_sha256"),review_only=review_only,online_research=ticket.get("online_research",False),frozen_sources=True)
        if (ticket["request_sha256"]!=hashlib.sha256(wire).hexdigest()
                or ticket["review_epoch"]!=context["context_limits"]["discovery_review_epoch"]
                or ticket["attempt_id"]!=view["response_attempt_id"] or ticket["user_turn_id"]!=view["turns"][-1]["id"]):
            raise BlockingIOError("Saved context, corrections or response attempt changed; review a fresh request.")
        return view,context,wire

    def preview(self,owner,ticket,*,review_only=False):
        view,context,wire=self.matches(ticket,owner,ticket["conversation_id"],review_only=review_only)
        return {"request_json":wire.decode("utf8"),"request_bytes":len(wire),"ticket":ticket,"conversation":view,"context":context,"model":MODEL,
                "maximum_estimate_usd":self.policy.maximum(),"remaining":self.status(owner)["remaining"]}

    def prepare(self,owner,cid,data):
        preparation_started=time.monotonic()
        self.require_owner(owner)
        retry=data.get("retry") is True
        expected={"client_request_id","retry"} if retry else {"client_request_id","text","input_method"}
        if "images" in data:
            from .chat_images import validate_images
            if retry or not self.policy.value.get("allow_image_attachments"):
                raise PermissionError("Screenshot transmission needs an authorized subscription connection.")
            validate_images(data["images"])
            expected = expected | {"images"}
        if "online_research" in data:
            expected=expected|{"online_research"}
            if type(data["online_research"]) is not bool or not self.policy.value.get("allow_web_search"):
                raise PermissionError("Online research requires a separately authorized subscription backend.")
        if "project_context_plan_sha256" in data:
            expected=expected|{"project_context_plan_sha256"}
            if "project_evidence_sha256" in data:raise ValueError("Select one context source mechanism.")
            from .today_project_context import TodayContextSelection
            from .project_business_evidence import ProjectBusinessEvidence
            if not isinstance(self.project_evidence,(TodayContextSelection,ProjectBusinessEvidence)):raise PermissionError("No TODAY source plan was approved at startup.")
            self.project_evidence.validate_selection(owner,data["project_context_plan_sha256"])
        if "project_evidence_sha256" in data:
            expected=expected|{"project_evidence_sha256"}
            if not self.project_evidence:raise PermissionError("No project snapshot was approved at startup.")
            self.project_evidence.selected(owner,data["project_evidence_sha256"])
        if set(data)!=expected or not isinstance(data["client_request_id"],str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}",data["client_request_id"]):
            raise ValueError("Use one exact client request identity and saved-message action.")
        if not retry and (not isinstance(data["text"],str) or not 1<=len(data["text"].strip()) or len(data["text"])>10000 or data["input_method"]!="text"):
            raise ValueError("Write 1Ã¢â‚¬â€œ10,000 characters; no words were transmitted.")
        identity=data["client_request_id"];fingerprint=digest(data)
        ticket=None;view=None
        with self.ledger.locked() as state:
            self.ledger.check(state)
            old=state["tickets"].get(identity)
            if old:
                if old["owner"]!=owner.id or old["conversation_id"]!=cid or old["input_sha256"]!=fingerprint:raise PermissionError("Request identity belongs to different saved words or owner.")
                if old["status"]!="prepared":raise BlockingIOError("This request was already used or interrupted; nothing was resent.")
                ticket=dict(old)
            else:
                if self.ledger.used(state)>=self.policy.value["max_attempts"]:raise PermissionError("Native AI allowance exhausted; no words transmitted.")
                # Persist an idempotency tombstone before saving the user turn.
                state["tickets"][identity]={"id":identity,"owner":owner.id,"conversation_id":cid,"input_sha256":fingerprint,"status":"preparing","spent":False,"created_at":stamp().isoformat()}
        if ticket:return self.preview(owner,ticket)
        try:
            view=owner.native.begin_conversation_retry(cid) if retry else owner.native.start_conversation_turn(cid,data["text"],"text",**({"images":data["images"]} if "images" in data else {}))
            for history in (self.project_history,self.codex_history):
                if history:
                    try:history.history.request_refresh(owner,"conversation_start")
                    except PermissionError:pass # Revoked sources stay omitted; native words are already saved.
            selected_sha256=data.get("project_evidence_sha256")
            if "project_context_plan_sha256" in data:
                selected_sha256=self.project_evidence.capture_selection(owner,data["project_context_plan_sha256"])
            view,context,wire=self.snapshot(owner,cid,selected_sha256,online_research=data.get("online_research",False))
            ticket={"id":identity,"owner":owner.id,"conversation_id":cid,"input_sha256":fingerprint,"status":"prepared","spent":False,
                    "project_evidence_sha256":selected_sha256,
                    "online_research":data.get("online_research",False),
                    "request_sha256":hashlib.sha256(wire).hexdigest(),"attempt_id":view["response_attempt_id"],"user_turn_id":view["turns"][-1]["id"],
                    "review_epoch":context["context_limits"]["discovery_review_epoch"],"created_at":stamp().isoformat(),
                    "preparation_seconds":round(time.monotonic()-preparation_started,3)}
            with self.ledger.locked() as state:
                self.ledger.check(state)
                if state["tickets"][identity]["status"]!="preparing":raise PermissionError("AI permission withdrawn while saving the request.")
                state["tickets"][identity]=ticket
            return self.preview(owner,ticket)
        except Exception:
            if view:owner.native.mark_conversation_response_failed(cid,{"kind":"native_ai_prepare_failed"},expected_response={"attempt_id":view["response_attempt_id"],"user_turn_id":view["turns"][-1]["id"]})
            with self.ledger.locked() as state:
                if state["tickets"][identity]["status"]=="preparing":state["tickets"][identity]["status"]="prepare_failed"
            raise

    def revoke(self,owner,cid,data):
        self.require_owner(owner)
        if set(data)!={"ticket_id"} or not isinstance(data["ticket_id"],str):raise ValueError("Select the exact pending AI request.")
        with self.ledger.locked() as state:
            t=state["tickets"].get(data["ticket_id"])
            if not t or t["owner"]!=owner.id or t["conversation_id"]!=cid:raise PermissionError("No such request for this owner.")
            if t["status"]=="completed":raise BlockingIOError("This reply is already saved; withdrawal cannot unsend a completed request.")
            t["status"]="revoked";ticket=dict(t)
        if ticket.get("attempt_id"):
            owner.native.recover_interrupted_reply(cid,{"attempt_id":ticket["attempt_id"],"user_turn_id":ticket["user_turn_id"]})
        return {"revoked":True}

    def revoke_allowance(self):
        with self.ledger.locked() as state:state["revoked"]=True

    def send(self,owner,cid,data):
        self.require_owner(owner)
        if set(data)!={"ticket_id","request_sha256","consent"} or data["consent"] is not True:raise PermissionError("Explicit permission for this exact request is required.")
        with self.ledger.locked() as state:
            self.ledger.check(state);t=state["tickets"].get(data["ticket_id"])
            if not t or t["owner"]!=owner.id or t["conversation_id"]!=cid or t.get("request_sha256")!=data["request_sha256"]:raise PermissionError("Wrong request, conversation or owner.")
            if t["status"]!="prepared" or t["spent"]:raise BlockingIOError("Request already spent/revoked; nothing was resent.")
            if self.ledger.used(state)>=self.policy.value["max_attempts"]:raise PermissionError("Native AI allowance exhausted.")
            if round(self.ledger.reserved_estimate(state)+self.policy.maximum(),6)>self.policy.value["max_total_estimate_usd"]:
                raise PermissionError("Native AI estimated-cost reservation threshold exhausted.")
            view,context,wire=self.matches(t,owner,cid)
            self.before_send()
            # Admission may discover a changed account. Revalidate the exact input.
            view,context,wire=self.matches(t,owner,cid)
            t["spent"]=True;t["status"]="sent";t["sent_at"]=stamp().isoformat()
            t["reserved_estimate_usd"]=self.policy.maximum();ticket=dict(t)
        usage=None;saved=None
        @contextmanager
        def send_fence():
            with self.ledger.locked() as state:
                self.ledger.check(state)
                if state["tickets"][ticket["id"]]["status"]!="sent":raise PermissionError("Request revoked before transmission.")
                self.matches(ticket,owner,cid)
                yield self.key_reader()
        try:
            with self.network_scope():raw=self.transport(wire,send_fence)
            if isinstance(raw,dict):usage=self.usage(raw)
            actual_model=raw.get("model") if isinstance(raw,dict) else None
            if (not isinstance(actual_model,str) or not re.fullmatch(re.escape(MODEL)+r"(?:-\d{4}-\d{2}-\d{2})?",actual_model)
                    or raw.get("status")!="completed"):
                raise ValueError("Provider returned an unexpected model or incomplete response.")
            text="".join(c["text"] for item in raw.get("output",[]) if isinstance(item,dict) and item.get("type")=="message" for c in item.get("content",[]) if isinstance(c,dict) and c.get("type")=="output_text")
            response=brain_dump_conversation.parse_response(text)
            from .today_actions import available as actions_available
            proposal=brain_dump_conversation.ground_proposal(response.get("insight_proposal"),context)
            action=brain_dump_conversation.ground_business_action(response.get('business_action'),context)
            refs=[{k:t[k] for k in ("conversation_id","turn_id","sequence","created_at","text_start","text_end")} for t in context["recent_turns"]+context["historical_user_statements"]]
            with self.ledger.locked() as state:
                self.ledger.check(state)
                if state["tickets"][ticket["id"]]["status"]!="sent":raise PermissionError("Request revoked; reply not saved.")
                self.matches(ticket,owner,cid)
                linked_handoff = any(item.get("data", {}).get("development_handoff")
                    for item in context.get("authorized_codex_history", {}).get("entries", []))
                saved=owner.native.save_conversation_assistant_turn(cid,response["reply"],actual_model,usage,
                    {"business_action":action,"kind":"authorized_native_ai","requested_model":MODEL,"allowance_id":self.policy.value["allowance_id"],"request_sha256":ticket["request_sha256"],"source_refs":refs,
                     "project_evidence":context.get("project_evidence"),"project_history":context.get("authorized_project_history"),
                     "codex_history":context.get("authorized_codex_history"),"notion_context":context.get("authorized_notion_context"),
                     "workspace_context":context.get('authorized_workspace_context'),
                     "runtime_facts":context["runtime_facts"],"preparation_seconds":ticket.get("preparation_seconds"),**self.reply_diagnostics()},
                    expected_response={"attempt_id":ticket["attempt_id"],"user_turn_id":ticket["user_turn_id"]},
                    insight_proposal=proposal,expected_discovery_epoch=context["context_limits"]["discovery_review_epoch"],
                    **({"development_handoff_guard":lambda:self.matches(ticket,owner,cid)} if linked_handoff or actions_available(owner) else {}))
                state["tickets"][ticket["id"]].update(status="completed",usage=usage,completed_at=stamp().isoformat())
            return {"conversation":saved,"response":response,"mode":"ai","model":actual_model}
        except Exception as exc:
            if saved is not None:
                # The native SQLite commit is authoritative; reservation was already
                # durable. A bookkeeping failure must not claim the reply was lost.
                return {"conversation":saved,"response":response,"mode":"ai","model":actual_model,
                        "notice":"Reply and usage are saved. Allowance completion bookkeeping failed; the attempt remains spent."}
            with self.ledger.locked() as state:
                item=state["tickets"][ticket["id"]]
                if item["status"]!="revoked":item["status"]="failed"
                item.update(error_kind=type(exc).__name__,usage=usage,completed_at=stamp().isoformat(),**self.failure_diagnostics())
            owner.native.mark_conversation_response_failed(cid,{"kind":"native_ai_failed","error_kind":type(exc).__name__,"api_usage":usage,**self.failure_diagnostics()},
                expected_response={"attempt_id":ticket["attempt_id"],"user_turn_id":ticket["user_turn_id"]})
            raise RuntimeError(self.failure_notice()) from None

    def usage(self,raw):
        # Reasoning/non-visible formatting are included in output_tokens, not extra.
        u=raw.get("usage")
        if not isinstance(u,dict):
            return {"model":MODEL,"estimated_cost_usd":None,"notice":"Provider usage unavailable; attempt remains spent."}
        def count(value):
            return value if type(value) is int and value>=0 else None
        result={k:count(u.get(k)) for k in ("input_tokens","output_tokens","total_tokens")}
        details=u.get("input_tokens_details") if isinstance(u.get("input_tokens_details"),dict) else {}
        writes=details.get("cache_write_tokens_details") if isinstance(details.get("cache_write_tokens_details"),dict) else {}
        output=u.get("output_tokens_details") if isinstance(u.get("output_tokens_details"),dict) else {}
        result.update(model=MODEL,returned_model=raw.get("model"),
            cached_input_tokens=count(details.get("cached_tokens")),
            cache_write_tokens=count(details.get("cache_write_tokens")),
            cache_write_30m_tokens=count(writes.get("ttl_30m_tokens")),
            cache_write_12h_tokens=count(writes.get("ttl_12h_tokens")),
            reasoning_tokens=count(output.get("reasoning_tokens")),
            estimated_cost_usd=None,conservative_estimated_cost_usd=None)
        inputs,outputs=result["input_tokens"],result["output_tokens"]
        if inputs is not None and outputs is not None:
            worst=round((inputs*CACHE_WRITE_CEILING+outputs*OUTPUT_RATE)/1_000_000,6)
            result["conservative_estimated_cost_usd"]=worst
            result["estimated_cost_usd"]=worst
            cached,written=result["cached_input_tokens"],result["cache_write_tokens"]
            w30,w12=result["cache_write_30m_tokens"],result["cache_write_12h_tokens"]
            if (None not in (cached,written,w30,w12) and cached+written<=inputs and w30+w12==written):
                ordinary=inputs-cached-written
                result["ordinary_input_tokens"]=ordinary
                result["estimated_cost_usd"]=round((ordinary*INPUT_RATE+cached*CACHED_RATE+
                    w30*CACHE_WRITE_30M_RATE+w12*CACHE_WRITE_CEILING+outputs*OUTPUT_RATE)/1_000_000,6)
                result["cost_basis"]="provider token categories at reviewed list prices; not invoice"
            else:
                result["cost_basis"]="highest reviewed input rate; missing/inconsistent category detail"
        return result
