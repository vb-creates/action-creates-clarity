"""Receipt-bound existing owner access; no initializer, migration or recovery."""
import ctypes
import hashlib
import os
import weakref
import json
import sqlite3
from pathlib import Path
from contextlib import closing,contextmanager
from .db import Database
from .owner_config import load_json,digest
from .private_storage import code_hashes,READING_TABLES
from .contextual_learn import TABLES as CONTEXT_TABLES
from .shared_writing import existing_path,WRITING_TABLES
from .project_contributions import TABLES as PROJECT_CONTEXT_TABLES, WRITABLE as PROJECT_CONTEXT_WRITABLE
from .project_history import TABLES as PROJECT_HISTORY_TABLES, WRITABLE as PROJECT_HISTORY_WRITABLE

NATIVE_TABLES={"conversation_sessions","conversation_turns","brain_dump_threads","brain_dump_discoveries","brain_dump_discovery_reviews"}
READING_REQUIRED=set(READING_TABLES)
DRAFT_TABLES=("writing_drafts","conversation_writing_drafts","long_post_drafts","newsletter_drafts")

def identity(path):
    stat=existing_path(path).stat()
    return [str(stat.st_dev),str(stat.st_ino)]

def schema_digest(con):
    return digest([list(r) for r in con.execute("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name")])

def write_authorizer(permissions):
    allowed=set()
    if "learn_context_write" in permissions:allowed|=set(CONTEXT_TABLES)-{"learn_context_features"}
    if "native_write" in permissions:allowed|=NATIVE_TABLES
    if "writing_write" in permissions:allowed|=set(WRITING_TABLES)-{"posts_storage_features"}
    if "reading_write" in permissions:allowed|=READING_REQUIRED-{"learn_reading_features"}
    if "project_context_write" in permissions:allowed|=set(PROJECT_CONTEXT_WRITABLE)
    if "project_history_write" in permissions:allowed|=set(PROJECT_HISTORY_WRITABLE)
    if "development_handoff_write" in permissions:
        from .development_handoffs import TABLES
        allowed|=set(TABLES)
    def check(action,first,second,database,trigger):
        if action in (sqlite3.SQLITE_INSERT,sqlite3.SQLITE_UPDATE,sqlite3.SQLITE_DELETE):
            if action==sqlite3.SQLITE_DELETE or database!="main" or first not in allowed:return sqlite3.SQLITE_DENY
            if first in NATIVE_TABLES:
                if action==sqlite3.SQLITE_DELETE:return sqlite3.SQLITE_DENY
                if action==sqlite3.SQLITE_UPDATE and first=="conversation_turns":return sqlite3.SQLITE_DENY
                if action==sqlite3.SQLITE_UPDATE and first=="conversation_sessions" and second not in {
                    "status","updated_at","response_attempt_id","response_failure_diagnostic"}:return sqlite3.SQLITE_DENY
            return sqlite3.SQLITE_OK
        if action in {sqlite3.SQLITE_ATTACH,sqlite3.SQLITE_DETACH,sqlite3.SQLITE_ALTER_TABLE,sqlite3.SQLITE_REINDEX,sqlite3.SQLITE_ANALYZE,
                      sqlite3.SQLITE_CREATE_TABLE,sqlite3.SQLITE_CREATE_INDEX,sqlite3.SQLITE_CREATE_TRIGGER,sqlite3.SQLITE_CREATE_VIEW,
                      sqlite3.SQLITE_DROP_TABLE,sqlite3.SQLITE_DROP_INDEX,sqlite3.SQLITE_DROP_TRIGGER,sqlite3.SQLITE_DROP_VIEW,
                      sqlite3.SQLITE_CREATE_TEMP_TABLE,sqlite3.SQLITE_CREATE_TEMP_INDEX,sqlite3.SQLITE_CREATE_TEMP_TRIGGER,sqlite3.SQLITE_CREATE_TEMP_VIEW,
                      sqlite3.SQLITE_DROP_TEMP_TABLE,sqlite3.SQLITE_DROP_TEMP_INDEX,sqlite3.SQLITE_DROP_TEMP_TRIGGER,sqlite3.SQLITE_DROP_TEMP_VIEW}:
            return sqlite3.SQLITE_DENY
        if action==sqlite3.SQLITE_PRAGMA and second is not None and first not in {"table_info","table_xinfo","foreign_key_list","index_list","index_info","index_xinfo"}:
            return sqlite3.SQLITE_DENY
        if action==sqlite3.SQLITE_FUNCTION and second=="load_extension":return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK
    return check

class _ReadOnlyOwnerPin:
    """Hold a quiescent existing source read-only; immutable reads create no sidecars."""
    def __init__(self,path):
        if os.name!="nt":
            raise RuntimeError("Strict original-owner reads require the reviewed Windows file lock.")
        from ctypes import wintypes
        kernel=ctypes.WinDLL("kernel32",use_last_error=True)
        create=kernel.CreateFileW
        create.argtypes=[wintypes.LPCWSTR,wintypes.DWORD,wintypes.DWORD,wintypes.LPVOID,wintypes.DWORD,wintypes.DWORD,wintypes.HANDLE]
        create.restype=wintypes.HANDLE
        close=kernel.CloseHandle
        close.argtypes=[wintypes.HANDLE]
        handles=[]
        self.path=path
        def release():
            while handles:close(handles.pop())
        self._release=weakref.finalize(self,release)
        try:
            before=self._snapshot()
            if any(before[suffix] and before[suffix][2] for suffix in ("-wal","-journal")):
                raise RuntimeError("Original owner has pending WAL/journal data; no immutable read is permitted.")
            for suffix,state in before.items():
                if state is None:continue
                handle=create(str(path)+suffix,0x80000000,1,None,3,0x80,None)
                if handle==ctypes.c_void_p(-1).value:
                    raise RuntimeError("Original owner cannot be pinned without an active writer; no startup attempted.")
                handles.append(handle)
            self.expected=before
            self.check()
        except BaseException:
            self.close()
            raise

    def _snapshot(self):
        result={}
        for suffix in ("","-wal","-shm","-journal"):
            path=Path(str(self.path)+suffix)
            if path.exists():
                stat=existing_path(path).stat()
                result[suffix]=(stat.st_dev,stat.st_ino,stat.st_size,stat.st_mtime_ns)
            else:
                result[suffix]=None
        return result

    def check(self):
        if not self._release.alive or self._snapshot()!=self.expected:
            raise RuntimeError("Pinned original owner or sidecars changed; immutable reads refused.")

    def close(self):
        self._release()


class ApprovedOwnerDatabase(Database):
    def __init__(self,spec):
        receipt=load_json(existing_path(spec["receipt"]))
        required={"version","state","owner","role","source","source_identity","backup","backup_sha256","schema_sha256","code_hashes","permissions","receipt_sha256"}
        if set(receipt)!=required or (type(receipt["version"]) is not int or receipt["version"]!=1) or receipt["state"]!="approved-owner-access":
            raise RuntimeError("A separately approved owner-access receipt is required; old Stage 1 plans cannot enable this runtime.")
        body={k:v for k,v in receipt.items() if k!="receipt_sha256"}
        if digest(body)!=receipt["receipt_sha256"] or receipt["receipt_sha256"]!=spec["receipt_sha256"] or receipt["code_hashes"]!=code_hashes():
            raise RuntimeError("Owner receipt or approved code changed.")
        if any(receipt[k]!=spec[k] for k in ("role","source")) or receipt["owner"]!=spec["id"]:
            raise RuntimeError("Owner receipt does not bind this exact role and source.")
        permissions=receipt["permissions"]
        role_allowed={"history":{"reading_write"},"native":{"native_write","writing_write","reading_write","learn_context_write","project_context_write","project_history_write","development_handoff_write"},"writing":{"writing_write"}}
        if not isinstance(permissions,list) or len(set(permissions))!=len(permissions) or not set(permissions)<=role_allowed[spec["role"]]:
            raise RuntimeError("Unexpected or unauthorized owner permissions.")
        self.path=existing_path(spec["source"]);self._identity=receipt["source_identity"]
        if identity(self.path)!=self._identity:raise RuntimeError("The declared owner file was replaced.")
        backup=existing_path(receipt["backup"])
        if backup==self.path or hashlib.sha256(backup.read_bytes()).hexdigest()!=receipt["backup_sha256"]:
            raise RuntimeError("Verified unchanged owner backup is required.")
        self.permissions=frozenset(permissions)
        self._readonly_pin=_ReadOnlyOwnerPin(self.path) if not self.permissions else None
        with self.connect(readonly=True) as con:
            if con.execute("PRAGMA user_version").fetchone()[0]!=9 or schema_digest(con)!=receipt["schema_sha256"]:
                raise RuntimeError("Owner schema/version changed; no migration or repair will be attempted.")
            if [r[0] for r in con.execute("PRAGMA quick_check")]!=["ok"] or con.execute("PRAGMA foreign_key_check").fetchone():
                raise RuntimeError("Owner integrity or foreign keys failed.")
            self.tables=frozenset(r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'"))
            from .project_contributions import installed as project_context_installed
            self.project_context_storage=project_context_installed(con) if self.tables & PROJECT_CONTEXT_TABLES else False
            from .project_history import installed as project_history_installed
            self.project_history_storage=project_history_installed(con) if self.tables & PROJECT_HISTORY_TABLES else False
            if not {"daily_sessions","conversation_sessions","conversation_turns","build_projects","learn_runs","learn_recommendations"}<=self.tables:
                raise RuntimeError("Required existing ACC owner storage is missing.")
            if spec["role"]=="native" and not {"brain_dump_threads","brain_dump_discoveries","brain_dump_discovery_reviews"}<=self.tables:
                raise RuntimeError("Native V2 owner storage is missing; no substitute was installed.")
            contextual=con.execute("SELECT version FROM learn_context_features WHERE name='contextual'").fetchone() if CONTEXT_TABLES<=self.tables else None
            if contextual and contextual[0]!=1:raise RuntimeError("Unsupported contextual LEARN feature version.")
            self.contextual_learn_storage=bool(contextual)
            self.writing_features = {}
            if "posts_storage_features" in self.tables:
                versions=dict(con.execute("SELECT name,version FROM posts_storage_features"))
                self.writing_features = versions
                known={"conversation_writing":1,"long_posts":1,"newsletter":1}
                if any(k not in known or known[k]!=v for k,v in versions.items()):
                    raise RuntimeError("Unsupported writing feature version.")
            feature=con.execute("SELECT version FROM learn_reading_features WHERE name='reading'").fetchone() if READING_REQUIRED<=self.tables else None
            if feature and feature[0]!=1:raise RuntimeError("Unsupported reading feature version.")
            self.reading_storage_enabled=bool(feature and feature[0]==1)

    @contextmanager
    def connect(self,*,readonly=False):
        if identity(self.path)!=self._identity:raise RuntimeError("The declared owner file was replaced.")
        mode="ro" if readonly or not self.permissions else "rw"
        if self._readonly_pin:self._readonly_pin.check()
        uri=self.path.as_uri()+"?mode="+mode+("&immutable=1" if self._readonly_pin else "")
        with closing(sqlite3.connect(uri,uri=True,timeout=5)) as con:
            con.row_factory=sqlite3.Row
            con.execute("PRAGMA foreign_keys=ON")
            con.set_authorizer(write_authorizer(frozenset() if readonly else self.permissions))
            with con:yield con
