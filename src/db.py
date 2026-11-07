"""SQLite persistence. Raw logs are append-only; generated records commit together."""

import hashlib
import json
import os
import re
import sqlite3
import uuid
from contextlib import contextmanager, nullcontext
from contextvars import ContextVar
from datetime import datetime, timezone
from pathlib import Path

from .connected_context_security import is_path_field, normalized_metadata_key, validate_connected_text
from .git_response_guard import git_authorization_fence
from .posts import WRITING_SCHEMA, WritingStore, migrate_writing_provenance
from .writing_generation import SCHEMA_SQL as WRITING_GENERATION_SCHEMA, WritingGeneration
from .writing_conversations import SCHEMA as WRITING_CONVERSATION_SCHEMA, ConversationWritingSources
from .writing_native import migrate as migrate_native_writing
from .writing_long import LongPosts, migrate as migrate_long_writing
from .newsletter import Newsletter, migrate as migrate_newsletter
from .reading import ReadingStore, migrate as migrate_reading

SCHEMA = """
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS daily_sessions (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    title TEXT NOT NULL,
    raw_brain_dump TEXT NOT NULL,
    networking_input TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'saved',
    ai_response TEXT,
    mode TEXT,
    notice TEXT,
    context_snapshot TEXT,
    api_usage TEXT,
    validation_diagnostic TEXT,
    rejected_live_output TEXT,
    people_status TEXT NOT NULL DEFAULT 'not_configured',
    people_notice TEXT,
    processed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_date ON daily_sessions(date DESC, created_at DESC);
CREATE TRIGGER IF NOT EXISTS preserve_raw_session
BEFORE UPDATE OF raw_brain_dump, date, title, networking_input ON daily_sessions
BEGIN SELECT RAISE(ABORT, 'Original sessions cannot be overwritten'); END;
CREATE TRIGGER IF NOT EXISTS preserve_session_delete BEFORE DELETE ON daily_sessions
BEGIN SELECT RAISE(ABORT, 'Original sessions cannot be deleted'); END;
CREATE TABLE IF NOT EXISTS content_candidates (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES daily_sessions(id),
    text TEXT NOT NULL,
    rationale TEXT NOT NULL,
    source_quote TEXT NOT NULL,
    source_kind TEXT NOT NULL DEFAULT 'raw_session',
    status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','selected','published'))
);
CREATE INDEX IF NOT EXISTS idx_content_session ON content_candidates(session_id);
CREATE TABLE IF NOT EXISTS networking_candidates (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES daily_sessions(id),
    supplied_data TEXT NOT NULL,
    selected INTEGER NOT NULL,
    rank INTEGER,
    assessment TEXT NOT NULL,
    social_account_id TEXT,
    origin TEXT NOT NULL DEFAULT 'manual'
);
CREATE INDEX IF NOT EXISTS idx_network_session ON networking_candidates(session_id);
CREATE TABLE IF NOT EXISTS social_accounts (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    provider_account_id TEXT NOT NULL,
    handle TEXT NOT NULL,
    handle_key TEXT NOT NULL,
    name TEXT NOT NULL,
    bio TEXT NOT NULL,
    follower_count INTEGER,
    following_count INTEGER,
    most_recent_post_id TEXT,
    profile_url TEXT NOT NULL,
    profile_payload TEXT NOT NULL,
    profile_fetched_at TEXT NOT NULL,
    first_seen TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    UNIQUE(provider, provider_account_id),
    UNIQUE(handle_key)
);
CREATE TABLE IF NOT EXISTS social_posts (
    id TEXT PRIMARY KEY,
    social_account_id TEXT NOT NULL REFERENCES social_accounts(id),
    provider TEXT NOT NULL,
    provider_post_id TEXT NOT NULL,
    text TEXT NOT NULL,
    published_at TEXT,
    post_url TEXT NOT NULL,
    post_payload TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    UNIQUE(provider, provider_post_id)
);
CREATE INDEX IF NOT EXISTS idx_social_posts_account ON social_posts(social_account_id, fetched_at DESC);
CREATE TABLE IF NOT EXISTS social_anchor_comments (
    id TEXT PRIMARY KEY,
    anchor_social_account_id TEXT NOT NULL REFERENCES social_accounts(id),
    provider TEXT NOT NULL,
    anchor_provider_post_id TEXT NOT NULL,
    provider_comment_id TEXT NOT NULL,
    comment_payload TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    UNIQUE(provider, provider_comment_id)
);
CREATE INDEX IF NOT EXISTS idx_anchor_comments_post ON social_anchor_comments(anchor_social_account_id, anchor_provider_post_id, fetched_at DESC);
CREATE TABLE IF NOT EXISTS social_discovery_diagnostics (
    session_id TEXT PRIMARY KEY REFERENCES daily_sessions(id),
    diagnostic TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS network_person_state (
    handle_key TEXT PRIMARY KEY,
    social_account_id TEXT REFERENCES social_accounts(id),
    first_seen TEXT NOT NULL,
    first_recommended TEXT,
    last_recommended TEXT,
    last_interaction TEXT,
    interaction_notes TEXT NOT NULL DEFAULT '',
    next_touch_date TEXT,
    relationship_state TEXT NOT NULL DEFAULT 'discovered'
);
CREATE TABLE IF NOT EXISTS networking_engagements (
    networking_candidate_id TEXT PRIMARY KEY REFERENCES networking_candidates(id),
    session_id TEXT NOT NULL REFERENCES daily_sessions(id),
    replied_to_anchor INTEGER NOT NULL DEFAULT 0,
    replied_to_commenter INTEGER NOT NULL DEFAULT 0,
    engaged_posts INTEGER NOT NULL DEFAULT 0,
    followed INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_networking_engagements_session ON networking_engagements(session_id);
CREATE TABLE IF NOT EXISTS daily_build_actions (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL UNIQUE REFERENCES daily_sessions(id),
    date TEXT NOT NULL,
    action TEXT NOT NULL,
    reasoning TEXT NOT NULL,
    done_when TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'todo' CHECK(status IN ('todo','done'))
);
CREATE TABLE IF NOT EXISTS memories (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK(kind IN ('person','business')),
    category TEXT NOT NULL,
    evidence_type TEXT NOT NULL DEFAULT 'unclassified',
    text TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(kind, category, text)
);
CREATE TABLE IF NOT EXISTS memory_sources (
    memory_id TEXT NOT NULL REFERENCES memories(id),
    session_id TEXT NOT NULL REFERENCES daily_sessions(id),
    quote TEXT NOT NULL,
    mode TEXT NOT NULL,
    source_kind TEXT NOT NULL DEFAULT 'raw_session',
    PRIMARY KEY(memory_id, session_id)
);
CREATE TABLE IF NOT EXISTS session_clarifications (
    session_id TEXT PRIMARY KEY REFERENCES daily_sessions(id),
    status TEXT NOT NULL CHECK(status IN ('not_needed','awaiting_answer','answered')),
    summary TEXT,
    question TEXT,
    answer TEXT,
    api_usage TEXT,
    diagnostic TEXT,
    requested_at TEXT NOT NULL,
    answered_at TEXT
);
CREATE TABLE IF NOT EXISTS build_projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('draft','active','paused','completed','archived')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    git_authorization_revision INTEGER NOT NULL DEFAULT 0 CHECK(git_authorization_revision >= 0),
    codex_authorization_revision INTEGER NOT NULL DEFAULT 0 CHECK(codex_authorization_revision >= 0)
);
CREATE INDEX IF NOT EXISTS idx_build_projects_updated ON build_projects(updated_at DESC);
CREATE TABLE IF NOT EXISTS connected_sources (
    id TEXT PRIMARY KEY,
    source_key TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL CHECK(kind IN ('codex','local_git','github','notion','chatgpt')),
    label TEXT NOT NULL,
    permissions TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','revoked')),
    registered_at TEXT NOT NULL,
    last_verified_at TEXT,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS connected_source_projects (
    source_id TEXT NOT NULL REFERENCES connected_sources(id),
    project_id TEXT NOT NULL REFERENCES build_projects(id),
    linked_at TEXT NOT NULL,
    PRIMARY KEY(source_id, project_id)
);
CREATE INDEX IF NOT EXISTS idx_connected_source_projects_project ON connected_source_projects(project_id, source_id);
CREATE TABLE IF NOT EXISTS connected_local_git_repositories (
    source_id TEXT PRIMARY KEY REFERENCES connected_sources(id),
    project_id TEXT NOT NULL UNIQUE REFERENCES build_projects(id),
    repository_path TEXT NOT NULL UNIQUE,
    authorized_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    capture_status TEXT NOT NULL DEFAULT 'never' CHECK(capture_status IN ('never','ready','failed')),
    last_attempt_at TEXT,
    last_success_at TEXT,
    last_snapshot_id TEXT REFERENCES connected_source_snapshots(id),
    capture_error_kind TEXT,
    capture_exception_type TEXT,
    last_capture_revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS connected_local_codex_sources (
    source_id TEXT PRIMARY KEY REFERENCES connected_sources(id),
    project_id TEXT NOT NULL UNIQUE REFERENCES build_projects(id),
    source_root TEXT NOT NULL,
    repository_path TEXT NOT NULL,
    authorized_at TEXT NOT NULL,
    discovery_status TEXT NOT NULL DEFAULT 'never' CHECK(discovery_status IN ('never','ready','failed')),
    last_attempt_at TEXT,
    last_success_at TEXT,
    last_discovery_revision INTEGER NOT NULL DEFAULT 0,
    discovery_attempt_id TEXT,
    discovery_summary TEXT,
    discovery_error_kind TEXT,
    UNIQUE(source_root,repository_path)
);
CREATE TABLE IF NOT EXISTS connected_source_snapshots (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL REFERENCES connected_sources(id),
    external_record_id TEXT,
    record_type TEXT NOT NULL,
    evidence TEXT NOT NULL,
    evidence_hash TEXT NOT NULL,
    observed_at TEXT NOT NULL,
    captured_at TEXT NOT NULL,
    UNIQUE(source_id, evidence_hash)
);
CREATE TABLE IF NOT EXISTS connected_codex_checkpoints (
    source_id TEXT NOT NULL REFERENCES connected_sources(id),
    thread_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    version INTEGER NOT NULL,
    byte_offset INTEGER NOT NULL,
    line_number INTEGER NOT NULL,
    file_identity TEXT NOT NULL,
    anchor_hash TEXT NOT NULL,
    header_hash TEXT NOT NULL,
    checked_at TEXT NOT NULL,
    isolation_version INTEGER NOT NULL DEFAULT 0,
    segment_state_version INTEGER NOT NULL DEFAULT 0,
    segment_id TEXT,
    segment_header_line INTEGER,
    segment_header_offset INTEGER,
    segment_header_hash TEXT,
    PRIMARY KEY(source_id,thread_id)
);
CREATE TABLE IF NOT EXISTS connected_codex_ingestion_status (
    source_id TEXT PRIMARY KEY REFERENCES connected_sources(id),
    revision INTEGER NOT NULL,
    checked_at TEXT NOT NULL,
    summary TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_connected_snapshots_source ON connected_source_snapshots(source_id, observed_at DESC);
CREATE TABLE IF NOT EXISTS connected_context_items (
    id TEXT PRIMARY KEY,
    source_id TEXT NOT NULL REFERENCES connected_sources(id),
    project_id TEXT NOT NULL REFERENCES build_projects(id),
    topic TEXT NOT NULL,
    item_type TEXT NOT NULL CHECK(item_type IN ('intent','decision','observation','implementation_report','verified_progress','completed_outcome')),
    status TEXT NOT NULL CHECK(status IN ('open','active','blocked','completed','unknown')),
    statement TEXT NOT NULL,
    permissions TEXT NOT NULL,
    confidence REAL NOT NULL CHECK(confidence >= 0 AND confidence <= 1),
    observed_at TEXT NOT NULL,
    last_verified_at TEXT NOT NULL,
    dedupe_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_connected_context_project ON connected_context_items(project_id, last_verified_at DESC, observed_at DESC);
CREATE TABLE IF NOT EXISTS connected_context_evidence (
    context_item_id TEXT NOT NULL REFERENCES connected_context_items(id),
    snapshot_id TEXT NOT NULL REFERENCES connected_source_snapshots(id),
    locator TEXT NOT NULL DEFAULT '',
    PRIMARY KEY(context_item_id, snapshot_id)
);
CREATE TABLE IF NOT EXISTS conversation_sessions (
    id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    title TEXT NOT NULL,
    purpose TEXT NOT NULL DEFAULT 'daily_brain_dump' CHECK(purpose IN ('daily_brain_dump','build_explore','build_project')),
    project_id TEXT REFERENCES build_projects(id),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','thinking','response_failed','finalizing','finalized')),
    final_session_id TEXT UNIQUE REFERENCES daily_sessions(id),
    response_failure_diagnostic TEXT,
    response_attempt_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    finalized_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_conversations_updated ON conversation_sessions(updated_at DESC);
CREATE TABLE IF NOT EXISTS conversation_turns (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES conversation_sessions(id),
    sequence INTEGER NOT NULL,
    speaker TEXT NOT NULL CHECK(speaker IN ('user','assistant')),
    text TEXT NOT NULL,
    input_method TEXT NOT NULL CHECK(input_method IN ('voice','text','system')),
    model TEXT,
    api_usage TEXT,
    response_diagnostic TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(conversation_id, sequence)
);
CREATE INDEX IF NOT EXISTS idx_conversation_turns ON conversation_turns(conversation_id, sequence);
CREATE TABLE IF NOT EXISTS learn_runs (
    id TEXT PRIMARY KEY,
    conversation_id TEXT REFERENCES conversation_sessions(id),
    session_id TEXT REFERENCES daily_sessions(id),
    is_active INTEGER NOT NULL DEFAULT 1,
    is_refresh INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL CHECK(status IN ('processing','complete','empty','failed')),
    topic TEXT,
    context_snapshot TEXT NOT NULL,
    model TEXT,
    api_usage TEXT,
    notice TEXT,
    diagnostic TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_learn_runs_created ON learn_runs(created_at DESC);
CREATE TABLE IF NOT EXISTS learn_recommendations (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES learn_runs(id),
    rank INTEGER NOT NULL,
    title TEXT NOT NULL,
    source_title TEXT NOT NULL,
    source_url TEXT NOT NULL,
    publisher TEXT NOT NULL,
    published_date TEXT,
    item_type TEXT NOT NULL,
    why_this_matters_now TEXT NOT NULL,
    takeaway TEXT NOT NULL,
    connection_to_user TEXT NOT NULL,
    question_to_consider TEXT NOT NULL,
    source_metadata TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(run_id, rank)
);
CREATE TABLE IF NOT EXISTS conversation_learn_items (
    conversation_id TEXT NOT NULL REFERENCES conversation_sessions(id),
    recommendation_id TEXT NOT NULL REFERENCES learn_recommendations(id),
    created_at TEXT NOT NULL,
    PRIMARY KEY(conversation_id, recommendation_id)
);
"""


def now():
    return datetime.now(timezone.utc).isoformat()


def new_id():
    return str(uuid.uuid4())


class Database:
    _CONNECTED_SOURCE_KINDS = {"codex", "local_git", "github", "notion", "chatgpt"}
    _CONNECTED_ITEM_TYPES = {
        "intent", "decision", "observation", "implementation_report", "verified_progress", "completed_outcome",
    }
    _CONNECTED_ITEM_STATUSES = {"open", "active", "blocked", "completed", "unknown"}
    _SENSITIVE_EVIDENCE_KEY = re.compile(
        r"(?:api[_-]?key|access[_-]?token|refresh[_-]?token|bearer[_-]?token|auth[_-]?token|"
        r"password|secret|credential|authorization|cookie|private[_-]?key|^token$)",
        re.I,
    )

    def __init__(self, path):
        self.path = Path(path)
        self._git_write_connection = ContextVar("acc_git_write_connection", default=None)
        self._codex_write_authorization = ContextVar("acc_codex_write_authorization", default=None)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as con:
            con.executescript(SCHEMA)
            con.executescript(WRITING_SCHEMA)
            con.executescript(WRITING_GENERATION_SCHEMA)
            con.executescript(WRITING_CONVERSATION_SCHEMA)
            migrate_writing_provenance(con)
            migrate_native_writing(con)
            migrate_long_writing(con)
            migrate_newsletter(con)
            migrate_reading(con)
            conversation_columns = {row["name"] for row in con.execute("PRAGMA table_info(conversation_sessions)")}
            if "response_attempt_id" not in conversation_columns:
                con.execute("ALTER TABLE conversation_sessions ADD COLUMN response_attempt_id TEXT")
            project_columns = {row["name"] for row in con.execute("PRAGMA table_info(build_projects)")}
            if "git_authorization_revision" not in project_columns:
                con.execute("ALTER TABLE build_projects ADD COLUMN git_authorization_revision INTEGER NOT NULL DEFAULT 0 CHECK(git_authorization_revision >= 0)")
            if "codex_authorization_revision" not in project_columns:
                con.execute("ALTER TABLE build_projects ADD COLUMN codex_authorization_revision INTEGER NOT NULL DEFAULT 0 CHECK(codex_authorization_revision >= 0)")
            git_connection_columns = {row["name"] for row in con.execute("PRAGMA table_info(connected_local_git_repositories)")}
            for column, definition in (
                ("capture_status", "TEXT NOT NULL DEFAULT 'never' CHECK(capture_status IN ('never','ready','failed'))"),
                ("last_attempt_at", "TEXT"), ("last_success_at", "TEXT"),
                ("last_snapshot_id", "TEXT REFERENCES connected_source_snapshots(id)"),
                ("capture_error_kind", "TEXT"), ("capture_exception_type", "TEXT"),
                ("last_capture_revision", "INTEGER NOT NULL DEFAULT 0"),
            ):
                if column not in git_connection_columns:
                    con.execute(f"ALTER TABLE connected_local_git_repositories ADD COLUMN {column} {definition}")
            checkpoint_columns = {row["name"] for row in con.execute("PRAGMA table_info(connected_codex_checkpoints)")}
            if "isolation_version" not in checkpoint_columns:
                con.execute("ALTER TABLE connected_codex_checkpoints ADD COLUMN isolation_version INTEGER NOT NULL DEFAULT 0")
            for column, definition in (
                ("segment_state_version", "INTEGER NOT NULL DEFAULT 0"), ("segment_id", "TEXT"),
                ("segment_header_line", "INTEGER"), ("segment_header_offset", "INTEGER"), ("segment_header_hash", "TEXT"),
            ):
                if column not in checkpoint_columns:
                    con.execute(f"ALTER TABLE connected_codex_checkpoints ADD COLUMN {column} {definition}")
            if con.execute("PRAGMA user_version").fetchone()[0] < 9:
                con.execute("PRAGMA user_version=9")
            columns = {row["name"] for row in con.execute("PRAGMA table_info(memories)")}
            if "evidence_type" not in columns:
                con.execute("ALTER TABLE memories ADD COLUMN evidence_type TEXT NOT NULL DEFAULT 'unclassified'")
            session_columns = {row["name"] for row in con.execute("PRAGMA table_info(daily_sessions)")}
            if "api_usage" not in session_columns:
                con.execute("ALTER TABLE daily_sessions ADD COLUMN api_usage TEXT")
            if "validation_diagnostic" not in session_columns:
                con.execute("ALTER TABLE daily_sessions ADD COLUMN validation_diagnostic TEXT")
            if "rejected_live_output" not in session_columns:
                con.execute("ALTER TABLE daily_sessions ADD COLUMN rejected_live_output TEXT")
            if "people_status" not in session_columns:
                con.execute("ALTER TABLE daily_sessions ADD COLUMN people_status TEXT NOT NULL DEFAULT 'not_configured'")
            if "people_notice" not in session_columns:
                con.execute("ALTER TABLE daily_sessions ADD COLUMN people_notice TEXT")
            conversation_turn_columns = {row["name"] for row in con.execute("PRAGMA table_info(conversation_turns)")}
            if "response_diagnostic" not in conversation_turn_columns:
                con.execute("ALTER TABLE conversation_turns ADD COLUMN response_diagnostic TEXT")
            conversation_columns = {row["name"] for row in con.execute("PRAGMA table_info(conversation_sessions)")}
            if "response_failure_diagnostic" not in conversation_columns:
                con.execute("ALTER TABLE conversation_sessions ADD COLUMN response_failure_diagnostic TEXT")
            if "purpose" not in conversation_columns:
                con.execute("ALTER TABLE conversation_sessions ADD COLUMN purpose TEXT NOT NULL DEFAULT 'daily_brain_dump'")
            if "project_id" not in conversation_columns:
                con.execute("ALTER TABLE conversation_sessions ADD COLUMN project_id TEXT REFERENCES build_projects(id)")
            con.execute("CREATE INDEX IF NOT EXISTS idx_conversations_project ON conversation_sessions(project_id, updated_at DESC)")
            learn_run_columns = {row["name"] for row in con.execute("PRAGMA table_info(learn_runs)")}
            if "session_id" not in learn_run_columns:
                con.execute("ALTER TABLE learn_runs ADD COLUMN session_id TEXT")
            if "is_active" not in learn_run_columns:
                con.execute("ALTER TABLE learn_runs ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1")
            if "is_refresh" not in learn_run_columns:
                con.execute("ALTER TABLE learn_runs ADD COLUMN is_refresh INTEGER NOT NULL DEFAULT 0")
            con.execute("CREATE INDEX IF NOT EXISTS idx_learn_runs_session ON learn_runs(session_id, created_at DESC)")
            con.execute("CREATE INDEX IF NOT EXISTS idx_learn_runs_active_session ON learn_runs(session_id, is_active, created_at DESC)")
            post_columns = {row["name"] for row in con.execute("PRAGMA table_info(content_candidates)")}
            if "source_kind" not in post_columns:
                con.execute("ALTER TABLE content_candidates ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'raw_session'")
            memory_source_columns = {row["name"] for row in con.execute("PRAGMA table_info(memory_sources)")}
            if "source_kind" not in memory_source_columns:
                con.execute("ALTER TABLE memory_sources ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'raw_session'")
            network_columns = {row["name"] for row in con.execute("PRAGMA table_info(networking_candidates)")}
            if "social_account_id" not in network_columns:
                con.execute("ALTER TABLE networking_candidates ADD COLUMN social_account_id TEXT")
            if "origin" not in network_columns:
                con.execute("ALTER TABLE networking_candidates ADD COLUMN origin TEXT NOT NULL DEFAULT 'manual'")
            self._migrate_legacy_network_history(con)
            # A stopped server cannot finish its in-flight generation. Preserve its raw log.
            con.execute("UPDATE daily_sessions SET status='saved' WHERE status='processing'")
            # A saved user turn may outlive an interrupted conversational request and can be retried safely.
            con.execute("UPDATE conversation_sessions SET status='response_failed',updated_at=? WHERE status='thinking'", (now(),))
            # A stopped server cannot complete a web-search run; preserve a retryable record instead.
            con.execute(
                "UPDATE learn_runs SET status='failed',notice='Learn stopped before it completed. Try again when you are ready.',completed_at=? WHERE status='processing'",
                (now(),),
            )

        self.reading_storage_enabled = True

    @staticmethod
    def _handle_key(handle):
        return str(handle or "").lstrip("@").casefold()

    def _migrate_legacy_network_history(self, con):
        """Treat historically selected manual handles as already recommended when discovery sees them."""
        for row in con.execute("SELECT supplied_data FROM networking_candidates WHERE selected=1 AND origin='manual'"):
            try:
                handle = json.loads(row["supplied_data"]).get("handle", "")
            except (TypeError, json.JSONDecodeError):
                continue
            key = self._handle_key(handle)
            if key:
                con.execute(
                    "INSERT OR IGNORE INTO network_person_state(handle_key,first_seen,first_recommended,last_recommended,relationship_state) VALUES(?,?,?,?,?)",
                    (key, now(), now(), now(), "recommended"),
                )

    @contextmanager
    def connect(self):
        existing = self._git_write_connection.get()
        if existing is not None:
            yield existing
            return
        con = sqlite3.connect(self.path, timeout=15)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA foreign_keys=ON")
        try:
            with con:
                yield con
        finally:
            con.close()

    def create_session(self, data):
        with self.connect() as con:
            existing = con.execute("SELECT * FROM daily_sessions WHERE id=?", (data["id"],)).fetchone()
            if existing:
                if any(existing[key] != data[key] for key in ("date", "title", "raw_brain_dump", "networking_input")):
                    raise ValueError("This session ID is already saved with different text. Start a new session.")
            else:
                con.execute(
                    "INSERT INTO daily_sessions(id,date,title,raw_brain_dump,networking_input,created_at) VALUES(?,?,?,?,?,?)",
                    (data["id"], data["date"], data["title"], data["raw_brain_dump"], data["networking_input"], now()),
                )
        return self.get_session(data["id"])

    def create_conversation(self, data, purpose="daily_brain_dump", project_id=None):
        if purpose not in {"daily_brain_dump", "build_explore", "build_project"}:
            raise ValueError("Invalid conversation purpose.")
        if purpose == "build_project" and not project_id:
            raise ValueError("A BUILD project conversation needs a project.")
        if purpose != "build_project" and project_id:
            raise ValueError("Only a project conversation can be linked to a project.")
        with self.connect() as con:
            if project_id and not con.execute("SELECT 1 FROM build_projects WHERE id=?", (project_id,)).fetchone():
                raise KeyError("Project not found")
            existing = con.execute("SELECT * FROM conversation_sessions WHERE id=?", (data["id"],)).fetchone()
            if existing:
                if (any(existing[key] != data[key] for key in ("date", "title"))
                        or existing["purpose"] != purpose or existing["project_id"] != project_id):
                    raise ValueError("This conversation ID already exists with different details.")
            else:
                stamp = now()
                con.execute(
                    "INSERT INTO conversation_sessions(id,date,title,purpose,project_id,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
                    (data["id"], data["date"], data["title"], purpose, project_id, "active", stamp, stamp),
                )
        return self.get_conversation(data["id"])

    def get_or_create_build_exploration(self, date_value):
        """Return one durable, unassigned BUILD discussion without creating a project."""
        with self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            existing = con.execute(
                "SELECT id FROM conversation_sessions WHERE purpose='build_explore' AND project_id IS NULL "
                "AND status!='finalized' ORDER BY updated_at DESC LIMIT 1"
            ).fetchone()
            if existing:
                conversation_id = existing["id"]
            else:
                conversation_id = new_id()
                stamp = now()
                con.execute(
                    "INSERT INTO conversation_sessions(id,date,title,purpose,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
                    (conversation_id, date_value, "Build exploration", "build_explore", "active", stamp, stamp),
                )
        return self.get_conversation(conversation_id)

    def list_build_projects(self):
        with self.connect() as con:
            rows = con.execute(
                "SELECT p.*,c.id AS conversation_id FROM build_projects p "
                "LEFT JOIN conversation_sessions c ON c.project_id=p.id AND c.purpose='build_project' "
                "ORDER BY p.updated_at DESC,p.created_at DESC"
            ).fetchall()
            return [dict(row) for row in rows]

    def get_build_project(self, project_id):
        with self.connect() as con:
            project = con.execute("SELECT * FROM build_projects WHERE id=?", (project_id,)).fetchone()
            if not project:
                raise KeyError("Project not found")
            conversation = con.execute(
                "SELECT id FROM conversation_sessions WHERE project_id=? AND purpose='build_project' "
                "ORDER BY updated_at DESC LIMIT 1", (project_id,)
            ).fetchone()
        result = dict(project)
        result["conversation"] = self.get_conversation(conversation["id"]) if conversation else None
        return result

    def create_build_project_from_exploration(self, conversation_id, name, description):
        """Create exactly one user-approved project and retain the exploratory turn history."""
        with self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            conversation = con.execute("SELECT * FROM conversation_sessions WHERE id=?", (conversation_id,)).fetchone()
            if not conversation:
                raise KeyError("Conversation not found")
            if conversation["purpose"] == "build_project" and conversation["project_id"]:
                project_id = conversation["project_id"]
            else:
                if conversation["purpose"] != "build_explore" or conversation["project_id"]:
                    raise ValueError("Only a BUILD exploration can create a project.")
                if conversation["status"] == "thinking":
                    raise BlockingIOError("Wait for ACC's current response before creating a project.")
                if conversation["status"] == "finalized":
                    raise ValueError("This BUILD exploration is no longer active.")
                user_turn = con.execute(
                    "SELECT 1 FROM conversation_turns WHERE conversation_id=? AND speaker='user' LIMIT 1",
                    (conversation_id,),
                ).fetchone()
                if not user_turn:
                    raise ValueError("Add at least one BUILD thought before creating a project.")
                project_id = new_id()
                stamp = now()
                con.execute(
                    "INSERT INTO build_projects(id,name,description,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                    (project_id, name, description, "active", stamp, stamp),
                )
                con.execute(
                    "UPDATE conversation_sessions SET title=?,purpose='build_project',project_id=?,updated_at=? WHERE id=?",
                    (name, project_id, stamp, conversation_id),
                )
        return self.get_build_project(project_id)

    def update_build_project(self, project_id, changes):
        allowed = {"name", "description", "status"}
        if not changes or not set(changes).issubset(allowed):
            raise ValueError("Provide project name, description, or status.")
        if "name" in changes and (not isinstance(changes["name"], str) or not changes["name"].strip() or len(changes["name"]) > 120):
            raise ValueError("Provide a project name of up to 120 characters.")
        if "description" in changes and (not isinstance(changes["description"], str) or len(changes["description"]) > 1000):
            raise ValueError("Provide a project description of up to 1,000 characters.")
        if "status" in changes and changes["status"] not in {"draft", "active", "paused", "completed", "archived"}:
            raise ValueError("Invalid project status.")
        fields, values = [], []
        for key in ("name", "description", "status"):
            if key in changes:
                fields.append(f"{key}=?")
                values.append(changes[key].strip() if key in {"name", "description"} else changes[key])
        values.extend([now(), project_id])
        with self.connect() as con:
            if not con.execute(f"UPDATE build_projects SET {','.join(fields)},updated_at=? WHERE id=?", values).rowcount:
                raise KeyError("Project not found")
            if "name" in changes:
                con.execute("UPDATE conversation_sessions SET title=?,updated_at=? WHERE project_id=? AND purpose='build_project'",
                            (changes["name"].strip(), now(), project_id))
        return self.get_build_project(project_id)

    @classmethod
    def _connected_timestamp(cls, value, field):
        if value is None:
            return now()
        if not isinstance(value, str) or not value.strip() or len(value) > 64:
            raise ValueError(f"Provide a valid {field} timestamp.")
        try:
            datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError as error:
            raise ValueError(f"Provide a valid {field} timestamp.") from error
        return value

    @classmethod
    def _safe_connected_evidence(cls, evidence):
        """Canonicalize structured evidence while refusing secrets and protected local paths."""
        if not isinstance(evidence, (dict, list)):
            raise ValueError("Connected source evidence must be a JSON object or array.")

        def inspect(value, key=None, path_value=False):
            if key and cls._SENSITIVE_EVIDENCE_KEY.search(normalized_metadata_key(key)):
                raise ValueError("Connected source evidence cannot contain credentials or secrets.")
            if isinstance(value, dict):
                for nested_key, nested_value in value.items():
                    if not isinstance(nested_key, str):
                        raise ValueError("Connected source evidence keys must be strings.")
                    validate_connected_text(nested_key)
                    inspect(nested_value, nested_key, path_value or is_path_field(nested_key))
            elif isinstance(value, list):
                for nested_value in value:
                    inspect(nested_value, path_value=path_value)
            elif isinstance(value, str):
                validate_connected_text(value, path_value=path_value)
            elif value is not None and not isinstance(value, (bool, int, float)):
                raise ValueError("Connected source evidence must contain JSON-compatible values.")

        inspect(evidence)
        try:
            return json.dumps(evidence, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)
        except (TypeError, ValueError) as error:
            raise ValueError("Connected source evidence must contain JSON-compatible values.") from error

    @classmethod
    def _connected_permissions(cls, permissions):
        if not isinstance(permissions, dict) or set(permissions) != {"read_only", "scopes"}:
            raise ValueError("Connected source permissions must contain only read_only and scopes.")
        scopes = permissions["scopes"]
        if permissions["read_only"] is not True or not isinstance(scopes, list) or not scopes:
            raise ValueError("Connected sources must have explicit read-only permission scopes.")
        if any(not isinstance(scope, str) or not scope.strip() or len(scope) > 120 for scope in scopes):
            raise ValueError("Connected source permission scopes must be nonempty strings.")
        for scope in scopes:
            validate_connected_text(scope)
        return json.dumps({"read_only": True, "scopes": sorted(set(scope.strip() for scope in scopes))}, ensure_ascii=False)

    @classmethod
    def _connected_source_data(cls, row):
        result = dict(row)
        result["permissions"] = json.loads(result["permissions"])
        validate_connected_text(result["source_key"])
        validate_connected_text(result["label"])
        cls._connected_permissions(result["permissions"])
        return result

    @classmethod
    def _connected_snapshot_data(cls, row, deduplicated=False):
        result = dict(row)
        result["evidence"] = json.loads(result["evidence"])
        cls._safe_connected_evidence(result["evidence"])
        validate_connected_text(result["record_type"])
        if result["external_record_id"] is not None:
            validate_connected_text(result["external_record_id"])
        result["deduplicated"] = deduplicated
        return result

    def register_connected_source(self, source_key, kind, label, permissions):
        """Register an explicitly authorized, read-only source without storing any credentials."""
        if not isinstance(source_key, str) or not re.fullmatch(r"[A-Za-z0-9._:-]{1,160}", source_key):
            raise ValueError("Provide a stable connected source key.")
        if kind not in self._CONNECTED_SOURCE_KINDS:
            raise ValueError("Invalid connected source kind.")
        if not isinstance(label, str) or not label.strip() or len(label) > 160:
            raise ValueError("Provide a connected source label of up to 160 characters.")
        validate_connected_text(source_key)
        validate_connected_text(label)
        permission_json = self._connected_permissions(permissions)
        stamp = now()
        with git_authorization_fence(self.path), self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            row = con.execute("SELECT id,kind,permissions FROM connected_sources WHERE source_key=?", (source_key,)).fetchone()
            if row:
                source_id = row["id"]
                if row["kind"] != kind or row["permissions"] != permission_json:
                    con.execute("UPDATE build_projects SET git_authorization_revision=git_authorization_revision+1 WHERE id IN (SELECT project_id FROM connected_local_git_repositories WHERE source_id=?)", (source_id,))
                    # A scoped adapter's permissions can only be renewed by its
                    # explicit project grant, never by generic registration.
                    if con.execute("SELECT 1 FROM connected_local_codex_sources WHERE source_id=?", (source_id,)).fetchone():
                        raise PermissionError("Codex permissions require explicit project authorization.")
                con.execute(
                    "UPDATE connected_sources SET kind=?,label=?,permissions=?,updated_at=? WHERE id=?",
                    (kind, label.strip(), permission_json, stamp, source_id),
                )
            else:
                source_id = new_id()
                con.execute(
                    "INSERT INTO connected_sources(id,source_key,kind,label,permissions,registered_at,updated_at) VALUES(?,?,?,?,?,?,?)",
                    (source_id, source_key, kind, label.strip(), permission_json, stamp, stamp),
                )
        return self.get_connected_source(source_id)

    def get_connected_source(self, source_id):
        with self.connect() as con:
            row = con.execute("SELECT * FROM connected_sources WHERE id=?", (source_id,)).fetchone()
            if not row:
                raise KeyError("Connected source not found")
            return self._connected_source_data(row)

    def list_connected_sources(self, project_id=None):
        with self.connect() as con:
            if project_id is None:
                rows = con.execute("SELECT * FROM connected_sources ORDER BY updated_at DESC,registered_at DESC").fetchall()
            else:
                rows = con.execute(
                    "SELECT s.* FROM connected_sources s JOIN connected_source_projects p ON p.source_id=s.id "
                    "WHERE p.project_id=? ORDER BY s.updated_at DESC,s.registered_at DESC",
                    (project_id,),
                ).fetchall()
            return [self._connected_source_data(row) for row in rows]

    def set_connected_source_status(self, source_id, status):
        if status not in {"active", "revoked"}:
            raise ValueError("Connected source status must be active or revoked.")
        with git_authorization_fence(self.path), self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            repository = con.execute("SELECT project_id FROM connected_local_git_repositories WHERE source_id=?", (source_id,)).fetchone()
            if repository:
                if status == "active":
                    raise PermissionError("Local Git access requires a new explicit project authorization.")
                con.execute("UPDATE build_projects SET git_authorization_revision=git_authorization_revision+1 WHERE id=?", (repository["project_id"],))
            codex = con.execute("SELECT project_id FROM connected_local_codex_sources WHERE source_id=?", (source_id,)).fetchone()
            if codex:
                if status == "active":
                    raise PermissionError("Codex access requires a new explicit project authorization.")
                con.execute("UPDATE build_projects SET codex_authorization_revision=codex_authorization_revision+1 WHERE id=?", (codex["project_id"],))
            if not con.execute("UPDATE connected_sources SET status=?,updated_at=? WHERE id=?", (status, now(), source_id)).rowcount:
                raise KeyError("Connected source not found")
        return self.get_connected_source(source_id)

    def link_connected_source_to_project(self, source_id, project_id):
        """Authorize a source for exactly this BUILD project; links do not expose its records elsewhere."""
        with self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            if not con.execute("SELECT 1 FROM connected_sources WHERE id=?", (source_id,)).fetchone():
                raise KeyError("Connected source not found")
            if not con.execute("SELECT 1 FROM build_projects WHERE id=?", (project_id,)).fetchone():
                raise KeyError("Project not found")
            authorization = con.execute(
                "SELECT project_id FROM connected_local_git_repositories WHERE source_id=?", (source_id,)
            ).fetchone()
            if authorization and authorization["project_id"] != project_id:
                raise PermissionError("This local Git source is authorized only for its existing BUILD project.")
            codex = con.execute("SELECT project_id FROM connected_local_codex_sources WHERE source_id=?", (source_id,)).fetchone()
            if codex and codex["project_id"] != project_id:
                raise PermissionError("This Codex source is authorized only for its existing BUILD project.")
            con.execute(
                "INSERT OR IGNORE INTO connected_source_projects(source_id,project_id,linked_at) VALUES(?,?,?)",
                (source_id, project_id, now()),
            )
        return self.list_connected_sources(project_id)

    def authorize_connected_local_git_repository(self, source_id, project_id, repository_path):
        """Persist one explicitly approved Git root for one BUILD project; the adapter never accepts a later path override."""
        path = Path(repository_path)
        if not path.is_absolute() or any(part == ".." for part in path.parts):
            raise ValueError("Authorize one absolute repository root without path traversal.")
        if not path.exists() or not path.is_dir():
            raise ValueError("Authorize an existing repository root.")
        canonical_path = os.path.normcase(os.path.abspath(path))
        stamp = now()
        with git_authorization_fence(self.path), self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            source = con.execute("SELECT kind,status FROM connected_sources WHERE id=?", (source_id,)).fetchone()
            if not source:
                raise KeyError("Connected source not found")
            if source["kind"] != "local_git":
                raise ValueError("Only a local Git source can authorize a repository.")
            if source["status"] != "active":
                raise PermissionError("Connected source authorization is not active.")
            if not con.execute("SELECT 1 FROM connected_source_projects WHERE source_id=? AND project_id=?", (source_id, project_id)).fetchone():
                raise PermissionError("Connected source is not authorized for this project.")
            other_link = con.execute(
                "SELECT project_id FROM connected_source_projects WHERE source_id=? AND project_id!=? LIMIT 1",
                (source_id, project_id),
            ).fetchone()
            if other_link:
                raise ValueError("A local Git source can be authorized for only one BUILD project.")
            codex = con.execute("SELECT repository_path FROM connected_local_codex_sources WHERE project_id=?", (project_id,)).fetchone()
            if codex and codex[0] != canonical_path:
                raise ValueError("The Git association must match this project's linked Codex repository.")
            existing_source = con.execute("SELECT project_id,repository_path FROM connected_local_git_repositories WHERE source_id=?", (source_id,)).fetchone()
            existing_project = con.execute("SELECT source_id FROM connected_local_git_repositories WHERE project_id=?", (project_id,)).fetchone()
            if existing_source and (existing_source["project_id"] != project_id or existing_source["repository_path"] != canonical_path):
                raise ValueError("This Git source already has a different authorized repository.")
            if existing_project and existing_project["source_id"] != source_id:
                raise ValueError("This BUILD project already has an authorized Git repository.")
            con.execute(
                "INSERT INTO connected_local_git_repositories(source_id,project_id,repository_path,authorized_at,updated_at) VALUES(?,?,?,?,?) "
                "ON CONFLICT(source_id) DO UPDATE SET updated_at=excluded.updated_at",
                (source_id, project_id, canonical_path, stamp, stamp),
            )
            row = con.execute("SELECT * FROM connected_local_git_repositories WHERE source_id=?", (source_id,)).fetchone()
        return dict(row)

    def connected_local_git_repository(self, source_id):
        with self.connect() as con:
            row = con.execute("SELECT * FROM connected_local_git_repositories WHERE source_id=?", (source_id,)).fetchone()
            if not row:
                raise KeyError("No local Git repository is authorized for this source.")
            return dict(row)

    def get_project_codex_authorization_revision(self, project_id):
        # Exploratory conversations have no build_projects record. "draft" is
        # an editable status of a confirmed project, not lack of confirmation.
        with self.connect() as con:
            row = con.execute("SELECT codex_authorization_revision FROM build_projects WHERE id=?", (project_id,)).fetchone()
            if not row:
                raise KeyError("Confirmed BUILD project not found")
            return row[0]

    def grant_project_codex_authorization(self, project_id, source_root, repository_path, expected_revision, *, authorized, ingestion=False):
        """Compare-and-grant in one write transaction, after explicit consent.

        Roots are immutable. One Codex home may serve several distinct projects,
        but each approved repository belongs to only one scoped Codex connection.
        No source data is inspected here; only safe directory identities.
        """
        from .codex_activity_adapter import validate_connection_paths
        if authorized is not True or type(ingestion) is not bool:
            raise ValueError("Explicit Codex metadata authorization is required.")
        source_root, repository_path = validate_connection_paths(source_root, repository_path)
        from .codex_activity_ingestion import SCOPES
        permissions = self._connected_permissions({"read_only": True, "scopes": SCOPES if ingestion else ["codex_activity_metadata"]})
        stamp = now()
        with git_authorization_fence(self.path), self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            project = con.execute("SELECT codex_authorization_revision FROM build_projects WHERE id=?", (project_id,)).fetchone()
            if not project:
                raise KeyError("Confirmed BUILD project not found")
            if type(expected_revision) is not int or project[0] != expected_revision:
                raise PermissionError("Codex authorization changed.")
            previous = con.execute("SELECT * FROM connected_local_codex_sources WHERE project_id=?", (project_id,)).fetchone()
            if previous and (previous["source_root"], previous["repository_path"]) != (source_root, repository_path):
                raise ValueError("This project already has a different Codex source association.")
            if con.execute("SELECT 1 FROM connected_local_codex_sources WHERE repository_path=? AND project_id!=?", (repository_path, project_id)).fetchone():
                raise PermissionError("This Codex repository association belongs to another BUILD project.")
            git = con.execute("SELECT repository_path FROM connected_local_git_repositories WHERE project_id=?", (project_id,)).fetchone()
            if git and git[0] != repository_path:
                raise ValueError("The Codex association must match this project's linked Git repository.")
            source_key = "codex:build:" + project_id
            source = con.execute("SELECT * FROM connected_sources WHERE source_key=?", (source_key,)).fetchone()
            if source:
                source_id = source["id"]
                if source["kind"] != "codex" or con.execute("SELECT 1 FROM connected_source_projects WHERE source_id=? AND project_id!=?", (source_id, project_id)).fetchone():
                    raise PermissionError("Codex source association is not project scoped.")
            else:
                source_id = new_id()
                con.execute("INSERT INTO connected_sources(id,source_key,kind,label,permissions,registered_at,updated_at) VALUES(?,?,?,?,?,?,?)",
                            (source_id, source_key, "codex", "Authorized local Codex metadata", permissions, stamp, stamp))
            if previous and previous["source_id"] != source_id:
                raise PermissionError("Codex source association changed.")
            con.execute("UPDATE build_projects SET codex_authorization_revision=codex_authorization_revision+1 WHERE id=?", (project_id,))
            con.execute("UPDATE connected_sources SET status='active',permissions=?,updated_at=? WHERE id=?", (permissions, stamp, source_id))
            con.execute("INSERT OR IGNORE INTO connected_source_projects VALUES(?,?,?)", (source_id, project_id, stamp))
            if previous:
                # Historical last-success time is retained, but the old result
                # can never become current again under the new revision.
                con.execute("UPDATE connected_local_codex_sources SET authorized_at=?,discovery_status='never',discovery_attempt_id=NULL,discovery_summary=NULL,discovery_error_kind=NULL WHERE source_id=?", (stamp, source_id))
            else:
                con.execute("INSERT INTO connected_local_codex_sources(source_id,project_id,source_root,repository_path,authorized_at) VALUES(?,?,?,?,?)",
                            (source_id, project_id, source_root, repository_path, stamp))
        return {"source_id": source_id, "authorization_revision": expected_revision + 1}

    def revoke_project_codex_authorization(self, project_id):
        with git_authorization_fence(self.path), self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            if not con.execute("UPDATE build_projects SET codex_authorization_revision=codex_authorization_revision+1 WHERE id=?", (project_id,)).rowcount:
                raise KeyError("Confirmed BUILD project not found")
            con.execute("UPDATE connected_sources SET status='revoked',updated_at=? WHERE id IN (SELECT source_id FROM connected_local_codex_sources WHERE project_id=?)", (now(), project_id))

    @staticmethod
    def _check_codex_authorization(con, project_id, source_id, revision):
        from .codex_activity_ingestion import metadata_permission
        row = con.execute(
            "SELECT b.codex_authorization_revision,s.kind,s.status,s.permissions FROM connected_local_codex_sources c "
            "JOIN build_projects b ON b.id=c.project_id JOIN connected_sources s ON s.id=c.source_id "
            "JOIN connected_source_projects p ON p.source_id=c.source_id AND p.project_id=c.project_id "
            "WHERE c.project_id=? AND c.source_id=?", (project_id, source_id),
        ).fetchone()
        if (not row or type(revision) is not int or row[0] != revision or row[1:3] != ("codex", "active")
                or not metadata_permission(json.loads(row[3]))):
            raise PermissionError("Codex authorization changed.")

    def check_codex_authorization(self, project_id, source_id, revision):
        with self.connect() as con:
            self._check_codex_authorization(con, project_id, source_id, revision)

    def get_project_codex_connection(self, project_id):
        from .codex_activity_ingestion import metadata_permission
        self.get_project_codex_authorization_revision(project_id)
        with self.connect() as con:
            row = con.execute(
                "SELECT c.*,s.status AS source_status,s.kind AS source_kind,s.permissions,"
                "b.codex_authorization_revision AS authorization_revision FROM connected_local_codex_sources c "
                "JOIN connected_sources s ON s.id=c.source_id JOIN build_projects b ON b.id=c.project_id "
                "JOIN connected_source_projects p ON p.source_id=c.source_id AND p.project_id=c.project_id WHERE c.project_id=?", (project_id,),
            ).fetchone()
            if not row:
                return None
            result = dict(row)
            result["permissions"] = json.loads(result["permissions"])
            # Never return discovery metadata after revoke or a new consent epoch.
            current = (result["source_status"] == "active" and result["source_kind"] == "codex"
                       and metadata_permission(result["permissions"])
                       and result["last_discovery_revision"] == result["authorization_revision"])
            result["discovery_summary"] = json.loads(result["discovery_summary"]) if current and result["discovery_summary"] else None
            ingestion = con.execute("SELECT * FROM connected_codex_ingestion_status WHERE source_id=? AND revision=?",
                                    (result["source_id"], result["authorization_revision"])).fetchone()
            result["ingestion"] = ({"checked_at": ingestion["checked_at"], "summary": json.loads(ingestion["summary"])}
                                   if ingestion and result["source_status"] == "active" else None)
            return result

    def begin_project_codex_discovery(self, project_id, source_id, revision):
        attempt = new_id()
        with git_authorization_fence(self.path), self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            self._check_codex_authorization(con, project_id, source_id, revision)
            con.execute("UPDATE connected_local_codex_sources SET discovery_attempt_id=?,last_attempt_at=? WHERE source_id=?", (attempt, now(), source_id))
        return attempt

    def finish_project_codex_discovery(self, project_id, source_id, revision, attempt, *, summary=None, error_kind=None):
        from .codex_activity_adapter import DISCOVERY_FAILURES, SKIP_REASONS, MAX_RECORDS
        # A strict aggregate contract: no paths, transcripts, arbitrary messages,
        # provider payloads or free text can reach this persistence boundary.
        if summary is not None:
            if (not isinstance(summary, dict) or set(summary) != {"matched_records", "available_files", "skipped", "bounded", "index_may_lag", "adapter_version"}
                    or not isinstance(summary["skipped"], dict) or set(summary["skipped"]) != SKIP_REASONS
                    or type(summary["bounded"]) is not bool or type(summary["index_may_lag"]) is not bool
                    or type(summary["adapter_version"]) is not int or summary["adapter_version"] != 1
                    or any(type(v) is not int or not 0 <= v <= MAX_RECORDS for v in [summary["matched_records"], summary["available_files"], *summary["skipped"].values()])
                    or summary["available_files"] + sum(summary["skipped"].values()) != summary["matched_records"] or error_kind is not None):
                raise ValueError("Invalid Codex structural discovery summary.")
        elif not isinstance(error_kind, str) or error_kind not in DISCOVERY_FAILURES:
            raise ValueError("Invalid Codex discovery error category.")
        with git_authorization_fence(self.path), self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            self._check_codex_authorization(con, project_id, source_id, revision)
            row = con.execute("SELECT discovery_attempt_id FROM connected_local_codex_sources WHERE source_id=?", (source_id,)).fetchone()
            if not row or row[0] != attempt:
                raise PermissionError("Codex discovery attempt was superseded.")
            stamp = now()
            if summary is not None:
                con.execute("UPDATE connected_local_codex_sources SET discovery_status='ready',last_success_at=?,last_discovery_revision=?,discovery_summary=?,discovery_error_kind=NULL WHERE source_id=?",
                            (stamp, revision, json.dumps(summary, sort_keys=True), source_id))
                con.execute("UPDATE connected_sources SET last_verified_at=? WHERE id=?", (stamp, source_id))
            else:
                con.execute("UPDATE connected_local_codex_sources SET discovery_status='failed',discovery_error_kind=? WHERE source_id=?", (error_kind, source_id))

    @classmethod
    def _check_codex_ingestion(cls, con, project_id, source_id, revision):
        from .codex_activity_ingestion import SCOPES
        cls._check_codex_authorization(con, project_id, source_id, revision)
        permission = json.loads(con.execute("SELECT permissions FROM connected_sources WHERE id=?", (source_id,)).fetchone()[0])
        if permission != {"read_only": True, "scopes": SCOPES}:
            raise PermissionError("Activity ingestion is not authorized.")

    def codex_ingestion_projects(self):
        from .codex_activity_ingestion import SCOPES
        with self.connect() as con:
            rows = con.execute("SELECT c.project_id,s.permissions FROM connected_local_codex_sources c JOIN connected_sources s ON s.id=c.source_id JOIN connected_source_projects p ON p.source_id=c.source_id AND p.project_id=c.project_id WHERE s.status='active' AND s.kind='codex' ORDER BY c.project_id")
            projects = []
            for row in rows:
                if json.loads(row[1]) == {"read_only": True, "scopes": SCOPES}:
                    projects.append(row[0])
                    if len(projects) == 20:
                        break
            return projects

    def get_codex_checkpoint(self, project_id, source_id, revision, thread_id):
        with self.connect() as con:
            self._check_codex_ingestion(con, project_id, source_id, revision)
            row = con.execute("SELECT * FROM connected_codex_checkpoints WHERE source_id=? AND thread_id=?", (source_id, thread_id)).fetchone()
            return self._codex_checkpoint_data(row, revision)

    @staticmethod
    def _codex_checkpoint_data(row, revision):
        from .codex_activity_ingestion import ISOLATION_VERSION
        result = dict(row) if row else None
        # Existing consent/isolation-epoch handling is unchanged. Adding segment
        # metadata alone never rewinds a trusted isolation-v1 checkpoint.
        if result and (result["revision"] != revision or result["isolation_version"] != ISOLATION_VERSION):
            result.update(byte_offset=0, line_number=0, file_identity=None, anchor_hash=None, header_hash=None)
        return result

    def persist_codex_batch(self, project_id, source_id, revision, thread_id, checkpoint, batch):
        """Evidence, extracted items and cursor commit together after atomic fencing.

        Reuses existing Connected Context writers in the same transaction.
        Never call the generic writers for a mapped Codex source directly.
        """
        from .codex_activity_ingestion import ISOLATION_VERSION, KINDS, MAX_LINES, MAX_TEXT, validate_activity_text, validate_segment_batch
        if (not isinstance(thread_id, str) or str(uuid.UUID(thread_id)) != thread_id
                or not isinstance(batch, dict) or len(batch.get("events", [])) > MAX_LINES):
            raise ValueError("Invalid activity batch.")
        for key in ("byte_offset", "line_number"):
            if type(batch.get(key)) is not int or not 0 <= batch[key] <= 256 * 1024 * 1024:
                raise ValueError("Invalid activity checkpoint.")
        for key in ("file_identity", "anchor_hash", "header_hash"):
            if not isinstance(batch.get(key), str) or not re.fullmatch(r"[0-9a-f]{64}", batch[key]):
                raise ValueError("Invalid activity identity.")
        if checkpoint and (batch["byte_offset"] < checkpoint["byte_offset"] or batch["line_number"] < checkpoint["line_number"]):
            raise ValueError("Activity checkpoint cannot move backwards.")
        previous_line = checkpoint["line_number"] if checkpoint else 0
        for event in batch["events"]:
            if (not isinstance(event, dict) or set(event) != {"kind", "text", "observed_at", "verification", "thread_id", "line_number", "segment_id", "segment_header_line", "segment_header_hash"}
                    or event["kind"] not in KINDS or event["verification"] != "reported" or event["thread_id"] != thread_id
                    or type(event["line_number"]) is not int or not previous_line < event["line_number"] <= batch["line_number"]
                    or not isinstance(event["text"], str) or not 0 < len(event["text"]) <= MAX_TEXT):
                raise ValueError("Invalid activity evidence.")
            previous_line = event["line_number"]
            validate_activity_text(event["text"])
            self._connected_timestamp(event["observed_at"], "observed_at")
        with git_authorization_fence(self.path), self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            self._check_codex_ingestion(con, project_id, source_id, revision)
            repository = con.execute("SELECT repository_path FROM connected_local_codex_sources WHERE source_id=? AND project_id=?", (source_id, project_id)).fetchone()[0]
            row = con.execute("SELECT * FROM connected_codex_checkpoints WHERE source_id=? AND thread_id=?", (source_id, thread_id)).fetchone()
            version = row["version"] if row else 0
            if version != (checkpoint["version"] if checkpoint else 0):
                raise PermissionError("Activity checkpoint was superseded.")
            stored_checkpoint = self._codex_checkpoint_data(row, revision)
            if checkpoint != stored_checkpoint:
                raise PermissionError("Activity checkpoint metadata changed.")
            validate_segment_batch(batch, stored_checkpoint, thread_id, repository)
            token = self._git_write_connection.set(con)
            consent_token = self._codex_write_authorization.set((project_id, source_id, revision))
            try:
                for event in batch["events"]:
                    evidence = {**event, "consent_revision": revision, "isolation_version": ISOLATION_VERSION, "trusted": False}
                    snapshot = self.store_connected_snapshot(source_id, evidence, "codex_visible_activity",
                                                            f"{thread_id}:{event['line_number']}", event["observed_at"])
                    label = "User request" if event["kind"] == "user_request" else "Unverified Codex report"
                    self.store_connected_context_item(
                        source_id, project_id, "Codex activity", "intent" if event["kind"] == "user_request" else "implementation_report",
                        "unknown", label + ": " + event["text"], 0.5, [snapshot["id"]], event["observed_at"], now(),
                        {snapshot["id"]: f"line:{event['line_number']}"},
                    )
                con.execute("INSERT INTO connected_codex_checkpoints(source_id,thread_id,revision,version,byte_offset,line_number,file_identity,anchor_hash,header_hash,checked_at,isolation_version,segment_state_version,segment_id,segment_header_line,segment_header_offset,segment_header_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(source_id,thread_id) DO UPDATE SET revision=excluded.revision,version=excluded.version,byte_offset=excluded.byte_offset,line_number=excluded.line_number,file_identity=excluded.file_identity,anchor_hash=excluded.anchor_hash,header_hash=excluded.header_hash,checked_at=excluded.checked_at,isolation_version=excluded.isolation_version,segment_state_version=excluded.segment_state_version,segment_id=excluded.segment_id,segment_header_line=excluded.segment_header_line,segment_header_offset=excluded.segment_header_offset,segment_header_hash=excluded.segment_header_hash",
                            (source_id, thread_id, revision, version + 1, batch["byte_offset"], batch["line_number"], batch["file_identity"], batch["anchor_hash"], batch["header_hash"], now(), ISOLATION_VERSION, 1, batch["segment_id"], batch["segment_header_line"], batch["segment_header_offset"], batch["segment_header_hash"]))
            finally:
                self._codex_write_authorization.reset(consent_token)
                self._git_write_connection.reset(token)

    def record_codex_ingestion_status(self, project_id, source_id, revision, summary):
        from .codex_activity_ingestion import REASONS, MAX_FILES, MAX_LINES, validate_ingestion_diagnostics
        if (not isinstance(summary, dict) or set(summary) not in (
                    {"files", "events", "pending", "skipped"},
                    {"files", "events", "pending", "skipped", "diagnostics"})
                or type(summary["pending"]) is not bool or type(summary["files"]) is not int
                or not 0 <= summary["files"] <= MAX_FILES or type(summary["events"]) is not int
                or not 0 <= summary["events"] <= MAX_FILES * MAX_LINES
                or not isinstance(summary["skipped"], dict) or set(summary["skipped"]) != REASONS
                or any(type(v) is not int or not 0 <= v <= 100000 for v in summary["skipped"].values())):
            raise ValueError("Invalid activity diagnostics.")
        if "diagnostics" in summary:
            validate_ingestion_diagnostics(summary["diagnostics"])
        with git_authorization_fence(self.path), self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            self._check_codex_ingestion(con, project_id, source_id, revision)
            con.execute("INSERT INTO connected_codex_ingestion_status VALUES(?,?,?,?) ON CONFLICT(source_id) DO UPDATE SET revision=excluded.revision,checked_at=excluded.checked_at,summary=excluded.summary",
                        (source_id, revision, now(), json.dumps(summary, sort_keys=True)))

    def get_project_git_authorization_revision(self, project_id):
        with self.connect() as con:
            row = con.execute("SELECT git_authorization_revision FROM build_projects WHERE id=?", (project_id,)).fetchone()
            if not row:
                raise KeyError("Project not found")
            return row["git_authorization_revision"]

    def check_project_git_revision(self, project_id, revision):
        if isinstance(revision, bool) or not isinstance(revision, int) or revision < 0:
            raise PermissionError("Repository authorization changed; a fresh explicit action is required.")
        if self.get_project_git_authorization_revision(project_id) != revision:
            raise PermissionError("Repository authorization changed; a fresh explicit action is required.")

    def grant_project_git_authorization(self, project_id, repository_path, expected_revision):
        """Compare and grant in one short write transaction; a newer revoke always wins."""
        path = Path(repository_path)
        if not path.is_absolute() or ".." in path.parts:
            raise ValueError("Authorize one absolute repository root without path traversal.")
        if not path.is_dir():
            raise ValueError("Authorize an existing repository root.")
        canonical_path = os.path.normcase(os.path.abspath(path))
        permissions = self._connected_permissions({"read_only": True, "scopes": ["repository_metadata", "working_tree_status"]})
        stamp = now()
        with git_authorization_fence(self.path), self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            project = con.execute("SELECT git_authorization_revision FROM build_projects WHERE id=?", (project_id,)).fetchone()
            if not project:
                raise KeyError("Project not found")
            if isinstance(expected_revision, bool) or not isinstance(expected_revision, int) or project["git_authorization_revision"] != expected_revision:
                raise PermissionError("Repository authorization changed; a fresh explicit action is required.")
            previous = con.execute("SELECT * FROM connected_local_git_repositories WHERE project_id=?", (project_id,)).fetchone()
            if previous and previous["repository_path"] != canonical_path:
                raise ValueError("This project already has a different repository authorization.")
            if con.execute("SELECT 1 FROM connected_local_git_repositories WHERE repository_path=? AND project_id!=?", (canonical_path, project_id)).fetchone():
                raise PermissionError("This repository is already authorized for another BUILD project.")
            codex = con.execute("SELECT repository_path FROM connected_local_codex_sources WHERE project_id=?", (project_id,)).fetchone()
            if codex and codex[0] != canonical_path:
                raise ValueError("The Git association must match this project's linked Codex repository.")
            if previous:
                source_id = previous["source_id"]
                source = con.execute("SELECT * FROM connected_sources WHERE id=? AND kind='local_git'", (source_id,)).fetchone()
                if not source or not con.execute("SELECT 1 FROM connected_source_projects WHERE source_id=? AND project_id=?", (source_id, project_id)).fetchone():
                    raise PermissionError("Repository authorization does not belong to this project.")
                self._connected_source_data(source)
            else:
                source_key = f"git:build:{project_id}"
                source = con.execute("SELECT * FROM connected_sources WHERE source_key=?", (source_key,)).fetchone()
                if source and source["kind"] != "local_git":
                    raise PermissionError("Repository authorization does not belong to this project.")
                if source:
                    self._connected_source_data(source)
                source_id = source["id"] if source else new_id()
                if not source:
                    con.execute("INSERT INTO connected_sources(id,source_key,kind,label,permissions,status,registered_at,updated_at) VALUES(?,?,?,?,?,'active',?,?)",
                                (source_id, source_key, "local_git", "Authorized project repository", permissions, stamp, stamp))
            if con.execute("SELECT 1 FROM connected_source_projects WHERE source_id=? AND project_id!=?", (source_id, project_id)).fetchone():
                raise PermissionError("This local Git source belongs only to its existing BUILD project.")
            con.execute("UPDATE build_projects SET git_authorization_revision=git_authorization_revision+1 WHERE id=? AND git_authorization_revision=?", (project_id, expected_revision))
            con.execute("UPDATE connected_sources SET status='active',permissions=?,updated_at=? WHERE id=?", (permissions, stamp, source_id))
            con.execute("INSERT OR IGNORE INTO connected_source_projects(source_id,project_id,linked_at) VALUES(?,?,?)", (source_id, project_id, stamp))
            if not previous:
                con.execute("INSERT INTO connected_local_git_repositories(source_id,project_id,repository_path,authorized_at,updated_at) VALUES(?,?,?,?,?)", (source_id, project_id, canonical_path, stamp, stamp))
        granted = self.get_project_git_connection(project_id)
        # Do not accidentally adopt the revision of a newer grant completed
        # between our commit and this read.
        granted["authorization_revision"] = expected_revision + 1
        return granted

    def revoke_project_git_authorization(self, project_id):
        """Invalidate pending grants even before the first connection has been created."""
        with git_authorization_fence(self.path), self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            if not con.execute("UPDATE build_projects SET git_authorization_revision=git_authorization_revision+1 WHERE id=?", (project_id,)).rowcount:
                raise KeyError("Project not found")
            con.execute("UPDATE connected_sources SET status='revoked',updated_at=? WHERE id IN (SELECT source_id FROM connected_local_git_repositories WHERE project_id=?)", (now(), project_id))

    def _check_git_capture_authorization(self, con, source_id, revision):
        row = con.execute("SELECT b.git_authorization_revision,s.kind,s.status,s.permissions FROM connected_local_git_repositories r JOIN build_projects b ON b.id=r.project_id JOIN connected_sources s ON s.id=r.source_id JOIN connected_source_projects p ON p.source_id=r.source_id AND p.project_id=r.project_id WHERE r.source_id=?", (source_id,)).fetchone()
        if not row:
            raise PermissionError("Local Git capture authorization is not active.")
        permissions = json.loads(row["permissions"])
        self._connected_permissions(permissions)
        if (isinstance(revision, bool) or not isinstance(revision, int) or row["git_authorization_revision"] != revision
                or row["status"] != "active" or row["kind"] != "local_git"
                or not {"repository_metadata", "working_tree_status"}.issubset(permissions["scopes"])):
            raise PermissionError("Local Git capture authorization changed or is not active.")

    def check_git_capture_authorization(self, source_id, revision):
        with self.connect() as con:
            self._check_git_capture_authorization(con, source_id, revision)

    def _check_git_response_authorization(self, con, project_id, source_id, revision):
        self._check_git_capture_authorization(con, source_id, revision)
        if not con.execute("SELECT 1 FROM connected_local_git_repositories WHERE source_id=? AND project_id=?",
                           (source_id, project_id)).fetchone():
            raise PermissionError("Git response evidence does not belong to this project.")

    def check_git_response_authorization(self, project_id, source_id, revision):
        with self.connect() as con:
            self._check_git_response_authorization(con, project_id, source_id, revision)

    @contextmanager
    def git_capture_write(self, source_id, revision):
        """Commit snapshot, context, and health together after Git has finished reading."""
        if self._git_write_connection.get() is not None:
            raise RuntimeError("Nested Git capture transactions are not supported.")
        with self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            self._check_git_capture_authorization(con, source_id, revision)
            token = self._git_write_connection.set(con)
            try:
                yield
            finally:
                self._git_write_connection.reset(token)

    def get_project_git_connection(self, project_id):
        """Return only this project's authorized Git connection and its safe source configuration."""
        with self.connect() as con:
            if not con.execute("SELECT 1 FROM build_projects WHERE id=?", (project_id,)).fetchone():
                raise KeyError("Project not found")
            row = con.execute(
                "SELECT r.*,s.status AS source_status,s.kind AS source_kind,s.label AS source_label,"
                "s.source_key,s.permissions,b.git_authorization_revision AS authorization_revision FROM connected_local_git_repositories r "
                "JOIN build_projects b ON b.id=r.project_id "
                "JOIN connected_sources s ON s.id=r.source_id "
                "JOIN connected_source_projects p ON p.source_id=r.source_id AND p.project_id=r.project_id "
                "WHERE r.project_id=?", (project_id,),
            ).fetchone()
            if not row:
                return None
            result = dict(row)
            result["permissions"] = json.loads(result["permissions"])
            self._connected_permissions(result["permissions"])
            validate_connected_text(result["source_label"])
            validate_connected_text(result["source_key"])
            return result

    def record_project_git_capture(self, source_id, *, success, snapshot_id=None, error_kind=None,
                                   exception_type=None, authorization_revision=None):
        """Record sanitized capture health while retaining the last successfully verified snapshot."""
        error_kinds = {
            "repository_unavailable", "permission_denied", "capture_timeout", "invalid_metadata",
            "git_error", "capture_failed",
        }
        if not isinstance(success, bool):
            raise ValueError("Git capture success must be a boolean.")
        if success and (not isinstance(snapshot_id, str) or error_kind is not None or exception_type is not None):
            raise ValueError("A successful Git capture requires only its supporting snapshot ID.")
        if not success:
            if snapshot_id is not None or error_kind not in error_kinds:
                raise ValueError("A failed Git capture requires a safe failure category.")
            if exception_type is not None and (not isinstance(exception_type, str)
                    or not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,79}", exception_type)):
                raise ValueError("Git capture diagnostics may contain only an exception class name.")
        stamp = now()
        with self.connect() as con:
            if self._git_write_connection.get() is None:
                con.execute("BEGIN IMMEDIATE")
            self._check_git_capture_authorization(con, source_id, authorization_revision)
            row = con.execute(
                "SELECT r.project_id,s.kind,s.status,s.permissions FROM connected_local_git_repositories r "
                "JOIN connected_sources s ON s.id=r.source_id "
                "JOIN connected_source_projects p ON p.source_id=r.source_id AND p.project_id=r.project_id "
                "WHERE r.source_id=?", (source_id,),
            ).fetchone()
            if not row:
                raise KeyError("No local Git repository is authorized for this source.")
            permissions = json.loads(row["permissions"])
            self._connected_permissions(permissions)
            if row["kind"] != "local_git" or row["status"] != "active" or not {
                    "repository_metadata", "working_tree_status"}.issubset(permissions["scopes"]):
                raise PermissionError("Local Git capture authorization is not active.")
            if success:
                snapshot = con.execute(
                    "SELECT * FROM connected_source_snapshots WHERE id=? AND source_id=?", (snapshot_id, source_id),
                ).fetchone()
                if not snapshot:
                    raise ValueError("A Git capture snapshot must exist and belong to its connected source.")
                self._connected_snapshot_data(snapshot)
                con.execute(
                    "UPDATE connected_local_git_repositories SET capture_status='ready',last_attempt_at=?,"
                    "last_success_at=?,last_snapshot_id=?,capture_error_kind=NULL,capture_exception_type=NULL,"
                    "updated_at=?,last_capture_revision=? WHERE source_id=?", (stamp, stamp, snapshot_id, stamp, authorization_revision, source_id),
                )
            else:
                con.execute(
                    "UPDATE connected_local_git_repositories SET capture_status='failed',last_attempt_at=?,"
                    "capture_error_kind=?,capture_exception_type=?,updated_at=? WHERE source_id=?",
                    (stamp, error_kind, exception_type, stamp, source_id),
                )
            project_id = row["project_id"]
        return self.get_project_git_connection(project_id)

    def get_project_git_snapshot(self, project_id, authorization_revision=None):
        """Retrieve exactly this authorized project's last successful, source-backed Git snapshot."""
        with self.connect() as con:
            if not con.execute("SELECT 1 FROM build_projects WHERE id=?", (project_id,)).fetchone():
                raise KeyError("Project not found")
            row = con.execute(
                "SELECT x.*,s.permissions AS source_permissions FROM connected_local_git_repositories r "
                "JOIN build_projects b ON b.id=r.project_id "
                "JOIN connected_sources s ON s.id=r.source_id "
                "JOIN connected_source_projects p ON p.source_id=r.source_id AND p.project_id=r.project_id "
                "JOIN connected_source_snapshots x ON x.id=r.last_snapshot_id AND x.source_id=r.source_id "
                "WHERE r.project_id=? AND s.status='active' AND s.kind='local_git' "
                "AND r.last_capture_revision=b.git_authorization_revision "
                "AND (? IS NULL OR b.git_authorization_revision=?) "
                "AND EXISTS(SELECT 1 FROM connected_context_evidence e JOIN connected_context_items i "
                "ON i.id=e.context_item_id WHERE e.snapshot_id=x.id AND i.source_id=r.source_id "
                "AND i.project_id=r.project_id)", (project_id, authorization_revision, authorization_revision),
            ).fetchone()
            if not row:
                return None
            snapshot = dict(row)
            permissions = json.loads(snapshot.pop("source_permissions"))
            self._connected_permissions(permissions)
            if not {"repository_metadata", "working_tree_status"}.issubset(permissions["scopes"]):
                return None
            return self._connected_snapshot_data(snapshot)

    def _require_scoped_codex_write(self, con, source_id):
        row = con.execute("SELECT project_id FROM connected_local_codex_sources WHERE source_id=?", (source_id,)).fetchone()
        if row:
            authorization = self._codex_write_authorization.get()
            if not authorization or authorization[:2] != (row[0], source_id):
                raise PermissionError("Mapped Codex records require revision-fenced ingestion.")
            self._check_codex_ingestion(con, *authorization)

    def store_connected_snapshot(self, source_id, evidence, record_type, external_record_id=None, observed_at=None):
        """Persist one source record verbatim as safe structured JSON, deduplicated by canonical evidence."""
        if not isinstance(record_type, str) or not re.fullmatch(r"[A-Za-z0-9_.-]{1,80}", record_type):
            raise ValueError("Provide a safe connected source record type.")
        if external_record_id is not None and (not isinstance(external_record_id, str) or len(external_record_id) > 240):
            raise ValueError("Provide an external record ID of up to 240 characters.")
        validate_connected_text(record_type)
        if external_record_id is not None:
            validate_connected_text(external_record_id)
        evidence_json = self._safe_connected_evidence(evidence)
        evidence_hash = hashlib.sha256(evidence_json.encode("utf-8")).hexdigest()
        observed_at = self._connected_timestamp(observed_at, "observed_at")
        stamp = now()
        with self.connect() as con:
            self._require_scoped_codex_write(con, source_id)
            source = con.execute("SELECT * FROM connected_sources WHERE id=?", (source_id,)).fetchone()
            if not source:
                raise KeyError("Connected source not found")
            if source["status"] != "active":
                raise PermissionError("Connected source authorization is not active.")
            existing = con.execute(
                "SELECT * FROM connected_source_snapshots WHERE source_id=? AND evidence_hash=?",
                (source_id, evidence_hash),
            ).fetchone()
            if existing:
                result = self._connected_snapshot_data(existing, deduplicated=True)
                con.execute("UPDATE connected_sources SET last_verified_at=?,updated_at=? WHERE id=?", (stamp, stamp, source_id))
                return result
            snapshot_id = new_id()
            con.execute(
                "INSERT INTO connected_source_snapshots(id,source_id,external_record_id,record_type,evidence,evidence_hash,observed_at,captured_at) "
                "VALUES(?,?,?,?,?,?,?,?)",
                (snapshot_id, source_id, external_record_id, record_type, evidence_json, evidence_hash, observed_at, stamp),
            )
            con.execute("UPDATE connected_sources SET last_verified_at=?,updated_at=? WHERE id=?", (observed_at, stamp, source_id))
            row = con.execute("SELECT * FROM connected_source_snapshots WHERE id=?", (snapshot_id,)).fetchone()
        return self._connected_snapshot_data(row)

    def store_connected_context_item(self, source_id, project_id, topic, item_type, status, statement, confidence,
                                     snapshot_ids, observed_at=None, last_verified_at=None, evidence_locators=None):
        """Store a manually structured, project-scoped observation backed by snapshots from its source."""
        if item_type not in self._CONNECTED_ITEM_TYPES or status not in self._CONNECTED_ITEM_STATUSES:
            raise ValueError("Invalid connected context item type or status.")
        if not isinstance(topic, str) or not topic.strip() or len(topic) > 200:
            raise ValueError("Provide a connected context topic of up to 200 characters.")
        if not isinstance(statement, str) or not statement.strip() or len(statement) > 5000:
            raise ValueError("Provide a connected context statement of up to 5,000 characters.")
        if isinstance(confidence, bool) or not isinstance(confidence, (int, float)) or not 0 <= confidence <= 1:
            raise ValueError("Connected context confidence must be between 0 and 1.")
        if not isinstance(snapshot_ids, list) or not snapshot_ids or len(snapshot_ids) > 20 or len(set(snapshot_ids)) != len(snapshot_ids):
            raise ValueError("Provide one to 20 distinct supporting snapshots.")
        if any(not isinstance(snapshot_id, str) for snapshot_id in snapshot_ids):
            raise ValueError("Supporting snapshot IDs must be strings.")
        locators = evidence_locators or {}
        if not isinstance(locators, dict) or set(locators) - set(snapshot_ids):
            raise ValueError("Evidence locators must belong to the supplied snapshots.")
        if any(not isinstance(locator, str) or len(locator) > 500 for locator in locators.values()):
            raise ValueError("Evidence locators must be strings of up to 500 characters.")
        validate_connected_text(topic)
        validate_connected_text(statement)
        for locator in locators.values():
            validate_connected_text(locator)
        observed_at = self._connected_timestamp(observed_at, "observed_at")
        last_verified_at = self._connected_timestamp(last_verified_at or observed_at, "last_verified_at")
        stamp = now()
        with self.connect() as con:
            self._require_scoped_codex_write(con, source_id)
            source = con.execute("SELECT * FROM connected_sources WHERE id=?", (source_id,)).fetchone()
            if not source:
                raise KeyError("Connected source not found")
            if source["status"] != "active":
                raise PermissionError("Connected source authorization is not active.")
            if not con.execute("SELECT 1 FROM connected_source_projects WHERE source_id=? AND project_id=?", (source_id, project_id)).fetchone():
                raise PermissionError("Connected source is not authorized for this project.")
            self._connected_source_data(source)
            placeholders = ",".join("?" for _ in snapshot_ids)
            snapshots = con.execute(
                f"SELECT id,source_id,evidence,external_record_id,record_type FROM connected_source_snapshots WHERE id IN ({placeholders})", snapshot_ids
            ).fetchall()
            if len(snapshots) != len(snapshot_ids) or any(row["source_id"] != source_id for row in snapshots):
                raise ValueError("Supporting snapshots must exist and belong to this connected source.")
            for snapshot in snapshots:
                self._safe_connected_evidence(json.loads(snapshot["evidence"]))
                validate_connected_text(snapshot["record_type"])
                if snapshot["external_record_id"] is not None:
                    validate_connected_text(snapshot["external_record_id"])
            dedupe_material = json.dumps({
                "source_id": source_id, "project_id": project_id, "topic": topic.strip(), "item_type": item_type,
                "status": status, "statement": statement.strip(), "confidence": float(confidence),
                "snapshot_ids": sorted(snapshot_ids), "locators": locators,
            }, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
            dedupe_hash = hashlib.sha256(dedupe_material.encode("utf-8")).hexdigest()
            existing = con.execute("SELECT id FROM connected_context_items WHERE dedupe_hash=?", (dedupe_hash,)).fetchone()
            if existing:
                item_id = existing["id"]
                con.execute("UPDATE connected_context_items SET last_verified_at=?,updated_at=? WHERE id=?", (last_verified_at, stamp, item_id))
            else:
                item_id = new_id()
                con.execute(
                    "INSERT INTO connected_context_items(id,source_id,project_id,topic,item_type,status,statement,permissions,confidence,observed_at,last_verified_at,dedupe_hash,created_at,updated_at) "
                    "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (item_id, source_id, project_id, topic.strip(), item_type, status, statement.strip(), source["permissions"],
                     float(confidence), observed_at, last_verified_at, dedupe_hash, stamp, stamp),
                )
                for snapshot_id in snapshot_ids:
                    con.execute(
                        "INSERT INTO connected_context_evidence(context_item_id,snapshot_id,locator) VALUES(?,?,?)",
                        (item_id, snapshot_id, locators.get(snapshot_id, "")),
                    )
        return self.connected_context_for_project(project_id, item_id=item_id)[0]

    def connected_context_for_project(self, project_id, limit=20, item_id=None):
        """Return only context items and original evidence explicitly linked to one BUILD project."""
        if not isinstance(limit, int) or not 1 <= limit <= 100:
            raise ValueError("Connected context limit must be between 1 and 100.")
        # A borrowed capture transaction already holds SQLite's write lock.
        # Never acquire the process fence after that lock (Git capture predates
        # the fence). Codex writes already entered fence -> SQL in that order.
        fence = nullcontext() if self._git_write_connection.get() is not None else git_authorization_fence(self.path)
        with fence, self.connect() as con:
            if not con.execute("SELECT 1 FROM build_projects WHERE id=?", (project_id,)).fetchone():
                raise KeyError("Project not found")
            where, parameters = "i.project_id=?", [project_id]
            if item_id is not None:
                where += " AND i.id=?"
                parameters.append(item_id)
            rows = con.execute(
                "SELECT i.*,s.source_key,s.kind AS source_kind,s.label AS source_label,s.status AS source_status "
                "FROM connected_context_items i JOIN connected_sources s ON s.id=i.source_id "
                f"WHERE {where} ORDER BY i.last_verified_at DESC,i.observed_at DESC,i.created_at DESC",
                parameters,
            )  # Stream until the limit of eligible items; rejected rows cost no slot.
            items = []
            for row in rows:
                item = dict(row)
                codex_revision = None
                if item["source_kind"] == "codex":
                    scoped = con.execute("SELECT b.codex_authorization_revision,s.permissions FROM connected_local_codex_sources c JOIN build_projects b ON b.id=c.project_id JOIN connected_sources s ON s.id=c.source_id WHERE c.project_id=? AND c.source_id=?",
                                         (project_id, item["source_id"])).fetchone()
                    if scoped:
                        from .codex_activity_ingestion import SCOPES
                        if item["source_status"] != "active" or json.loads(scoped[1]) != {"read_only": True, "scopes": SCOPES}:
                            continue
                        codex_revision = scoped[0]
                item["permissions"] = json.loads(item["permissions"])
                try:
                    for field in ("topic", "statement", "source_key", "source_label"):
                        validate_connected_text(item[field])
                    self._connected_permissions(item["permissions"])
                except ValueError:
                    # Older snapshots remain durable, but unsafe metadata must
                    # not re-enter a project's retrieved context after hardening.
                    continue
                item["source"] = {
                    "id": item.pop("source_id"), "key": item.pop("source_key"), "kind": item.pop("source_kind"),
                    "label": item.pop("source_label"), "status": item.pop("source_status"),
                }
                evidence_rows = con.execute(
                    "SELECT s.id,s.external_record_id,s.record_type,s.evidence,s.observed_at,s.captured_at,e.locator "
                    "FROM connected_context_evidence e JOIN connected_source_snapshots s ON s.id=e.snapshot_id "
                    "WHERE e.context_item_id=? ORDER BY s.observed_at DESC,s.captured_at DESC",
                    (item["id"],),
                ).fetchall()
                item["supporting_evidence"] = []
                unsafe_evidence = False
                for evidence in evidence_rows:
                    evidence_data = dict(evidence)
                    evidence_data["evidence"] = json.loads(evidence_data["evidence"])
                    if codex_revision is not None:
                        from .codex_activity_ingestion import ISOLATION_VERSION
                        if (not isinstance(evidence_data["evidence"], dict)
                                or evidence_data["evidence"].get("consent_revision") != codex_revision
                                or evidence_data["evidence"].get("isolation_version") != ISOLATION_VERSION):
                            unsafe_evidence = True
                            break
                    try:
                        self._safe_connected_evidence(evidence_data["evidence"])
                        for field in ("record_type", "locator"):
                            validate_connected_text(evidence_data[field])
                        if evidence_data["external_record_id"] is not None:
                            validate_connected_text(evidence_data["external_record_id"])
                    except ValueError:
                        unsafe_evidence = True
                        break
                    item["supporting_evidence"].append(evidence_data)
                if unsafe_evidence:
                    continue
                items.append(item)
                if len(items) == limit:
                    break
            return items

    def get_conversation(self, conversation_id):
        with self.connect() as con:
            row = con.execute("SELECT * FROM conversation_sessions WHERE id=?", (conversation_id,)).fetchone()
            if not row:
                raise KeyError("Conversation not found")
            result = dict(row)
            project = None
            if result["project_id"]:
                project_row = con.execute("SELECT id,name,description,status FROM build_projects WHERE id=?", (result["project_id"],)).fetchone()
                project = dict(project_row) if project_row else None
            result["project"] = project
            result["response_failure_diagnostic"] = json.loads(result["response_failure_diagnostic"]) if result["response_failure_diagnostic"] else None
            result["turns"] = []
            for turn in con.execute(
                "SELECT * FROM conversation_turns WHERE conversation_id=? ORDER BY sequence", (conversation_id,)
            ):
                item = dict(turn)
                item["api_usage"] = json.loads(item["api_usage"]) if item["api_usage"] else None
                item["response_diagnostic"] = json.loads(item["response_diagnostic"]) if item["response_diagnostic"] else None
                result["turns"].append(item)
            result["learn_items"] = [dict(item) for item in con.execute(
                "SELECT r.id,r.title,r.source_title,r.source_url,r.publisher,r.item_type,r.why_this_matters_now,r.takeaway,r.connection_to_user,r.question_to_consider "
                "FROM conversation_learn_items c JOIN learn_recommendations r ON r.id=c.recommendation_id "
                "WHERE c.conversation_id=? ORDER BY c.created_at", (conversation_id,)
            )]
            return result

    def start_conversation_turn(self, conversation_id, text, input_method):
        """Commit the exact user turn before a conversational provider is called."""
        with self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            conversation = con.execute("SELECT status FROM conversation_sessions WHERE id=?", (conversation_id,)).fetchone()
            if not conversation:
                raise KeyError("Conversation not found")
            if conversation["status"] in {"finalizing", "finalized"}:
                raise ValueError("This conversation has already been finalized.")
            if conversation["status"] == "thinking":
                raise BlockingIOError("ACC is still responding to the previous turn.")
            if conversation["status"] == "response_failed":
                raise BlockingIOError("ACC has a saved unanswered turn. Use Try again before sending another turn.")
            sequence = con.execute(
                "SELECT COALESCE(MAX(sequence), 0) + 1 FROM conversation_turns WHERE conversation_id=?", (conversation_id,)
            ).fetchone()[0]
            stamp = now()
            con.execute(
                "INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at) VALUES(?,?,?,?,?,?,?)",
                (new_id(), conversation_id, sequence, "user", text, input_method, stamp),
            )
            con.execute("UPDATE conversation_sessions SET status='thinking',response_failure_diagnostic=NULL,response_attempt_id=?,updated_at=? WHERE id=?", (new_id(), stamp, conversation_id))
        return self.get_conversation(conversation_id)

    @staticmethod
    def _check_response_attempt(con, conversation_id, expected_response):
        if expected_response is None:
            return True
        latest = con.execute("SELECT id FROM conversation_turns WHERE conversation_id=? ORDER BY sequence DESC LIMIT 1",
                             (conversation_id,)).fetchone()
        return bool(latest and latest["id"] == expected_response["user_turn_id"] and con.execute(
            "SELECT 1 FROM conversation_sessions WHERE id=? AND status='thinking' AND response_attempt_id=?",
            (conversation_id, expected_response["attempt_id"])).fetchone())

    def save_conversation_assistant_turn(self, conversation_id, text, model=None, api_usage=None, response_diagnostic=None,
                                         *, git_authorization=None, expected_response=None):
        with self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            conversation = con.execute("SELECT status,project_id,purpose FROM conversation_sessions WHERE id=?", (conversation_id,)).fetchone()
            if not conversation:
                raise KeyError("Conversation not found")
            if conversation["status"] != "thinking":
                raise ValueError("This conversation is not waiting for an ACC response.")
            if not self._check_response_attempt(con, conversation_id, expected_response):
                raise BlockingIOError("This response belongs to an earlier conversation attempt.")
            if git_authorization is not None:
                if conversation["purpose"] != "build_project" or conversation["project_id"] != git_authorization.project_id:
                    raise PermissionError("Git response evidence does not belong to this conversation.")
                self._check_git_response_authorization(con, git_authorization.project_id,
                                                      git_authorization.source_id, git_authorization.revision)
            sequence = con.execute(
                "SELECT COALESCE(MAX(sequence), 0) + 1 FROM conversation_turns WHERE conversation_id=?", (conversation_id,)
            ).fetchone()[0]
            stamp = now()
            con.execute(
                "INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,model,api_usage,response_diagnostic,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
                (new_id(), conversation_id, sequence, "assistant", text, "system", model,
                 json.dumps(api_usage) if api_usage else None, json.dumps(response_diagnostic) if response_diagnostic else None, stamp),
            )
            con.execute("UPDATE conversation_sessions SET status='active',response_failure_diagnostic=NULL,response_attempt_id=NULL,updated_at=? WHERE id=?", (stamp, conversation_id))
        return self.get_conversation(conversation_id)

    def mark_conversation_response_failed(self, conversation_id, diagnostic=None, *, expected_response=None):
        with self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            if not self._check_response_attempt(con, conversation_id, expected_response):
                return None  # A stale worker must not mark a newer attempt failed.
            updated = con.execute(
                "UPDATE conversation_sessions SET status='response_failed',response_failure_diagnostic=?,response_attempt_id=NULL,updated_at=? WHERE id=? AND status='thinking'",
                (json.dumps(diagnostic) if diagnostic else None, now(), conversation_id),
            ).rowcount
            if not updated:
                raise ValueError("This conversation is not waiting for an ACC response.")
        return self.get_conversation(conversation_id)

    def begin_conversation_retry(self, conversation_id):
        """Retry only a failed assistant response; user text is never duplicated."""
        with self.connect() as con:
            updated = con.execute(
                "UPDATE conversation_sessions SET status='thinking',response_attempt_id=?,updated_at=? WHERE id=? AND status='response_failed'",
                (new_id(), now(), conversation_id),
            ).rowcount
            if not updated:
                raise BlockingIOError("ACC is not waiting for a retry.")
        return self.get_conversation(conversation_id)

    def prepare_conversation_finalization(self, conversation_id):
        """Create exactly one immutable final session from user-authored turns only."""
        with self.connect() as con:
            conversation = con.execute("SELECT * FROM conversation_sessions WHERE id=?", (conversation_id,)).fetchone()
            if not conversation:
                raise KeyError("Conversation not found")
            if conversation["purpose"] != "daily_brain_dump":
                raise ValueError("BUILD conversations stay in BUILD and cannot create a daily session.")
            if conversation["final_session_id"]:
                return conversation["final_session_id"], False
            if conversation["status"] == "thinking":
                raise BlockingIOError("Wait for ACC's current response before finishing.")
            turns = con.execute(
                "SELECT text FROM conversation_turns WHERE conversation_id=? AND speaker='user' ORDER BY sequence",
                (conversation_id,),
            ).fetchall()
            raw = "\n\n".join(turn["text"] for turn in turns)
            if not raw.strip():
                raise ValueError("Add at least one user turn before finishing.")
            session_id = new_id()
            stamp = now()
            con.execute(
                "INSERT INTO daily_sessions(id,date,title,raw_brain_dump,networking_input,created_at) VALUES(?,?,?,?,?,?)",
                (session_id, conversation["date"], conversation["title"], raw, "", stamp),
            )
            con.execute(
                "UPDATE conversation_sessions SET status='finalizing',final_session_id=?,finalized_at=?,updated_at=? WHERE id=?",
                (session_id, stamp, stamp, conversation_id),
            )
        return session_id, True

    def complete_conversation_finalization(self, conversation_id):
        with self.connect() as con:
            con.execute(
                "UPDATE conversation_sessions SET status='finalized',updated_at=? WHERE id=? AND final_session_id IS NOT NULL",
                (now(), conversation_id),
            )
        return self.get_conversation(conversation_id)

    def conversation_id_for_session(self, session_id):
        with self.connect() as con:
            row = con.execute("SELECT id FROM conversation_sessions WHERE final_session_id=?", (session_id,)).fetchone()
            return row["id"] if row else None

    @staticmethod
    def _compact_history_text(value, limit=280):
        """Keep retrieved evidence readable without putting provider payloads in a prompt."""
        text = " ".join(str(value or "").split())
        return text if len(text) <= limit else f"{text[:limit - 1].rstrip()}…"

    @classmethod
    def _history_excerpt(cls, text, terms, limit=600):
        """Return a bounded, verbatim user-authored span relevant to the current terms."""
        text = str(text or "")
        if not text:
            return ""
        import re
        sentences = re.split(r"(?<=[.!?…])\s+", text)
        matching = [sentence for sentence in sentences if terms & cls._conversation_terms(sentence)]
        if matching:
            return cls._compact_history_text(" ".join(matching), limit)
        return cls._compact_history_text(text, limit)

    @staticmethod
    def _history_score(terms, search_text, date):
        overlap = len(terms & Database._conversation_terms(search_text))
        # Date only breaks ties: relevance, rather than recency, selects historical evidence.
        return overlap, date or ""

    def _episodic_history(self, con, conversation, terms):
        """Retrieve a few relevant, verbatim user-session excerpts from durable history."""
        if not terms:
            return []
        rows = [dict(row) for row in con.execute(
            "SELECT id,date,title,substr(raw_brain_dump,1,12000) AS raw_brain_dump FROM daily_sessions "
            "WHERE status='complete' AND (date < ? OR (date=? AND created_at < ?)) "
            "ORDER BY date DESC,created_at DESC LIMIT 200",
            (conversation["date"], conversation["date"], conversation["created_at"]),
        )]
        records = []
        for row in rows:
            search_text = f"{row['title']} {row['raw_brain_dump']}"
            score = self._history_score(terms, search_text, row["date"])
            if not score[0]:
                continue
            records.append((score, {
                "domain": "episodic",
                "provenance": "user_authored_session",
                "date": row["date"],
                "session_id": row["id"],
                "title": row["title"],
                "excerpt": self._history_excerpt(row["raw_brain_dump"], terms),
            }))
        return [record for _, record in sorted(records, key=lambda item: item[0], reverse=True)[:3]]

    def _product_history(self, con, conversation, terms):
        """Retrieve compact, provenance-labelled records of product actions and results.

        The database may retain large raw provider responses. Only the compact records assembled here
        reach conversation context; this prevents a People run from consuming the context budget.
        """
        if not terms:
            return []
        before = (conversation["date"], conversation["date"], conversation["created_at"])
        candidates = [dict(row) for row in con.execute(
            "SELECT n.session_id,d.date,d.title,n.origin,n.selected,n.rank,n.supplied_data,n.assessment,sa.provider,"
            "e.replied_to_anchor,e.replied_to_commenter,e.engaged_posts,e.followed "
            "FROM networking_candidates n JOIN daily_sessions d ON d.id=n.session_id "
            "LEFT JOIN social_accounts sa ON sa.id=n.social_account_id "
            "LEFT JOIN networking_engagements e ON e.networking_candidate_id=n.id "
            "WHERE d.status='complete' AND (d.date < ? OR (d.date=? AND d.created_at < ?)) "
            "ORDER BY d.date DESC,d.created_at DESC,n.rank,n.rowid",
            before,
        )]
        grouped_people = {}
        for row in candidates:
            key = (row["session_id"], row["origin"])
            grouped_people.setdefault(key, []).append(row)

        records = []
        for (_, origin), rows in grouped_people.items():
            first = rows[0]
            people = []
            for row in rows[:5]:
                try:
                    supplied = json.loads(row["supplied_data"])
                except (TypeError, json.JSONDecodeError):
                    supplied = {}
                try:
                    assessment = json.loads(row["assessment"])
                except (TypeError, json.JSONDecodeError):
                    assessment = {}
                item = {
                    "handle": self._compact_history_text(supplied.get("handle"), 80),
                    "name": self._compact_history_text(supplied.get("name"), 120),
                    "rank": row["rank"],
                }
                # Prior ACC assessments are useful context, but they are not user feedback or database facts.
                if isinstance(assessment, dict):
                    generated = {key: self._compact_history_text(assessment[key], 180)
                                 for key in ("why_you", "why_now", "start_here", "reason")
                                 if assessment.get(key)}
                    if generated:
                        item["prior_acc_assessment"] = generated
                reported = [
                    label for column, label in (
                        ("replied_to_anchor", "replied to Dan"),
                        ("replied_to_commenter", "replied to commenter"),
                        ("engaged_posts", "engaged with their posts"),
                        ("followed", "followed"),
                    ) if row[column]
                ]
                if reported:
                    item["user_reported_progress"] = reported
                people.append(item)
            provider = next((row["provider"] for row in rows if row["provider"]), None)
            record_type = "people_discovery" if origin == "discovery" else "people_manual_candidates"
            event = "ACC stored a People discovery result" if origin == "discovery" else "ACC stored manually supplied People candidates"
            record = {
                "domain": "people",
                "record_type": record_type,
                "provenance": "database_product_record",
                "date": first["date"],
                "session_id": first["session_id"],
                "title": first["title"],
                "event": event,
                "origin": origin,
                "provider": provider,
                "candidate_count": len(rows),
                "selected_count": sum(1 for row in rows if row["selected"]),
                "candidates": people,
                "known_limit": (
                    "This proves candidates were stored. It does not prove why the user liked or rejected any candidate."
                ),
            }
            search_text = " ".join([
                "people networking discovery candidates", first["title"], str(provider or ""),
                *[f"{item['handle']} {item['name']}" for item in people],
            ])
            score = self._history_score(terms, search_text, first["date"])
            if score[0]:
                records.append((score, record))

        builds = [dict(row) for row in con.execute(
            "SELECT d.id AS session_id,d.date,d.title,a.action,a.status,a.done_when "
            "FROM daily_build_actions a JOIN daily_sessions d ON d.id=a.session_id "
            "WHERE d.status='complete' AND (d.date < ? OR (d.date=? AND d.created_at < ?)) "
            "ORDER BY d.date DESC,d.created_at DESC LIMIT 100",
            before,
        )]
        for row in builds:
            record = {
                "domain": "build",
                "record_type": "build_action",
                "provenance": "database_product_record",
                "date": row["date"],
                "session_id": row["session_id"],
                "title": row["title"],
                "action": self._compact_history_text(row["action"], 400),
                "status": row["status"],
                "done_when": self._compact_history_text(row["done_when"], 240),
            }
            score = self._history_score(terms, f"build action {row['title']} {row['action']} {row['done_when']}", row["date"])
            if score[0]:
                records.append((score, record))

        learn_rows = [dict(row) for row in con.execute(
            "SELECT l.id AS run_id,l.session_id,d.date,d.title,r.title AS recommendation_title,r.publisher,r.takeaway "
            "FROM learn_runs l JOIN daily_sessions d ON d.id=l.session_id "
            "JOIN learn_recommendations r ON r.run_id=l.id "
            "WHERE l.status='complete' AND l.is_active=1 AND (d.date < ? OR (d.date=? AND d.created_at < ?)) "
            "ORDER BY d.date DESC,l.created_at DESC,r.rank LIMIT 100",
            before,
        )]
        for row in learn_rows:
            record = {
                "domain": "learn",
                "record_type": "learn_recommendation",
                "provenance": "database_product_record",
                "date": row["date"],
                "session_id": row["session_id"],
                "title": row["title"],
                "recommendation_title": self._compact_history_text(row["recommendation_title"], 220),
                "publisher": self._compact_history_text(row["publisher"], 100),
                "takeaway": self._compact_history_text(row["takeaway"], 320),
            }
            score = self._history_score(terms, f"learn recommendation {row['title']} {row['recommendation_title']} {row['publisher']} {row['takeaway']}", row["date"])
            if score[0]:
                records.append((score, record))

        posts = [dict(row) for row in con.execute(
            "SELECT d.id AS session_id,d.date,d.title,c.text,c.status FROM content_candidates c "
            "JOIN daily_sessions d ON d.id=c.session_id "
            "WHERE c.status IN ('selected','published') AND (d.date < ? OR (d.date=? AND d.created_at < ?)) "
            "ORDER BY d.date DESC,d.created_at DESC LIMIT 100",
            before,
        )]
        for row in posts:
            record = {
                "domain": "posts",
                "record_type": "content_candidate",
                "provenance": "database_product_record",
                "date": row["date"],
                "session_id": row["session_id"],
                "title": row["title"],
                "status": row["status"],
                "text": self._compact_history_text(row["text"], 400),
            }
            score = self._history_score(terms, f"post content {row['title']} {row['text']}", row["date"])
            if score[0]:
                records.append((score, record))

        return [record for _, record in sorted(records, key=lambda item: item[0], reverse=True)[:6]]

    @staticmethod
    def _conversation_mode(turns):
        """Classify the latest user turn without turning normal reflection into a plan request."""
        latest = next((turn["text"] for turn in reversed(turns) if turn["speaker"] == "user"), "")
        text = " ".join(str(latest).split())
        lowered = text.casefold()
        if re.search(r"\b(?:ready\s+to\s+(?:finali[sz]e|make\s+(?:a\s+)?plan)|(?:make|create|turn|shape)\b.{0,45}\b(?:today(?:'s)?\s+plan|a\s+plan|this\s+into\s+a\s+plan))", lowered):
            return {"mode": "plan", "signal": "explicit_plan_request"}
        if re.search(
            r"\b(?:what\s+(?:should|do)\b|should\s+i\b|recommend(?:ation)?\b|priority\b|prioriti[sz]e\b|focus\s+on\b|work\s+on\b|next\s+action\b|help\s+me\s+decide\b|decide\s+between\b|decision\b)",
            lowered,
        ):
            return {"mode": "decision", "signal": "explicit_decision_request"}
        if re.search(r"\b(?:idea|maybe|might|could|wonder|curious|explor|possible|thinking\s+about|considering)\b|\?", lowered):
            return {"mode": "explore", "signal": "exploratory_or_open_question"}
        return {"mode": "reflect", "signal": "sharing_or_reflection"}

    def _priority_context(self, conversation, turns, memory_rows, user_terms, conversation_mode):
        """Make the few user-authored records that govern a decision explicit to the model.

        This is deliberately a retrieval view, not a new durable-memory store. It keeps the
        decision hierarchy visible without converting old generated actions into user intent.
        """
        user_turns = [turn for turn in turns if turn["speaker"] == "user"]
        current_text = user_turns[-1]["text"] if user_turns else ""
        if conversation_mode["mode"] not in {"decision", "plan"}:
            return {"current_user_evidence": [], "governing_evidence": [], "current_bottlenecks": [], "experiment_evidence": []}

        business_terms = {
            "product", "business", "revenue", "customer", "offer", "market", "sales", "launch", "alpha",
            "app", "people", "network", "content", "audience", "distribution", "experiment", "build",
        }
        business_scope = bool(user_terms & business_terms) or bool(re.search(r"\bacc\b", current_text, re.I))
        category_weight = {
            "decisions": 50,
            "bottlenecks": 45,
            "product direction": 40,
            "next actions": 35,
            "experiments": 30,
            "problem": 25,
            "goals": 20,
        }
        evidence_weight = {"decision": 15, "stated_goal": 12, "reported_behavior": 8, "observation": 6}
        records = []
        seen = set()
        for item in memory_rows:
            if business_scope and item["kind"] != "business":
                continue
            if not business_scope and item["kind"] != "person":
                continue
            weight = category_weight.get(item["category"], 0)
            if not weight:
                continue
            key = (item["id"], item["session_id"])
            if key in seen:
                continue
            seen.add(key)
            if item["category"] == "decisions" or item["evidence_type"] == "decision":
                authority = "explicit_user_decision"
            elif item["category"] in {"bottlenecks", "problem"}:
                authority = "user_reported_bottleneck"
            elif item["category"] in {"product direction", "goals"} or item["evidence_type"] == "stated_goal":
                authority = "user_goal_or_phase"
            elif item["category"] == "experiments":
                authority = "user_reported_experiment"
            else:
                authority = "user_authored_context"
            relevance = len(user_terms & self._conversation_terms(f"{item['text']} {item['quote']}"))
            score = (weight + evidence_weight.get(item["evidence_type"], 0) + relevance * 5, item["date"])
            records.append((score, {
                "provenance": "user_authored_memory_source",
                "authority": authority,
                "date": item["date"],
                "session_id": item["session_id"],
                "kind": item["kind"],
                "category": item["category"],
                "evidence_type": item["evidence_type"],
                "statement": self._compact_history_text(item["text"], 360),
                "source_quote": self._compact_history_text(item["quote"], 420),
            }))
        ordered = [record for _, record in sorted(records, key=lambda item: item[0], reverse=True)]
        governing_categories = {"decisions", "product direction", "next actions", "goals"}
        return {
            "current_user_evidence": [
                {"provenance": "user_authored_conversation_turn", "text": self._compact_history_text(turn["text"], 600)}
                for turn in user_turns[-3:]
            ],
            "governing_evidence": [record for record in ordered if record["category"] in governing_categories][:4],
            "current_bottlenecks": [record for record in ordered if record["category"] in {"bottlenecks", "problem"}][:4],
            "experiment_evidence": [record for record in ordered if record["category"] == "experiments"][:2],
        }

    @staticmethod
    def _stopping_signal(text):
        """Return a narrow, user-authored signal that they may be ending or deferring the day."""
        lowered = " ".join(str(text or "").casefold().split())
        if re.search(r"\b(?:we|i)(?:'ll| will)\s+(?:do|deal with|work on|handle).{0,45}\btomorrow\b", lowered):
            return "defer_until_tomorrow"
        if re.search(r"\b(?:i(?:'m| am)\s+(?:done|too tired|tired|not up for)|forget it|i\s+don'?t\s+feel\s+like\s+doing\s+anything\s+else|call it (?:a day|for today))\b", lowered):
            return "stopping_or_disengaging"
        return None

    @staticmethod
    def _recovery_signal(text):
        """Keep ordinary tiredness separate from stated sickness or a clear need for recovery."""
        return bool(re.search(
            r"\b(?:sick|ill|fever|injured|physically exhausted|need(?:s)? recovery|cannot keep my eyes open)\b",
            str(text or "").casefold(),
        ))

    def _closure_context(self, turns, memory_rows, completed_builds):
        """Supply bounded user evidence only when the latest turn may be ending the day.

        This is a cue, not a verdict that the user is avoiding work. It permits a one-time,
        evidence-backed challenge while normal reflection remains non-prescriptive.
        """
        user_turns = [turn["text"] for turn in turns if turn["speaker"] == "user"]
        latest = user_turns[-1] if user_turns else ""
        signal = self._stopping_signal(latest)
        if not signal:
            return {"active": False}

        all_current_terms = self._conversation_terms(" ".join(user_turns))
        commitment_categories = {"goals", "lifestyle", "recurring themes", "beliefs", "changed beliefs", "decisions", "next actions"}
        records = []
        seen = set()
        for item in memory_rows:
            if item["id"] in seen:
                continue
            if item["evidence_type"] not in {"stated_goal", "decision"} and item["category"] not in commitment_categories:
                continue
            seen.add(item["id"])
            relevance = len(all_current_terms & self._conversation_terms(f"{item['text']} {item['quote']}"))
            records.append(((relevance, item["date"]), {
                "provenance": "user_authored_memory_source",
                "date": item["date"],
                "kind": item["kind"],
                "category": item["category"],
                "evidence_type": item["evidence_type"],
                "statement": self._compact_history_text(item["text"], 360),
                "source_quote": self._compact_history_text(item["quote"], 420),
            }))
        return {
            "active": True,
            "stopping_signal": signal,
            "recovery_signal": self._recovery_signal(latest),
            "prior_stopping_signals": sum(bool(self._stopping_signal(text)) for text in user_turns[:-1]),
            "current_user_evidence": [
                {"provenance": "user_authored_conversation_turn", "text": self._compact_history_text(text, 600)}
                for text in user_turns[-6:]
            ],
            "commitments": [record for _, record in sorted(records, key=lambda item: item[0], reverse=True)[:6]],
            "completed_build_evidence": [
                {"provenance": "database_product_record", "action": item["action"], "done_when": item["done_when"]}
                for item in completed_builds[:3]
            ],
        }

    def conversation_context(self, conversation_id):
        """Return a bounded, source-labelled context for one active conversation."""
        with self.connect() as con:
            conversation = con.execute("SELECT * FROM conversation_sessions WHERE id=?", (conversation_id,)).fetchone()
            if not conversation:
                raise KeyError("Conversation not found")
            turns = [dict(row) for row in con.execute(
                "SELECT speaker,text,created_at FROM conversation_turns WHERE conversation_id=? ORDER BY sequence DESC LIMIT 12",
                (conversation_id,),
            )][::-1]
            user_terms = self._conversation_terms(" ".join(turn["text"] for turn in turns if turn["speaker"] == "user"))
            memory_rows = [dict(row) for row in con.execute(
                "SELECT m.id,m.kind,m.category,m.evidence_type,m.text,s.session_id,s.quote,d.date,d.title "
                "FROM memories m JOIN memory_sources s ON s.memory_id=m.id JOIN daily_sessions d ON d.id=s.session_id "
                "WHERE d.date < ? OR (d.date=? AND d.created_at < ?) "
                "ORDER BY d.date DESC,d.created_at DESC,m.created_at DESC LIMIT 200",
                (conversation["date"], conversation["date"], conversation["created_at"]),
            )]
            scored = sorted(
                memory_rows,
                key=lambda item: (len(user_terms & self._conversation_terms(item["text"])), item["date"]),
                reverse=True,
            )
            relevant = [item for item in scored if user_terms & self._conversation_terms(item["text"])][:12]
            memory = relevant or scored[:6]
            recent_sessions = [dict(row) for row in con.execute(
                "SELECT id,date,title,ai_response FROM daily_sessions "
                "WHERE status='complete' AND (date < ? OR (date=? AND created_at < ?)) "
                "ORDER BY date DESC,created_at DESC LIMIT 3",
                (conversation["date"], conversation["date"], conversation["created_at"]),
            )]
            for item in recent_sessions:
                item["ai_response"] = json.loads(item["ai_response"]) if item["ai_response"] else None
            builds = [dict(row) for row in con.execute(
                "SELECT d.date,d.title,a.action,a.status,a.done_when FROM daily_build_actions a "
                "JOIN daily_sessions d ON d.id=a.session_id "
                "WHERE d.date < ? OR (d.date=? AND d.created_at < ?) "
                "ORDER BY d.date DESC,d.created_at DESC LIMIT 5",
                (conversation["date"], conversation["date"], conversation["created_at"]),
            )]
            completed_builds = [dict(row) for row in con.execute(
                "SELECT a.action,a.done_when FROM daily_build_actions a JOIN daily_sessions d ON d.id=a.session_id "
                "WHERE a.status='done' AND d.date=? AND d.created_at < ? ORDER BY d.created_at DESC LIMIT 3",
                (conversation["date"], conversation["created_at"]),
            )]
            learn_items = [dict(row) for row in con.execute(
                "SELECT r.title,r.source_title,r.source_url,r.publisher,r.item_type,r.why_this_matters_now,r.takeaway,r.connection_to_user,r.question_to_consider "
                "FROM conversation_learn_items c JOIN learn_recommendations r ON r.id=c.recommendation_id "
                "WHERE c.conversation_id=? ORDER BY c.created_at", (conversation_id,)
            )]
            episodic_history = self._episodic_history(con, conversation, user_terms)
            product_history = self._product_history(con, conversation, user_terms)
            conversation_mode = self._conversation_mode(turns)
            priority_context = self._priority_context(conversation, turns, memory_rows, user_terms, conversation_mode)
            closure_context = self._closure_context(turns, memory_rows, completed_builds)
            build_context = None
            if conversation["purpose"] in {"build_explore", "build_project"}:
                project = None
                if conversation["project_id"]:
                    row = con.execute(
                        "SELECT id,name,description,status,created_at,updated_at FROM build_projects WHERE id=?",
                        (conversation["project_id"],),
                    ).fetchone()
                    project = dict(row) if row else None
                build_context = {
                    "conversation_kind": conversation["purpose"],
                    "project": ({"provenance": "user_confirmed_project", **project} if project else None),
                    "recent_project_turns": [
                        {
                            "provenance": "user_authored_conversation_turn" if turn["speaker"] == "user" else "ai_generated_conversation_reply",
                            "speaker": turn["speaker"], "text": self._compact_history_text(turn["text"], 1200),
                        }
                        for turn in turns
                    ],
                    "relevant_memory": [
                        {
                            "provenance": "user_authored_memory_source",
                            "kind": item["kind"], "category": item["category"],
                            "evidence_type": item["evidence_type"], "statement": self._compact_history_text(item["text"], 360),
                            "source_quote": self._compact_history_text(item["quote"], 420),
                            "date": item["date"], "session_id": item["session_id"],
                        }
                        for item in memory[:8]
                    ],
                }
        return {"recent_turns": turns, "memory": memory, "recent_sessions": recent_sessions, "build_actions": builds,
                "learn_items": learn_items, "episodic_history": episodic_history, "product_history": product_history,
                "conversation_mode": conversation_mode, "priority_context": priority_context,
                "closure_context": closure_context, "build_context": build_context}

    @staticmethod
    def _conversation_terms(text):
        stop = {"about", "after", "again", "also", "been", "because", "before", "being", "could", "from", "have", "into", "just", "more", "most", "only", "really", "some", "that", "their", "them", "then", "there", "these", "they", "this", "today", "want", "were", "what", "when", "with", "would", "your", "you", "will", "than", "where", "while", "which"}
        import re
        return {word for word in re.findall(r"[a-z][a-z0-9]{3,}", (text or "").casefold()) if word not in stop}

    def learn_context(self, conversation_id=None):
        """Return a bounded, source-labelled learning context without treating web material as user evidence."""
        if conversation_id:
            context = self.conversation_context(conversation_id)
            return {"active_conversation_id": conversation_id, **context}
        with self.connect() as con:
            recent_sessions = [dict(row) for row in con.execute(
                "SELECT id,date,title,ai_response FROM daily_sessions WHERE status='complete' ORDER BY date DESC,created_at DESC LIMIT 3"
            )]
            for item in recent_sessions:
                item["ai_response"] = json.loads(item["ai_response"]) if item["ai_response"] else None
            memory = [dict(row) for row in con.execute(
                "SELECT m.kind,m.category,m.evidence_type,m.text,s.session_id,s.quote,d.date,d.title "
                "FROM memories m JOIN memory_sources s ON s.memory_id=m.id JOIN daily_sessions d ON d.id=s.session_id "
                "ORDER BY d.date DESC,d.created_at DESC,m.created_at DESC LIMIT 12"
            )]
            builds = [dict(row) for row in con.execute(
                "SELECT d.date,d.title,a.action,a.status,a.done_when FROM daily_build_actions a "
                "JOIN daily_sessions d ON d.id=a.session_id ORDER BY d.date DESC,d.created_at DESC LIMIT 5"
            )]
        return {"active_conversation_id": None, "recent_turns": [], "memory": memory,
                "recent_sessions": recent_sessions, "build_actions": builds, "learn_items": []}

    def create_learn_run(self, conversation_id, context, session_id=None):
        run_id = new_id()
        with self.connect() as con:
            if conversation_id and not con.execute("SELECT 1 FROM conversation_sessions WHERE id=?", (conversation_id,)).fetchone():
                raise KeyError("Conversation not found")
            if session_id and not con.execute("SELECT 1 FROM daily_sessions WHERE id=?", (session_id,)).fetchone():
                raise KeyError("Session not found")
            con.execute(
                "INSERT INTO learn_runs(id,conversation_id,session_id,status,context_snapshot,created_at) VALUES(?,?,?,?,?,?)",
                (run_id, conversation_id, session_id, "processing", json.dumps(context), now()),
            )
        return self.get_learn_run(run_id)

    def create_learn_refresh(self, session_id, conversation_id, context):
        """Create an inactive refresh attempt without replacing an active cited set."""
        run_id = new_id()
        with self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            session = con.execute("SELECT status FROM daily_sessions WHERE id=?", (session_id,)).fetchone()
            if not session:
                raise KeyError("Session not found")
            if session["status"] != "complete":
                raise ValueError("Learn can be refreshed only after the session is complete.")
            pending = con.execute(
                "SELECT 1 FROM learn_runs WHERE session_id=? AND is_refresh=1 AND is_active=0 AND status='processing'",
                (session_id,),
            ).fetchone()
            if pending:
                raise BlockingIOError("Learn refresh is already searching for this session.")
            con.execute(
                "INSERT INTO learn_runs(id,conversation_id,session_id,is_active,is_refresh,status,context_snapshot,created_at) VALUES(?,?,?,?,?,?,?,?)",
                (run_id, conversation_id, session_id, 0, 1, "processing", json.dumps(context), now()),
            )
        return self.get_learn_run(run_id)

    @staticmethod
    def _learn_run_data(con, row):
        result = dict(row)
        for key in ("context_snapshot", "api_usage", "diagnostic"):
            result[key] = json.loads(result[key]) if result[key] else None
        result["recommendations"] = Database._learn_recommendations_static(con, result["id"])
        return result

    @staticmethod
    def _learn_recommendations_static(con, run_id):
        results = []
        for row in con.execute("SELECT * FROM learn_recommendations WHERE run_id=? ORDER BY rank", (run_id,)):
            item = dict(row)
            item["source_metadata"] = json.loads(item["source_metadata"])
            results.append(item)
        return results

    def _learn_run_select(self):
        return (
            "SELECT l.*,d.date AS session_date,d.title AS session_title "
            "FROM learn_runs l LEFT JOIN daily_sessions d ON d.id=l.session_id "
        )

    def get_learn_run(self, run_id):
        with self.connect() as con:
            row = con.execute(self._learn_run_select() + "WHERE l.id=?", (run_id,)).fetchone()
            if not row:
                raise KeyError("Learn result not found")
            return self._learn_run_data(con, row)

    def list_learn_runs(self):
        with self.connect() as con:
            rows = con.execute(
                self._learn_run_select() + "WHERE l.session_id IS NULL OR l.is_active=1 ORDER BY COALESCE(d.date,substr(l.created_at,1,10)) DESC,l.created_at DESC LIMIT 50"
            ).fetchall()
            return [self._learn_run_data(con, row) for row in rows]

    def latest_learn_run_for_session(self, session_id):
        with self.connect() as con:
            row = con.execute(
                self._learn_run_select() + "WHERE l.session_id=? AND l.is_active=1 ORDER BY l.created_at DESC LIMIT 1", (session_id,)
            ).fetchone()
            return self._learn_run_data(con, row) if row else None

    def save_learn_run(self, run_id, result, sources, usage, model):
        with self.connect() as con:
            row = con.execute("SELECT status,session_id,is_refresh FROM learn_runs WHERE id=?", (run_id,)).fetchone()
            if not row:
                raise KeyError("Learn result not found")
            if row["status"] != "processing":
                pass
            else:
                recommendations = result["recommendations"]
                status = "complete" if recommendations else "empty"
                notice = "" if recommendations else "ACC did not find a sufficiently grounded source worth surfacing right now. Try again when your focus changes."
                con.execute(
                    "UPDATE learn_runs SET status=?,topic=?,model=?,api_usage=?,notice=?,completed_at=? WHERE id=?",
                    (status, result["topic"], model, json.dumps(usage) if usage else None, notice, now(), run_id),
                )
                if row["is_refresh"] and status == "complete" and row["session_id"]:
                    con.execute("UPDATE learn_runs SET is_active=0 WHERE session_id=? AND id<>? AND is_active=1", (row["session_id"], run_id))
                    con.execute("UPDATE learn_runs SET is_active=1 WHERE id=?", (run_id,))
                for rank, item in enumerate(recommendations, 1):
                    source = sources[item["source_url"]]
                    con.execute(
                        "INSERT INTO learn_recommendations(id,run_id,rank,title,source_title,source_url,publisher,published_date,item_type,why_this_matters_now,takeaway,connection_to_user,question_to_consider,source_metadata,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        (new_id(), run_id, rank, item["title"], source["title"], item["source_url"], source["publisher"], source.get("published_date"),
                         item["item_type"], item["why_this_matters_now"], item["takeaway"], item["connection_to_user"],
                         item["question_to_consider"], json.dumps(source), now()),
                    )
        return self.get_learn_run(run_id)

    def fail_learn_run(self, run_id, notice, diagnostic=None, api_usage=None, model=None):
        with self.connect() as con:
            con.execute(
                "UPDATE learn_runs SET status='failed',notice=?,diagnostic=?,api_usage=COALESCE(?,api_usage),model=COALESCE(?,model),completed_at=? WHERE id=? AND status='processing'",
                (notice, json.dumps(diagnostic) if diagnostic else None, json.dumps(api_usage) if api_usage else None, model, now(), run_id),
            )
        return self.get_learn_run(run_id)

    def create_learn_discussion(self, recommendation_id):
        """Attach external Learn context to a new conversation without injecting it as a user turn."""
        with self.connect() as con:
            recommendation = con.execute(
                "SELECT r.title,r.source_title,r.source_url FROM learn_recommendations r WHERE r.id=?", (recommendation_id,)
            ).fetchone()
            if not recommendation:
                raise KeyError("Learn recommendation not found")
            conversation_id = new_id()
            stamp = now()
            con.execute(
                "INSERT INTO conversation_sessions(id,date,title,status,created_at,updated_at) VALUES(?,?,?,?,?,?)",
                (conversation_id, datetime.now(timezone.utc).date().isoformat(), "Learn: " + recommendation["title"][:113], "active", stamp, stamp),
            )
            con.execute(
                "INSERT INTO conversation_learn_items(conversation_id,recommendation_id,created_at) VALUES(?,?,?)",
                (conversation_id, recommendation_id, stamp),
            )
        return self.get_conversation(conversation_id)

    def list_sessions(self):
        with self.connect() as con:
            return [dict(r) for r in con.execute(
                "SELECT id,date,title,created_at,status,mode,substr(raw_brain_dump,1,160) AS excerpt "
                "FROM daily_sessions ORDER BY date DESC,created_at DESC"
            )]

    def get_session(self, session_id):
        with self.connect() as con:
            row = con.execute("SELECT * FROM daily_sessions WHERE id=?", (session_id,)).fetchone()
            if not row:
                raise KeyError("Session not found")
            result = dict(row)
            result["ai_response"] = json.loads(result["ai_response"]) if result["ai_response"] else None
            result["context_snapshot"] = json.loads(result["context_snapshot"]) if result["context_snapshot"] else None
            result["api_usage"] = json.loads(result["api_usage"]) if result["api_usage"] else None
            result["validation_diagnostic"] = json.loads(result["validation_diagnostic"]) if result["validation_diagnostic"] else None
            clarification = con.execute("SELECT * FROM session_clarifications WHERE session_id=?", (session_id,)).fetchone()
            if clarification:
                result["clarification"] = dict(clarification)
                result["clarification"]["api_usage"] = json.loads(result["clarification"]["api_usage"]) if result["clarification"]["api_usage"] else None
                result["clarification"]["diagnostic"] = json.loads(result["clarification"]["diagnostic"]) if result["clarification"]["diagnostic"] else None
            else:
                result["clarification"] = None
            discovery_diagnostic = con.execute(
                "SELECT diagnostic FROM social_discovery_diagnostics WHERE session_id=?", (session_id,)
            ).fetchone()
            result["social_discovery_diagnostic"] = (
                json.loads(discovery_diagnostic["diagnostic"]) if discovery_diagnostic else None
            )
            result["posts"] = [dict(r) for r in con.execute("SELECT * FROM content_candidates WHERE session_id=? AND NOT EXISTS (SELECT 1 FROM writing_generation_items g WHERE g.candidate_id=content_candidates.id) ORDER BY rowid", (session_id,))]
            result["network"] = []
            for r in con.execute("SELECT * FROM networking_candidates WHERE session_id=? ORDER BY selected DESC,rank,rowid", (session_id,)):
                item = dict(r)
                item["supplied_data"] = json.loads(item["supplied_data"])
                item["assessment"] = json.loads(item["assessment"])
                progress = con.execute(
                    "SELECT replied_to_anchor,replied_to_commenter,engaged_posts,followed FROM networking_engagements WHERE networking_candidate_id=?",
                    (item["id"],),
                ).fetchone()
                item["progress"] = dict(progress) if progress else {
                    "replied_to_anchor": 0, "replied_to_commenter": 0, "engaged_posts": 0, "followed": 0,
                }
                result["network"].append(item)
            action = con.execute("SELECT * FROM daily_build_actions WHERE session_id=?", (session_id,)).fetchone()
            result["build_action"] = dict(action) if action else None
            result["memory_updates"] = [dict(r) for r in con.execute(
                "SELECT m.*,s.quote,s.mode,s.source_kind FROM memories m JOIN memory_sources s ON m.id=s.memory_id WHERE s.session_id=?",
                (session_id,),
            )]
            learn_row = con.execute(
                self._learn_run_select() + "WHERE l.session_id=? AND l.is_active=1 ORDER BY l.created_at DESC LIMIT 1", (session_id,)
            ).fetchone()
            result["learn"] = self._learn_run_data(con, learn_row) if learn_row else None
            refresh_row = con.execute(
                self._learn_run_select()
                + "WHERE l.session_id=? AND l.is_refresh=1 AND l.is_active=0 "
                + "AND l.created_at > COALESCE((SELECT MAX(active.created_at) FROM learn_runs active "
                + "WHERE active.session_id=l.session_id AND active.is_active=1), '') "
                + "ORDER BY l.created_at DESC LIMIT 1",
                (session_id,),
            ).fetchone()
            result["learn_refresh"] = self._learn_run_data(con, refresh_row) if refresh_row else None
            return result

    def set_people_status(self, session_id, status, notice):
        with self.connect() as con:
            con.execute("UPDATE daily_sessions SET people_status=?,people_notice=? WHERE id=?", (status, notice, session_id))

    def cached_social_account_by_handle(self, provider, handle_key, cutoff):
        with self.connect() as con:
            row = con.execute(
                "SELECT * FROM social_accounts WHERE provider=? AND handle_key=? AND profile_fetched_at>=?",
                (provider, handle_key, cutoff.isoformat()),
            ).fetchone()
            return {"id": row["id"], "profile": json.loads(row["profile_payload"])} if row else None

    def cached_social_accounts(self, provider, account_ids, cutoff):
        if not account_ids:
            return {}
        placeholders = ",".join("?" for _ in account_ids)
        with self.connect() as con:
            rows = con.execute(
                f"SELECT * FROM social_accounts WHERE provider=? AND provider_account_id IN ({placeholders}) AND profile_fetched_at>=?",
                (provider, *account_ids, cutoff.isoformat()),
            )
            return {row["provider_account_id"]: {"id": row["id"], "profile": json.loads(row["profile_payload"])} for row in rows}

    def upsert_social_account(self, account):
        profile = {
            "provider": account.provider, "provider_account_id": account.provider_account_id,
            "handle": account.handle, "name": account.name, "bio": account.bio,
            "follower_count": account.follower_count, "following_count": account.following_count,
            "most_recent_post_id": account.most_recent_post_id, "profile_url": account.profile_url,
            "fetched_at": account.fetched_at, "source_payload": account.source_payload,
        }
        key = self._handle_key(account.handle)
        with self.connect() as con:
            row = con.execute(
                "SELECT id FROM social_accounts WHERE provider=? AND provider_account_id=? OR handle_key=?",
                (account.provider, account.provider_account_id, key),
            ).fetchone()
            account_id = row["id"] if row else new_id()
            if row:
                con.execute(
                    "UPDATE social_accounts SET provider=?,provider_account_id=?,handle=?,handle_key=?,name=?,bio=?,follower_count=?,following_count=?,most_recent_post_id=?,profile_url=?,profile_payload=?,profile_fetched_at=?,last_seen=? WHERE id=?",
                    (account.provider, account.provider_account_id, account.handle, key, account.name, account.bio,
                     account.follower_count, account.following_count, account.most_recent_post_id, account.profile_url,
                     json.dumps(profile), account.fetched_at, now(), account_id),
                )
            else:
                con.execute(
                    "INSERT INTO social_accounts VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                    (account_id, account.provider, account.provider_account_id, account.handle, key, account.name, account.bio,
                     account.follower_count, account.following_count, account.most_recent_post_id, account.profile_url,
                     json.dumps(profile), account.fetched_at, now(), now()),
                )
            con.execute(
                "INSERT OR IGNORE INTO network_person_state(handle_key,social_account_id,first_seen,relationship_state) VALUES(?,?,?,?)",
                (key, account_id, now(), "discovered"),
            )
            con.execute("UPDATE network_person_state SET social_account_id=COALESCE(social_account_id,?) WHERE handle_key=?", (account_id, key))
        return account_id

    def cached_social_posts(self, social_account_id, cutoff):
        with self.connect() as con:
            rows = con.execute(
                "SELECT post_payload FROM social_posts WHERE social_account_id=? AND fetched_at>=? ORDER BY rowid DESC",
                (social_account_id, cutoff.isoformat()),
            )
            return [{"post": json.loads(row["post_payload"])} for row in rows]

    def save_social_posts(self, social_account_id, posts):
        with self.connect() as con:
            for post in posts:
                payload = {
                    "provider": post.provider, "provider_post_id": post.provider_post_id,
                    "provider_account_id": post.provider_account_id, "text": post.text,
                    "published_at": post.published_at, "url": post.url, "fetched_at": post.fetched_at,
                    "source_payload": post.source_payload,
                }
                row = con.execute("SELECT id FROM social_posts WHERE provider=? AND provider_post_id=?", (post.provider, post.provider_post_id)).fetchone()
                if row:
                    con.execute(
                        "UPDATE social_posts SET social_account_id=?,text=?,published_at=?,post_url=?,post_payload=?,fetched_at=? WHERE id=?",
                        (social_account_id, post.text, post.published_at, post.url, json.dumps(payload), post.fetched_at, row["id"]),
                    )
                else:
                    con.execute(
                        "INSERT INTO social_posts VALUES(?,?,?,?,?,?,?,?,?)",
                        (new_id(), social_account_id, post.provider, post.provider_post_id, post.text, post.published_at,
                         post.url, json.dumps(payload), post.fetched_at),
                    )

    def cached_anchor_comments(self, anchor_social_account_id, anchor_post_id, cutoff):
        with self.connect() as con:
            rows = con.execute(
                "SELECT comment_payload FROM social_anchor_comments WHERE anchor_social_account_id=? AND anchor_provider_post_id=? AND fetched_at>=? ORDER BY rowid DESC",
                (anchor_social_account_id, anchor_post_id, cutoff.isoformat()),
            )
            return [json.loads(row["comment_payload"]) for row in rows]

    def save_anchor_comments(self, anchor_social_account_id, comments):
        with self.connect() as con:
            for comment in comments:
                payload = {
                    "provider": comment.provider,
                    "provider_comment_id": comment.provider_comment_id,
                    "provider_post_id": comment.provider_post_id,
                    "author": {
                        "provider": comment.author.provider,
                        "provider_account_id": comment.author.provider_account_id,
                        "handle": comment.author.handle,
                        "name": comment.author.name,
                        "bio": comment.author.bio,
                        "follower_count": comment.author.follower_count,
                        "following_count": comment.author.following_count,
                        "most_recent_post_id": comment.author.most_recent_post_id,
                        "profile_url": comment.author.profile_url,
                        "fetched_at": comment.author.fetched_at,
                        "source_payload": comment.author.source_payload,
                    },
                    "text": comment.text,
                    "published_at": comment.published_at,
                    "url": comment.url,
                    "fetched_at": comment.fetched_at,
                    "source_payload": comment.source_payload,
                }
                row = con.execute(
                    "SELECT id FROM social_anchor_comments WHERE provider=? AND provider_comment_id=?",
                    (comment.provider, comment.provider_comment_id),
                ).fetchone()
                if row:
                    con.execute(
                        "UPDATE social_anchor_comments SET anchor_social_account_id=?,anchor_provider_post_id=?,comment_payload=?,fetched_at=? WHERE id=?",
                        (anchor_social_account_id, comment.provider_post_id, json.dumps(payload), comment.fetched_at, row["id"]),
                    )
                else:
                    con.execute(
                        "INSERT INTO social_anchor_comments VALUES(?,?,?,?,?,?,?)",
                        (new_id(), anchor_social_account_id, comment.provider, comment.provider_post_id,
                         comment.provider_comment_id, json.dumps(payload), comment.fetched_at),
                    )

    def discovery_excluded_handles(self):
        with self.connect() as con:
            return {row["handle_key"] for row in con.execute(
                "SELECT handle_key FROM network_person_state WHERE first_recommended IS NOT NULL OR last_interaction IS NOT NULL"
            )}

    def save_people_discovery(self, session_id, outcome):
        with self.connect() as con:
            con.execute("DELETE FROM networking_candidates WHERE session_id=? AND origin='discovery'", (session_id,))
            for rank, item in enumerate(outcome.recommendations, 1):
                account = item["account"]
                candidate_data = {**account, "posts": item["posts"]}
                con.execute(
                    "INSERT INTO networking_candidates(id,session_id,supplied_data,selected,rank,assessment,social_account_id,origin) VALUES(?,?,?,?,?,?,?,?)",
                    (new_id(), session_id, json.dumps(candidate_data), 1, rank, json.dumps(item["assessment"]),
                     item["social_account_id"], "discovery"),
                )
                key = self._handle_key(account["handle"])
                stamp = now()
                con.execute(
                    "INSERT OR IGNORE INTO network_person_state(handle_key,social_account_id,first_seen,first_recommended,last_recommended,relationship_state) VALUES(?,?,?,?,?,?)",
                    (key, item["social_account_id"], stamp, stamp, stamp, "recommended"),
                )
                con.execute(
                    "UPDATE network_person_state SET social_account_id=COALESCE(social_account_id,?),first_recommended=COALESCE(first_recommended,?),last_recommended=?,relationship_state=CASE WHEN last_interaction IS NULL THEN 'recommended' ELSE relationship_state END WHERE handle_key=?",
                    (item["social_account_id"], stamp, stamp, key),
                )
            con.execute("UPDATE daily_sessions SET people_status=?,people_notice=? WHERE id=?", (outcome.status, outcome.notice, session_id))
            con.execute(
                "INSERT INTO social_discovery_diagnostics(session_id,diagnostic,created_at) VALUES(?,?,?) "
                "ON CONFLICT(session_id) DO UPDATE SET diagnostic=excluded.diagnostic,created_at=excluded.created_at",
                (session_id, json.dumps(outcome.diagnostic), now()),
            )

    def save_people_discovery_failure(self, session_id, status, notice, diagnostic):
        """Persist a bounded People-only failure after the core result has committed."""
        with self.connect() as con:
            con.execute("DELETE FROM networking_candidates WHERE session_id=? AND origin='discovery'", (session_id,))
            con.execute("UPDATE daily_sessions SET people_status=?,people_notice=? WHERE id=?", (status, notice, session_id))
            con.execute(
                "INSERT INTO social_discovery_diagnostics(session_id,diagnostic,created_at) VALUES(?,?,?) "
                "ON CONFLICT(session_id) DO UPDATE SET diagnostic=excluded.diagnostic,created_at=excluded.created_at",
                (session_id, json.dumps(diagnostic), now()),
            )

    def update_people_progress(self, candidate_id, action, completed):
        columns = {
            "replied_to_anchor": "replied_to_anchor",
            "replied_to_commenter": "replied_to_commenter",
            "engaged_posts": "engaged_posts",
            "followed": "followed",
        }
        column = columns.get(action)
        if column is None or not isinstance(completed, bool):
            raise ValueError("Invalid People progress update")
        with self.connect() as con:
            candidate = con.execute(
                "SELECT session_id,supplied_data,social_account_id FROM networking_candidates WHERE id=?", (candidate_id,)
            ).fetchone()
            if not candidate:
                raise KeyError("People recommendation not found")
            stamp = now()
            con.execute(
                "INSERT OR IGNORE INTO networking_engagements(networking_candidate_id,session_id,updated_at) VALUES(?,?,?)",
                (candidate_id, candidate["session_id"], stamp),
            )
            con.execute(
                f"UPDATE networking_engagements SET {column}=?,updated_at=? WHERE networking_candidate_id=?",
                (int(completed), stamp, candidate_id),
            )
            progress = con.execute(
                "SELECT replied_to_anchor,replied_to_commenter,engaged_posts,followed FROM networking_engagements WHERE networking_candidate_id=?",
                (candidate_id,),
            ).fetchone()
            if any(int(progress[key]) for key in progress.keys()):
                handle = self._handle_key(json.loads(candidate["supplied_data"]).get("handle", ""))
                if handle:
                    con.execute(
                        "UPDATE network_person_state SET last_interaction=?,relationship_state='engaged' WHERE handle_key=?",
                        (stamp, handle),
                    )
        return dict(progress)

    def memory(self):
        with self.connect() as con:
            result = {"person": [], "business": []}
            for row in con.execute("SELECT * FROM memories ORDER BY created_at DESC,rowid DESC"):
                item = dict(row)
                item["sources"] = [dict(r) for r in con.execute(
                    "SELECT s.session_id,s.quote,s.mode,s.source_kind,d.date,d.title FROM memory_sources s "
                    "JOIN daily_sessions d ON d.id=s.session_id WHERE memory_id=? ORDER BY d.created_at DESC", (item["id"],)
                )]
                result[item["kind"]].append(item)
            return result

    def context(self, session):
        # Include only sessions that precede this one, including when opening an old unprocessed log.
        with self.connect() as con:
            recent = [dict(r) for r in con.execute(
                "SELECT d.id,d.date,d.title,substr(d.raw_brain_dump,1,6000) AS raw_brain_dump,d.ai_response,"
                "a.action AS build_action,a.status AS build_status,a.done_when "
                "FROM daily_sessions d LEFT JOIN daily_build_actions a ON a.session_id=d.id "
                "WHERE d.id != ? AND (d.date < ? OR (d.date = ? AND d.created_at < ?)) "
                "ORDER BY d.date DESC,d.created_at DESC LIMIT 7",
                (session["id"], session["date"], session["date"], session["created_at"]),
            )]
            facts = [dict(r) for r in con.execute(
                "SELECT m.kind,m.category,m.evidence_type,m.text,s.session_id,s.quote,s.mode,d.date,d.title "
                "FROM memories m JOIN memory_sources s ON s.memory_id=m.id "
                "JOIN daily_sessions d ON d.id=s.session_id WHERE d.date < ? OR (d.date=? AND d.created_at<?) "
                "ORDER BY d.date DESC,d.created_at DESC,m.created_at DESC LIMIT 200", (session["date"], session["date"], session["created_at"])
            )]
            behavior = [dict(r) for r in con.execute(
                "SELECT d.id AS session_id,d.date,d.title,a.action,a.status,a.done_when "
                "FROM daily_build_actions a JOIN daily_sessions d ON d.id=a.session_id "
                "WHERE d.date < ? OR (d.date=? AND d.created_at<?) ORDER BY d.date DESC,d.created_at DESC LIMIT 30",
                (session["date"], session["date"], session["created_at"]),
            )]
        return {"recent_sessions": recent, "memory": facts, "behavioral_evidence": behavior}

    def set_status(self, session_id, status):
        with self.connect() as con:
            con.execute("UPDATE daily_sessions SET status=? WHERE id=?", (status, session_id))

    def save_clarification_gate(self, session_id, gate, api_usage=None, diagnostic=None):
        """Persist the small preflight result without altering user-authored session text."""
        decision = gate["decision"]
        status = "awaiting_answer" if decision == "clarify" else "not_needed"
        with self.connect() as con:
            con.execute(
                "INSERT INTO session_clarifications(session_id,status,summary,question,api_usage,diagnostic,requested_at) VALUES(?,?,?,?,?,?,?) "
                "ON CONFLICT(session_id) DO UPDATE SET status=excluded.status,summary=excluded.summary,question=excluded.question,api_usage=excluded.api_usage,diagnostic=excluded.diagnostic,requested_at=excluded.requested_at",
                (session_id, status, gate.get("summary"), gate.get("question"), json.dumps(api_usage) if api_usage else None,
                 json.dumps(diagnostic) if diagnostic else None, now()),
            )
            if decision == "clarify":
                con.execute("UPDATE daily_sessions SET status='clarifying' WHERE id=? AND status!='complete'", (session_id,))

    def save_clarification_gate_failure(self, session_id, api_usage=None, diagnostic=None):
        """Keep a local diagnostic for a failed gate while deliberately allowing final processing."""
        with self.connect() as con:
            con.execute(
                "INSERT INTO session_clarifications(session_id,status,api_usage,diagnostic,requested_at) VALUES(?,?,?,?,?) "
                "ON CONFLICT(session_id) DO UPDATE SET status='not_needed',api_usage=excluded.api_usage,diagnostic=excluded.diagnostic,requested_at=excluded.requested_at",
                (session_id, "not_needed", json.dumps(api_usage) if api_usage else None,
                 json.dumps(diagnostic) if diagnostic else None, now()),
            )

    def answer_clarification(self, session_id, answer):
        """Record one exact user answer and make the saved session ready for final processing."""
        with self.connect() as con:
            updated = con.execute(
                "UPDATE session_clarifications SET answer=?,status='answered',answered_at=? WHERE session_id=? AND status='awaiting_answer'",
                (answer, now(), session_id),
            ).rowcount
            if not updated:
                raise ValueError("This session is not waiting for a clarification answer.")
            if not con.execute("UPDATE daily_sessions SET status='saved' WHERE id=? AND status='clarifying'", (session_id,)).rowcount:
                raise ValueError("This session is no longer waiting for clarification.")
        return self.get_session(session_id)

    def save_result(self, session, result, candidates, context, mode, notice, api_usage=None, validation_diagnostic=None, rejected_live_output=None, source_origins=None):
        with self.connect() as con:
            con.execute(
                "UPDATE daily_sessions SET ai_response=?,status='complete',mode=?,notice=?,context_snapshot=?,api_usage=?,validation_diagnostic=?,rejected_live_output=?,processed_at=? WHERE id=?",
                (json.dumps(result["reflection"]), mode, notice, json.dumps(context), json.dumps(api_usage) if api_usage else None, json.dumps(validation_diagnostic) if validation_diagnostic else None, rejected_live_output, now(), session["id"]),
            )
            post_origins = (source_origins or {}).get("posts", [])
            post_modes = (source_origins or {}).get("post_generation_modes", [])
            for index, post in enumerate(result["posts"]):
                con.execute("INSERT INTO content_candidates(id,session_id,text,rationale,source_quote,source_kind,generation_mode) VALUES(?,?,?,?,?,?,?)",
                            (new_id(), session["id"], post["text"], post["rationale"], post["source_quote"],
                             post_origins[index] if index < len(post_origins) else "raw_session",
                             post_modes[index] if index < len(post_modes) else "unknown"))
            ranked = {r["candidate_id"]: (i + 1, r) for i, r in enumerate(result["network"])}
            for candidate in candidates:
                rank, assessment = ranked.get(candidate["id"], (None, {"reason": "Outside today's top five based on the supplied information."}))
                con.execute(
                    "INSERT INTO networking_candidates(id,session_id,supplied_data,selected,rank,assessment,social_account_id,origin) VALUES(?,?,?,?,?,?,?,?)",
                    (new_id(), session["id"], json.dumps(candidate), int(rank is not None), rank, json.dumps(assessment), None, "manual"),
                )
                if rank is not None and self._handle_key(candidate.get("handle")):
                    key = self._handle_key(candidate["handle"])
                    stamp = now()
                    con.execute(
                        "INSERT OR IGNORE INTO network_person_state(handle_key,first_seen,first_recommended,last_recommended,relationship_state) VALUES(?,?,?,?,?)",
                        (key, stamp, stamp, stamp, "recommended"),
                    )
            action = result["build_action"]
            con.execute("INSERT INTO daily_build_actions(id,session_id,date,action,reasoning,done_when) VALUES(?,?,?,?,?,?)",
                        (new_id(), session["id"], session["date"], action["action"], action["reasoning"], action["done_when"]))
            memory_origins = (source_origins or {}).get("memory", [])
            for index, fact in enumerate(result["memory"]):
                fact_id = new_id()
                con.execute("INSERT OR IGNORE INTO memories(id,kind,category,evidence_type,text,created_at) VALUES(?,?,?,?,?,?)",
                            (fact_id, fact["kind"], fact["category"], fact["evidence_type"], fact["text"], now()))
                row = con.execute("SELECT id FROM memories WHERE kind=? AND category=? AND text=?",
                                  (fact["kind"], fact["category"], fact["text"])).fetchone()
                con.execute("INSERT OR IGNORE INTO memory_sources(memory_id,session_id,quote,mode,source_kind) VALUES(?,?,?,?,?)",
                            (row["id"], session["id"], fact["source_quote"], mode,
                             memory_origins[index] if index < len(memory_origins) else "raw_session"))
        return self.get_session(session["id"])

    def update_status(self, entity, record_id, status):
        table, allowed = {"posts": ("content_candidates", {"draft", "selected", "published"}),
                          "actions": ("daily_build_actions", {"todo", "done"})}[entity]
        if status not in allowed:
            raise ValueError("Invalid status")
        with self.connect() as con:
            if not con.execute(f"UPDATE {table} SET status=? WHERE id=?", (status, record_id)).rowcount:
                raise KeyError("Record not found")

    def export(self):
        sessions = [self.get_session(s["id"]) for s in self.list_sessions()]
        for session in sessions:
            session["writing_drafts"] = WritingStore(self).list(session["id"])
        return {"exported_at": now(), "sessions": sessions, "memory": self.memory(),
                "reading_activities": ReadingStore(self).export() if getattr(self, "reading_storage_enabled", False) else [],
                "writing_generations": WritingGeneration(self).export(),
                "long_post_generations": LongPosts(self).export(),
                "newsletter_generations": Newsletter(self).export(),
                "newsletter_drafts": [draft for draft in WritingStore(self).all() if draft["format"]=="newsletter"],
                "writing_voice_preferences": ConversationWritingSources(self).preferences(),
                "conversation_writing_drafts": [draft for draft in WritingStore(self).all() if draft.get("source_type") == "brain_dump_conversation"]}
