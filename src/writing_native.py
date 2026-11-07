"""Additive conversation-backed writing; legacy daily tables are never rebuilt."""
import hashlib
import json
import re
import uuid
from datetime import datetime, timezone

from .posts import exact_fields, valid_id, valid_revision, valid_text
from .writing_conversations import _authorized, _metadata, temporary_voice

NATIVE_TYPE = "brain_dump_conversation"
STATEMENTS = [
    """CREATE TABLE IF NOT EXISTS posts_storage_features(name TEXT PRIMARY KEY,version INTEGER NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS conversation_writing_batches(
        id TEXT PRIMARY KEY,source_type TEXT NOT NULL DEFAULT 'brain_dump_conversation' CHECK(source_type='brain_dump_conversation'),
        conversation_id TEXT NOT NULL REFERENCES conversation_sessions(id),
        request_hash TEXT NOT NULL,source_json TEXT NOT NULL,guidance TEXT NOT NULL,
        authorized_external INTEGER NOT NULL CHECK(authorized_external IN (0,1)),
        provider TEXT NOT NULL CHECK(provider IN ('ai','mock')),model TEXT NOT NULL,prompt_version TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending','complete','insufficient','failed','unavailable')),
        notice TEXT NOT NULL,created_at TEXT NOT NULL,completed_at TEXT)""",
    """CREATE TABLE IF NOT EXISTS conversation_writing_drafts(
        id TEXT PRIMARY KEY,source_type TEXT NOT NULL DEFAULT 'brain_dump_conversation' CHECK(source_type='brain_dump_conversation'),
        conversation_id TEXT NOT NULL REFERENCES conversation_sessions(id),
        batch_id TEXT NOT NULL REFERENCES conversation_writing_batches(id),
        format TEXT NOT NULL CHECK(format IN ('x','builder_journal')),text TEXT NOT NULL,
        source_kind TEXT NOT NULL CHECK(source_kind='user_messages'),source_quote TEXT NOT NULL,
        source_json TEXT NOT NULL,candidate_text TEXT NOT NULL,candidate_mode TEXT NOT NULL CHECK(candidate_mode IN ('ai','offline','local_recovery','unknown')),
        candidate_rationale TEXT NOT NULL,origin TEXT NOT NULL CHECK(origin='candidate'),
        duplicated_from TEXT REFERENCES conversation_writing_drafts(id),duplicated_revision INTEGER,
        revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS conversation_writing_items(
        batch_id TEXT NOT NULL REFERENCES conversation_writing_batches(id),position INTEGER NOT NULL,
        draft_id TEXT NOT NULL UNIQUE REFERENCES conversation_writing_drafts(id),PRIMARY KEY(batch_id,position))""",
    """CREATE TABLE IF NOT EXISTS conversation_writing_selections(
        batch_id TEXT NOT NULL REFERENCES conversation_writing_batches(id),
        turn_id TEXT NOT NULL REFERENCES conversation_turns(id),start INTEGER NOT NULL,end INTEGER NOT NULL,
        quote TEXT NOT NULL,text_sha256 TEXT NOT NULL,PRIMARY KEY(batch_id,turn_id),
        CHECK(start>=0 AND end>start))""",
    """CREATE INDEX IF NOT EXISTS idx_conversation_writing ON conversation_writing_drafts(conversation_id,created_at)""",
    """CREATE TRIGGER IF NOT EXISTS native_selection_parent BEFORE INSERT ON conversation_writing_selections
        WHEN NOT EXISTS(SELECT 1 FROM conversation_turns t JOIN conversation_writing_batches b
          ON b.conversation_id=t.conversation_id WHERE t.id=NEW.turn_id AND b.id=NEW.batch_id
          AND t.speaker='user' AND t.input_method IN ('text','voice') AND NEW.end<=length(t.text)
          AND NEW.quote=substr(t.text,NEW.start+1,NEW.end-NEW.start))
        BEGIN SELECT RAISE(ABORT,'Selection must belong to the user conversation'); END""",
    """CREATE TRIGGER IF NOT EXISTS native_draft_parent BEFORE INSERT ON conversation_writing_drafts
        WHEN NOT EXISTS(SELECT 1 FROM conversation_writing_batches b WHERE b.id=NEW.batch_id AND b.conversation_id=NEW.conversation_id)
        OR (NEW.duplicated_from IS NOT NULL AND NOT EXISTS(SELECT 1 FROM conversation_writing_drafts d
            WHERE d.id=NEW.duplicated_from AND d.conversation_id=NEW.conversation_id AND d.batch_id=NEW.batch_id))
        BEGIN SELECT RAISE(ABORT,'Draft source and batch must match'); END""",
    """CREATE TRIGGER IF NOT EXISTS preserve_native_selection BEFORE UPDATE ON conversation_writing_selections
        BEGIN SELECT RAISE(ABORT,'Selected message provenance is immutable'); END""",
    """CREATE TRIGGER IF NOT EXISTS preserve_native_selection_delete BEFORE DELETE ON conversation_writing_selections
        BEGIN SELECT RAISE(ABORT,'Selected message provenance is retained'); END""",
    """CREATE TRIGGER IF NOT EXISTS preserve_native_writing BEFORE UPDATE OF id,source_type,conversation_id,batch_id,
        format,source_kind,source_quote,source_json,candidate_text,candidate_mode,candidate_rationale,origin,
        duplicated_from,duplicated_revision,created_at ON conversation_writing_drafts
        BEGIN SELECT RAISE(ABORT,'Writing provenance cannot be overwritten'); END""",
    """CREATE TRIGGER IF NOT EXISTS preserve_native_batch BEFORE UPDATE OF id,source_type,conversation_id,
        request_hash,source_json,guidance,authorized_external,provider,model,prompt_version,created_at ON conversation_writing_batches
        BEGIN SELECT RAISE(ABORT,'Generation source and permission cannot be overwritten'); END""",
]
for native, legacy in (("conversation_writing_drafts", "writing_drafts"), ("conversation_writing_batches", "writing_generation_batches")):
    for table, other in ((native, legacy), (legacy, native)):
        STATEMENTS.append(f"""CREATE TRIGGER IF NOT EXISTS namespace_{table} BEFORE INSERT ON {table}
            WHEN EXISTS(SELECT 1 FROM {other} WHERE id=NEW.id)
            BEGIN SELECT RAISE(ABORT,'Writing identity already exists for another source'); END""")


def migrate(con):
    """One savepoint; additions only. An interrupted initialization leaves no partial feature."""
    con.execute("SAVEPOINT native_posts_storage")
    try:
        for sql in STATEMENTS:
            con.execute(sql)
        version = con.execute("SELECT version FROM posts_storage_features WHERE name='conversation_writing'").fetchone()
        if version is not None and version[0] != 1:
            raise RuntimeError("Unsupported native writing storage version; refusing to downgrade.")
        con.execute("INSERT OR IGNORE INTO posts_storage_features VALUES('conversation_writing',1)")
        con.execute("RELEASE native_posts_storage")
    except BaseException:
        con.execute("ROLLBACK TO native_posts_storage")
        con.execute("RELEASE native_posts_storage")
        raise


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def digest(value):
    return hashlib.sha256(canonical(value).encode("utf8")).hexdigest()


def text_hash(value):
    return hashlib.sha256(value.encode("utf8")).hexdigest()


def resolve(con, source, guidance):
    exact_fields(source, {"type", "conversation_id", "authorization_revision", "selections", "preference_revision"})
    if source["type"] != NATIVE_TYPE:
        raise ValueError("Select a saved Brain Dump conversation.")
    valid_revision(source["authorization_revision"])
    permission, turns = _authorized(con, source["conversation_id"], source["authorization_revision"])
    metadata = _metadata(con, source["conversation_id"])
    if metadata["kind"] != "brain_dump_v2":
        # Independent daily conversations use the same real identity; no finalization/proxy.
        parent = con.execute("SELECT final_session_id FROM conversation_sessions WHERE id=?", (source["conversation_id"],)).fetchone()
        if parent["final_session_id"] is not None:
            raise ValueError("Select an independent conversation or use its existing daily-session source.")
    if not isinstance(guidance, str) or len(guidance) > 2000:
        raise ValueError("Writing guidance must be text of up to 2,000 characters.")
    if guidance:
        valid_text(guidance, 2000)
    selections = source["selections"]
    if not isinstance(selections, list) or not 1 <= len(selections) <= 50:
        raise ValueError("Select 1-50 user messages or exact spans.")
    by_id, selected, seen = {turn["id"]: turn for turn in turns}, [], set()
    for selection in selections:
        exact_fields(selection, {"turn_id", "start", "end", "expected_text_sha256"})
        valid_id(selection["turn_id"])
        turn = by_id.get(selection["turn_id"])
        if not turn:
            raise ValueError("Selected message must be this conversation's user-authored text.")
        start, end = selection["start"], selection["end"]
        if type(start) is not int or type(end) is not int or not 0 <= start < end <= len(turn["text"]):
            raise ValueError("Select valid Unicode code-point offsets.")
        if selection["turn_id"] in seen:
            raise ValueError("Select each user message only once.")
        if not isinstance(selection["expected_text_sha256"], str) or not re.fullmatch(r"[0-9a-f]{64}", selection["expected_text_sha256"]):
            raise ValueError("Provide the original message SHA-256.")
        if selection["expected_text_sha256"] != text_hash(turn["text"]):
            raise BlockingIOError("Selected message changed. Reopen it before generating.")
        seen.add(turn["id"])
        selected.append({**turn, "text": turn["text"][start:end], "start": start, "end": end,
                         "quote": turn["text"][start:end], "text_sha256": text_hash(turn["text"])})
    selected.sort(key=lambda turn: turn["sequence"])
    quote = "\n\n".join(turn["quote"] for turn in selected)
    valid_text(quote, 12000)
    voice = temporary_voice(selected)
    effective = voice["guidance"]
    style_binding = None
    revision = source["preference_revision"]
    if revision is not None:
        valid_revision(revision)
        row = con.execute("SELECT * FROM posts_voice_preferences WHERE id=1").fetchone()
        if not row or row["revision"] != revision or not row["enabled"]:
            raise BlockingIOError("Reviewed preferences changed or are disabled. Review guidance again.")
        origin, _ = _authorized(con, row["conversation_id"], row["authorization_revision"])
        if origin["source_hash"] != row["source_hash"]:
            raise BlockingIOError("Style source permission changed.")
        style_binding = {key: row[key] for key in ("revision", "conversation_id", "authorization_revision", "source_hash")}
        effective += "\nExplicitly approved reusable WRITING STYLE (not factual evidence):\n" + row["text"]
    if guidance:
        effective += "\nExplicit guidance for this request:\n" + guidance
    snapshot = {"type": NATIVE_TYPE, "conversation_id": source["conversation_id"],
                "authorization_revision": permission["revision"], "authorized_source_hash": permission["source_hash"],
                "selections": selected, "quote": quote, "sha256": text_hash(quote), "style_binding": style_binding}
    return snapshot, effective


def prepare(db, data):
    exact_fields(data, {"source", "guidance"})
    with db.connect() as con:
        con.execute("BEGIN")
        source, guidance = resolve(con, data["source"], data["guidance"])
    return {"source": source, "guidance": guidance, "context_sha256": digest({"source": source, "guidance": guidance})}


def decode(row):
    if row is None:
        return None
    result = dict(row)
    result["source_snapshot"] = json.loads(result.pop("source_json"))
    result.update({"session_id": None, "candidate_id": None})
    return result


def insert_draft(con, record):
    record = dict(record)
    record["id"] = str(uuid.uuid4())
    record["revision"] = 1
    record["created_at"] = record["updated_at"] = datetime.now(timezone.utc).isoformat()
    if "source_snapshot" in record:
        record["source_json"] = canonical(record.pop("source_snapshot"))
    record.pop("session_id", None)
    record.pop("candidate_id", None)
    columns = ",".join(record)
    con.execute(f"INSERT INTO conversation_writing_drafts({columns}) VALUES({','.join('?' for _ in record)})", tuple(record.values()))
    return decode(con.execute("SELECT * FROM conversation_writing_drafts WHERE id=?", (record["id"],)).fetchone())


class NativeGeneration:
    def __init__(self, parent):
        self.parent, self.db = parent, parent.db

    def get(self, batch_id):
        valid_id(batch_id)
        with self.db.connect() as con:
            row = con.execute("SELECT * FROM conversation_writing_batches WHERE id=?", (batch_id,)).fetchone()
            if not row:
                raise KeyError("Writing batch not found")
            result = dict(row)
            result["source"] = json.loads(result.pop("source_json"))
            result["items"] = [dict(item) for item in con.execute(
                "SELECT i.position,i.draft_id,d.text,d.revision FROM conversation_writing_items i "
                "JOIN conversation_writing_drafts d ON d.id=i.draft_id WHERE i.batch_id=? ORDER BY i.position", (batch_id,))]
            return self.parent.native_evidence(result)

    def list(self, conversation_id):
        _ = valid_id(conversation_id)
        with self.db.connect() as con:
            _metadata(con, conversation_id)
            ids = [row["id"] for row in con.execute(
                "SELECT id FROM conversation_writing_batches WHERE conversation_id=? ORDER BY created_at DESC,id", (conversation_id,))]
        return {"availability": self.parent.availability(), "batches": [self.get(identifier) for identifier in ids]}

    def generate(self, data):
        from . import writing_generation as shared
        exact_fields(data, {"request_id", "source", "guidance", "allow_external", "context_sha256"})
        valid_id(data["request_id"])
        if not isinstance(data["context_sha256"], str) or not re.fullmatch(r"[0-9a-f]{64}", data["context_sha256"]):
            raise ValueError("Provide the reviewed context SHA-256.")
        expected_permission = self.parent.mock_provider is None
        if type(data["allow_external"]) is not bool or data["allow_external"] != expected_permission:
            raise ValueError("Approve the reviewed request for its actual provider; offline checks do not grant external permission.")
        context = self.parent.prepare_native({"source": data["source"], "guidance": data["guidance"]})
        if data["context_sha256"] != context["context_sha256"]:
            raise BlockingIOError("Source or voice guidance changed. Review and authorize the exact request again.")
        batch_id = data["request_id"]
        with self.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            if con.execute("SELECT 1 FROM writing_generation_batches WHERE id=?", (batch_id,)).fetchone():
                raise BlockingIOError("Request ID already belongs to a daily-session batch.")
            old = con.execute("SELECT request_hash,authorized_external,provider FROM conversation_writing_batches WHERE id=?", (batch_id,)).fetchone()
            if old and (old["request_hash"] != context["context_sha256"] or old["authorized_external"] != int(data["allow_external"]) or old["provider"] != ("mock" if self.parent.mock_provider else "ai")):
                raise BlockingIOError("Request ID belongs to different selected words or guidance.")
            if not old:
                reserved_source, reserved_guidance = resolve(con, data["source"], data["guidance"])
                if self.parent.native_context(reserved_source, reserved_guidance)["context_sha256"] != context["context_sha256"]:
                    raise BlockingIOError("Writing source or guidance changed before reservation.")
                con.execute(
                    "INSERT INTO conversation_writing_batches(id,conversation_id,request_hash,source_json,guidance,authorized_external,"
                    "provider,model,prompt_version,status,notice,created_at) VALUES(?,?,?,?,?,?,?,?,?,'pending',?,?)",
                    (batch_id, data["source"]["conversation_id"], context["context_sha256"], canonical(context["source"]), context["guidance"], int(data["allow_external"]),
                     "mock" if self.parent.mock_provider else "ai", self.parent.native_model(),
                     self.parent.native_prompt_version(), "Pending; reopening never retries generation.", shared.stamp()))
                for selection in context["source"]["selections"]:
                    con.execute("INSERT INTO conversation_writing_selections VALUES(?,?,?,?,?,?)",
                                (batch_id, selection["id"], selection["start"], selection["end"], selection["quote"], selection["text_sha256"]))
        if old:
            return self.get(batch_id)
        if not self.parent.availability()["available"]:
            self.finish(batch_id, "unavailable", "AI is disabled. No provider called and no replacement posts created.")
            return self.get(batch_id)
        try:
            # Re-resolve immediately before dispatch; never transmit newly changed/unreviewed guidance.
            fresh = self.parent.prepare_native({"source": data["source"], "guidance": data["guidance"]})
            if fresh != context:
                raise BlockingIOError("Authorization changed before dispatch.")
            result = self.parent.call_native(batch_id, context, data)
            shared.validate_output(result, context["source"])
            with self.db.connect() as con:
                con.execute("BEGIN IMMEDIATE")
                source, guidance = resolve(con, data["source"], data["guidance"])
                if self.parent.native_context(source, guidance)["context_sha256"] != context["context_sha256"]:
                    raise BlockingIOError("Authorization changed while generation was pending.")
                if result["outcome"] == "insufficient":
                    con.execute("UPDATE conversation_writing_batches SET status='insufficient',notice=?,completed_at=? WHERE id=?",
                                (result["explanation"], shared.stamp(), batch_id))
                else:
                    for position, post in enumerate(result["posts"]):
                        evidence = []
                        for selection in source["selections"]:
                            if post["source_quote"] in selection["quote"]:
                                offset = selection["quote"].index(post["source_quote"])
                                evidence.append({**selection, "quote": post["source_quote"], "text": post["source_quote"],
                                                 "start": selection["start"] + offset, "end": selection["start"] + offset + len(post["source_quote"])})
                        if not evidence:
                            raise ValueError("Post evidence must be an exact span of an actual selected user message.")
                        mode = "offline" if self.parent.mock_provider else "ai"
                        rationale = ("Mock preview — scripted excerpt, NOT AI-written. " if self.parent.mock_provider else "AI short-post generation. ") + post["angle"]
                        draft = insert_draft(con, {
                            "conversation_id": source["conversation_id"], "batch_id": batch_id, "format": "x", "text": post["text"],
                            "source_kind": "user_messages", "source_quote": post["source_quote"],
                            "source_json": canonical({**source, "post_evidence": evidence}), "candidate_text": post["text"],
                            "candidate_mode": mode, "candidate_rationale": rationale, "origin": "candidate",
                            "duplicated_from": None, "duplicated_revision": None})
                        con.execute("INSERT INTO conversation_writing_items VALUES(?,?,?)", (batch_id, position, draft["id"]))
                    con.execute("UPDATE conversation_writing_batches SET status='complete',notice=?,completed_at=? WHERE id=?",
                                ("Offline integration drafts saved; not AI writing." if self.parent.mock_provider else "AI drafts saved; review facts, distinctness and voice.", shared.stamp(), batch_id))
        except Exception:
            self.finish(batch_id, "failed", "Generation failed, validation failed or writing permission changed. No drafts from this attempt were saved. No fallback substituted.")
        return self.get(batch_id)

    def finish(self, batch_id, status, notice):
        from .writing_generation import stamp
        with self.db.connect() as con:
            con.execute("UPDATE conversation_writing_batches SET status=?,notice=?,completed_at=? WHERE id=?", (status, notice, stamp(), batch_id))
