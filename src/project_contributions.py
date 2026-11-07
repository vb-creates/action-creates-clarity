"""Owner-local business proposals and append-only founder reviews. No implicit DDL."""
from contextlib import nullcontext
import copy
import json
import re
from datetime import datetime, timezone

from .owner_config import digest
from .connected_context_security import validate_connected_text

TABLES = frozenset({"project_context_features", "project_contributions", "project_contribution_reviews"})
WRITABLE = TABLES - {"project_context_features"}
KINDS = {"decision", "task", "progress", "business_stage", "business_fact"}
SCHEMA = (
    "CREATE TABLE project_context_features(name TEXT PRIMARY KEY, version INTEGER NOT NULL)",
    "INSERT INTO project_context_features VALUES('contributions',1)",
    "CREATE TABLE project_contributions(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, source_id TEXT NOT NULL, "
    "source_kind TEXT NOT NULL, source_project_id TEXT NOT NULL, source_revision INTEGER NOT NULL, "
    "kind TEXT NOT NULL CHECK(kind IN ('decision','task','progress','business_stage','business_fact')), "
    "title TEXT NOT NULL, text TEXT NOT NULL, source_record TEXT NOT NULL, payload_sha256 TEXT NOT NULL, "
    "reported_at TEXT NOT NULL, received_at TEXT NOT NULL)",
    "CREATE TABLE project_contribution_reviews(contribution_id TEXT NOT NULL REFERENCES project_contributions(id), "
    "revision INTEGER NOT NULL CHECK(revision>0), action TEXT NOT NULL CHECK(action IN ('accept','edit','reject','revoke')), "
    "wording TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(contribution_id,revision))",
    *[f"CREATE TRIGGER {table}_no_{action.lower()} BEFORE {action} ON {table} "
      "BEGIN SELECT RAISE(ABORT,'Business proposal and review history is append-only'); END"
      for table in ("project_contributions", "project_contribution_reviews") for action in ("UPDATE", "DELETE")],
)


def stamp():
    return datetime.now(timezone.utc).isoformat()


def date(value):
    if not isinstance(value, str) or len(value) > 64:
        raise ValueError("Use an original aware source timestamp.")
    result = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if result.tzinfo is None:
        raise ValueError("Source timestamps need a timezone.")
    return result


def identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", value):
        raise ValueError("Use an explicit record identity.")
    return value


def words(value, maximum=4000):
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= maximum or len(value) > maximum:
        raise ValueError("Provide bounded original wording.")
    validate_connected_text(value)
    return value


def installed(con):
    present = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")} & TABLES
    if not present:
        return False
    if present != TABLES:
        raise RuntimeError("Business context storage is incomplete; no migration was attempted.")
    row = con.execute("SELECT version FROM project_context_features WHERE name='contributions'").fetchone()
    if not row or row[0] != 1:
        raise RuntimeError("Unsupported business context storage.")
    return True


def install_schema(con):
    """Explicit fixture/future approved migration only. Never called by startup/routes."""
    if not installed(con):
        if con.execute("PRAGMA user_version").fetchone()[0] != 9:
            raise RuntimeError("Only the reviewed schema-v9 owner contract is supported.")
        con.execute("SAVEPOINT project_context_install")
        try:
            for sql in SCHEMA:
                con.execute(sql)
            con.execute("RELEASE project_context_install")
        except BaseException:
            con.execute("ROLLBACK TO project_context_install")
            con.execute("RELEASE project_context_install")
            raise


class ProjectContributions:
    def __init__(self, owner, project_id):
        self.owner, self.project_id = owner, identifier(project_id)

    def require(self, con, *, write=False):
        if self.owner.role != "native" or not installed(con):
            raise PermissionError("Select the native owner with approved business context storage.")
        if write and "project_context_write" not in self.owner.permissions:
            raise PermissionError("A separate project-context write scope is required.")

    def get_in(self, con, identity):
        row = con.execute("SELECT * FROM project_contributions WHERE id=? AND project_id=?", (identity, self.project_id)).fetchone()
        if not row:
            raise KeyError("No proposal in this owner/project.")
        value = dict(row)
        value["source_record"] = json.loads(value["source_record"])
        reviews = [dict(r) for r in con.execute(
            "SELECT revision,action,wording,created_at FROM project_contribution_reviews WHERE contribution_id=? ORDER BY revision DESC LIMIT 20", (identity,))][::-1]
        latest = reviews[-1] if reviews else None
        value.update(revision=latest["revision"] if latest else 0, reviews=reviews,
                     status={"accept": "accepted", "edit": "accepted", "reject": "rejected", "revoke": "revoked"}.get(latest["action"] if latest else None, "proposed"),
                     wording=latest["wording"] if latest else value["text"], reviewed_at=latest["created_at"] if latest else None,
                     verification="connector_reported", execution_authorized=False)
        return value

    def get(self, identity):
        with self.owner.db.connect(readonly=True) as con:
            self.require(con)
            return self.get_in(con, identifier(identity))

    def listing(self):
        with self.owner.db.connect(readonly=True) as con:
            self.require(con)
            ids = [r[0] for r in con.execute("SELECT id FROM project_contributions WHERE project_id=? ORDER BY received_at DESC,id DESC LIMIT 50", (self.project_id,))]
            total = con.execute("SELECT COUNT(*) FROM project_contributions WHERE project_id=?", (self.project_id,)).fetchone()[0]
            return {"project_id": self.project_id, "proposals": [self.get_in(con, i) for i in ids], "omitted": max(0, total - len(ids))}

    def submit(self, source, packet, *, now=None, check_authorization=lambda: None, connection=None):
        now = now or stamp()
        if not isinstance(packet, dict) or set(packet) != {"id", "kind", "title", "text", "source_record", "reported_at"}:
            raise ValueError("Submit proposal wording and source locators only; review decisions belong to the user.")
        identity = identifier(packet["id"])
        if packet["kind"] not in KINDS:
            raise ValueError("Unknown proposal kind.")
        words(packet["title"], 160); words(packet["text"])
        if date(packet["reported_at"]) > date(now):
            raise ValueError("A source report cannot be future-dated.")
        origin = packet["source_record"]
        if not isinstance(origin, dict) or set(origin) != {"thread_id", "turn_id", "item_id"}:
            raise ValueError("Retain actual source locators; unknown identifiers must be null.")
        for value in origin.values():
            if value is not None:
                identifier(value)
        body = {**copy.deepcopy(packet), "source_id": source["id"], "source_kind": source["kind"],
                "source_project_id": source["project_id"], "source_revision": source["authorization_revision"],
                "project_id": self.project_id}
        checksum = digest(body)
        with (self.owner.db.connect() if connection is None else nullcontext(connection)) as con:
            self.require(con, write=True)
            if connection is None:
                con.execute("BEGIN IMMEDIATE")
            check_authorization()
            old = con.execute("SELECT payload_sha256 FROM project_contributions WHERE id=?", (identity,)).fetchone()
            if old:
                if old[0] != checksum:
                    raise BlockingIOError("This proposal ID already belongs to different content or source authority.")
                return self.get_in(con, identity)
            con.execute("INSERT INTO project_contributions VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)", (
                identity, self.project_id, source["id"], source["kind"], source["project_id"], source["authorization_revision"],
                packet["kind"], packet["title"], packet["text"], json.dumps(origin, sort_keys=True), checksum, packet["reported_at"], now))
            check_authorization()
            return self.get_in(con, identity)

    def review(self, identity, data, *, now=None, connection=None):
        if (not isinstance(data, dict) or set(data) != {"revision", "payload_sha256", "action", "wording"}
                or type(data["revision"]) is not int or data["revision"] < 0
                or data["action"] not in {"accept", "edit", "reject", "revoke"}):
            raise ValueError("Review this exact proposal revision and digest.")
        words(data["wording"])
        with (self.owner.db.connect() if connection is None else nullcontext(connection)) as con:
            self.require(con, write=True)
            if connection is None:
                con.execute("BEGIN IMMEDIATE")
            current = self.get_in(con, identifier(identity))
            if current["payload_sha256"] != data["payload_sha256"]:
                raise BlockingIOError("Proposal content changed; review it again.")
            if current["revision"] == data["revision"] + 1 and current["reviews"][-1]["action"] == data["action"] and current["wording"] == data["wording"]:
                return current
            if current["revision"] != data["revision"]:
                raise BlockingIOError("Another review was saved; reload without losing your wording.")
            if data["action"] == "accept" and data["wording"] != current["wording"]:
                raise ValueError("Use edit to accept changed wording.")
            if data["action"] == "revoke" and current["status"] != "accepted":
                raise ValueError("Only accepted proposals can be revoked.")
            con.execute("INSERT INTO project_contribution_reviews VALUES(?,?,?,?,?)",
                        (identity, data["revision"] + 1, data["action"], data["wording"], now or stamp()))
            return self.get_in(con, identity)

    def context(self, sources, limit):
        values = self.listing()
        accepted = [p for p in values["proposals"] if p["status"] == "accepted" and p["source_id"] in sources
                    and p["source_revision"] == sources[p["source_id"]]["authorization_revision"]
                    and p["source_kind"] == sources[p["source_id"]]["kind"]
                    and p["source_project_id"] == sources[p["source_id"]]["project_id"]]
        # External readers receive reviewed wording, never an edited-away original
        # or an unreviewed title. Originals remain available in the founder view.
        fields = {"id", "project_id", "source_id", "source_kind", "source_project_id", "source_revision", "kind",
                  "source_record", "payload_sha256", "reported_at", "received_at", "revision", "status", "wording",
                  "reviewed_at", "verification", "execution_authorized"}
        selected = [{k: copy.deepcopy(v) for k, v in p.items() if k in fields} | {"review": p["reviews"][-1]}
                    for p in accepted[:limit]]
        return {"project_id": self.project_id, "records": selected,
                "omitted": values["omitted"] + max(0, len(accepted) - limit),
                "interpretation": "Only founder-reviewed wording. Progress and business facts remain reported; accepted tasks do not authorize execution."}
