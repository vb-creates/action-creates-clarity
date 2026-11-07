"""V2-only proposal/review ledger. No inferred profile or legacy memory writes."""

import json


SCHEMA = """
CREATE TABLE IF NOT EXISTS brain_dump_discoveries (
    id TEXT PRIMARY KEY,
    conversation_id TEXT NOT NULL REFERENCES brain_dump_threads(conversation_id),
    response_turn_id TEXT NOT NULL UNIQUE REFERENCES conversation_turns(id),
    statement TEXT NOT NULL CHECK(length(statement) BETWEEN 1 AND 500),
    sources TEXT NOT NULL,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS brain_dump_discovery_reviews (
    discovery_id TEXT NOT NULL REFERENCES brain_dump_discoveries(id),
    revision INTEGER NOT NULL CHECK(revision>0),
    action TEXT NOT NULL CHECK(action IN ('confirm','reject','correct','reopen')),
    status TEXT NOT NULL CHECK(status IN ('tentative','confirmed','rejected')),
    wording TEXT NOT NULL CHECK(length(wording) BETWEEN 1 AND 500),
    created_at TEXT NOT NULL,
    PRIMARY KEY(discovery_id,revision)
);
CREATE TRIGGER IF NOT EXISTS brain_dump_discovery_no_update BEFORE UPDATE ON brain_dump_discoveries
BEGIN SELECT RAISE(ABORT, 'Original discoveries cannot be overwritten'); END;
CREATE TRIGGER IF NOT EXISTS brain_dump_discovery_no_delete BEFORE DELETE ON brain_dump_discoveries
BEGIN SELECT RAISE(ABORT, 'Discovery history cannot be deleted'); END;
CREATE TRIGGER IF NOT EXISTS brain_dump_review_no_update BEFORE UPDATE ON brain_dump_discovery_reviews
BEGIN SELECT RAISE(ABORT, 'Review history cannot be overwritten'); END;
CREATE TRIGGER IF NOT EXISTS brain_dump_review_no_delete BEFORE DELETE ON brain_dump_discovery_reviews
BEGIN SELECT RAISE(ABORT, 'Review history cannot be deleted'); END;
"""


def epoch(con):
    return con.execute("SELECT COUNT(*) FROM brain_dump_discovery_reviews").fetchone()[0]


def parse_review(raw):
    def unique(pairs):
        value = {}
        for key, item in pairs:
            if key in value:
                raise ValueError("Duplicate review fields are not allowed.")
            value[key] = item
        return value
    return json.loads(raw, object_pairs_hook=unique)


def validate_sources(con, sources):
    """Resolve exact user excerpts from valid V2 threads in this database only."""
    if not isinstance(sources, list) or not 1 <= len(sources) <= 2:
        raise ValueError("A discovery needs one or two original user sources.")
    seen = set()
    for source in sources:
        if not isinstance(source, dict) or set(source) != {"conversation_id", "turn_id", "quote", "text_start", "text_end"}:
            raise ValueError("Invalid discovery source fields.")
        if any(not isinstance(source[key], str) for key in ("conversation_id", "turn_id", "quote")):
            raise ValueError("Invalid discovery source text.")
        start, end = source["text_start"], source["text_end"]
        if type(start) is not int or type(end) is not int or not 0 <= start < end or not 1 <= len(source["quote"]) <= 600:
            raise ValueError("Invalid discovery source offsets.")
        row = con.execute(
            "SELECT t.text FROM conversation_turns t JOIN brain_dump_threads b ON b.conversation_id=t.conversation_id "
            "JOIN conversation_sessions c ON c.id=b.conversation_id WHERE t.id=? AND c.id=? AND t.speaker='user' "
            "AND b.version=2 AND c.purpose='daily_brain_dump' AND c.project_id IS NULL AND c.final_session_id IS NULL",
            (source["turn_id"], source["conversation_id"]),
        ).fetchone()
        identity = (source["turn_id"], start, end)
        if not row or row["text"][start:end] != source["quote"] or identity in seen:
            raise ValueError("Discovery sources must be distinct exact V2 user excerpts.")
        seen.add(identity)


def insert(con, identity, conversation_id, response_turn_id, proposal, stamp):
    if not isinstance(proposal, dict) or set(proposal) != {"statement", "status", "sources"} or proposal["status"] != "tentative":
        raise ValueError("New discoveries must be tentative.")
    if not isinstance(proposal["statement"], str) or not 1 <= len(proposal["statement"].strip()) <= 500:
        raise ValueError("Provide a discovery of up to 500 characters.")
    validate_sources(con, proposal["sources"])
    normalized = " ".join(proposal["statement"].casefold().split())
    for row in con.execute("SELECT id FROM brain_dump_discoveries"):
        previous = get(con, row["id"])
        if normalized in {" ".join(previous[key].casefold().split()) for key in ("statement", "wording")}:
            return  # A model cannot reopen a rejected/corrected discovery by repeating it.
    con.execute("INSERT INTO brain_dump_discoveries VALUES(?,?,?,?,?,?)",
                (identity, conversation_id, response_turn_id, proposal["statement"].strip(), json.dumps(proposal["sources"]), stamp))


def get(con, identity, *, include_history=False):
    row = con.execute(
        "SELECT d.* FROM brain_dump_discoveries d JOIN brain_dump_threads b ON b.conversation_id=d.conversation_id "
        "JOIN conversation_sessions c ON c.id=b.conversation_id WHERE d.id=? AND b.version=2 "
        "AND c.purpose='daily_brain_dump' AND c.project_id IS NULL AND c.final_session_id IS NULL", (identity,),
    ).fetchone()
    if not row:
        raise KeyError("Discovery not found")
    result = dict(row)
    result["sources"] = json.loads(result["sources"])
    validate_sources(con, result["sources"])
    latest = con.execute("SELECT * FROM brain_dump_discovery_reviews WHERE discovery_id=? ORDER BY revision DESC LIMIT 1", (identity,)).fetchone()
    result.update(revision=latest["revision"] if latest else 0,
                  status=latest["status"] if latest else "tentative",
                  wording=latest["wording"] if latest else result["statement"],
                  reviewed_at=latest["created_at"] if latest else None,
                  wording_origin="user" if con.execute("SELECT 1 FROM brain_dump_discovery_reviews WHERE discovery_id=? AND action='correct'", (identity,)).fetchone() else "assistant_proposal")
    if include_history:
        result["history"] = [dict(item) for item in con.execute(
            "SELECT revision,action,status,wording,created_at FROM brain_dump_discovery_reviews WHERE discovery_id=? ORDER BY revision DESC LIMIT 20", (identity,),
        )][::-1]
    return result


def listing(con, *, limit=20, offset=0, conversation_id=None):
    if type(limit) is not int or not 1 <= limit <= 50 or type(offset) is not int or not 0 <= offset <= 2147483647:
        raise ValueError("Use a limit from 1 to 50 and a nonnegative offset.")
    where, params = (" WHERE conversation_id=?", [conversation_id]) if conversation_id else ("", [])
    total = con.execute("SELECT COUNT(*) FROM brain_dump_discoveries" + where, params).fetchone()[0]
    ids = con.execute("SELECT id FROM brain_dump_discoveries" + where + " ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?",
                      [*params, limit, offset]).fetchall()
    return {"discoveries": [get(con, row["id"]) for row in ids], "total": total, "limit": limit, "offset": offset}


def review(con, identity, data, stamp):
    if not isinstance(data, dict) or set(data) not in ({"revision", "action"}, {"revision", "action", "wording"}):
        raise ValueError("Provide revision, action, and wording only for a correction.")
    if type(data["revision"]) is not int or data["revision"] < 0 or not isinstance(data["action"], str) or data["action"] not in {"confirm", "reject", "correct", "reopen"}:
        raise ValueError("Invalid discovery review.")
    current = get(con, identity)
    if current["revision"] != data["revision"]:
        raise BlockingIOError("This discovery changed. Reload it before deciding again.")
    wording = current["wording"]
    if data["action"] == "correct":
        wording = data.get("wording")
        if not isinstance(wording, str) or not 1 <= len(wording.strip()) <= 500:
            raise ValueError("Write a correction of up to 500 characters.")
        wording = wording.strip()
    elif "wording" in data:
        raise ValueError("Wording is accepted only with an explicit correction.")
    status = {"confirm": "confirmed", "correct": "confirmed", "reject": "rejected", "reopen": "tentative"}[data["action"]]
    con.execute("INSERT INTO brain_dump_discovery_reviews VALUES(?,?,?,?,?,?)",
                (identity, current["revision"] + 1, data["action"], status, wording, stamp))
    return get(con, identity, include_history=True)


def context_records(con, terms, term_function, *, conversation_id=None):
    """Only relevant, explicitly reviewed records; never reinterpret legacy memory."""
    if not terms:
        return []
    records = []
    ids = con.execute(
        "SELECT d.id,MAX(r.created_at) AS reviewed FROM brain_dump_discoveries d "
        "JOIN brain_dump_discovery_reviews r ON r.discovery_id=d.id " +
        ("WHERE d.conversation_id=? " if conversation_id is not None else "") +
        "GROUP BY d.id ORDER BY reviewed DESC,d.id DESC", (conversation_id,) if conversation_id is not None else (),
    )
    for row in ids:
        item = get(con, row["id"])
        if conversation_id is not None and any(source["conversation_id"]!=conversation_id for source in item["sources"]):
            continue
        if item["status"] == "tentative" or not terms & term_function(item["statement"] + " " + item["wording"]):
            continue
        record = {key: item[key] for key in ("id", "revision", "status", "reviewed_at", "wording_origin")}
        record["wording"], record["wording_truncated"] = context_text(item["wording"], 1000)
        record["sources"] = [{key: value for key, value in source.items() if key != "quote"} for source in item["sources"]]
        if item["status"] == "rejected" or item["statement"] != item["wording"]:
            record["set_aside_assistant_wording"], record["set_aside_wording_truncated"] = context_text(item["statement"], 600)
        record["provenance"] = "explicit_user_review"
        if len(records) < 6 and len(json.dumps([*records, record], ensure_ascii=False).encode("utf-8")) <= 3000:
            records.append(record)
    return records


def context_text(text, budget):
    """Exact prefix with JSON/UTF-8 overhead bounded; full wording stays in the ledger."""
    if len(json.dumps(text, ensure_ascii=False).encode("utf-8")) <= budget:
        return text, False
    left, right = 0, len(text)
    while left < right:
        middle = (left + right + 1) // 2
        if len(json.dumps(text[:middle], ensure_ascii=False).encode("utf-8")) <= budget:
            left = middle
        else:
            right = middle - 1
    return text[:left], True
