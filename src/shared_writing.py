"""POSTS-only attachment to an existing schema-9 Brain Dump database.

Never runs the general Database initializer or changes existing source/BUILD rows.
"""
import base64
import hashlib
import json
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from .db import Database
from .posts import WRITING_SCHEMA, WRITING_PROVENANCE_TRIGGER
from .writing_generation import SCHEMA_SQL
from .writing_conversations import SCHEMA as SOURCE_SCHEMA
from .writing_native import migrate
from .writing_long import migrate as migrate_long
from .newsletter import migrate as migrate_newsletter

WRITING_TABLES = frozenset({
    "writing_drafts", "writing_generation_batches", "writing_generation_items",
    "posts_conversation_authorizations", "posts_voice_preferences", "posts_storage_features",
    "conversation_writing_batches", "conversation_writing_drafts",
    "conversation_writing_items", "conversation_writing_selections",
    "long_post_batches", "long_post_drafts", "long_post_selections",
    "newsletter_batches", "newsletter_batch_sources", "newsletter_selections", "newsletter_drafts",
})


def existing_path(value):
    path = Path(value).absolute()
    for part in (path, *path.parents):
        if part.is_symlink() or part.is_junction() or part.resolve() != part.absolute():
            raise ValueError("Redirected evaluation storage is not supported.")
    if not path.is_file():
        raise ValueError("An existing evaluation database is required; nothing will be created.")
    return path


def fingerprint(con):
    """Only counts/hashes leave this function; no transcript in diagnostic evidence."""
    tables, objects = {}, {}
    for kind, name, parent, sql in con.execute(
        "SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name"
    ).fetchall():
        objects[kind + ":" + name] = {"parent": parent, "sha256": hashlib.sha256((sql or "").encode()).hexdigest()}
        if kind != "table":
            continue
        quoted = '"' + name.replace('"', '""') + '"'
        rows = con.execute("SELECT * FROM " + quoted).fetchall()
        encoded = sorted(json.dumps(tuple(row), ensure_ascii=False, separators=(",", ":"),
                                    default=lambda v: {"bytes": base64.b64encode(v).decode()}) for row in rows)
        tables[name] = {"count": len(rows), "rows_sha256": hashlib.sha256("\n".join(encoded).encode()).hexdigest(),
                        "sql_sha256": hashlib.sha256(sql.encode()).hexdigest()}
    return {"tables": tables, "objects": objects, "user_version": con.execute("PRAGMA user_version").fetchone()[0],
            "integrity": [row[0] for row in con.execute("PRAGMA integrity_check")],
            "foreign_keys": [tuple(row) for row in con.execute("PRAGMA foreign_key_check")]}


def assert_preserved(before, after):
    if after["user_version"] != 9 or after["integrity"] != ["ok"] or after["foreign_keys"]:
        raise RuntimeError("Database integrity/version check failed; refusing the handoff.")
    for name, value in before["tables"].items():
        if name not in WRITING_TABLES and after["tables"].get(name) != value:
            raise RuntimeError("Existing source or application records changed; refusing the handoff.")
    for name, value in before["objects"].items():
        if value["parent"] not in WRITING_TABLES and after["objects"].get(name) != value:
            raise RuntimeError("Existing source or application schema changed; refusing the handoff.")


def _authorizer(migration=False):
    def authorize(action, first, second, database, trigger):
        if action in (sqlite3.SQLITE_INSERT, sqlite3.SQLITE_UPDATE, sqlite3.SQLITE_DELETE):
            allowed = first in WRITING_TABLES or (migration and first in {"sqlite_master", "sqlite_schema"})
            return sqlite3.SQLITE_OK if allowed and database == "main" else sqlite3.SQLITE_DENY
        if action == sqlite3.SQLITE_CREATE_TABLE:
            return sqlite3.SQLITE_OK if migration and first in WRITING_TABLES else sqlite3.SQLITE_DENY
        if action in (sqlite3.SQLITE_CREATE_INDEX, sqlite3.SQLITE_CREATE_TRIGGER):
            return sqlite3.SQLITE_OK if migration and second in WRITING_TABLES else sqlite3.SQLITE_DENY
        if action in (
            sqlite3.SQLITE_ALTER_TABLE, sqlite3.SQLITE_DROP_TABLE, sqlite3.SQLITE_DROP_INDEX,
            sqlite3.SQLITE_DROP_TRIGGER, sqlite3.SQLITE_CREATE_VIEW, sqlite3.SQLITE_DROP_VIEW,
            sqlite3.SQLITE_CREATE_TEMP_TABLE, sqlite3.SQLITE_CREATE_TEMP_INDEX,
            sqlite3.SQLITE_CREATE_TEMP_TRIGGER, sqlite3.SQLITE_CREATE_TEMP_VIEW,
            sqlite3.SQLITE_DROP_TEMP_TABLE, sqlite3.SQLITE_DROP_TEMP_INDEX,
            sqlite3.SQLITE_DROP_TEMP_TRIGGER, sqlite3.SQLITE_DROP_TEMP_VIEW,
            sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH,
        ):
            return sqlite3.SQLITE_DENY
        if action == sqlite3.SQLITE_PRAGMA and second is not None and (first or "").lower() not in {"table_info", "table_xinfo", "foreign_key_list", "index_list", "index_info", "index_xinfo"}:
            return sqlite3.SQLITE_DENY
        if action == sqlite3.SQLITE_FUNCTION and (second or "").lower() == "load_extension":
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK
    return authorize


def _script(con, script):
    # executescript would implicitly COMMIT and defeat the all-or-nothing migration.
    statement = ""
    for character in script:
        statement += character
        if character == ";" and sqlite3.complete_statement(statement):
            con.execute(statement)
            statement = ""
    if statement.strip():
        raise RuntimeError("Incomplete POSTS migration statement.")


class SharedWritingDatabase(Database):
    """Existing read methods + writing facade, with a SQL write allowlist."""
    def __init__(self, path):
        self.path = existing_path(path)
        stat = self.path.stat()
        self._identity = (stat.st_dev, stat.st_ino)
        with self.connect(migration=True) as con:
            con.execute("BEGIN IMMEDIATE")
            before = fingerprint(con)
            if before["user_version"] != 9 or before["integrity"] != ["ok"] or before["foreign_keys"]:
                raise RuntimeError("A healthy populated schema-9 evaluation is required.")
            if "brain_dump_threads" not in before["tables"]:
                raise RuntimeError("Existing Brain Dump V2 storage is required; no synthetic source will be added.")
            invalid = con.execute(
                "SELECT 1 FROM brain_dump_threads t LEFT JOIN conversation_sessions c ON c.id=t.conversation_id "
                "WHERE t.version!=2 OR c.id IS NULL OR c.purpose!='daily_brain_dump' OR c.project_id IS NOT NULL "
                "OR c.final_session_id IS NOT NULL LIMIT 1"
            ).fetchone()
            if invalid or con.execute("SELECT 1 FROM conversation_sessions WHERE status IN ('thinking','finalizing') LIMIT 1").fetchone():
                raise RuntimeError("Invalid or busy saved conversation; no recovery/mutation will be attempted.")
            for script in (WRITING_SCHEMA, SCHEMA_SQL, SOURCE_SCHEMA, WRITING_PROVENANCE_TRIGGER):
                _script(con, script)
            migrate(con)
            migrate_long(con)
            migrate_newsletter(con)
            required = {"candidate_rationale", "candidate_mode", "revision"}
            if not required <= {row[1] for row in con.execute("PRAGMA table_info(writing_drafts)")}:
                raise RuntimeError("Unsupported older POSTS draft schema; a separate reviewed migration is required.")
            assert_preserved(before, fingerprint(con))

    @contextmanager
    def connect(self, *, migration=False):
        stat = self.path.stat()
        if (stat.st_dev, stat.st_ino) != self._identity:
            raise RuntimeError("The authoritative evaluation database was replaced.")
        con = sqlite3.connect(self.path.as_uri() + "?mode=rw", uri=True, timeout=15)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA foreign_keys=ON")
        con.set_authorizer(_authorizer(migration))
        try:
            with con:
                yield con
        finally:
            con.close()
