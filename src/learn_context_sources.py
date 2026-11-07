"""Exact local source adapter. No memory, connected evidence or POST permission reuse."""
import hashlib,json
from .posts import exact_fields,valid_id
from .writing_conversations import _metadata


def canonical(value):
    return json.dumps(value,ensure_ascii=False,sort_keys=True,separators=(",",":"))


def digest(value):
    return hashlib.sha256(canonical(value).encode()).hexdigest()


def catalog(con,allow_native=True,allow_build=True):
    native=[]
    if allow_native and con.execute("SELECT 1 FROM sqlite_master WHERE name='brain_dump_threads'").fetchone():
        for row in con.execute("SELECT conversation_id FROM brain_dump_threads WHERE version=2"):
            try:native.append(_metadata(con,row[0]))
            except KeyError:pass
    projects=[dict(r) for r in con.execute("SELECT id,name,updated_at FROM build_projects ORDER BY updated_at DESC")] if allow_build else []
    return {"brain_dumps":native,"projects":projects}


def messages(con,kind,identity):
    valid_id(identity)
    if kind=="brain_dump":
        meta=_metadata(con,identity)
        if meta["kind"]!="brain_dump_v2":raise ValueError("Use an actual native V2 conversation.")
        if meta["status"]=="thinking":raise BlockingIOError("Wait for this conversation's pending reply.")
        project=None;conversation_id=identity
    elif kind=="build":
        row=con.execute("SELECT id,name,description,status,updated_at,git_authorization_revision,codex_authorization_revision FROM build_projects WHERE id=?",(identity,)).fetchone()
        if not row:raise KeyError("Project not found in selected owner")
        project=dict(row)
        thread=con.execute("SELECT id,status,created_at,updated_at FROM conversation_sessions WHERE project_id=? AND purpose='build_project' ORDER BY updated_at DESC,id LIMIT 1",(identity,)).fetchone()
        if not thread:raise ValueError("No local project discussion; connected records are not substituted.")
        if thread["status"]=="thinking":raise BlockingIOError("Wait for this project's pending reply.")
        conversation_id=thread["id"];meta=dict(thread)
    else:raise ValueError("Select Brain Dump or local BUILD discussion.")
    turns=[dict(r) for r in con.execute("SELECT id,conversation_id,sequence,text,input_method,created_at FROM conversation_turns WHERE conversation_id=? AND speaker='user' AND input_method IN ('text','voice') ORDER BY sequence",(conversation_id,))]
    for turn in turns:turn.update(speaker="user",evidence_type="user_report_not_confirmed_decision")
    return {"type":kind,"id":identity,"conversation_id":conversation_id,"metadata":meta,"project":project,"turns":turns,
            "scope":"Selected local user messages only; no connected BUILD evidence or assistant text."}


def resolve(con,selector):
    if not isinstance(selector,dict):raise ValueError("Select a local source.")
    if selector=={"type":"direct"}:
        result={"selector":selector,"conversation_id":None,"project_id":None,"turns":[],"metadata":None,"timeline":[]}
    else:
        exact_fields(selector,{"type","id","turn_ids"})
        ids=selector["turn_ids"]
        if not isinstance(ids,list) or not 1<=len(ids)<=32 or len(set(ids))!=len(ids):raise ValueError("Select 1-32 distinct saved user messages.")
        for identity in ids:valid_id(identity)
        original=messages(con,selector["type"],selector["id"])
        selected=[t for t in original["turns"] if t["id"] in ids]
        if len(selected)!=len(ids):raise ValueError("Select actual user messages from this source only.")
        if sum(len(t["text"]) for t in selected)>24000:raise ValueError("Select up to 24,000 source characters.")
        result={"selector":{**selector,"turn_ids":sorted(ids)},"conversation_id":original["conversation_id"],
                "project_id":original["id"] if selector["type"]=="build" else None,
                "metadata":original["metadata"],"project":original["project"],"turns":selected,
                "timeline":[{k:t[k] for k in ("id","sequence","created_at")} for t in original["turns"]]}
    result["source_hash"]=digest(result)
    return result
