"""Explicit POSTS-only additive installer; never called by ordinary startup."""
import re
import sqlite3
from .posts import WRITING_SCHEMA,WRITING_PROVENANCE_TRIGGER
from .writing_generation import SCHEMA_SQL
from .writing_conversations import SCHEMA as SOURCE_SCHEMA
from .writing_native import STATEMENTS

TABLES=frozenset({"writing_drafts","writing_generation_batches","writing_generation_items",
    "posts_conversation_authorizations","posts_voice_preferences","posts_storage_features",
    "conversation_writing_batches","conversation_writing_drafts","conversation_writing_items","conversation_writing_selections"})

def statements():
    result=[]
    for script in (WRITING_SCHEMA,SCHEMA_SQL,SOURCE_SCHEMA,WRITING_PROVENANCE_TRIGGER):
        pending=""
        for char in script:
            pending+=char
            if char==";" and sqlite3.complete_statement(pending):
                result.append(pending.strip().rstrip(";"));pending=""
        if pending.strip():raise RuntimeError("Incomplete reviewed POSTS schema.")
    result.extend(STATEMENTS)
    return result

def plan():
    objects=[]
    for sql in statements():
        match=re.match(r"CREATE\s+(?:UNIQUE\s+)?(TABLE|INDEX|TRIGGER)\s+(?:IF NOT EXISTS\s+)?(\w+)",sql,re.I)
        if not match:raise RuntimeError("POSTS activation permits CREATE statements only.")
        kind,name=match[1].lower(),match[2]
        parent=name if kind=="table" else re.search(r"\bON\s+(\w+)",sql,re.I)[1]
        if parent not in TABLES:raise RuntimeError("Schema object outside approved POSTS tables.")
        objects.append({"type":kind,"name":name,"table":parent,"sql":sql})
    if {o["name"] for o in objects if o["type"]=="table"}!=TABLES:raise RuntimeError("Expected exactly the ten reviewed POSTS tables.")
    return objects

def install(con):
    """One savepoint; authorizer forbids all source data writes and unrelated DDL."""
    if con.execute("PRAGMA user_version").fetchone()[0]!=9:raise RuntimeError("Only schema v9 is approved.")
    present={r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if present&TABLES:raise RuntimeError("Expected all ten POSTS tables absent; existing/partial storage requires review.")
    objects=plan()
    expected={(o["type"],o["name"],o["table"]) for o in objects}
    def authorize(action,a,b,db,trigger):
        if action in (sqlite3.SQLITE_INSERT,sqlite3.SQLITE_UPDATE,sqlite3.SQLITE_DELETE):
            if a in ("sqlite_master","sqlite_schema"):return sqlite3.SQLITE_OK
            return sqlite3.SQLITE_OK if action==sqlite3.SQLITE_INSERT and a=="posts_storage_features" and db=="main" else sqlite3.SQLITE_DENY
        kinds={sqlite3.SQLITE_CREATE_TABLE:"table",sqlite3.SQLITE_CREATE_INDEX:"index",sqlite3.SQLITE_CREATE_TRIGGER:"trigger"}
        if action==sqlite3.SQLITE_REINDEX:
            # SQLite builds the just-created approved index through this action.
            return sqlite3.SQLITE_OK if any(o["type"]=="index" and o["name"]==a for o in objects) else sqlite3.SQLITE_DENY
        if action in kinds:
            kind=kinds[action];parent=a if kind=="table" else b
            return sqlite3.SQLITE_OK if (kind,a,parent) in expected or (kind=="index" and a.startswith("sqlite_autoindex_") and parent in TABLES) else sqlite3.SQLITE_DENY
        if action in {sqlite3.SQLITE_SELECT,sqlite3.SQLITE_READ,sqlite3.SQLITE_TRANSACTION,sqlite3.SQLITE_SAVEPOINT}:return sqlite3.SQLITE_OK
        if action==sqlite3.SQLITE_FUNCTION and b=="length":return sqlite3.SQLITE_OK
        return sqlite3.SQLITE_DENY
    con.execute("SAVEPOINT posts_only_activation")
    start_changes=con.total_changes
    con.set_authorizer(authorize)
    try:
        for item in objects:con.execute(item["sql"])
        con.execute("INSERT INTO posts_storage_features(name,version) VALUES('conversation_writing',1)")
        if con.total_changes-start_changes!=1:raise RuntimeError("Unexpected data write during POSTS activation.")
        con.execute("RELEASE posts_only_activation")
    except BaseException:
        con.execute("ROLLBACK TO posts_only_activation");con.execute("RELEASE posts_only_activation")
        raise
    finally:con.set_authorizer(None)
    return objects

