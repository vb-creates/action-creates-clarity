"""Project-scoped transcript backfill and incremental sync in the existing owner DB.

Only a supported-history-tool publisher supplies packets. No journals, credentials,
browser endpoints, provider calls, automatic DDL, or other owners are consulted.
"""
import copy
import hashlib
import json
import re
from datetime import datetime, timezone

from .owner_config import digest
from .project_contributions import date, identifier
from .brain_dump_memory import term_spans
from .connected_context_security import validate_transcript_text

GITA = "g-p-6a7be1ef8f388191a52ef9382cdd8b8a"
CODEX_PROJECT = "b66ac642-e2d7-48df-b1f5-e36add6f9bd1"
TABLES = frozenset({"project_history_features", "project_history_inventories", "project_history_pages", "project_history_syncs"})
WRITABLE = TABLES - {"project_history_features"}
SCHEMA = (
    "CREATE TABLE project_history_features(name TEXT PRIMARY KEY,version INTEGER NOT NULL)",
    "INSERT INTO project_history_features VALUES('history',1)",
    "CREATE TABLE project_history_inventories(sha256 TEXT PRIMARY KEY,source_id TEXT NOT NULL,body TEXT NOT NULL,received_at TEXT NOT NULL)",
    "CREATE TABLE project_history_pages(sha256 TEXT PRIMARY KEY,source_id TEXT NOT NULL,thread_id TEXT NOT NULL,body TEXT NOT NULL,text_index TEXT NOT NULL,received_at TEXT NOT NULL)",
    "CREATE INDEX project_history_page_source ON project_history_pages(source_id,thread_id)",
    "CREATE TABLE project_history_syncs(id INTEGER PRIMARY KEY,source_id TEXT NOT NULL,status TEXT NOT NULL,detail TEXT NOT NULL,created_at TEXT NOT NULL)",
    *[f"CREATE TRIGGER {table}_no_{verb.lower()} BEFORE {verb} ON {table} BEGIN SELECT RAISE(ABORT,'Project history is append-only'); END"
      for table in WRITABLE for verb in ("UPDATE", "DELETE")],
)


def stamp():
    return datetime.now(timezone.utc).isoformat()


def installed(con):
    present = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")} & TABLES
    if not present:
        return False
    if present != TABLES or con.execute("SELECT version FROM project_history_features WHERE name='history'").fetchone()[0] != 1:
        raise RuntimeError("Incomplete project history schema; no automatic repair.")
    return True


def install_schema(con):
    """Explicit activation transaction/fixtures only; never called by app startup."""
    if installed(con):
        return
    if con.execute("PRAGMA user_version").fetchone()[0] != 9:
        raise PermissionError("Project history requires the existing reviewed schema-v9 owner.")
    con.execute("SAVEPOINT project_history_install")
    try:
        for sql in SCHEMA:
            con.execute(sql)
        con.execute("RELEASE project_history_install")
    except BaseException:
        con.execute("ROLLBACK TO project_history_install")
        con.execute("RELEASE project_history_install")
        raise


class HistoryPolicy:
    def __init__(self, value, approved, manifest, *, reader):
        fields = {"version", "source_id", "owner", "manifest_sha256", "project_owner", "project_id", "source_project_id",
                  "authorization_revision", "purpose", "enabled", "expires_at", "automatic_use", "refresh_mode", "source_kind", "worktree"}
        if isinstance(value,dict) and 'revocation_policy_sha256s' in value:
            fields=fields|{'revocation_policy_sha256s'}
        if isinstance(value,dict) and value.get("source_kind")=="notion_workspace":
            fields=fields|{"credential_store"}
            if 'credential_binding_sha256' in value:fields=fields|{'credential_binding_sha256'}
        if isinstance(value,dict) and value.get("source_kind")=="worktree_files":
            fields=fields|{"files","overview_document"}
        if (not isinstance(value, dict) or set(value) != fields or type(value["version"]) is not int or value["version"] != 1
                or digest(value) != approved or value["manifest_sha256"] != manifest
                or not re.fullmatch(r"[0-9a-f]{64}", manifest)
                or value["purpose"] != "today_project_context" or type(value["authorization_revision"]) is not int
                or value["authorization_revision"] < 1 or type(value["enabled"]) is not bool
                or value["automatic_use"] is not True or value["refresh_mode"] != "on_demand" or not callable(reader)):
            raise PermissionError("Approve the exact on-demand project-history authorization and owner manifest.")
        lineage=value.get('revocation_policy_sha256s',[])
        if (not isinstance(lineage,list) or len(lineage)>8 or any(not isinstance(item,str) or not re.fullmatch(r'[0-9a-f]{64}',item) for item in lineage)
                or len(set(lineage))!=len(lineage)):
            raise PermissionError('Retain only explicitly reviewed prior policy hashes for revocation.')
        if value["source_kind"] == "chatgpt_project":
            if value["source_project_id"] != GITA or value["worktree"] is not None:
                raise PermissionError("ChatGPT history is restricted to Gita; it grants no file access.")
        elif value["source_kind"] in {"codex_project","worktree_files"}:
            from pathlib import Path
            import os
            if value["source_project_id"] != CODEX_PROJECT or not isinstance(value["worktree"], str) or os.path.normcase(str(Path(value["worktree"]).absolute())) != os.path.normcase(str(Path(__file__).absolute().parent.parent)):
                raise PermissionError("Codex events must bind the current integrated worktree exactly.")
            if value['source_kind']=='worktree_files':
                from pathlib import PurePosixPath
                files=value['files']
                if (value['expires_at'] is None or not isinstance(files,list) or not 1<=len(files)<=24
                        or any(not isinstance(ref,str) for ref in files) or len(set(files))!=len(files)
                        or value['overview_document'] not in files):
                    raise PermissionError('Approve exact bounded worktree files and a dated overview document.')
                for ref in files:
                    path=PurePosixPath(ref)
                    if (not re.fullmatch(r'[A-Za-z0-9_./-]{1,180}',ref) or path.is_absolute()
                            or any(part.startswith('.') for part in path.parts) or str(path)!=ref
                            or (ref!='README.md' and path.parts[0] not in {'src','docs','tests'})
                            or path.suffix not in {'.py','.js','.html','.css','.md'}):
                        raise PermissionError('Worktree inspection excludes Git, credentials, databases and unlisted files.')
                if not value['overview_document'].startswith('docs/') or not value['overview_document'].endswith('.md'):
                    raise PermissionError('The overview must be an explicitly listed documentation report.')
        elif value["source_kind"] == "notion_workspace":
            import uuid
            from .native_ai import path_only
            if value["worktree"] is not None or str(uuid.UUID(value["source_project_id"]))!=value["source_project_id"]:
                raise PermissionError("Bind the exact authorized Notion workspace.")
            store=path_only(value["credential_store"])
            if store.suffix!=".dpapi" or value["expires_at"] is None:
                raise PermissionError("Notion requires a private Windows-protected credential file and explicit expiry.")
            if 'credential_binding_sha256' in value and not re.fullmatch(r'[0-9a-f]{64}',str(value['credential_binding_sha256'])):
                raise PermissionError('Preserving a saved Notion sign-in requires its exact reviewed credential binding.')
        else:
            raise PermissionError("Unsupported project-history source.")
        for key in ("source_id", "owner", "project_owner", "project_id"):
            identifier(value[key])
        self.value, self.sha256, self.reader = copy.deepcopy(value), approved, reader
        self.expiry = date(value["expires_at"]) if value["expires_at"] is not None else None
        self.check()

    def check(self):
        try:
            current = digest(self.reader())
        except (OSError, ValueError, RuntimeError):
            raise PermissionError("Project source authorization is unavailable.") from None
        if (not self.value["enabled"] or (self.expiry and datetime.now(timezone.utc) >= self.expiry) or current != self.sha256):
            raise PermissionError("Project source authorization is disabled, changed or expired; retained words are not deleted.")


def normalized_page(result, membership, cursor=None, *, character_limit=20000):
    """Normalize supported read_thread output, without importing attachments or tools.

    Tool text is a bounded view. Hitting the limit/visible truncation is a coverage
    gap, never a complete original. Unknown message dates remain unknown.
    """
    if membership.get("project_id") != GITA or membership.get("thread_id") != result.get("thread", {}).get("id"):
        raise PermissionError("The page lacks matching Gita project membership evidence.")
    thread = result.get("thread", {})
    if thread.get("kind") != "chatgpt":
        raise PermissionError("Only ChatGPT project transcripts are accepted.")
    messages = []
    for turn in result.get("turns", []):
        for item in turn.get("items", []):
            if item.get("type") == "userMessage":
                parts = [c.get("text", "") for c in item.get("content", []) if c.get("type") == "text"]
                speaker, text = "user", "\n".join(parts)
            elif item.get("type") == "agentMessage":
                speaker, text = "assistant", item.get("text", "")
            else:
                continue
            if not text:
                continue
            clipped = len(text) >= character_limit or bool(re.search(r"\[(?:[^\]]*truncat[^\]]*)\]", text, re.I))
            original = turn.get("startedAt")
            source_date = datetime.fromtimestamp(original, timezone.utc).isoformat() if type(original) in (int, float) else None
            # Some supported-history views return an opaque reference instead
            # of assistant words, or append attachment annotations. These are
            # retrieval artifacts, not authored transcript evidence. Retain IDs
            # and the bounded-view hash, but expose no invented message text.
            withheld = bool(re.fullmatch(r"\s*::chatgpt-content-reference\{[^\n]*\}\s*",text)
                            or re.search(r"\[User attached \d+ (?:image|file)s?;[^\]]*\]",text))
            try:
                validate_transcript_text(text)
            except ValueError:
                withheld = True
            messages.append({"turn_id": identifier(turn["id"]), "item_id": identifier(item["id"]), "speaker": speaker,
                             "source_created_at": source_date, "text": "" if withheld else text,
                             "source_time_basis": "turn_started_at" if source_date else "unknown",
                             "text_sha256": hashlib.sha256(text.encode("utf8")).hexdigest(), "withheld": withheld, "truncated": clipped})
    page = result.get("page", {})
    return {"thread_id": identifier(thread["id"]), "project_id": GITA, "cursor": cursor,
            "next_cursor": page.get("nextCursor"), "has_more": page.get("hasMore", True),
            "source_updated_at": membership["updated_at"], "messages": messages,
            "character_limit": character_limit, "attachments_excluded": True, "source_extent": "bounded_tool_view"}


class ProjectHistory:
    def __init__(self, owner, policy):
        if owner.id != policy.value["owner"] or owner.role != "native" or "project_history_write" not in owner.permissions:
            raise PermissionError("History import requires its exact native owner and explicit history scope.")
        self.owner, self.policy = owner, policy
        self.source = policy.value["source_id"]
        with owner.db.connect(readonly=True) as con:
            if not installed(con):
                raise PermissionError("Project history storage needs an explicit additive activation first.")

    def require(self, owner=None):
        if owner is not None and owner is not self.owner:
            raise PermissionError("Project history belongs to another owner.")
        self.policy.check()
        bindings=[self.policy.sha256,*self.policy.value.get('revocation_policy_sha256s',[])]
        with self.owner.db.connect(readonly=True) as con:
            if con.execute("SELECT 1 FROM project_history_syncs WHERE source_id=? AND status='revoked' AND detail IN ("+
                           ','.join('?' for _ in bindings)+") LIMIT 1",(self.source,*bindings)).fetchone():
                raise PermissionError("Project source access was revoked. Retained history is disconnected.")

    def revoke(self, owner):
        self.require(owner)
        with self.owner.db.connect() as con:
            con.execute("INSERT INTO project_history_syncs(source_id,status,detail,created_at) VALUES(?,?,?,?)",
                        (self.source, "revoked", self.policy.sha256, stamp()))
        return {"revoked": True, "retained": True}

    def _body(self, packet):
        return {**copy.deepcopy(packet), "_import": {"authorization_revision": self.policy.value["authorization_revision"],
                                                    "policy_sha256": self.policy.sha256}}

    def inventory(self, packet):
        self.require()
        if (not isinstance(packet, dict) or set(packet) != {"project_id", "scope", "exhausted", "threads"}
                or packet["project_id"] != self.policy.value["source_project_id"] or packet["scope"] not in {"recent_listing", "project_ui", "account_export", "codex_event"}
                or type(packet["exhausted"]) is not bool or not isinstance(packet["threads"], list)
                or not 1 <= len(packet["threads"]) <= 500):
            raise ValueError("Provide a bounded Gita-only inventory with explicit completeness evidence.")
        ids = set()
        for t in packet["threads"]:
            if set(t) != {"thread_id", "title", "project_id", "updated_at"} or t["project_id"] != self.policy.value["source_project_id"]:
                raise PermissionError("Inventory entries must retain exact project membership.")
            identity = identifier(t["thread_id"])
            if identity in ids or not isinstance(t["title"], str) or not 1 <= len(t["title"]) <= 500:
                raise ValueError("Use unique thread IDs and original titles.")
            date(t["updated_at"])
            ids.add(identity)
        if packet["scope"] in {"recent_listing", "codex_event"} and packet["exhausted"]:
            raise ValueError("A recent-chat listing cannot prove complete project discovery.")
        body = self._body(packet)
        checksum = digest(body)
        with self.owner.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            self.require()
            con.execute("INSERT OR IGNORE INTO project_history_inventories VALUES(?,?,?,?)",
                        (checksum, self.source, json.dumps(body, ensure_ascii=False), stamp()))
        return {"sha256": checksum, "threads": len(ids), "discovery_complete": packet["exhausted"]}

    def _inventory(self, con):
        rows = con.execute("SELECT body FROM project_history_inventories WHERE source_id=? ORDER BY rowid DESC", (self.source,)).fetchall()
        known = {}
        for row in rows:
            packet = json.loads(row[0])
            for thread in packet["threads"]:
                known.setdefault(thread["thread_id"], thread)
        return known, json.loads(rows[0][0]) if rows else None

    def import_page(self, packet):
        self.require()
        fields = {"thread_id", "project_id", "cursor", "next_cursor", "has_more", "source_updated_at", "messages", "character_limit", "attachments_excluded", "source_extent"}
        if (not isinstance(packet, dict) or set(packet) != fields or packet["project_id"] != self.policy.value["source_project_id"]
                or packet["attachments_excluded"] is not True or type(packet["has_more"]) is not bool
                or packet["source_extent"] != ("bounded_tool_view" if self.policy.value["source_kind"]=="chatgpt_project" else "captured_event")
                or not isinstance(packet["messages"], list) or len(packet["messages"]) > 100
                or type(packet["character_limit"]) is not int or not 1000 <= packet["character_limit"] <= 100000):
            raise ValueError("Use the supported, bounded, text-only history-page contract.")
        if len(json.dumps(packet, ensure_ascii=False).encode()) > 1_000_000:
            raise ValueError("History page exceeds its import bound.")
        identity = identifier(packet["thread_id"])
        date(packet["source_updated_at"])
        for cursor in (packet["cursor"], packet["next_cursor"]):
            if cursor is not None:
                identifier(cursor)
        if packet["has_more"] != (packet["next_cursor"] is not None) or packet["cursor"] == packet["next_cursor"] and packet["has_more"]:
            raise ValueError("History pagination is missing or looping; nothing was advanced.")
        keys = set()
        for m in packet["messages"]:
            if (set(m) != {"turn_id", "item_id", "speaker", "source_created_at", "source_time_basis", "text", "text_sha256", "withheld", "truncated"}
                    or m["speaker"] not in {"user", "assistant"} or type(m["withheld"]) is not bool
                    or m["source_time_basis"] not in {"turn_started_at", "unknown"}
                    or type(m["truncated"]) is not bool or not isinstance(m["text"], str) or len(m["text"]) > 100000
                    or not re.fullmatch(r"[0-9a-f]{64}", m["text_sha256"])):
                raise ValueError("Retain original message identity, speaker, date and exact text hash.")
            key = (identifier(m["turn_id"]), identifier(m["item_id"]))
            if key in keys or (m["withheld"] and m["text"]) or (not m["withheld"] and hashlib.sha256(m["text"].encode("utf8")).hexdigest() != m["text_sha256"]):
                raise ValueError("Duplicate or altered history message.")
            keys.add(key)
            if m["source_created_at"] is not None:
                if date(m["source_created_at"])>datetime.now(timezone.utc):raise ValueError("Original source dates cannot be in the future.")
            validate_transcript_text(m["text"])
        body = self._body(packet)
        checksum = digest(body)
        with self.owner.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            self.require()
            known, _ = self._inventory(con)
            if identity not in known or date(packet["source_updated_at"]) > date(known[identity]["updated_at"]):
                raise PermissionError("Register fresh matching Gita membership before importing a page.")
            con.execute("INSERT OR IGNORE INTO project_history_pages VALUES(?,?,?,?,?,?)", (checksum, self.source, identity,
                json.dumps(body, ensure_ascii=False), "\n".join(m["text"] for m in packet["messages"]), stamp()))
        return {"sha256": checksum, "messages": len(keys), "has_more": packet["has_more"]}

    def sync_event(self, status, detail):
        self.require()
        if status not in {"success", "partial", "failed"} or not isinstance(detail, str) or len(detail) > 500:
            raise ValueError("Use bounded sync status, never private message text or raw errors.")
        with self.owner.db.connect() as con:
            self.require()
            con.execute("INSERT INTO project_history_syncs(source_id,status,detail,created_at) VALUES(?,?,?,?)", (self.source, status, detail, stamp()))

    def request_refresh(self, owner, reason):
        self.require(owner)
        if reason not in {"app_open", "conversation_start", "manual"}:
            raise ValueError("Refresh must be triggered by actual ACC use.")
        with self.owner.db.connect() as con:
            con.execute("BEGIN IMMEDIATE")
            pending = con.execute("SELECT status FROM project_history_syncs WHERE source_id=? ORDER BY id DESC LIMIT 1", (self.source,)).fetchone()
            if pending and pending[0] == "refresh_requested":
                return {"requested": True, "coalesced": True, "collection_performed": False}
            self.require(owner)
            con.execute("INSERT INTO project_history_syncs(source_id,status,detail,created_at) VALUES(?,?,?,?)",
                        (self.source, "refresh_requested", reason, stamp()))
        return {"requested": True, "coalesced": False, "collection_performed": False}

    def status(self, owner=None):
        self.require(owner)
        with self.owner.db.connect(readonly=True) as con:
            known, inventory = self._inventory(con)
            rows = con.execute("SELECT sha256,body FROM project_history_pages WHERE source_id=? ORDER BY rowid DESC", (self.source,)).fetchall()
            latest = con.execute("SELECT status,detail,created_at FROM project_history_syncs WHERE source_id=? ORDER BY id DESC LIMIT 1", (self.source,)).fetchone()
            success = con.execute("SELECT status,detail,created_at FROM project_history_syncs WHERE source_id=? AND status IN ('success','partial') ORDER BY id DESC LIMIT 1", (self.source,)).fetchone()
        by_thread = {}
        for row in rows:
            page = json.loads(row["body"])
            by_thread.setdefault(page["thread_id"], []).append(page)
        coverage, clipped, withheld = [], 0, 0
        for identity, thread in known.items():
            pages = by_thread.get(identity, [])
            # A current head followed by a contiguous cursor chain, not merely
            # seeing any terminal page, establishes this returned history's extent.
            choices = {}
            for page in pages:
                choices.setdefault(page["cursor"], page)
            cursor, visited, complete, count, revalidation = None, set(), False, 0, False
            while cursor in choices and cursor not in visited:
                visited.add(cursor)
                page = choices[cursor]
                if cursor is None and page["source_updated_at"] != thread["updated_at"]:
                    break
                count += len(page["messages"])
                revalidation = revalidation or page["source_updated_at"] != thread["updated_at"]
                clipped += sum(m["truncated"] for m in page["messages"])
                withheld += sum(m["withheld"] for m in page["messages"])
                if not page["has_more"]:
                    complete = True
                    break
                cursor = page["next_cursor"]
            coverage.append({"thread_id": identity, "title": thread["title"], "history_end_reached": complete,
                             "messages_in_chain": count, "next_cursor": None if complete else cursor,
                             "older_pages_need_revalidation": revalidation,
                             "needs_head_refresh": not pages or choices.get(None, {}).get("source_updated_at") != thread["updated_at"]})
        discovery = bool(inventory and inventory["exhausted"] and set(known) == {t["thread_id"] for t in inventory["threads"]})
        return {"project_id": self.policy.value["source_project_id"], "source_kind": self.policy.value["source_kind"], "source_id": self.source, "known_threads": len(known), "threads": coverage,
                "discovery_complete": discovery, "all_known_history_ends_reached": bool(known) and all(t["history_end_reached"] for t in coverage),
                "truncated_messages": clipped, "withheld_messages": withheld,
                "returned_view_coverage_complete": discovery and bool(known) and all(t["history_end_reached"] and not t["older_pages_need_revalidation"] for t in coverage) and not clipped and not withheld,
                "coverage_complete": False, "upstream_full_history_verified": False,
                "last_sync": dict(latest) if latest else None, "last_successful_sync": dict(success) if success else None,
                "refresh_requested": bool(latest and latest["status"] == "refresh_requested"), "refresh_mode": "on_demand",
                "coverage_scope": "Bounded supported-tool views or captured events only. A returned end cursor does not attest full original history. Attachments, deleted chats, alternate branches and unlisted archives are not attested."}

    def version(self):
        with self.owner.db.connect(readonly=True) as con:
            return digest([list(con.execute(f"SELECT COALESCE(MAX(rowid),0) FROM {table} WHERE source_id=?", (self.source,)).fetchone())
                           for table in ("project_history_inventories", "project_history_pages")])

    def search(self, text, *, limit=6, include_latest_report=False):
        self.require()
        terms = set(w for w, _ in term_spans(text))
        ordered_terms = sorted(terms)[:12]
        # Search every imported page's index; bounded candidate decoding and
        # bounded model exposure do not limit which source chats are authorized.
        clauses = " OR ".join("text_index LIKE ? ESCAPE '\\'" for _ in ordered_terms)
        values = ["%" + t.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%" for t in ordered_terms]
        with self.owner.db.connect(readonly=True) as con:
            known, _ = self._inventory(con)
            rows = con.execute("SELECT rowid AS ordinal,sha256,body,received_at FROM project_history_pages WHERE source_id=?" +
                               (" AND (" + clauses + ")" if clauses else "") + " ORDER BY rowid DESC LIMIT 80", (self.source, *values)).fetchall()
            if include_latest_report and self.policy.value["source_kind"]=="codex_project":
                recent=con.execute("SELECT rowid AS ordinal,sha256,body,received_at FROM project_history_pages WHERE source_id=? ORDER BY rowid DESC LIMIT 20",(self.source,)).fetchall()
                by_sha={row['sha256']:row for row in rows[:60]}
                by_sha.update({row['sha256']:row for row in recent})
                rows=sorted(by_sha.values(),key=lambda row:row['ordinal'],reverse=True)
        candidates, seen = [], set()
        for row in rows:
            page = json.loads(row["body"])
            for m in reversed(page["messages"]):
                key = (page["thread_id"], m["item_id"])
                if key in seen:
                    continue
                seen.add(key)
                # An edit that removes a query term must not resurrect a matching
                # older version. The original stays retained, but retrieval uses
                # the latest known version of that exact item.
                with self.owner.db.connect(readonly=True) as con:
                    latest = con.execute("SELECT p.sha256,p.received_at,p.body,j.value AS message FROM project_history_pages p,"
                        "json_each(p.body,'$.messages') j WHERE p.source_id=? AND p.thread_id=? AND json_extract(j.value,'$.item_id')=? "
                        "ORDER BY p.rowid DESC LIMIT 1", (self.source, key[0], key[1])).fetchone()
                if latest:
                    m, row = json.loads(latest["message"]), latest
                    page = json.loads(latest["body"])
                if m["withheld"] or not m["text"]:
                    continue
                matches = [position for term, position in term_spans(m["text"]) if term in terms]
                is_event_report=(include_latest_report and self.policy.value["source_kind"]=="codex_project"
                    and page.get("source_extent")=="captured_event" and m["speaker"]=="assistant")
                if terms and not matches and not is_event_report:
                    continue
                start = max(0, (matches[0] if matches else 0) - 200)
                excerpt = m["text"][start:start + 1000]
                candidates.append((len(matches), m["source_created_at"] or row["received_at"], {
                    **m, "text": excerpt, "text_start": start, "text_end": start + len(excerpt),
                    "excerpt": start != 0 or len(excerpt) != len(m["text"]), "thread_id": page["thread_id"],
                    "thread_title": known[page["thread_id"]]["title"], "page_sha256": row["sha256"], "captured_at": row["received_at"],
                    "capture_mode":page.get("source_extent","bounded_tool_view")}))
        candidates.sort(key=lambda v: (v[0], v[1]), reverse=True)
        selected=[m for _,_,m in candidates[:limit]]
        reports=[m for _,_,m in candidates if m['speaker']=='assistant' and m['capture_mode']=='captured_event']
        if include_latest_report and reports and limit>0:
            latest=max(reports,key=lambda item:item['captured_at'])
            selected=[latest,*[item for item in selected if (item['thread_id'],item['item_id'])!=(latest['thread_id'],latest['item_id'])]][:limit]
        return selected
