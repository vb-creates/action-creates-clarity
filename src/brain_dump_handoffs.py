"""Source-side consent packets only. No destination, provider or ingestion calls."""

import hashlib
import json
import re


MAX_MESSAGES = 64
MAX_PACKET_BYTES = 64000
TABLES = {
    "brain_dump_handoff_packets": ("id", "conversation_id", "destination", "selection", "payload", "digest", "evidence_epoch", "created_at"),
    "brain_dump_handoff_reviews": ("handoff_id", "revision", "action", "consent", "created_at"),
}
ELIGIBLE = (" FROM conversation_sessions c JOIN brain_dump_threads b ON b.conversation_id=c.id "
            "WHERE b.version=2 AND c.purpose='daily_brain_dump' AND c.project_id IS NULL "
            "AND c.final_session_id IS NULL AND c.status IN ('active','thinking','response_failed')")
DDL = (
    "CREATE TABLE brain_dump_handoff_packets (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES brain_dump_threads(conversation_id), "
    "destination TEXT NOT NULL CHECK(destination IN ('learn','build')), selection TEXT NOT NULL, payload TEXT NOT NULL, "
    "digest TEXT NOT NULL, evidence_epoch TEXT NOT NULL, created_at TEXT NOT NULL)",
    "CREATE TABLE brain_dump_handoff_reviews (handoff_id TEXT NOT NULL REFERENCES brain_dump_handoff_packets(id), "
    "revision INTEGER NOT NULL CHECK(revision>0), action TEXT NOT NULL CHECK(action IN ('approve','reject','cancel','revoke')), "
    "consent INTEGER NOT NULL CHECK(consent IN (0,1)), created_at TEXT NOT NULL, PRIMARY KEY(handoff_id,revision))",
    *[f"CREATE TRIGGER {table}_no_{action.lower()} BEFORE {action} ON {table} "
      "BEGIN SELECT RAISE(ABORT, 'Handoff history is append-only'); END"
      for table in TABLES for action in ("UPDATE", "DELETE")],
)


def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"))


def digest(value):
    return hashlib.sha256(canonical(value).encode("utf-8")).hexdigest()


def available(con):
    present = {row[0] for row in con.execute("SELECT name FROM sqlite_master WHERE type='table' AND name IN (?,?)", tuple(TABLES))}
    if not present:
        return False
    if present != set(TABLES) or any(tuple(row[1] for row in con.execute(f"PRAGMA table_info({table})")) != columns
                                   for table, columns in TABLES.items()):
        raise BlockingIOError("Handoff storage is incompatible or incomplete. No history was reset.")
    return True


def ensure_storage(con):
    # Opt-in, feature-local DDL inside the caller's transaction. Never a global
    # schema version or startup migration against an existing/shared database.
    if not available(con):
        for sql in DDL:
            con.execute(sql)


def evidence_epoch(con):
    """Opaque freshness fence, not cross-thread content imported into the packet.

    Any eligible V2 user append or discovery review requires a fresh preview.
    This intentionally over-invalidates rather than guessing correction meaning.
    """
    checksum = hashlib.sha256()
    for row in con.execute(
        "SELECT t.id,t.conversation_id,t.sequence,t.created_at FROM conversation_turns t "
        "JOIN conversation_sessions c ON c.id=t.conversation_id JOIN brain_dump_threads b ON b.conversation_id=c.id "
        "WHERE b.version=2 AND c.purpose='daily_brain_dump' AND c.project_id IS NULL AND c.final_session_id IS NULL "
        "AND c.status IN ('active','thinking','response_failed') AND t.speaker='user' ORDER BY t.id",
    ):
        checksum.update(canonical(list(row)).encode("utf-8"))
    checksum.update(str(con.execute("SELECT COUNT(*) FROM brain_dump_discovery_reviews").fetchone()[0]).encode("ascii"))
    return checksum.hexdigest()


def selection_request(data):
    if not isinstance(data, dict) or set(data) != {"id", "destination", "selection"}:
        raise ValueError("Provide a handoff ID, destination and selection only.")
    if not isinstance(data["id"], str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", data["id"]):
        raise ValueError("Invalid handoff ID.")
    if not isinstance(data["destination"], str) or data["destination"] not in {"learn", "build"}:
        raise ValueError("Choose LEARN or BUILD.")
    selection = data["selection"]
    if not isinstance(selection, dict):
        raise ValueError("Choose saved user messages.")
    if selection == {"mode": "conversation"}:
        return selection
    if set(selection) != {"mode", "turn_ids"} or selection["mode"] != "messages":
        raise ValueError("Choose the conversation's user messages or specific saved messages.")
    ids = selection["turn_ids"]
    if (not isinstance(ids, list) or not 1 <= len(ids) <= MAX_MESSAGES
            or any(not isinstance(item, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", item) for item in ids)
            or len(set(ids)) != len(ids)):
        raise ValueError("Select 1 to 64 distinct saved user messages.")
    return {"mode": "messages", "turn_ids": sorted(ids)}


def source_messages(con, conversation_id, selection):
    rows = con.execute("SELECT id,sequence,text,input_method,created_at FROM conversation_turns "
                       "WHERE conversation_id=? AND speaker='user' ORDER BY sequence", (conversation_id,))
    selected = []
    for row in rows:
        if selection["mode"] == "messages" and row["id"] not in selection["turn_ids"]:
            continue
        selected.append({"conversation_id": conversation_id, "turn_id": row["id"], "sequence": row["sequence"],
                         "created_at": row["created_at"], "input_method": row["input_method"], "speaker": "user",
                         "text": row["text"], "text_start": 0, "text_end": len(row["text"]),
                         "provenance": "user_report_not_confirmed_decision"})
        if len(selected) > MAX_MESSAGES:
            raise ValueError("This conversation is too large for one handoff. Select specific saved messages.")
    if not selected or selection["mode"] == "messages" and len(selected) != len(selection["turn_ids"]):
        raise ValueError("Select actual saved user messages from this Brain Dump only.")
    return selected


def packet_row(con, conversation_id, identity):
    if not available(con):
        raise KeyError("Handoff not found")
    row = con.execute("SELECT * FROM brain_dump_handoff_packets WHERE id=? AND conversation_id=?", (identity, conversation_id)).fetchone()
    if not row:
        raise KeyError("Handoff not found")
    return row


def get(con, conversation_id, identity):
    row = packet_row(con, conversation_id, identity)
    payload = json.loads(row["payload"])
    if (not isinstance(payload, dict) or digest(payload) != row["digest"] or payload.get("id") != identity
            or payload.get("format_version") != 1 or payload.get("conversation_id") != conversation_id
            or payload.get("destination") != row["destination"] or not isinstance(payload.get("sources"), list)
            or not 1 <= len(payload["sources"]) <= MAX_MESSAGES
            or any(not isinstance(item, dict) or not isinstance(item.get("turn_id"), str) for item in payload["sources"])):
        raise BlockingIOError("The saved preview could not be verified. No use is authorized.")
    parent = con.execute("SELECT id,created_at FROM conversation_sessions WHERE id IN (SELECT c.id" + ELIGIBLE + ") AND id=?", (conversation_id,)).fetchone()
    if not parent:
        raise KeyError("Brain Dump source not available")
    try:
        sources = source_messages(con, conversation_id, {"mode": "messages", "turn_ids": [item["turn_id"] for item in payload["sources"]]})
    except ValueError:
        raise BlockingIOError("A selected source is unavailable. No use is authorized.") from None
    if sources != payload["sources"] or parent["created_at"] != payload["conversation_created_at"]:
        raise BlockingIOError("The saved source could not be verified. No use is authorized.")
    reviews = [dict(item) for item in con.execute("SELECT revision,action,consent,created_at FROM brain_dump_handoff_reviews WHERE handoff_id=? ORDER BY revision", (identity,))]
    latest = reviews[-1] if reviews else None
    status = {"approve": "approved", "reject": "rejected", "cancel": "cancelled", "revoke": "revoked"}.get(latest["action"] if latest else None, "preview")
    fresh = row["evidence_epoch"] == evidence_epoch(con)
    return {**payload, "preview_digest": row["digest"], "revision": latest["revision"] if latest else 0,
            "status": status, "fresh": fresh, "history": reviews,
            "effective_status": "needs_new_preview" if status in {"preview", "approved"} and not fresh else status,
            "integration_status": "not_connected", "destination_activity_id": None,
            "ready_for_destination": False, "consent_scope": "selected_local_source_only_no_provider_or_execution"}


def create(con, conversation_id, data, stamp):
    selection = selection_request(data)
    if available(con):
        prior = con.execute("SELECT conversation_id,destination,selection FROM brain_dump_handoff_packets WHERE id=?", (data["id"],)).fetchone()
        if prior:
            if (prior["conversation_id"], prior["destination"], prior["selection"]) != (conversation_id, data["destination"], canonical(selection)):
                raise ValueError("That handoff ID already belongs to a different selection or destination.")
            return get(con, conversation_id, data["id"])
    sources = source_messages(con, conversation_id, selection)
    parent = con.execute("SELECT created_at FROM conversation_sessions WHERE id=?", (conversation_id,)).fetchone()
    payload = {"format_version": 1, "source_kind": "brain_dump_v2_user_messages", "id": data["id"],
               "conversation_id": conversation_id, "conversation_created_at": parent["created_at"],
               "destination": data["destination"], "selection": selection, "sources": sources, "created_at": stamp}
    if len(canonical(payload).encode("utf-8")) > MAX_PACKET_BYTES:
        raise ValueError("The selected text is too large. Select fewer messages; no text has been shortened.")
    ensure_storage(con)
    con.execute("INSERT INTO brain_dump_handoff_packets VALUES(?,?,?,?,?,?,?,?)",
                (data["id"], conversation_id, data["destination"], canonical(selection), canonical(payload), digest(payload), evidence_epoch(con), stamp))
    return get(con, conversation_id, data["id"])


def review(con, conversation_id, identity, data, stamp):
    if (not isinstance(data, dict) or set(data) != {"revision", "action", "preview_digest", "consent"}
            or type(data["revision"]) is not int or not 0 <= data["revision"] <= 2147483647
            or not isinstance(data["action"], str) or data["action"] not in {"approve", "reject", "cancel", "revoke"}
            or type(data["consent"]) is not bool or data["consent"] != (data["action"] == "approve")
            or not isinstance(data["preview_digest"], str)):
        raise ValueError("Provide a revision, preview digest, decision and explicit consent only for approval.")
    packet = get(con, conversation_id, identity)
    if data["preview_digest"] != packet["preview_digest"]:
        raise BlockingIOError("This is not the preview you reviewed. Open the saved preview again.")
    # Lost-response replays are idempotent; an intervening decision always wins.
    if (packet["revision"] == data["revision"] + 1 and packet["history"][-1]["action"] == data["action"]):
        return packet
    if packet["revision"] != data["revision"]:
        raise BlockingIOError("This handoff changed. Reload it before deciding.")
    allowed = {"preview": {"approve", "reject", "cancel"}, "approved": {"revoke"}}
    if data["action"] not in allowed.get(packet["status"], set()):
        raise BlockingIOError("Create a new preview to change this selection or decision.")
    if data["action"] == "approve" and not packet["fresh"]:
        raise BlockingIOError("New Brain Dump evidence or a discovery review was saved. Create and review a new preview first.")
    con.execute("INSERT INTO brain_dump_handoff_reviews VALUES(?,?,?,?,?)",
                (identity, data["revision"] + 1, data["action"], int(data["consent"]), stamp))
    return get(con, conversation_id, identity)


def listing(con, conversation_id, limit=10, offset=0):
    if type(limit) is not int or not 1 <= limit <= 20 or type(offset) is not int or not 0 <= offset <= 2147483647:
        raise ValueError("Use a limit from 1 to 20 and a nonnegative offset.")
    if not available(con):
        return {"handoffs": [], "total": 0, "limit": limit, "offset": offset}
    ids = con.execute("SELECT id FROM brain_dump_handoff_packets WHERE conversation_id=? ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?", (conversation_id, limit, offset)).fetchall()
    return {"handoffs": [get(con, conversation_id, item["id"]) for item in ids],
            "total": con.execute("SELECT COUNT(*) FROM brain_dump_handoff_packets WHERE conversation_id=?", (conversation_id,)).fetchone()[0],
            "limit": limit, "offset": offset}
