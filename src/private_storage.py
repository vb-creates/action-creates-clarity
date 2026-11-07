"""Explicit backup/activation for the private POSTS + reading host; no ordinary init."""
import hashlib
import json
import re
import sqlite3
from contextlib import closing, contextmanager
from pathlib import Path

from .db import Database
from . import reading, writing_native, writing_long, newsletter
from .posts import WRITING_SCHEMA, WRITING_PROVENANCE_TRIGGER
from .writing_generation import SCHEMA_SQL
from .writing_conversations import SCHEMA as SOURCE_SCHEMA
from .shared_writing import WRITING_TABLES, existing_path, fingerprint, _script, _authorizer

ROOT = Path(__file__).resolve().parent.parent
READING_TABLES = frozenset({
    "learn_reading_features", "learn_reading_sources", "learn_reading_positions",
    "learn_reading_authorizations", "learn_reading_activities", "learn_reading_events",
    "learn_reading_requests",
})
OWNED = WRITING_TABLES | READING_TABLES
FEATURES = {"posts_storage_features": {"conversation_writing": 1, "long_posts": 1, "newsletter": 1},
            "learn_reading_features": {"reading": 1}}


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def file_hash(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def identity(path):
    stat = existing_path(path).stat()
    return [str(stat.st_dev), str(stat.st_ino)]


def code_hashes():
    paths = [p for p in (ROOT / "src").rglob("*") if p.suffix in {".py", ".js", ".html", ".css", ".svg"}]
    paths += [ROOT / "tools" / name for name in
              ("private_acc.py", "private_acc_host.py", "private_owners_runtime.py", "project_context_mcp.py", "project_history_bridge.py", "acc_context_hook.py", "acc_live_context_hook.py", "serve_shared_writing.py", "shared_writing_runtime.py")]
    return {p.relative_to(ROOT).as_posix(): file_hash(p) for p in sorted(paths)}


def sql_objects():
    scripts = [WRITING_SCHEMA, SCHEMA_SQL, SOURCE_SCHEMA, WRITING_PROVENANCE_TRIGGER]
    statements = list(writing_native.STATEMENTS) + list(writing_long.STATEMENTS) + list(newsletter.STATEMENTS) + list(reading.STATEMENTS)
    for script in scripts:
        statement = ""
        for character in script:
            statement += character
            if character == ";" and sqlite3.complete_statement(statement):
                statements.append(statement)
                statement = ""
        if statement.strip():
            raise RuntimeError("Incomplete approved schema.")
    result = {}
    for statement in statements:
        sql = statement.strip().rstrip(";").strip()
        match = re.match(r"CREATE\s+(UNIQUE\s+)?(TABLE|INDEX|TRIGGER)\s+(?:IF NOT EXISTS\s+)?(\w+)", sql, re.I)
        if not match:
            raise RuntimeError("Only additive schema statements are supported.")
        kind, name = match[2].lower(), match[3]
        parent = name if kind == "table" else re.search(r"\bON\s+(\w+)", sql, re.I)[1]
        if parent not in OWNED:
            raise RuntimeError("Schema outside the approved table scope.")
        canonical = re.sub(r"\bIF NOT EXISTS\s+", "", sql, count=1, flags=re.I)
        result[kind + ":" + name] = {"parent": parent, "sha256": hashlib.sha256(canonical.encode()).hexdigest()}
    return result


def validate(con, *, installed=False):
    state = fingerprint(con)
    if state["user_version"] != 9 or state["integrity"] != ["ok"] or state["foreign_keys"]:
        raise RuntimeError("Schema 9, integrity and foreign-key checks must pass.")
    required = {"conversation_sessions", "conversation_turns", "brain_dump_threads", "learn_recommendations",
                "build_projects", "connected_codex_checkpoints"}
    if not required <= state["tables"].keys():
        raise RuntimeError("Required native-source or Phase 4B storage is missing.")
    columns = {
        "conversation_sessions": {"id", "date", "title", "purpose", "project_id", "status", "final_session_id", "created_at", "updated_at"},
        "conversation_turns": {"id", "conversation_id", "sequence", "speaker", "text", "input_method", "created_at"},
        "brain_dump_threads": {"conversation_id", "version"},
        "learn_recommendations": {"id", "run_id", "title", "source_title", "source_url", "publisher", "published_date", "source_metadata"},
    }
    for table, names in columns.items():
        if not names <= {row[1] for row in con.execute("PRAGMA table_info(" + table + ")")}:
            raise RuntimeError("Required source/reading columns are missing; no legacy contract will be substituted.")
    if con.execute("SELECT 1 FROM brain_dump_threads t LEFT JOIN conversation_sessions c ON c.id=t.conversation_id "
                   "WHERE t.version!=2 OR c.id IS NULL OR c.purpose!='daily_brain_dump' OR c.project_id IS NOT NULL "
                   "OR c.final_session_id IS NOT NULL LIMIT 1").fetchone():
        raise RuntimeError("Unsupported native Brain Dump source contract.")
    if con.execute("SELECT 1 FROM conversation_sessions WHERE status IN ('thinking','finalizing') LIMIT 1").fetchone():
        raise RuntimeError("Conversation is busy; no recovery writes will be performed.")
    expected = sql_objects()
    for key, obj in state["objects"].items():
        if obj["parent"] in OWNED and expected.get(key) != obj:
            raise RuntimeError("Installed writing/reading schema differs from the approved contract.")
    for table, versions in FEATURES.items():
        if table in state["tables"]:
            values = dict(con.execute("SELECT name,version FROM " + table))
            if any(name not in versions or value != versions[name] for name, value in values.items()):
                raise RuntimeError("Unknown writing/reading feature version.")
            if installed and values != versions:
                raise RuntimeError("Feature activation is incomplete.")
        elif installed:
            raise RuntimeError("Feature activation is required before startup.")
    if installed and ({k: v for k, v in state["objects"].items() if v["parent"] in OWNED} != expected):
        raise RuntimeError("Approved writing/reading schema is incomplete.")
    return state


def protected(state):
    return {"user_version": state["user_version"],
            "tables": {k: v for k, v in state["tables"].items() if k not in OWNED},
            "objects": {k: v for k, v in state["objects"].items() if v["parent"] not in OWNED}}


def preserve(before, after):
    if protected(before) != protected(after):
        raise RuntimeError("Original application/source records or schema changed.")
    for name, table in before["tables"].items():
        if name not in FEATURES and after["tables"].get(name) != table:
            raise RuntimeError("Existing writing/reading records changed during activation.")
    for key, obj in before["objects"].items():
        if after["objects"].get(key) != obj:
            raise RuntimeError("Existing schema objects changed during activation.")


def output_path(value):
    path = Path(value).absolute()
    if any(p.is_symlink() or p.is_junction() or p.resolve() != p.absolute() for p in (path.parent, *path.parent.parents)):
        raise ValueError("Redirected output paths are unsupported.")
    if path.is_symlink() or path.is_junction():
        raise ValueError("Redirected output paths are unsupported.")
    return path


def exclusive_json(path, value):
    path = output_path(path)
    with path.open("x", encoding="utf8") as output:
        json.dump(value, output, sort_keys=True, indent=2)
        output.write("\n")
        output.flush()
        import os
        os.fsync(output.fileno())


def backup_plan(source, backup, manifest):
    """Only invoke after separate approval; SQLite online backup, no source writes."""
    source = existing_path(source)
    backup, manifest = output_path(backup), output_path(manifest)
    if backup == source or backup == manifest or manifest == source or backup.exists() or manifest.exists():
        raise ValueError("Use separate, new backup/manifest files; nothing is overwritten.")
    original_identity = identity(source)
    # Reserve exclusively; SQLite is never allowed to create/replace the source.
    with backup.open("xb"):
        pass
    with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as con:
        con.execute("BEGIN")
        before = validate(con)
        with closing(sqlite3.connect(backup.as_uri() + "?mode=rw", uri=True)) as destination:
            con.backup(destination)
            if fingerprint(destination) != before:
                raise RuntimeError("Consistent backup verification failed.")
    if identity(source) != original_identity:
        raise RuntimeError("Source identity changed during backup.")
    plan = {"version": 1, "source": str(source), "source_identity": original_identity,
            "backup": str(backup), "backup_file_sha256": file_hash(backup), "snapshot": before,
            "code_hashes": code_hashes(), "add_objects": sorted(sql_objects().keys() - before["objects"].keys()),
            "scope": "existing POSTS features plus seven LEARN reading tables; no native V2/BUILD mutations"}
    plan["plan_sha256"] = digest(plan)
    exclusive_json(manifest, plan)
    return plan


def checked_plan(manifest, approval):
    plan = json.loads(existing_path(manifest).read_text(encoding="utf8"))
    body = {k: v for k, v in plan.items() if k != "plan_sha256"}
    if plan.get("version") != 1 or plan.get("plan_sha256") != digest(body) or approval != plan.get("plan_sha256"):
        raise RuntimeError("Explicit approval of this exact activation plan is required.")
    if plan["code_hashes"] != code_hashes():
        raise RuntimeError("Application code changed since the approved plan.")
    source, backup = existing_path(plan["source"]), existing_path(plan["backup"])
    if source == backup or identity(source) != plan["source_identity"] or file_hash(backup) != plan["backup_file_sha256"]:
        raise RuntimeError("Database identity or verified backup changed.")
    with closing(sqlite3.connect(backup.as_uri() + "?mode=ro", uri=True)) as con:
        if validate(con) != plan["snapshot"]:
            raise RuntimeError("Backup snapshot/version verification failed.")
    return plan


def authorizer(migration=False):
    base = _authorizer(migration)
    def allow(action, first, second, database, trigger):
        if action in (sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE):
            if not migration and first in FEATURES:
                return sqlite3.SQLITE_DENY
            if first in READING_TABLES and database == "main":
                return sqlite3.SQLITE_OK
        if migration and action == sqlite3.SQLITE_CREATE_TABLE and first in READING_TABLES:
            return sqlite3.SQLITE_OK
        if migration and action in (sqlite3.SQLITE_CREATE_INDEX, sqlite3.SQLITE_CREATE_TRIGGER) and second in READING_TABLES:
            return sqlite3.SQLITE_OK
        return base(action, first, second, database, trigger)
    return allow


def activate(manifest, approval, receipt):
    """One approved transaction. Never called by serving or ordinary initialization."""
    plan = checked_plan(manifest, approval)
    if Path(receipt).exists():
        raise ValueError("Activation receipt already exists; use startup, never overwrite.")
    source = existing_path(plan["source"])
    with closing(sqlite3.connect(source.as_uri() + "?mode=rw", uri=True, timeout=5)) as con:
        con.execute("PRAGMA foreign_keys=ON")
        with con:
            con.execute("BEGIN IMMEDIATE")
            if identity(source) != plan["source_identity"] or validate(con) != plan["snapshot"]:
                raise RuntimeError("Source changed after backup; a fresh approved plan is required.")
            con.set_authorizer(authorizer(migration=True))
            for script in (WRITING_SCHEMA, SCHEMA_SQL, SOURCE_SCHEMA, WRITING_PROVENANCE_TRIGGER):
                _script(con, script)
            writing_native.migrate(con)
            writing_long.migrate(con)
            newsletter.migrate(con)
            reading.migrate(con)
            after = validate(con, installed=True)
            preserve(plan["snapshot"], after)
            certificate = {"version": 1, "source": plan["source"], "source_identity": plan["source_identity"],
                           "plan_sha256": plan["plan_sha256"], "code_hashes": plan["code_hashes"],
                           "protected": protected(after), "owned_schema": sql_objects()}
            certificate["receipt_sha256"] = digest(certificate)
            # A pre-commit receipt is unusable unless read-only startup independently
            # validates the committed schema/features and protected records.
            exclusive_json(receipt, certificate)
    return certificate


class PrivateDatabase(Database):
    """No migrations, source writes, recovery, new database or general initializer."""
    def __init__(self, receipt):
        certificate = json.loads(existing_path(receipt).read_text(encoding="utf8"))
        body = {k: v for k, v in certificate.items() if k != "receipt_sha256"}
        if certificate.get("version") != 1 or certificate.get("receipt_sha256") != digest(body):
            raise RuntimeError("A verified activation receipt is required.")
        if certificate["code_hashes"] != code_hashes() or certificate["owned_schema"] != sql_objects():
            raise RuntimeError("Runtime code differs from the activated contract.")
        self.path = existing_path(certificate["source"])
        self._identity = certificate["source_identity"]
        self.reading_storage_enabled = True
        with self.connect(readonly=True) as con:
            state = validate(con, installed=True)
            if protected(state) != certificate["protected"]:
                raise RuntimeError("Protected source/BUILD records changed; coordinated handoff required.")

    @contextmanager
    def connect(self, *, readonly=False):
        if identity(self.path) != self._identity:
            raise RuntimeError("The authoritative database was replaced.")
        with closing(sqlite3.connect(self.path.as_uri() + ("?mode=ro" if readonly else "?mode=rw"),
                                     uri=True, timeout=5)) as con:
            con.row_factory = sqlite3.Row
            con.execute("PRAGMA foreign_keys=ON")
            con.set_authorizer(authorizer())
            with con:
                yield con
