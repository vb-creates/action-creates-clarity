"""Local LEARN reading ledger. Explicit user confirmations only; no network/provider/context reads."""
import hashlib
import json
import uuid
from datetime import datetime, timezone

from .posts import exact_fields, valid_id, valid_revision, valid_text

STATEMENTS = [
    "CREATE TABLE IF NOT EXISTS learn_reading_features(name TEXT PRIMARY KEY,version INTEGER NOT NULL)",
    """CREATE TABLE IF NOT EXISTS learn_reading_sources(
        id TEXT PRIMARY KEY,identity_hash TEXT NOT NULL UNIQUE,source_type TEXT NOT NULL CHECK(source_type IN ('manual','recommendation')),
        recommendation_id TEXT REFERENCES learn_recommendations(id),title TEXT NOT NULL,reference TEXT NOT NULL,edition TEXT NOT NULL,
        citation_json TEXT NOT NULL,catalog_complete INTEGER NOT NULL CHECK(catalog_complete IN (0,1)),catalog_hash TEXT NOT NULL,created_at TEXT NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS learn_reading_positions(
        id TEXT PRIMARY KEY,source_id TEXT NOT NULL REFERENCES learn_reading_sources(id),ordinal INTEGER CHECK(ordinal>0),
        label TEXT NOT NULL,excerpt TEXT NOT NULL,excerpt_sha256 TEXT NOT NULL,
        UNIQUE(source_id,label),UNIQUE(source_id,ordinal))""",
    """CREATE TABLE IF NOT EXISTS learn_reading_authorizations(
        source_id TEXT NOT NULL REFERENCES learn_reading_sources(id),revision INTEGER NOT NULL CHECK(revision>=1),
        allowed INTEGER NOT NULL CHECK(allowed IN (0,1)),created_at TEXT NOT NULL,PRIMARY KEY(source_id,revision))""",
    """CREATE TABLE IF NOT EXISTS learn_reading_activities(
        id TEXT PRIMARY KEY,source_id TEXT NOT NULL REFERENCES learn_reading_sources(id),title TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>=1),created_at TEXT NOT NULL,updated_at TEXT NOT NULL)""",
    """CREATE TABLE IF NOT EXISTS learn_reading_events(
        id TEXT PRIMARY KEY,activity_id TEXT NOT NULL REFERENCES learn_reading_activities(id),revision INTEGER NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('progress','correction','note','question_status')),
        position_id TEXT REFERENCES learn_reading_positions(id),target_event_id TEXT REFERENCES learn_reading_events(id),
        payload_json TEXT NOT NULL,saved_at TEXT NOT NULL,UNIQUE(activity_id,revision))""",
    """CREATE TABLE IF NOT EXISTS learn_reading_requests(
        id TEXT PRIMARY KEY,operation TEXT NOT NULL,request_hash TEXT NOT NULL,result_json TEXT NOT NULL,created_at TEXT NOT NULL)""",
    """CREATE TRIGGER IF NOT EXISTS reading_event_scope BEFORE INSERT ON learn_reading_events
        WHEN (NEW.position_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM learn_reading_positions p
          JOIN learn_reading_activities a ON a.source_id=p.source_id WHERE p.id=NEW.position_id AND a.id=NEW.activity_id))
        OR (NEW.target_event_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM learn_reading_events e
          WHERE e.id=NEW.target_event_id AND e.activity_id=NEW.activity_id))
        BEGIN SELECT RAISE(ABORT,'Reading event source/activity mismatch'); END""",
    """CREATE TRIGGER IF NOT EXISTS reading_activity_identity BEFORE UPDATE OF id,source_id,title,created_at ON learn_reading_activities
        BEGIN SELECT RAISE(ABORT,'Reading activity source identity is retained'); END""",
]
for table in ("learn_reading_sources", "learn_reading_positions", "learn_reading_authorizations", "learn_reading_events", "learn_reading_requests"):
    for operation in ("UPDATE", "DELETE"):
        STATEMENTS.append(f"""CREATE TRIGGER IF NOT EXISTS retain_{table}_{operation.lower()} BEFORE {operation} ON {table}
            BEGIN SELECT RAISE(ABORT,'Reading history is append-only'); END""")


def migrate(con):
    con.execute("SAVEPOINT reading_storage")
    try:
        for statement in STATEMENTS:
            con.execute(statement)
        old = con.execute("SELECT version FROM learn_reading_features WHERE name='reading'").fetchone()
        if old and old[0] != 1:
            raise RuntimeError("Unsupported reading storage version; refusing downgrade.")
        con.execute("INSERT OR IGNORE INTO learn_reading_features VALUES('reading',1)")
        con.execute("RELEASE reading_storage")
    except BaseException:
        con.execute("ROLLBACK TO reading_storage")
        con.execute("RELEASE reading_storage")
        raise


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def digest(value):
    return hashlib.sha256(canonical(value).encode("utf8")).hexdigest()


def stamp():
    return datetime.now(timezone.utc).isoformat()


def optional_text(value, limit):
    if not isinstance(value, str) or len(value) > limit:
        raise ValueError("Provide text within the field limit.")
    if value:
        valid_text(value, limit)
    return value


class ReadingStore:
    def __init__(self, db):
        self.db = db

    def available(self):
        if not getattr(self.db, "reading_storage_enabled", False):
            raise RuntimeError("Local reading storage is not enabled on this shared-database host. A coordinated integration is required; no shared schema was changed.")

    def recommendation(self, identifier):
        self.available()
        valid_id(identifier)
        with self.db.connect() as con:
            return self._recommendation(con, identifier)

    @staticmethod
    def _recommendation(con, identifier):
        row = con.execute("SELECT id,run_id,title,source_title,source_url,publisher,published_date,source_metadata FROM learn_recommendations WHERE id=?", (identifier,)).fetchone()
        if not row:
            raise KeyError("Saved LEARN recommendation not found")
        return dict(row)

    @staticmethod
    def _authorization(con, identifier):
        row = con.execute("SELECT revision,allowed,created_at FROM learn_reading_authorizations WHERE source_id=? ORDER BY revision DESC LIMIT 1", (identifier,)).fetchone()
        if not row:
            raise RuntimeError("Reading source authorization is missing.")
        return dict(row)

    @staticmethod
    def _request(con, identifier, operation, data):
        valid_id(identifier)
        row = con.execute("SELECT * FROM learn_reading_requests WHERE id=?", (identifier,)).fetchone()
        if row:
            if row["operation"] != operation or row["request_hash"] != digest(data):
                raise BlockingIOError("Request identity belongs to different reading changes.")
            return json.loads(row["result_json"])
        return None

    @staticmethod
    def _remember(con, identifier, operation, data, result):
        con.execute("INSERT INTO learn_reading_requests VALUES(?,?,?,?,?)", (identifier, operation, digest(data), canonical(result), stamp()))

    def create(self, data):
        self.available()
        exact_fields(data, {"request_id", "source", "catalog", "catalog_complete", "allow_local", "activity_title"})
        if data["allow_local"] is not True:
            raise ValueError("Explicitly authorize local storage of this reading source and your reading records.")
        valid_text(data["activity_title"], 160)
        if type(data["catalog_complete"]) is not bool or not isinstance(data["catalog"], list) or len(data["catalog"]) > 2000:
            raise ValueError("Supply an ordered catalog of at most 2,000 positions, with an explicit completeness flag.")
        if data["catalog_complete"] and not data["catalog"]:
            raise ValueError("An empty catalog cannot establish the next unread position.")
        labels = set()
        for position in data["catalog"]:
            exact_fields(position, {"label", "excerpt"})
            valid_text(position["label"], 240)
            optional_text(position["excerpt"], 20000)
            if position["label"] in labels:
                raise ValueError("Use unambiguous, distinct catalog labels.")
            labels.add(position["label"])
        if sum(len(p["excerpt"]) for p in data["catalog"]) > 200000:
            raise ValueError("Optional source excerpts exceed the local storage request limit.")
        with self.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            replay = self._request(con, data["request_id"], "create", data)
            if replay:
                return {"activity": self._view(con, replay["activity_id"]), "replayed": True, **replay}
            source = data["source"]
            if not isinstance(source, dict):
                raise ValueError("Choose a saved recommendation or identify your own authorized source.")
            if source.get("type") == "recommendation":
                exact_fields(source, {"type", "recommendation_id"})
                valid_id(source["recommendation_id"])
                citation = self._recommendation(con, source["recommendation_id"])
                title, reference, edition = citation["source_title"], citation["source_url"], ""
                recommendation_id = source["recommendation_id"]
                identity = {"type": "recommendation", "id": recommendation_id}
            elif source.get("type") == "manual":
                exact_fields(source, {"type", "title", "reference", "edition"})
                valid_text(source["title"], 240)
                valid_text(source["reference"], 2000)
                optional_text(source["edition"], 500)
                title, reference, edition = source["title"], source["reference"], source["edition"]
                recommendation_id, citation, identity = None, {"entered_by": "user"}, source
            else:
                raise ValueError("Unsupported reading source type.")
            source_hash = digest(identity)
            catalog_hash = digest({"positions": data["catalog"], "complete": data["catalog_complete"]})
            old = con.execute("SELECT * FROM learn_reading_sources WHERE identity_hash=?", (source_hash,)).fetchone()
            if old:
                if old["catalog_hash"] != catalog_hash:
                    raise BlockingIOError("This source already has a different retained catalog. Open its existing activity; use a distinct edition/reference for different material.")
                source_id = old["id"]
                if not self._authorization(con, source_id)["allowed"]:
                    raise BlockingIOError("Reauthorize the existing reading source before starting another activity.")
            else:
                source_id = str(uuid.uuid4())
                con.execute("INSERT INTO learn_reading_sources VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                            (source_id, source_hash, source["type"], recommendation_id, title, reference, edition,
                             canonical(citation), int(data["catalog_complete"]), catalog_hash, stamp()))
                con.execute("INSERT INTO learn_reading_authorizations VALUES(?,1,1,?)", (source_id, stamp()))
                for index, position in enumerate(data["catalog"], 1):
                    con.execute("INSERT INTO learn_reading_positions VALUES(?,?,?,?,?,?)",
                                (str(uuid.uuid4()), source_id, index, position["label"], position["excerpt"],
                                 hashlib.sha256(position["excerpt"].encode("utf8")).hexdigest()))
            identifier = str(uuid.uuid4())
            con.execute("INSERT INTO learn_reading_activities VALUES(?,?,?,1,?,?)", (identifier, source_id, data["activity_title"], stamp(), stamp()))
            result = {"activity_id": identifier, "applied_revision": 1}
            self._remember(con, data["request_id"], "create", data, result)
            return {"activity": self._view(con, identifier), "replayed": False, **result}

    def list(self):
        self.available()
        with self.db.connect() as con:
            con.execute("BEGIN")
            ids = [r[0] for r in con.execute("SELECT id FROM learn_reading_activities ORDER BY updated_at DESC,id")]
            return [self._view(con, identifier, history=False) for identifier in ids]

    def get(self, identifier):
        self.available()
        valid_id(identifier)
        with self.db.connect() as con:
            con.execute("BEGIN")
            return self._view(con, identifier)

    def export(self):
        self.available()
        with self.db.connect() as con:
            con.execute("BEGIN")
            ids = [r[0] for r in con.execute("SELECT id FROM learn_reading_activities ORDER BY created_at,id")]
            return [self._view(con, identifier) for identifier in ids]

    def _view(self, con, identifier, history=True):
        row = con.execute("SELECT * FROM learn_reading_activities WHERE id=?", (identifier,)).fetchone()
        if not row:
            raise KeyError("Reading activity not found")
        result = dict(row)
        source = dict(con.execute("SELECT * FROM learn_reading_sources WHERE id=?", (row["source_id"],)).fetchone())
        source["citation"] = json.loads(source.pop("citation_json"))
        source["authorization"] = self._authorization(con, source["id"])
        source["catalog_authority"] = "User-supplied source order and completeness; not externally verified."
        positions = [dict(p) for p in con.execute("SELECT * FROM learn_reading_positions WHERE source_id=? ORDER BY ordinal IS NULL,ordinal,label,id", (source["id"],))]
        events = []
        for event in con.execute("SELECT * FROM learn_reading_events WHERE activity_id=? ORDER BY revision", (identifier,)):
            decoded = dict(event)
            decoded["data"] = json.loads(decoded.pop("payload_json"))
            events.append(decoded)
        progress = {p["id"]: {**p, "read": False, "discussed": False, "last_event_id": None, "read_revision": None} for p in positions}
        notes, questions = [], {}
        for event in events:
            value, kind = event["data"], event["kind"]
            if kind in ("progress", "correction"):
                if kind == "correction":
                    previous = next(e for e in events if e["id"] == event["target_event_id"])
                    progress[previous["position_id"]].update(read=False, discussed=False, read_revision=None, last_event_id=event["id"])
                position = progress[event["position_id"]]
                position["last_event_id"] = event["id"]
                if kind == "correction":
                    position.update(read=value["read"], discussed=value["discussed"],
                                    read_revision=event["revision"] if value["read"] else None)
                else:
                    if value["read"]:
                        position.update(read=True, read_revision=event["revision"])
                    if value["discussed"]:
                        position["discussed"] = True
            elif kind == "note":
                note = {**event, "text": value["text"], "note_kind": value["note_kind"], "resolved": False}
                notes.append(note)
                if value["note_kind"] == "question":
                    questions[event["id"]] = note
            elif kind == "question_status":
                questions[event["target_event_id"]]["resolved"] = value["resolved"]
        confirmed = [p for p in progress.values() if p["read"]]
        last_read = max(confirmed, key=lambda p: p["read_revision"], default=None)
        listed = [p for p in progress.values() if p["ordinal"] is not None]
        unread = next((p for p in listed if not p["read"]), None)
        result.update(source=source, positions=list(progress.values()), notes=notes,
                      unresolved_questions=[q for q in questions.values() if not q["resolved"]],
                      last_confirmed_position=last_read,
                      next_unread=unread if source["catalog_complete"] else None,
                      next_known_listed=unread,
                      next_notice=("Next unread is determined only within your supplied complete ordered catalog."
                                   if source["catalog_complete"] and unread else
                                   "All positions in your supplied complete catalog are explicitly confirmed read."
                                   if source["catalog_complete"] else
                                   "Exact next unread is unknown: the source has no confirmed complete ordered catalog."),
                      history=events if history else [],
                      authorization_history=[dict(r) for r in con.execute("SELECT * FROM learn_reading_authorizations WHERE source_id=? ORDER BY revision", (source["id"],))] if history else [])
        return result

    @staticmethod
    def _position(con, source_id, selected):
        exact_fields(selected, {"id", "label"})
        if selected["id"] is not None:
            valid_id(selected["id"])
            if selected["label"] is not None:
                raise ValueError("Use the retained position identity without a replacement label.")
            row = con.execute("SELECT * FROM learn_reading_positions WHERE id=? AND source_id=?", (selected["id"], source_id)).fetchone()
            if not row:
                raise ValueError("Selected position does not belong to this source.")
            return row["id"]
        valid_text(selected["label"], 240)
        identifier = str(uuid.uuid5(uuid.NAMESPACE_URL, source_id + "\n" + selected["label"]))
        old = con.execute("SELECT id FROM learn_reading_positions WHERE source_id=? AND label=?", (source_id, selected["label"])).fetchone()
        if old:
            return old["id"]
        source = con.execute("SELECT catalog_complete FROM learn_reading_sources WHERE id=?", (source_id,)).fetchone()
        if source["catalog_complete"]:
            raise ValueError("This position is outside the retained complete catalog; do not infer or invent missing material.")
        con.execute("INSERT INTO learn_reading_positions VALUES(?,?,NULL,?,'',?)",
                    (identifier, source_id, selected["label"], hashlib.sha256(b"").hexdigest()))
        return identifier

    def record(self, identifier, data):
        self.available()
        valid_id(identifier)
        common = {"request_id", "revision", "authorization_revision", "kind"}
        fields = {"progress": {"position", "read", "discussed"}, "correction": {"position", "read", "discussed", "target_event_id", "reason"},
                  "note": {"position", "note_kind", "text"}, "question_status": {"question_id", "resolved", "reason"}}
        if not isinstance(data, dict) or not isinstance(data.get("kind"), str) or data["kind"] not in fields:
            raise ValueError("Choose an explicit reading confirmation, correction, note or question update.")
        exact_fields(data, common | fields[data["kind"]])
        valid_revision(data["revision"])
        valid_revision(data["authorization_revision"])
        kind = data["kind"]
        if kind in ("progress", "correction"):
            if type(data["read"]) is not bool or type(data["discussed"]) is not bool:
                raise ValueError("Confirm reading and discussion separately.")
            if kind == "progress" and not (data["read"] or data["discussed"]):
                raise ValueError("Opening or displaying material does not confirm reading or discussion.")
        if kind == "correction":
            valid_id(data["target_event_id"])
            valid_text(data["reason"], 2000)
        if kind == "note":
            if data["note_kind"] not in ("note", "question", "reflection"):
                raise ValueError("Choose note, question or reflection.")
            valid_text(data["text"], 10000)
        if kind == "question_status":
            valid_id(data["question_id"])
            if type(data["resolved"]) is not bool:
                raise ValueError("Question status requires explicit confirmation.")
            optional_text(data["reason"], 2000)
        with self.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            replay = self._request(con, data["request_id"], "record:" + identifier, data)
            if replay:
                return {"activity": self._view(con, identifier), "replayed": True, **replay}
            view = self._view(con, identifier)
            auth = view["source"]["authorization"]
            if not auth["allowed"] or auth["revision"] != data["authorization_revision"]:
                raise BlockingIOError("Reading source permission changed. Review it before saving new records.")
            if view["revision"] != data["revision"]:
                raise BlockingIOError("Reading history changed elsewhere. Keep your text and reopen the current activity before retrying.")
            target, position_id = None, None
            if kind == "correction":
                target = next((e for e in view["history"] if e["id"] == data["target_event_id"] and e["kind"] in ("progress", "correction")), None)
                state = next((p for p in view["positions"] if target and p["id"] == target["position_id"]), None)
                if not state or state["last_event_id"] != target["id"]:
                    raise BlockingIOError("That progress event was already corrected or superseded. Review the current record.")
            if kind == "question_status":
                target = next((e for e in view["history"] if e["id"] == data["question_id"] and e["kind"] == "note" and e["data"]["note_kind"] == "question"), None)
                if target is None:
                    raise ValueError("Select an actual saved question in this activity.")
            if kind in ("progress", "correction") or kind == "note" and data["position"] is not None:
                position_id = self._position(con, view["source_id"], data["position"])
            event_id = str(uuid.uuid4())
            payload = {k: data[k] for k in fields[kind] if k not in {"position", "target_event_id", "question_id"}}
            revision = view["revision"] + 1
            con.execute("INSERT INTO learn_reading_events VALUES(?,?,?,?,?,?,?,?)",
                        (event_id, identifier, revision, kind, position_id, target["id"] if target else None, canonical(payload), stamp()))
            if not con.execute("UPDATE learn_reading_activities SET revision=?,updated_at=? WHERE id=? AND revision=?",
                               (revision, stamp(), identifier, view["revision"])).rowcount:
                raise BlockingIOError("Reading revision changed.")
            result = {"activity_id": identifier, "event_id": event_id, "applied_revision": revision}
            self._remember(con, data["request_id"], "record:" + identifier, data, result)
            return {"activity": self._view(con, identifier), "replayed": False, **result}

    def authorize(self, source_id, data):
        self.available()
        valid_id(source_id)
        exact_fields(data, {"request_id", "revision", "allowed"})
        valid_revision(data["revision"])
        if type(data["allowed"]) is not bool:
            raise ValueError("Choose whether to allow local reading records.")
        with self.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            replay = self._request(con, data["request_id"], "authorize:" + source_id, data)
            if replay:
                return self._authorization(con, source_id)
            auth = self._authorization(con, source_id)
            if auth["revision"] != data["revision"]:
                raise BlockingIOError("Reading permission changed. Reopen before updating it.")
            con.execute("INSERT INTO learn_reading_authorizations VALUES(?,?,?,?)", (source_id, auth["revision"] + 1, int(data["allowed"]), stamp()))
            self._remember(con, data["request_id"], "authorize:" + source_id, data, {"source_id": source_id, "revision": auth["revision"] + 1})
            return self._authorization(con, source_id)
