"""Database-local, read-only Brain Dump adapter and independent POSTS permissions.

Never opens another database, finalizes a conversation, or calls a provider.
"""
import hashlib
import json
import re
from datetime import datetime, timezone
from statistics import median

from .posts import exact_fields, valid_id, valid_revision, valid_text
from .writing_dispatch import authorization_fence

SCHEMA = """
CREATE TABLE IF NOT EXISTS posts_conversation_authorizations (
    conversation_id TEXT PRIMARY KEY REFERENCES conversation_sessions(id),
    revision INTEGER NOT NULL CHECK(revision>=1),
    content_allowed INTEGER NOT NULL CHECK(content_allowed IN (0,1)),
    source_hash TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS posts_voice_preferences (
    id INTEGER PRIMARY KEY CHECK(id=1),
    revision INTEGER NOT NULL CHECK(revision>=1),
    enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
    text TEXT NOT NULL,
    conversation_id TEXT REFERENCES conversation_sessions(id),
    authorization_revision INTEGER,
    source_hash TEXT,
    updated_at TEXT NOT NULL
);
"""

BOUNDARY_NOTICE = (
    "This saved conversation is ready for source review. Generating durable posts from an "
    "independent conversation requires the shared draft-source migration; it is not enabled yet. "
    "Your conversation will not be converted into a daily plan."
)


def stamp():
    return datetime.now(timezone.utc).isoformat()


def _metadata(con, conversation_id):
    valid_id(conversation_id)
    row = con.execute(
        "SELECT id,title,date,status,created_at,updated_at,final_session_id FROM conversation_sessions "
        "WHERE id=? AND purpose='daily_brain_dump' AND project_id IS NULL "
        "AND status IN ('active','thinking','response_failed','finalized')", (conversation_id,),
    ).fetchone()
    if not row:
        raise KeyError("Saved Brain Dump conversation not found")
    item = dict(row)
    final_session_id = item.pop("final_session_id")
    item["kind"] = "daily_conversation"
    if con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='brain_dump_threads'").fetchone():
        marker = con.execute("SELECT version FROM brain_dump_threads WHERE conversation_id=?", (conversation_id,)).fetchone()
        if marker:
            if marker["version"] != 2 or final_session_id is not None or item["status"] not in ("active", "thinking", "response_failed"):
                raise KeyError("Unsupported or invalid independent Brain Dump source")
            item["kind"] = "brain_dump_v2"
    return item


def _turns(con, conversation_id):
    # The assistant's suggestions are never evidence of user experiences or style.
    return [dict(row) for row in con.execute(
        "SELECT id,conversation_id,sequence,text,input_method,created_at FROM conversation_turns "
        "WHERE conversation_id=? AND speaker='user' AND input_method IN ('text','voice') ORDER BY sequence",
        (conversation_id,),
    )]


def _digest(turns):
    return hashlib.sha256(json.dumps(turns, ensure_ascii=False, sort_keys=True).encode("utf8")).hexdigest()


def _permission(con, conversation_id):
    row = con.execute("SELECT * FROM posts_conversation_authorizations WHERE conversation_id=?", (conversation_id,)).fetchone()
    return dict(row) if row else {"conversation_id": conversation_id, "revision": 0, "content_allowed": 0, "source_hash": ""}


def _authorized(con, conversation_id, expected=None):
    _metadata(con, conversation_id)
    permission = _permission(con, conversation_id)
    if not permission["content_allowed"]:
        raise ValueError("Allow this conversation as POSTS content first.")
    if expected is not None and permission["revision"] != expected:
        raise BlockingIOError("Writing permission changed. Review the source again.")
    turns = _turns(con, conversation_id)
    if _digest(turns) != permission["source_hash"]:
        raise BlockingIOError("New or changed user messages require renewed writing permission.")
    return permission, turns


def temporary_voice(turns):
    examples, lengths = [], []
    for turn in turns:
        # Verbatim examples with original identity/time; no labels such as 'confirmed experience'.
        match = re.search(r"[^\r\n.!?]+[.!?]?", turn["text"])
        quote = match.group(0)[:160] if match else ""
        if quote.strip() and len(examples) < 4:
            examples.append({"turn_id": turn["id"], "created_at": turn["created_at"], "quote": quote})
        lengths.extend(len(re.findall(r"\S+", sentence)) for sentence in re.split(r"[.!?\n]+", turn["text"]) if sentence.strip())
    phrases = {}
    exploratory = []
    for turn in turns:
        if re.search(r"\b(maybe|might|wonder|hope|undecided)\b|\?", turn["text"], re.I):
            exploratory.append(turn["id"])
        words = list(re.finditer(r"[^\W\d_]+", turn["text"], re.UNICODE))
        for size in (2, 3):
            for index in range(len(words) - size + 1):
                quote = turn["text"][words[index].start():words[index + size - 1].end()]
                if len(quote) < 8 or any(c in quote for c in ".!?\n"):
                    continue
                key = quote.casefold()
                item = phrases.setdefault(key, {"quote": quote, "turn_ids": []})
                if turn["id"] not in item["turn_ids"]:
                    item["turn_ids"].append(turn["id"])
    recurring = sorted((item for item in phrases.values() if len(item["turn_ids"]) >= 2),
                       key=lambda item: (-len(item["turn_ids"]), -len(item["quote"]), item["quote"]))[:5]
    typical = int(median(lengths)) if lengths else 0
    guidance = (
        "Preserve my everyday vocabulary, perspective and uncertainty. Spoken wording may be cleaned "
        "up for written readability without changing meaning. Questions, hopes and exploratory ideas "
        "must not become completed experiences or confirmed decisions. Use only selected user words "
        "as factual evidence. Do not add generic hooks or motivational conclusions.\n"
        f"Sentence rhythm in these messages: median {typical} words per sentence fragment; this is an observation, not a fixed writing rule.\n"
        "Verbatim language examples (style evidence only, never facts for another post):\n"
        + "\n".join("- " + entry["quote"] for entry in examples)
    )
    guidance += "\nRecurring phrasing across user messages: " + ("; ".join(item["quote"] for item in recurring) if recurring else "not enough repetition to infer a recurring expression.")
    guidance += "\nExploratory wording or questions detected in user message IDs: " + (", ".join(exploratory) if exploratory else "none identified; this does not verify any claim.")
    return {"guidance": guidance, "examples": examples, "recurring_phrases": recurring,
            "exploratory_turn_ids": exploratory, "median_sentence_words": typical,
            "notice": "Temporary observations from this authorized conversation only; no learned permanent voice profile."}


class ConversationWritingSources:
    def __init__(self, db):
        self.db = db

    def list(self):
        with self.db.connect() as con:
            con.execute("BEGIN")
            rows = con.execute(
                "SELECT c.id FROM conversation_sessions c WHERE purpose='daily_brain_dump' AND project_id IS NULL "
                "AND status IN ('active','thinking','response_failed','finalized') "
                "AND EXISTS (SELECT 1 FROM conversation_turns t WHERE t.conversation_id=c.id AND t.speaker='user' "
                "AND t.input_method IN ('text','voice')) ORDER BY updated_at DESC,id"
            ).fetchall()
            # Catalog contains identities/times only, never a broad-history transcript or style scan.
            return [_metadata(con, row["id"]) for row in rows]

    def get(self, conversation_id):
        with self.db.connect() as con:
            con.execute("BEGIN")
            item = _metadata(con, conversation_id)
            permission = _permission(con, conversation_id)
            item.update({"permission": {k: permission[k] for k in ("revision", "content_allowed")},
                         "turns": [], "temporary_voice": None, "needs_reauthorization": False,
                         "generation_enabled": True, "notice": "Select actual user words, review the exact voice guidance, then authorize this generation request. Nothing generates automatically."})
            if permission["content_allowed"]:
                try:
                    _, turns = _authorized(con, conversation_id)
                    item.update({"turns": turns, "source_hash": permission["source_hash"], "temporary_voice": temporary_voice(turns)})
                except BlockingIOError:
                    item["needs_reauthorization"] = True
            return item

    def authorize(self, conversation_id, data):
        allowed={"revision","allow_content"}
        if isinstance(data,dict) and "reviewed_source_hash" in data:allowed.add("reviewed_source_hash")
        exact_fields(data,allowed)
        if "reviewed_source_hash" in data and (not isinstance(data["reviewed_source_hash"],str) or not re.fullmatch(r"[0-9a-f]{64}",data["reviewed_source_hash"])):
            raise ValueError("Provide the exact reviewed source hash.")
        if type(data["revision"]) is not int or not 0 <= data["revision"] < 2**63 - 2:
            raise ValueError("Provide the current writing permission revision.")
        if type(data["allow_content"]) is not bool:
            raise ValueError("Writing content permission must be true or false.")
        with authorization_fence(self.db.path), self.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            _metadata(con, conversation_id)
            old = _permission(con, conversation_id)
            if old["revision"] != data["revision"]:
                raise BlockingIOError("Writing permission changed. Reopen before changing it.")
            turns = _turns(con, conversation_id) if data["allow_content"] else []
            if data["allow_content"] and "reviewed_source_hash" in data and _digest(turns)!=data["reviewed_source_hash"]:
                raise BlockingIOError("User words changed after source review. Review them again before granting POSTS permission.")
            if data["allow_content"] and not turns:
                raise ValueError("This conversation has no user-authored writing material.")
            con.execute(
                "INSERT INTO posts_conversation_authorizations VALUES(?,?,?,?,?) ON CONFLICT(conversation_id) "
                "DO UPDATE SET revision=excluded.revision,content_allowed=excluded.content_allowed,"
                "source_hash=excluded.source_hash,updated_at=excluded.updated_at",
                (conversation_id, old["revision"] + 1, int(data["allow_content"]), _digest(turns), stamp()),
            )
            # Revocation or a new authorization epoch invalidates reusable style from the old snapshot.
            con.execute("UPDATE posts_voice_preferences SET revision=revision+1,enabled=0,text='',"
                        "conversation_id=NULL,authorization_revision=NULL,source_hash=NULL,updated_at=? WHERE conversation_id=?",
                        (stamp(), conversation_id))
        return self.get(conversation_id)

    def preferences(self):
        with self.db.connect() as con:
            con.execute("BEGIN")
            row = con.execute("SELECT * FROM posts_voice_preferences WHERE id=1").fetchone()
            result = dict(row) if row else {"revision": 0, "enabled": 0, "text": "", "conversation_id": None}
            result["usable"] = False
            if result["enabled"]:
                try:
                    permission, _ = _authorized(con, result["conversation_id"], result["authorization_revision"])
                    result["usable"] = permission["source_hash"] == result["source_hash"]
                except (ValueError, KeyError, BlockingIOError):
                    pass
            result["notice"] = "Reviewed preferences only. They are not automatically transmitted or applied to the legacy daily-session generator."
            return result

    def save_preferences(self, data):
        exact_fields(data, {"revision", "enabled", "text", "conversation_id", "authorization_revision"})
        if type(data["revision"]) is not int or not 0 <= data["revision"] < 2**63 - 2 or type(data["enabled"]) is not bool:
            raise ValueError("Provide a valid preference revision and explicit reuse permission.")
        with authorization_fence(self.db.path), self.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            row = con.execute("SELECT revision FROM posts_voice_preferences WHERE id=1").fetchone()
            revision = row["revision"] if row else 0
            if revision != data["revision"]:
                raise BlockingIOError("Preferences changed. Reopen before saving.")
            if data["enabled"]:
                valid_id(data["conversation_id"])
                valid_revision(data["authorization_revision"])
                valid_text(data["text"], 4000)
                permission, _ = _authorized(con, data["conversation_id"], data["authorization_revision"])
                source_hash = permission["source_hash"]
            else:
                if (data["text"], data["conversation_id"], data["authorization_revision"]) != ("", None, None):
                    raise ValueError("Reset must clear text and source references.")
                source_hash = None
            con.execute(
                "INSERT INTO posts_voice_preferences VALUES(1,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET "
                "revision=excluded.revision,enabled=excluded.enabled,text=excluded.text,conversation_id=excluded.conversation_id,"
                "authorization_revision=excluded.authorization_revision,source_hash=excluded.source_hash,updated_at=excluded.updated_at",
                (revision + 1, int(data["enabled"]), data["text"], data["conversation_id"], data["authorization_revision"], source_hash, stamp()),
            )
        return self.preferences()
