"""Native V2 adapter. No initialization, source copying or cross-store recall."""
import json
import re
from .db import Database, now, new_id
from . import brain_dump_discoveries, brain_dump_memory, brain_dump_handoffs
from .shared_writing import _script

NATIVE_SCHEMA = """
-- Feature-local version: deliberately does not allocate PRAGMA user_version.
CREATE TABLE IF NOT EXISTS brain_dump_threads (
    conversation_id TEXT PRIMARY KEY REFERENCES conversation_sessions(id),
    version INTEGER NOT NULL DEFAULT 2 CHECK(version=2),
    paused_at TEXT
);
CREATE TRIGGER IF NOT EXISTS brain_dump_valid_parent
BEFORE INSERT ON brain_dump_threads
WHEN NOT EXISTS (SELECT 1 FROM conversation_sessions WHERE id=NEW.conversation_id
    AND purpose='daily_brain_dump' AND project_id IS NULL AND final_session_id IS NULL
    AND status IN ('active','thinking','response_failed'))
BEGIN SELECT RAISE(ABORT, 'Brain Dump requires an independent conversation'); END;
CREATE TRIGGER IF NOT EXISTS brain_dump_preserve_boundary
BEFORE UPDATE OF conversation_id,version ON brain_dump_threads
BEGIN SELECT RAISE(ABORT, 'Brain Dump identity cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS brain_dump_preserve_thread
BEFORE DELETE ON brain_dump_threads
BEGIN SELECT RAISE(ABORT, 'Brain Dump conversations cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS brain_dump_no_finalization
BEFORE UPDATE ON conversation_sessions
WHEN EXISTS (SELECT 1 FROM brain_dump_threads WHERE conversation_id=OLD.id)
    AND (NEW.id!=OLD.id OR NEW.purpose!='daily_brain_dump' OR NEW.project_id IS NOT NULL
         OR NEW.final_session_id IS NOT NULL OR NEW.status IN ('finalizing','finalized'))
BEGIN SELECT RAISE(ABORT, 'Brain Dump cannot become a daily plan or BUILD conversation'); END;
CREATE TRIGGER IF NOT EXISTS brain_dump_preserve_conversation
BEFORE DELETE ON conversation_sessions
WHEN EXISTS (SELECT 1 FROM brain_dump_threads WHERE conversation_id=OLD.id)
BEGIN SELECT RAISE(ABORT, 'Brain Dump conversations cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS brain_dump_preserve_turn_update
BEFORE UPDATE ON conversation_turns
WHEN EXISTS (SELECT 1 FROM brain_dump_threads WHERE conversation_id IN (OLD.conversation_id,NEW.conversation_id))
BEGIN SELECT RAISE(ABORT, 'Saved Brain Dump messages cannot be overwritten'); END;
CREATE TRIGGER IF NOT EXISTS brain_dump_preserve_turn_delete
BEFORE DELETE ON conversation_turns
WHEN EXISTS (SELECT 1 FROM brain_dump_threads WHERE conversation_id=OLD.conversation_id)
BEGIN SELECT RAISE(ABORT, 'Saved Brain Dump messages cannot be deleted'); END;
"""

def install_native_schema(con):
    """Explicit additive installer for approved migrations/synthetic fixtures only."""
    con.execute("SAVEPOINT native_brain_dump")
    try:
        _script(con, NATIVE_SCHEMA)
        _script(con, brain_dump_discoveries.SCHEMA)
        con.execute("RELEASE native_brain_dump")
    except BaseException:
        con.execute("ROLLBACK TO native_brain_dump")
        con.execute("RELEASE native_brain_dump")
        raise


class NativeBrainDumpStore(Database):
    def __init__(self, database, *, owner):
        if not isinstance(owner, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", owner):
            raise ValueError("An explicit native storage owner is required.")
        self.database, self.owner, self.path = database, owner, database.path
        with self.connect() as con:
            if con.execute("PRAGMA user_version").fetchone()[0] != 9:
                raise RuntimeError("Native runtime requires the reviewed schema-9 owner contract.")
            tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if not {"brain_dump_threads", "brain_dump_discoveries", "brain_dump_discovery_reviews"} <= tables:
                raise RuntimeError("Native V2 storage is missing; runtime never installs or adopts it.")
            if con.execute("SELECT 1 FROM brain_dump_threads b LEFT JOIN conversation_sessions c ON c.id=b.conversation_id "
                           "WHERE b.version!=2 OR c.id IS NULL OR c.purpose!='daily_brain_dump' OR c.project_id IS NOT NULL "
                           "OR c.final_session_id IS NOT NULL LIMIT 1").fetchone():
                raise RuntimeError("Native source ownership contract is invalid.")

    def connect(self):
        # Retain the owner's authorizer/identity fence, never open another file.
        return self.database.connect()

    def create_conversation(self, *args, **kwargs):
        raise PermissionError("Use native creation; legacy IDs cannot be adopted.")

    def prepare_conversation_finalization(self, *args, **kwargs):
        raise PermissionError("Native Brain Dumps do not create daily sessions.")

    def get_conversation(self, conversation_id):
        with self.connect() as con:
            self._require_brain_dump(con, conversation_id)
            row = con.execute("SELECT * FROM conversation_sessions WHERE id=?", (conversation_id,)).fetchone()
            if not row:
                raise KeyError("Conversation not found")
            result = dict(row)
            result["storage_owner"] = self.owner
            thread = con.execute("SELECT version,paused_at FROM brain_dump_threads WHERE conversation_id=?", (conversation_id,)).fetchone()
            if thread:
                result["brain_dump"] = dict(thread)
                result["discoveries"] = brain_dump_discoveries.listing(con, conversation_id=conversation_id)["discoveries"]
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
            # Native readers already have these words; expose only a binding hash,
            # not new POSTS-reading authority or derived voice guidance.
            from .writing_conversations import _digest
            turns=[{k:t[k] for k in ("id","conversation_id","sequence","text","input_method","created_at")}
                   for t in result["turns"] if t["speaker"]=="user" and t["input_method"] in ("text","voice")]
            result["posts_source_review"]={"source_hash":_digest(turns),"user_message_count":len(turns)}
            from .today_actions import TodayActions, available
        from .storage_owners import StorageOwner
        owner = StorageOwner(self.owner, self.owner, 'native', self.database)
        if available(owner):
            result['business_actions'] = TodayActions(owner).view(conversation_id)
        return result

    def start_conversation_turn(self, conversation_id, text, input_method, *, images=None):
        """Commit the exact user turn before a conversational provider is called."""
        if images is not None:
            from .chat_images import validate_images
            images = validate_images(images)
        with self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            self._require_brain_dump(con, conversation_id)
            conversation = con.execute("SELECT status FROM conversation_sessions WHERE id=?", (conversation_id,)).fetchone()
            if not conversation:
                raise KeyError("Conversation not found")
            thread = con.execute("SELECT paused_at FROM brain_dump_threads WHERE conversation_id=?", (conversation_id,)).fetchone()
            if thread and thread["paused_at"]:
                raise BlockingIOError("Continue this Brain Dump conversation before sending a message.")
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
                "INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at,response_diagnostic) VALUES(?,?,?,?,?,?,?,?)",
                (new_id(), conversation_id, sequence, "user", text, input_method, stamp,
                 json.dumps({"kind":"user_image_attachments","images":images}) if images else None),
            )
            con.execute("UPDATE conversation_sessions SET status='thinking',response_failure_diagnostic=NULL,response_attempt_id=?,updated_at=? WHERE id=?", (new_id(), stamp, conversation_id))
        return self.get_conversation(conversation_id)

    def save_conversation_assistant_turn(self, conversation_id, text, model=None, api_usage=None, response_diagnostic=None,
                                         *, git_authorization=None, expected_response=None, insight_proposal=None, expected_discovery_epoch=None,
                                         development_handoff_guard=None):
        with self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            if development_handoff_guard is not None:
                # The same SQLite writer fence serializes founder review/revoke
                # with the final linked-context check and reply insertion.
                development_handoff_guard()
            self._require_brain_dump(con, conversation_id)
            conversation = con.execute("SELECT status,project_id,purpose FROM conversation_sessions WHERE id=?", (conversation_id,)).fetchone()
            if not conversation:
                raise KeyError("Conversation not found")
            if conversation["status"] != "thinking":
                raise ValueError("This conversation is not waiting for an ACC response.")
            if not self._check_response_attempt(con, conversation_id, expected_response):
                raise BlockingIOError("This response belongs to an earlier conversation attempt.")
            if insight_proposal is not None or expected_discovery_epoch is not None:
                self._require_brain_dump(con, conversation_id)
                if expected_discovery_epoch is not None and expected_discovery_epoch != brain_dump_discoveries.epoch(con):
                    raise BlockingIOError("A discovery was reviewed while ACC was replying. Your words are saved; try the reply again.")
            if git_authorization is not None:
                if conversation["purpose"] != "build_project" or conversation["project_id"] != git_authorization.project_id:
                    raise PermissionError("Git response evidence does not belong to this conversation.")
                self._check_git_response_authorization(con, git_authorization.project_id,
                                                      git_authorization.source_id, git_authorization.revision)
            sequence = con.execute(
                "SELECT COALESCE(MAX(sequence), 0) + 1 FROM conversation_turns WHERE conversation_id=?", (conversation_id,)
            ).fetchone()[0]
            stamp = now()
            response_turn_id = new_id()
            con.execute(
                "INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,model,api_usage,response_diagnostic,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
                (response_turn_id, conversation_id, sequence, "assistant", text, "system", model,
                 json.dumps(api_usage) if api_usage else None, json.dumps(response_diagnostic) if response_diagnostic else None, stamp),
            )
            if insight_proposal is not None:
                brain_dump_discoveries.insert(con, new_id(), conversation_id, response_turn_id, insight_proposal, stamp)
            con.execute("UPDATE conversation_sessions SET status='active',response_failure_diagnostic=NULL,response_attempt_id=NULL,updated_at=? WHERE id=?", (stamp, conversation_id))
        return self.get_conversation(conversation_id)

    def begin_conversation_retry(self, conversation_id):
        """Retry only a failed assistant response; user text is never duplicated."""
        with self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            self._require_brain_dump(con, conversation_id)
            thread = con.execute("SELECT paused_at FROM brain_dump_threads WHERE conversation_id=?", (conversation_id,)).fetchone()
            if thread and thread["paused_at"]:
                raise BlockingIOError("Continue this Brain Dump conversation before trying the reply again.")
            updated = con.execute(
                "UPDATE conversation_sessions SET status='thinking',response_attempt_id=?,updated_at=? WHERE id=? AND status='response_failed'",
                (new_id(), now(), conversation_id),
            ).rowcount
            if not updated:
                raise BlockingIOError("ACC is not waiting for a retry.")
        return self.get_conversation(conversation_id)

    def export_brain_dump(self):
        """Read one V2 snapshot, including every review; no connected-source data."""
        with self.connect() as con:
            con.execute("BEGIN")
            conversations = []
            discoveries = []
            rows = con.execute(
                "SELECT c.id,c.date,c.title,c.status,c.created_at,c.updated_at,b.version,b.paused_at "
                "FROM conversation_sessions c JOIN brain_dump_threads b ON b.conversation_id=c.id "
                "WHERE b.version=2 AND c.purpose='daily_brain_dump' AND c.project_id IS NULL "
                "AND c.final_session_id IS NULL ORDER BY c.created_at,c.id"
            ).fetchall()
            for row in rows:
                conversation = dict(row)
                conversation["turns"] = [dict(turn) for turn in con.execute(
                    "SELECT id,conversation_id,sequence,speaker,text,input_method,created_at "
                    "FROM conversation_turns WHERE conversation_id=? ORDER BY sequence", (row["id"],)
                )]
                conversations.append(conversation)
                for proposal in con.execute(
                    "SELECT id FROM brain_dump_discoveries WHERE conversation_id=? ORDER BY created_at,id", (row["id"],)
                ):
                    item = brain_dump_discoveries.get(con, proposal["id"])
                    # The review UI is capped at 20 events; portability includes all events.
                    item["history"] = [dict(event) for event in con.execute(
                        "SELECT revision,action,status,wording,created_at FROM brain_dump_discovery_reviews "
                        "WHERE discovery_id=? ORDER BY revision", (item["id"],)
                    )]
                    discoveries.append(item)
            result = {"format_version": 1, "conversations": conversations, "discoveries": discoveries}
            if brain_dump_handoffs.available(con):
                result["handoffs"] = [brain_dump_handoffs.get(con, row["conversation_id"], row["id"]) for row in con.execute(
                    "SELECT h.id,h.conversation_id FROM brain_dump_handoff_packets h "
                    "JOIN brain_dump_threads b ON b.conversation_id=h.conversation_id "
                    "JOIN conversation_sessions c ON c.id=b.conversation_id "
                    "WHERE b.version=2 AND c.purpose='daily_brain_dump' AND c.project_id IS NULL "
                    "AND c.final_session_id IS NULL AND c.status IN ('active','thinking','response_failed') "
                    "ORDER BY h.created_at,h.id")]
            return result

    @staticmethod
    def _require_brain_dump(con, conversation_id):
        row = con.execute(
            "SELECT b.* FROM brain_dump_threads b JOIN conversation_sessions c ON c.id=b.conversation_id "
            "WHERE c.id=? AND b.version=2 AND c.purpose='daily_brain_dump' AND c.project_id IS NULL "
            "AND c.final_session_id IS NULL AND c.status IN ('active','thinking','response_failed')",
            (conversation_id,),
        ).fetchone()
        if not row:
            raise KeyError("Brain Dump conversation not found")
        return dict(row)

    def create_brain_dump_thread(self, data):
        """Create both records atomically; retries cannot adopt another purpose's ID."""
        with self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            existing = con.execute("SELECT * FROM conversation_sessions WHERE id=?", (data["id"],)).fetchone()
            if existing:
                self._require_brain_dump(con, data["id"])
                if any(existing[key] != data[key] for key in ("date", "title")):
                    raise ValueError("This conversation ID already has different details.")
            else:
                stamp = now()
                con.execute(
                    "INSERT INTO conversation_sessions(id,date,title,purpose,status,created_at,updated_at) "
                    "VALUES(?,?,?,'daily_brain_dump','active',?,?)",
                    (data["id"], data["date"], data["title"], stamp, stamp),
                )
                con.execute("INSERT INTO brain_dump_threads(conversation_id) VALUES(?)", (data["id"],))
        return self.get_brain_dump_thread(data["id"])

    def get_brain_dump_thread(self, conversation_id):
        with self.connect() as con:
            self._require_brain_dump(con, conversation_id)
        return self.get_conversation(conversation_id)

    def brain_dump_context(self, conversation_id, *, current_thread_only=False, recall_recent=False, history_cutoff=None):
        """Read one consistent, database-local V2 snapshot; never legacy/external memory.

        History is streamed rather than limited to the newest N rows, so an old
        relevant message can compete. The selector retains a bounded candidate pool.
        This single-user app's database is the ownership boundary; there is no
        cross-database lookup or caller-supplied historical text.
        """
        with self.connect() as con:
            con.execute("BEGIN")
            self._require_brain_dump(con, conversation_id)
            turns = [dict(row) for row in con.execute(
                "SELECT id,conversation_id,sequence,speaker,text,created_at FROM conversation_turns "
                "WHERE conversation_id=? ORDER BY sequence DESC LIMIT ?",
                (conversation_id, brain_dump_memory.MAX_RECENT_TURNS),
            )][::-1]
            count = con.execute("SELECT COUNT(*) FROM conversation_turns WHERE conversation_id=?", (conversation_id,)).fetchone()[0]
            conversation = {"id": conversation_id, "turns": turns, "turn_count": count}
            # Do not include statements saved after the latest message in this
            # request. Resuming an old thread is not limited by its creation date.
            cutoff = history_cutoff or (turns[-1]["created_at"] if turns else "")
            history = con.execute(
                "SELECT t.id,t.conversation_id,t.sequence,t.speaker,t.text,t.created_at "
                "FROM conversation_turns t JOIN conversation_sessions c ON c.id=t.conversation_id "
                "JOIN brain_dump_threads b ON b.conversation_id=c.id "
                "WHERE b.version=2 AND c.purpose='daily_brain_dump' AND c.project_id IS NULL "
                "AND c.final_session_id IS NULL AND c.status IN ('active','thinking','response_failed') "
                "AND t.speaker='user' AND t.created_at<=?" + (" AND c.id=?" if current_thread_only else ""),
                (cutoff,conversation_id) if current_thread_only else (cutoff,),
            )
            terms = brain_dump_memory.query_terms(turns)
            reviewed = brain_dump_discoveries.context_records(con, terms, lambda text: {word for word, _ in brain_dump_memory.term_spans(text)},
                conversation_id=conversation_id if current_thread_only else None)
            context = brain_dump_memory.conversation_context(conversation, history, retrieval_available=True,
                                                            reviewed_discoveries=reviewed, review_epoch=brain_dump_discoveries.epoch(con),recall_recent=recall_recent)
            if brain_dump_memory.requests_prior_exchange(turns) or recall_recent:
                for parent in context["historical_user_statements"]:
                    if parent["conversation_id"] == conversation_id or parent["evidence_status"] != "unreviewed_user_statement":
                        continue
                    if not set(parent["matched_terms"]) - brain_dump_memory.RECALL_ONLY_TERMS:
                        continue  # A recall cue alone does not identify the topic.
                    # Same read snapshot and purpose boundary as user retrieval.
                    # Never revive a question followed by another saved turn or
                    # attach an old reply to a newer correction/other topic.
                    reply = con.execute(
                        "SELECT t.id,t.conversation_id,t.sequence,t.speaker,t.text,t.created_at "
                        "FROM conversation_turns t JOIN conversation_sessions c ON c.id=t.conversation_id "
                        "JOIN brain_dump_threads b ON b.conversation_id=c.id "
                        "WHERE b.version=2 AND c.purpose='daily_brain_dump' AND c.project_id IS NULL "
                        "AND c.final_session_id IS NULL AND c.status IN ('active','thinking','response_failed') "
                        "AND t.conversation_id=? AND t.sequence=? AND t.speaker='assistant' AND t.created_at<=? "
                        "AND NOT EXISTS (SELECT 1 FROM conversation_turns later "
                        "WHERE later.conversation_id=t.conversation_id AND later.sequence>t.sequence)",
                        (parent["conversation_id"], parent["sequence"] + 1, cutoff),
                    ).fetchone()
                    if reply:
                        context = brain_dump_memory.with_historical_reply(context, parent, dict(reply))
                        if "historical_assistant_replies" in context:
                            break
            return context

    def list_brain_dump_discoveries(self, limit=20, offset=0, conversation_id=None):
        with self.connect() as con:
            con.execute("BEGIN")
            if conversation_id is not None:
                self._require_brain_dump(con, conversation_id)
            return brain_dump_discoveries.listing(con, limit=limit, offset=offset, conversation_id=conversation_id)

    def get_brain_dump_discovery(self, identity):
        with self.connect() as con:
            con.execute("BEGIN")
            return brain_dump_discoveries.get(con, identity, include_history=True)

    def review_brain_dump_discovery(self, identity, data):
        with self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            return brain_dump_discoveries.review(con, identity, data, now())

    def set_brain_dump_paused(self, conversation_id, paused):
        if type(paused) is not bool:
            raise ValueError("Paused must be true or false.")
        with self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            self._require_brain_dump(con, conversation_id)
            con.execute(
                "UPDATE brain_dump_threads SET paused_at=CASE WHEN ? THEN COALESCE(paused_at,?) ELSE NULL END "
                "WHERE conversation_id=?", (paused, now(), conversation_id),
            )
        return self.get_brain_dump_thread(conversation_id)

    def list_brain_dump_threads(self, limit=20, offset=0, query=""):
        if type(limit) is not int or not 1 <= limit <= 100 or type(offset) is not int or not 0 <= offset <= 2147483647:
            raise ValueError("Use a limit from 1 to 100 and an offset from 0 to 2147483647.")
        if not isinstance(query, str) or len(query) > 200:
            raise ValueError("Search must be at most 200 characters.")
        # Search is literal (including % and _), bounded and parameterized.
        where = (" FROM conversation_sessions c JOIN brain_dump_threads b ON b.conversation_id=c.id "
                 "WHERE b.version=2 AND c.purpose='daily_brain_dump' AND c.project_id IS NULL "
                 "AND c.final_session_id IS NULL AND c.status IN ('active','thinking','response_failed') ")
        params = []
        if query:
            where += ("AND (instr(lower(c.title || ' ' || c.date),lower(?))>0 OR EXISTS "
                      "(SELECT 1 FROM conversation_turns t WHERE t.conversation_id=c.id AND t.speaker='user' "
                      "AND instr(lower(t.text),lower(?))>0)) ")
            params = [query, query]
        with self.connect() as con:
            total = con.execute("SELECT COUNT(*)" + where, params).fetchone()[0]
            rows = con.execute(
                "SELECT c.id,c.date,c.title,c.status,c.created_at,c.updated_at,b.paused_at,b.version,"
                "(SELECT COUNT(*) FROM conversation_turns t WHERE t.conversation_id=c.id AND t.speaker='user') AS message_count,"
                "COALESCE((SELECT substr(t.text,1,180) FROM conversation_turns t WHERE t.conversation_id=c.id "
                "AND t.speaker='user' ORDER BY t.sequence DESC LIMIT 1),'') AS excerpt" + where +
                "ORDER BY c.updated_at DESC,c.id DESC LIMIT ? OFFSET ?", [*params, limit, offset],
            ).fetchall()
        return {"threads": [dict(row) for row in rows], "total": total, "limit": limit, "offset": offset}

    def recover_interrupted_reply(self, conversation_id, data):
        """Explicit cancellation of one displayed attempt; never replay a message."""
        from .posts import exact_fields, valid_id
        exact_fields(data, {"attempt_id", "user_turn_id"})
        valid_id(data["attempt_id"]); valid_id(data["user_turn_id"])
        with self.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            self._require_brain_dump(con, conversation_id)
            row = con.execute("SELECT status,response_attempt_id,response_failure_diagnostic FROM conversation_sessions WHERE id=?",
                              (conversation_id,)).fetchone()
            diagnostic = {"kind": "explicit_interrupted_reply_recovery", "attempt_id": data["attempt_id"],
                          "user_turn_id": data["user_turn_id"]}
            if row["status"] == "response_failed" and row["response_failure_diagnostic"]:
                if json.loads(row["response_failure_diagnostic"]) == diagnostic:
                    return self.get_brain_dump_thread(conversation_id)
            latest = con.execute("SELECT id,speaker FROM conversation_turns WHERE conversation_id=? ORDER BY sequence DESC LIMIT 1",
                                 (conversation_id,)).fetchone()
            if (row["status"] != "thinking" or row["response_attempt_id"] != data["attempt_id"]
                    or not latest or latest["id"] != data["user_turn_id"] or latest["speaker"] != "user"):
                raise BlockingIOError("The pending reply changed. Reload before recovering this saved message.")
            con.execute("UPDATE conversation_sessions SET status='response_failed',response_attempt_id=NULL,"
                        "response_failure_diagnostic=?,updated_at=? WHERE id=? AND status='thinking' AND response_attempt_id=?",
                        (json.dumps(diagnostic), now(), conversation_id, data["attempt_id"]))
        return self.get_brain_dump_thread(conversation_id)
