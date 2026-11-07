"""Strict, non-opening owner configuration. No application/config imports."""
import hashlib
import json
import os
from pathlib import Path

def digest(value):
    return hashlib.sha256(json.dumps(value,sort_keys=True,separators=(",",":")).encode()).hexdigest()

def load_json(path):
    def unique(pairs):
        result={}
        for key,value in pairs:
            if key in result:raise ValueError("Duplicate ownership configuration member.")
            result[key]=value
        return result
    path=Path(path).absolute()
    if path.suffix.lower()!=".json" or any(p.is_symlink() or p.is_junction() or p.resolve()!=p.absolute() for p in (path,*path.parents)):
        raise ValueError("Only explicit non-redirected JSON metadata may be read.")
    return json.loads(path.read_text(encoding="utf8"),object_pairs_hook=unique,
                      parse_constant=lambda _:(_ for _ in ()).throw(ValueError("Invalid configuration number.")))

def validate_manifest(value):
    import re
    if not isinstance(value,dict) or set(value)!={"version","primary_owner","owners"} or type(value["version"]) is not int or value["version"]!=1:
        raise ValueError("Provide an explicit version-1 four-owner manifest.")
    if not isinstance(value["owners"],list) or len(value["owners"])!=4:
        raise ValueError("Exactly four retained owners are required.")
    ids=set();paths=set();roles=[]
    for spec in value["owners"]:
        if not isinstance(spec,dict) or set(spec)!={"id","label","role","source","receipt","receipt_sha256"}:
            raise ValueError("Owner fields must explicitly bind id, label, role, source and receipt/digest.")
        if not isinstance(spec["id"],str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}",spec["id"]) or spec["id"] in ids:
            raise ValueError("Owner identifiers must be unique stable IDs.")
        if not isinstance(spec["label"],str) or not 1<=len(spec["label"])<=100:
            raise ValueError("Provide a short owner label.")
        if spec["role"] not in {"history","native","writing"}:raise ValueError("Unknown storage role.")
        for field in ("source","receipt"):
            if not isinstance(spec[field],str) or not Path(spec[field]).is_absolute():
                raise ValueError("Explicit absolute source and receipt paths are required.")
        if not isinstance(spec["receipt_sha256"],str) or not re.fullmatch(r"[0-9a-f]{64}",spec["receipt_sha256"]):
            raise ValueError("Each exact access receipt digest is required.")
        if Path(spec["source"]).suffix.lower() not in {".sqlite3",".sqlite",".db"}:
            raise ValueError("Explicit SQLite source files are required.")
        normalized=os.path.normcase(os.path.abspath(spec["source"]))
        if normalized in paths:raise ValueError("Different owners cannot silently alias one source.")
        if spec["role"]=="history":
            parts=[part.lower() for part in Path(spec["source"]).parts]
            if any("brain-dump-ai-evaluation"==p or p.startswith(("founder-acceptance-","short-posts-preview-","conversation-posts-preview-")) for p in parts):
                raise ValueError("Evaluation storage cannot be silently designated primary ACC history.")
        ids.add(spec["id"]);paths.add(normalized);roles.append(spec["role"])
    if roles.count("history")!=1 or roles.count("native")!=2 or roles.count("writing")!=1:
        raise ValueError("Declare one history, two native and one writing owner.")
    if value["primary_owner"]!=next(s["id"] for s in value["owners"] if s["role"]=="history"):
        raise ValueError("The primary owner must be explicitly the history owner.")
    return value

def manifest_summary(value):
    value=validate_manifest(value)
    return {"version":1,"primary_owner":value["primary_owner"],"default_selection":None,
            "owners":[{k:s[k] for k in ("id","label","role")} for s in value["owners"]],
            "manifest_sha256":digest(value),"database_files_opened":False}
