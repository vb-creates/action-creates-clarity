"""Session-scoped writing records. No provider or connected-context access."""

import json
import re
import uuid
from datetime import datetime, timezone


# Independently additive/idempotent: does not consume BUILD's schema-version sequence.
WRITING_SCHEMA = """
CREATE TABLE IF NOT EXISTS writing_drafts (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES daily_sessions(id),
    format TEXT NOT NULL CHECK(format IN ('x','builder_journal')),
    text TEXT NOT NULL,
    source_kind TEXT NOT NULL CHECK(source_kind IN ('raw_session','clarification')),
    source_quote TEXT NOT NULL,
    candidate_id TEXT REFERENCES content_candidates(id),
    candidate_text TEXT,
    candidate_mode TEXT,
    candidate_rationale TEXT,
    origin TEXT NOT NULL CHECK(origin IN ('source_excerpt','candidate')),
    duplicated_from TEXT REFERENCES writing_drafts(id),
    duplicated_revision INTEGER,
    revision INTEGER NOT NULL DEFAULT 1 CHECK(revision >= 1),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_writing_session ON writing_drafts(session_id,created_at);
"""

WRITING_PROVENANCE_TRIGGER = """
CREATE TRIGGER IF NOT EXISTS preserve_writing_provenance
BEFORE UPDATE OF id,session_id,format,source_kind,source_quote,candidate_id,candidate_text,
candidate_mode,candidate_rationale,origin,duplicated_from,duplicated_revision,created_at ON writing_drafts
BEGIN SELECT RAISE(ABORT, 'Writing provenance cannot be overwritten'); END;
"""

JOURNAL_LIMIT = 10000
LONG_POST_LIMIT = 20000
NEWSLETTER_LIMIT = 40000
GENERATION_MODES = {"ai", "offline", "local_recovery", "unknown"}
LOCAL_FALLBACK_PREFIX = "Local length-safe fallback"


def candidate_generation_mode(candidate):
    """Use per-candidate facts; legacy parent-session modes are not evidence."""
    mode = candidate.get("generation_mode")
    if mode in GENERATION_MODES - {"unknown"}:
        return mode
    # Older local recoveries have an application-written marker but no mode column.
    if candidate.get("rationale", "").startswith(LOCAL_FALLBACK_PREFIX):
        return "local_recovery"
    return "unknown"


def migrate_writing_provenance(con):
    """Add metadata and repair only unsupported legacy mode labels, atomically."""
    con.execute("BEGIN IMMEDIATE")
    candidate_columns = {row["name"] for row in con.execute("PRAGMA table_info(content_candidates)")}
    if "generation_mode" not in candidate_columns:
        con.execute("ALTER TABLE content_candidates ADD COLUMN generation_mode TEXT NOT NULL DEFAULT 'unknown' CHECK(generation_mode IN ('ai','offline','local_recovery','unknown'))")
    writing_columns = {row["name"] for row in con.execute("PRAGMA table_info(writing_drafts)")}
    if "candidate_rationale" not in writing_columns:
        con.execute("ALTER TABLE writing_drafts ADD COLUMN candidate_rationale TEXT")
        # The old trigger protects candidate_mode. SQLite's write transaction hides
        # this repair and restores the old trigger/columns if initialization fails.
        con.execute("DROP TRIGGER IF EXISTS preserve_writing_provenance")
        for draft in con.execute("SELECT * FROM writing_drafts WHERE candidate_id IS NOT NULL").fetchall():
            candidate = con.execute(
                "SELECT * FROM content_candidates WHERE id=? AND session_id=? AND text=? AND source_quote=? AND source_kind=?",
                (draft["candidate_id"], draft["session_id"], draft["candidate_text"], draft["source_quote"], draft["source_kind"]),
            ).fetchone()
            candidate = dict(candidate) if candidate else {}
            con.execute(
                "UPDATE writing_drafts SET candidate_mode=?,candidate_rationale=? WHERE id=?",
                (candidate_generation_mode(candidate), candidate.get("rationale"), draft["id"]),
            )
    con.execute(WRITING_PROVENANCE_TRIGGER)


def strict_json(raw):
    def unique_object(pairs):
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"Duplicate request field: {key}")
            result[key] = value
        return result

    def invalid_constant(value):
        raise ValueError("Non-finite numbers are not valid request fields.")

    return json.loads(raw, object_pairs_hook=unique_object, parse_constant=invalid_constant)


def exact_fields(data, fields):
    if not isinstance(data, dict) or set(data) != set(fields):
        raise ValueError("Provide only these fields: " + ", ".join(sorted(fields)))


def valid_id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", value):
        raise ValueError("Provide a valid record ID.")
    return value


def valid_revision(value):
    if type(value) is not int or value < 1 or value > 2**63 - 2:
        raise ValueError("revision must be a positive integer.")
    return value


def valid_text(text, limit):
    if not isinstance(text, str) or not text.strip() or len(text) > limit:
        raise ValueError(f"Provide nonempty text of up to {limit:,} characters.")
    if any((ord(c) < 32 and c not in "\t\r\n") or 0xD800 <= ord(c) <= 0xDFFF for c in text):
        raise ValueError("Text contains unsupported control or Unicode characters.")
    return text


def valid_format(value):
    if not isinstance(value, str) or value not in {"x", "builder_journal"}:
        raise ValueError("format must be x or builder_journal.")
    return value


def validate_body(text, writing_format):
    from .processing import x_length

    valid_text(text, NEWSLETTER_LIMIT if writing_format == 'newsletter' else LONG_POST_LIMIT if writing_format == 'long_post' else JOURNAL_LIMIT)
    if writing_format == "x" and x_length(text) > 280:
        raise ValueError("X drafts must be at most 280 weighted X characters.")
    return text


class WritingStore:
    def __init__(self, db):
        self.db = db

    def list(self, session_id):
        valid_id(session_id)
        with self.db.connect() as con:
            if not con.execute("SELECT 1 FROM daily_sessions WHERE id=?", (session_id,)).fetchone():
                raise KeyError("Session not found")
            return [dict(row) for row in con.execute(
                "SELECT * FROM writing_drafts WHERE session_id=? ORDER BY created_at,id", (session_id,),
            )]

    def all(self):
        with self.db.connect() as con:
            tables = self._draft_tables(con)
            ids = [row["id"] for row in con.execute(" UNION ALL ".join("SELECT id FROM " + t for t in tables))] if tables else []
        return sorted((self.get(identifier) for identifier in ids), key=lambda draft: (draft["created_at"], draft["id"]))

    def get(self, draft_id):
        valid_id(draft_id)
        with self.db.connect() as con:
            return self._read_draft(con, draft_id)

    @staticmethod
    def _draft_tables(con):
        present = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        return [name for name in ("writing_drafts", "conversation_writing_drafts", "long_post_drafts", "newsletter_drafts") if name in present]

    @staticmethod
    def _read_draft(con, draft_id):
        from .writing_native import decode
        found = []
        for table in WritingStore._draft_tables(con):
            row = con.execute("SELECT * FROM " + table + " WHERE id=?", (draft_id,)).fetchone()
            if row is not None:
                found.append(dict(row) if table == "writing_drafts" else decode(row))
        if len(found) > 1:
            raise BlockingIOError("This writing ID is ambiguous within the selected owner.")
        if not found:
            raise KeyError("Writing draft not found in the selected owner")
        return found[0]

    @staticmethod
    def _insert(con, record):
        if record.get("format") == "newsletter":
            from .newsletter import insert_draft
            return insert_draft(con, record)
        if record.get("format") == "long_post":
            from .writing_long import insert_draft
            return insert_draft(con, record)
        if record.get("conversation_id") is not None:
            from .writing_native import insert_draft
            return insert_draft(con, record)
        record = {**record, "id": str(uuid.uuid4()), "revision": 1}
        record["created_at"] = record["updated_at"] = datetime.now(timezone.utc).isoformat()
        columns = ",".join(record)
        placeholders = ",".join("?" for _ in record)
        con.execute(f"INSERT INTO writing_drafts ({columns}) VALUES ({placeholders})", tuple(record.values()))
        return record

    def create(self, session_id, data):
        from .processing import excerpt, quote_matches_source

        valid_id(session_id)
        if not isinstance(data, dict):
            raise ValueError("Expected a writing request object.")
        if "candidate_id" in data:
            exact_fields(data, {"format", "candidate_id"})
            valid_id(data["candidate_id"])
        else:
            exact_fields(data, {"format", "source_kind", "source_quote"})
        writing_format = valid_format(data["format"])
        with self.db.connect() as con:
            # One coherent source/candidate snapshot, with no generation or network access.
            con.execute("BEGIN IMMEDIATE")
            session = con.execute("SELECT raw_brain_dump FROM daily_sessions WHERE id=?", (session_id,)).fetchone()
            if session is None:
                raise KeyError("Session not found")
            candidate = None
            if "candidate_id" in data:
                candidate = con.execute(
                    "SELECT * FROM content_candidates WHERE id=? AND session_id=?", (data["candidate_id"], session_id),
                ).fetchone()
                if candidate is None:
                    raise KeyError("Candidate not found in this session")
                source_kind, quote = candidate["source_kind"], candidate["source_quote"]
            else:
                source_kind, quote = data["source_kind"], data["source_quote"]
            if not isinstance(source_kind, str) or source_kind not in {"raw_session", "clarification"}:
                raise ValueError("Select raw_session or clarification user-authored material.")
            valid_text(quote, 100000)
            if source_kind == "raw_session":
                source = session["raw_brain_dump"]
            else:
                answer = con.execute(
                    "SELECT answer FROM session_clarifications WHERE session_id=? AND status='answered'", (session_id,),
                ).fetchone()
                source = answer["answer"] if answer else ""
            # User selections are exact substrings; existing candidates follow the established quote contract.
            if not (quote_matches_source(quote, source) if candidate else quote in source):
                raise ValueError("Selected material must belong to this session's user-authored source.")
            seed = (candidate["text"] if candidate else quote)[:JOURNAL_LIMIT]
            text = excerpt(seed, 280) if writing_format == "x" else seed[:JOURNAL_LIMIT]
            validate_body(text, writing_format)
            return self._insert(con, {
                "session_id": session_id, "format": writing_format, "text": text,
                "source_kind": source_kind, "source_quote": quote,
                "candidate_id": candidate["id"] if candidate else None,
                "candidate_text": candidate["text"] if candidate else None,
                "candidate_mode": candidate_generation_mode(dict(candidate)) if candidate else None,
                "candidate_rationale": candidate["rationale"] if candidate else None,
                "origin": "candidate" if candidate else "source_excerpt",
                "duplicated_from": None, "duplicated_revision": None,
            })

    def save(self, draft_id, data):
        exact_fields(data, {"text", "revision"})
        revision = valid_revision(data["revision"])
        record = self.get(draft_id)
        text = validate_body(data["text"], record["format"])
        table = ("newsletter_drafts" if record["format"] == "newsletter" else "long_post_drafts" if record["format"] == "long_post" else
                 "conversation_writing_drafts" if record.get("source_type") == "brain_dump_conversation" else "writing_drafts")
        stamp = datetime.now(timezone.utc).isoformat()
        with self.db.connect() as con:
            if not con.execute(
                f"UPDATE {table} SET text=?,revision=revision+1,updated_at=? WHERE id=? AND revision=?",
                (text, stamp, draft_id, revision),
            ).rowcount:
                raise BlockingIOError("This draft changed elsewhere. Reopen the saved draft before saving again; keep your unsaved text.")
        # Return exactly this write, even if another save follows immediately.
        return {**record, "text": text, "revision": revision + 1, "updated_at": stamp}

    def duplicate(self, draft_id, data):
        exact_fields(data, {"revision"})
        valid_id(draft_id)
        revision = valid_revision(data["revision"])
        with self.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            record = self._read_draft(con, draft_id)
            if record["revision"] != revision:
                raise BlockingIOError("This draft changed elsewhere. Reopen the saved draft before duplicating.")
            record["duplicated_from"], record["duplicated_revision"] = draft_id, revision
            return self._insert(con, record)
