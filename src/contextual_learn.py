"""Durable two-part LEARN. Explicit additive migration; no startup/provider side effects."""
import json,uuid
from datetime import datetime,timezone
from .posts import exact_fields,valid_id,valid_revision,valid_text
from .learn_context_sources import canonical,digest,resolve,catalog,messages
from .learn_context_research import validate,safe_url,PROMPT

TABLES=frozenset({"learn_context_features","learn_context_activities","learn_context_permissions","learn_context_events","learn_context_runs"})
STATEMENTS=[
 "CREATE TABLE IF NOT EXISTS learn_context_features(name TEXT PRIMARY KEY,version INTEGER NOT NULL)",
 """CREATE TABLE IF NOT EXISTS learn_context_activities(id TEXT PRIMARY KEY,create_hash TEXT NOT NULL,
 conversation_id TEXT REFERENCES conversation_sessions(id),project_id TEXT REFERENCES build_projects(id),
 original_json TEXT NOT NULL,source_json TEXT NOT NULL,revision INTEGER NOT NULL CHECK(revision>0),created_at TEXT NOT NULL,updated_at TEXT NOT NULL)""",
 """CREATE TABLE IF NOT EXISTS learn_context_permissions(activity_id TEXT NOT NULL REFERENCES learn_context_activities(id),
 revision INTEGER NOT NULL CHECK(revision>0),allowed INTEGER NOT NULL CHECK(allowed IN (0,1)),source_json TEXT NOT NULL,created_at TEXT NOT NULL,
 PRIMARY KEY(activity_id,revision))""",
 """CREATE TABLE IF NOT EXISTS learn_context_events(id TEXT PRIMARY KEY,activity_id TEXT NOT NULL REFERENCES learn_context_activities(id),
 revision INTEGER NOT NULL CHECK(revision>0),request_hash TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('start','amend','note','decision','handoff')),
 payload_json TEXT NOT NULL,created_at TEXT NOT NULL,UNIQUE(activity_id,revision))""",
 """CREATE TABLE IF NOT EXISTS learn_context_runs(id TEXT PRIMARY KEY,activity_id TEXT NOT NULL REFERENCES learn_context_activities(id),
 request_hash TEXT NOT NULL,request_json TEXT NOT NULL,context_json TEXT NOT NULL,provider TEXT NOT NULL CHECK(provider IN ('offline','mock')),
 status TEXT NOT NULL CHECK(status IN ('pending','complete','unavailable','failed')),result_json TEXT,notice TEXT NOT NULL,created_at TEXT NOT NULL,completed_at TEXT)""",
 """CREATE TRIGGER IF NOT EXISTS learn_context_identity BEFORE UPDATE OF id,create_hash,conversation_id,project_id,original_json,source_json,created_at
 ON learn_context_activities BEGIN SELECT RAISE(ABORT,'Original learning question and source are retained'); END""",
 """CREATE TRIGGER IF NOT EXISTS learn_context_run_identity BEFORE UPDATE OF id,activity_id,request_hash,request_json,context_json,provider,created_at
 ON learn_context_runs BEGIN SELECT RAISE(ABORT,'Research request provenance is immutable'); END""",
 """CREATE TRIGGER IF NOT EXISTS learn_context_result BEFORE UPDATE OF result_json ON learn_context_runs WHEN OLD.status!='pending'
 BEGIN SELECT RAISE(ABORT,'Research history is immutable'); END""",
]
for table in ("learn_context_permissions","learn_context_events"):
 for action in ("UPDATE","DELETE"):
  STATEMENTS.append(f"CREATE TRIGGER IF NOT EXISTS {table}_{action.lower()} BEFORE {action} ON {table} BEGIN SELECT RAISE(ABORT,'Learning history is append-only'); END")


def migrate(con):
    if con.execute("PRAGMA user_version").fetchone()[0]!=9:raise RuntimeError("Contextual LEARN requires existing schema v9.")
    con.execute("SAVEPOINT contextual_learn")
    try:
        for sql in STATEMENTS:con.execute(sql)
        row=con.execute("SELECT version FROM learn_context_features WHERE name='contextual'").fetchone()
        if row and row[0]!=1:raise RuntimeError("Unsupported contextual LEARN storage.")
        con.execute("INSERT OR IGNORE INTO learn_context_features VALUES('contextual',1)")
        con.execute("RELEASE contextual_learn")
    except BaseException:
        con.execute("ROLLBACK TO contextual_learn");con.execute("RELEASE contextual_learn");raise


def stamp():return datetime.now(timezone.utc).isoformat()
def optional(value,limit=3000):
    if value!="":valid_text(value,limit)
    return value


class ContextualLearn:
    def __init__(self,db,*,mock_provider=None,source_guard=None,answer_provider_for=None,answer_owner_for=None):
        self.db,self.mock_provider=db,mock_provider
        self.source_guard=source_guard or (lambda source:None)
        from .learn_value import ValueLearn
        self.value=ValueLearn(self,provider_for=answer_provider_for,owner_for=answer_owner_for)
    @property
    def provider(self):return "mock" if self.mock_provider else "offline"
    def availability(self):
        return {"provider":self.provider,"external_research":False,"mocked":bool(self.mock_provider),"answers":self.value.availability(),
            "notice":"Synthetic research fixture; NOT real research." if self.mock_provider else "External research is disabled. Save your question, known facts, gaps, references and decisions locally; no sources or businesses are invented."}
    def installed(self):
        with self.db.connect() as con:
            tables={r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            row=con.execute("SELECT version FROM learn_context_features WHERE name='contextual'").fetchone() if TABLES<=tables else None
            return bool(row and row[0]==1)
    def sources(self,**permissions):
        with self.db.connect() as con:return catalog(con,**permissions)
    def source_messages(self,kind,identity):
        self.source_guard({"type":kind})
        with self.db.connect() as con:return messages(con,kind,identity)
    def preview(self,data):
        exact_fields(data,{"source"});self.source_guard(data["source"])
        with self.db.connect() as con:return resolve(con,data["source"])
    def references(self):
        with self.db.connect() as con:
            return [dict(r) for r in con.execute("SELECT id,title,source_title,source_url,publisher,item_type FROM learn_recommendations ORDER BY created_at DESC LIMIT 100")]
    def create(self,data):
        exact_fields(data,{"id","question","known","next_step","source","reviewed_source_hash","allow_local"})
        valid_id(data["id"]);valid_text(data["question"],3000);optional(data["known"]);optional(data["next_step"])
        if data["allow_local"] is not True:raise ValueError("Explicit local LEARN source consent is required; this grants no research transmission or POSTS permission.")
        with self.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            old=con.execute("SELECT create_hash FROM learn_context_activities WHERE id=?",(data["id"],)).fetchone()
            if old:
                if old[0]!=digest(data):raise BlockingIOError("Activity identity belongs to another original question/source.")
            else:
                self.source_guard(data["source"])
                source=resolve(con,data["source"])
                if data["reviewed_source_hash"]!=source["source_hash"]:raise BlockingIOError("Review the current exact source before consent.")
                words={k:data[k] for k in ("question","known","next_step")}
                con.execute("INSERT INTO learn_context_activities VALUES(?,?,?,?,?,?,1,?,?)",(data["id"],digest(data),source["conversation_id"],source["project_id"],canonical(words),canonical(source),stamp(),stamp()))
                con.execute("INSERT INTO learn_context_permissions VALUES(?,1,1,?,?)",(data["id"],canonical(source),stamp()))
                con.execute("INSERT INTO learn_context_events VALUES(?,?,1,?,'start',?,?)",(str(uuid.uuid4()),data["id"],digest(data),canonical(words),stamp()))
        return self.get(data["id"])
    def _state(self,con,identity):
        valid_id(identity)
        row=con.execute("SELECT * FROM learn_context_activities WHERE id=?",(identity,)).fetchone()
        if not row:raise KeyError("Learning activity not found in this owner")
        activity=dict(row);activity["original"]=json.loads(activity.pop("original_json"));activity.pop("create_hash")
        permission=dict(con.execute("SELECT * FROM learn_context_permissions WHERE activity_id=? ORDER BY revision DESC LIMIT 1",(identity,)).fetchone())
        source=json.loads(permission.pop("source_json"));permission.pop("activity_id")
        self.source_guard(source["selector"])
        state="revoked"
        if permission["allowed"]:
            try:state="current" if resolve(con,source["selector"])["source_hash"]==source["source_hash"] else "changed"
            except (KeyError,ValueError,BlockingIOError):state="missing_or_changed"
        events=[{**dict(r),"payload":json.loads(r["payload_json"])} for r in con.execute("SELECT * FROM learn_context_events WHERE activity_id=? ORDER BY revision",(identity,))]
        current=activity["original"].copy();choices={}
        for event in events:
            event.pop("payload_json");event.pop("request_hash")
            if event["kind"]=="amend":current=event["payload"].copy()
            if event["kind"]=="decision":
                d=event["payload"];choices[d["run_id"]+":"+d["kind"]+":"+d["item_id"]]=d
        for event in events:
            if event["kind"]=="handoff" and (state!="current" or event["payload"]["permission_revision"]!=permission["revision"] or event["payload"]["question"]!=current):
                event["payload"]={"destination":event["payload"]["destination"],"status":"inactive_source_permission_changed","destination_status":"not_connected"}
        activity.pop("source_json")
        activity.update(current=current,permission=permission,source_state=state,events=events,choices=choices,
            source=source if state=="current" else {"selector":source["selector"],"conversation_id":source["conversation_id"],"project_id":source["project_id"],"turns":[],"source_hash":source["source_hash"]})
        return activity
    def _context(self,con,identity,revision,authorization_revision,reference_ids):
        valid_revision(revision);valid_revision(authorization_revision)
        state=self._state(con,identity)
        if state["revision"]!=revision:raise BlockingIOError("Learning question or decisions changed; reopen current activity.")
        if state["permission"]["revision"]!=authorization_revision or state["source_state"]!="current":raise BlockingIOError("LEARN permission or source changed; review and authorize again.")
        if not isinstance(reference_ids,list) or len(reference_ids)>12 or len(set(reference_ids))!=len(reference_ids):raise ValueError("Select distinct saved references.")
        refs=[]
        for ref in reference_ids:
            valid_id(ref)
            row=con.execute("SELECT id,source_title,source_url,publisher,item_type FROM learn_recommendations WHERE id=?",(ref,)).fetchone()
            if not row:raise KeyError("Selected recommendation missing in this owner")
            safe_url(row["source_url"]);refs.append(dict(row))
        return {"activity_id":identity,"revision":revision,"authorization_revision":authorization_revision,
            "question":state["current"]["question"],"self_reported_knowledge":state["current"]["known"],"desired_next_step":state["current"]["next_step"],
            "source":state["source"],"selected_saved_references":refs,"provider":self.provider}
    def get(self,identity):
        with self.db.connect() as con:
            con.execute("BEGIN")
            state=self._state(con,identity)
            runs=[]
            for row in con.execute("SELECT id,status,provider,notice,result_json,created_at FROM learn_context_runs WHERE activity_id=? ORDER BY created_at,id",(identity,)):
                run=dict(row);run["result"]=json.loads(run.pop("result_json") or "null");runs.append(run)
        state.update(runs=runs,answers=self.value.history(state),availability=self.availability())
        return state
    def list(self):
        with self.db.connect() as con:
            return [{**dict(r),"original":json.loads(r["original_json"])} for r in con.execute("SELECT id,original_json,revision,created_at,updated_at FROM learn_context_activities ORDER BY updated_at DESC,id")]
    def export(self):
        return [self.get(item["id"]) for item in self.list()]
    def authorize(self,identity,data):
        exact_fields(data,{"revision","allowed","source","reviewed_source_hash"});valid_revision(data["revision"])
        if type(data["allowed"]) is not bool:raise ValueError("Use explicit permission.")
        with self.db.connect() as con:
            con.execute("BEGIN IMMEDIATE");state=self._state(con,identity)
            if state["permission"]["revision"]!=data["revision"]:raise BlockingIOError("Permission revision changed.")
            previous=json.loads(con.execute("SELECT source_json FROM learn_context_permissions WHERE activity_id=? ORDER BY revision DESC LIMIT 1",(identity,)).fetchone()[0])
            if data["allowed"]:
                self.source_guard(data["source"])
                source=resolve(con,data["source"])
                if (source["conversation_id"],source["project_id"])!=(previous["conversation_id"],previous["project_id"]):raise ValueError("A different source requires a new activity.")
                if data["reviewed_source_hash"]!=source["source_hash"]:raise BlockingIOError("Review changed source words first.")
            else:
                if data["source"] is not None or data["reviewed_source_hash"] is not None:raise ValueError("Withdrawal does not select new content.")
                source=previous
            con.execute("INSERT INTO learn_context_permissions VALUES(?,?,?,?,?)",(identity,data["revision"]+1,int(data["allowed"]),canonical(source),stamp()))
        return self.get(identity)
    def _finding(self,con,identity,run_id,kind,item_id):
        valid_id(run_id);valid_id(item_id)
        if kind not in ("resource","opportunity"):raise ValueError("Choose a resource or opportunity.")
        row=con.execute("SELECT result_json,context_json FROM learn_context_runs WHERE id=? AND activity_id=? AND status IN ('complete','unavailable')",(run_id,identity)).fetchone()
        if not row:raise KeyError("Finding run not available in this activity")
        context=json.loads(row[1]);state=self._state(con,identity)
        if (state["source_state"]!="current" or context["authorization_revision"]!=state["permission"]["revision"]
            or context["source"]["source_hash"]!=state["source"]["source_hash"]
            or (context["question"],context["self_reported_knowledge"],context["desired_next_step"])!=tuple(state["current"][k] for k in ("question","known","next_step"))):
            raise BlockingIOError("Finding context changed; research the corrected question before using this result.")
        result=json.loads(row[0]);items=result["resources" if kind=="resource" else "opportunities"]
        item=next((i for i in items if i["id"]==item_id),None)
        if not item:raise KeyError("Finding not found")
        return {"item":item,"sources":result["sources"],"research_status":result["research_status"]}
    def record(self,identity,data):
        exact_fields(data,{"id","revision","kind","payload"});valid_id(data["id"]);valid_revision(data["revision"])
        kind,payload=data["kind"],data["payload"]
        if kind=="amend":
            exact_fields(payload,{"question","known","next_step"});valid_text(payload["question"],3000);optional(payload["known"]);optional(payload["next_step"])
        elif kind=="note":exact_fields(payload,{"text"});valid_text(payload["text"],6000)
        elif kind=="decision":
            exact_fields(payload,{"run_id","kind","item_id","choice","reason"});optional(payload["reason"])
            if payload["choice"] not in ("saved","rejected","selected","exploring"):raise ValueError("Choose a local finding decision.")
        else:raise ValueError("Use an explicit question correction, note or finding decision.")
        with self.db.connect() as con:
            con.execute("BEGIN IMMEDIATE");old=con.execute("SELECT activity_id,request_hash FROM learn_context_events WHERE id=?",(data["id"],)).fetchone()
            if old:
                if tuple(old)!=(identity,digest(data)):raise BlockingIOError("Event identity belongs to another request.")
            else:
                state=self._state(con,identity)
                if state["revision"]!=data["revision"]:raise BlockingIOError("Activity revision changed; your input has not been saved.")
                if kind=="decision":
                    if state["source_state"]!="current":raise BlockingIOError("Review source permission before using findings.")
                    self._finding(con,identity,payload["run_id"],payload["kind"],payload["item_id"])
                con.execute("INSERT INTO learn_context_events VALUES(?,?,?,?,?,?,?)",(data["id"],identity,data["revision"]+1,digest(data),kind,canonical(payload),stamp()))
                con.execute("UPDATE learn_context_activities SET revision=revision+1,updated_at=? WHERE id=? AND revision=?",(stamp(),identity,data["revision"]))
        return self.get(identity)
    def prepare(self,identity,data):
        exact_fields(data,{"revision","authorization_revision","reference_ids"})
        with self.db.connect() as con:context=self._context(con,identity,data["revision"],data["authorization_revision"],data["reference_ids"])
        context["context_sha256"]=digest(context)
        return {"context":context,"request_sha256":digest(context),"external_transmission":False,"availability":self.availability()}
    def run(self,identity,data):
        exact_fields(data,{"id","revision","authorization_revision","reference_ids","request_sha256","allow_external"});valid_id(data["id"])
        if data["allow_external"] is not False:raise ValueError("External research is not enabled or authorized by local permission.")
        inputs={k:data[k] for k in ("revision","authorization_revision","reference_ids")}
        with self.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            old=con.execute("SELECT activity_id,request_hash FROM learn_context_runs WHERE id=?",(data["id"],)).fetchone()
            if old:
                if tuple(old)!=(identity,digest(data)):raise BlockingIOError("Research request identity changed.")
                return self._run(con,data["id"])
            prepared=self._context(con,identity,**inputs)
            prepared["context_sha256"]=digest(prepared)
            if digest(prepared)!=data["request_sha256"]:raise BlockingIOError("Review this exact source/question/reference request first.")
            con.execute("INSERT INTO learn_context_runs VALUES(?,?,?,?,?,?,'pending',NULL,?,?,NULL)",(data["id"],identity,digest(data),canonical(data),canonical(prepared),self.provider,"Explicit request pending; reopening never retries.",stamp()))
        result=None
        try:
            if self.mock_provider:
                response=self.mock_provider({"system":PROMPT,"context":prepared})
                if len(canonical(response).encode())>300000:raise ValueError("Research result exceeded the bounded response contract.")
                exact_fields(response,{"result","evidence"})
                exact_fields(response["result"],{"gaps","resources","opportunities"})
                result=validate({**response["result"],"sources":response["evidence"]})
                status,notice="complete","Synthetic research fixture, NOT real external research. Findings are possibilities, never income guarantees."
            else:
                gap={"id":"gap-question","question":prepared["question"],"why_now":"Your stated next step: "+(prepared["desired_next_step"] or "Clarify which evidence would help answer this question.")}
                sources=[{"id":r["id"],"title":r["source_title"],"url":r["source_url"],"publisher":r["publisher"] or "Not recorded",
                    "retrieved_at":"Saved reference; not checked now","verification":"saved_reference","excerpts":[],"supports":[]} for r in prepared["selected_saved_references"]]
                resources=[{"id":s["id"],"source_id":s["id"],"format":"other","gap_ids":[gap["id"]],"why_now":"Selected by you for this question; relevance and current source content have not been independently checked."} for s in sources]
                result=validate({"gaps":[gap],"sources":sources,"resources":resources,"opportunities":[]})
                status,notice="unavailable","External research unavailable. Your question and selected saved references are retained. No businesses, links or earnings were invented."
            result["research_status"]="mock" if self.mock_provider else "unavailable"
            references={r["id"] for r in prepared["selected_saved_references"]}
            for resource in result["resources"]:
                if resource["source_id"] in references:resource["legacy_recommendation_id"]=resource["source_id"]
            with self.db.connect() as con:
                con.execute("BEGIN IMMEDIATE")
                current=self._context(con,identity,**inputs);current["context_sha256"]=digest(current)
                if current!=prepared:raise BlockingIOError("Source or question changed while research was pending.")
                con.execute("UPDATE learn_context_runs SET status=?,result_json=?,notice=?,completed_at=? WHERE id=?",(status,canonical(result),notice,stamp(),data["id"]))
        except Exception:
            with self.db.connect() as con:con.execute("UPDATE learn_context_runs SET status='failed',notice=?,completed_at=? WHERE id=?",("Research failed validation or source permission changed. No findings were saved; no automatic retry.",stamp(),data["id"]))
        with self.db.connect() as con:return self._run(con,data["id"])
    def _run(self,con,identity):
        row=dict(con.execute("SELECT id,activity_id,status,provider,result_json,notice,created_at FROM learn_context_runs WHERE id=?",(identity,)).fetchone())
        row["result"]=json.loads(row.pop("result_json") or "null");return row
    def handoff(self,identity,data):
        exact_fields(data,{"id","revision","run_id","kind","item_id","destination","approve"})
        valid_id(data["id"]);valid_revision(data["revision"])
        if data["approve"] is not True or data["destination"] not in ("build","posts","people"):raise ValueError("Explicitly approve a destination-specific local packet.")
        with self.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            old=con.execute("SELECT activity_id,request_hash,payload_json FROM learn_context_events WHERE id=?",(data["id"],)).fetchone()
            if old:
                if (old[0],old[1])!=(identity,digest(data)):raise BlockingIOError("Handoff identity changed.")
                current=self._state(con,identity);packet=json.loads(old[2])
                if (current["source_state"]!="current" or packet["permission_revision"]!=current["permission"]["revision"]
                    or packet["question"]!=current["current"]):raise BlockingIOError("Handoff permission/question changed; a new review is required.")
                return packet
            state=self._state(con,identity)
            if state["revision"]!=data["revision"] or state["source_state"]!="current":raise BlockingIOError("Question/source permission changed; no handoff prepared.")
            finding=self._finding(con,identity,data["run_id"],data["kind"],data["item_id"])
            packet={"destination":data["destination"],"activity_id":identity,"activity_revision":state["revision"],"permission_revision":state["permission"]["revision"],
                "source_hash":state["source"]["source_hash"],"finding":finding,"source":state["source"],"question":state["current"],
                "status":"approved_local_packet_only","destination_status":"not_connected","external_transmission":False,"created_at":stamp()}
            packet["digest"]=digest(packet)
            con.execute("INSERT INTO learn_context_events VALUES(?,?,?,?,?,?,?)",(data["id"],identity,data["revision"]+1,digest(data),"handoff",canonical(packet),stamp()))
            con.execute("UPDATE learn_context_activities SET revision=revision+1,updated_at=? WHERE id=?",(stamp(),identity))
            return packet
