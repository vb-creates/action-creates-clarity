"""Automatic authorized transcript retrieval through the existing TODAY envelope."""
import copy
import threading

from .owner_config import digest
from .project_history import stamp
from .today_project_context import ProjectContextEnvelope, ContextBudgetExceeded


class ProjectHistoryEvidence:
    def __init__(self, history):
        self.history, self.owner = history, history.owner.id
        self.manifest_sha256 = history.policy.value["manifest_sha256"]
        self.cache, self.lock = {}, threading.RLock()
        self.development_handoffs = None

    def _remember(self, key, value):
        if len(self.cache) >= 16:
            self.cache.pop(next(iter(self.cache)))
        self.cache[key] = value

    def option(self, owner):
        try:
            return {"available": True, **self.history.status(owner)}
        except PermissionError:
            return {"available": False, "notice": "Project history is disconnected; retained originals are not deleted."}

    def reduce_request(self,owner,user_turn):
        with self.lock:
            self.history.require(owner)
            key=(user_turn['id'],user_turn.get('response_attempt_id'));value=self.cache.get(key)
            if not isinstance(value,ProjectContextEnvelope):return False
            reduced=value.reduced_for_request()
            if isinstance(reduced,dict):reduced['_version']=self.history.version()
            self.cache[key]=reduced;return True

    def for_request(self, owner, user_turn, *, review_only=False):
        if owner is not self.history.owner:
            raise PermissionError("History belongs to another owner.")
        key = (user_turn["id"],user_turn.get("response_attempt_id"))
        with self.lock:
            value = self.cache.get(key)
            if value is not None:
                if isinstance(value, dict):
                    if "_version" in value:
                        self.history.require(owner)
                        if self.history.version() != value["_version"]:
                            raise BlockingIOError("Project history changed; prepare a fresh request using the saved message.")
                    return copy.deepcopy({k:v for k,v in value.items() if not k.startswith("_")})
                return value.selected(owner, value.sha256)
            try:
                self.history.require(owner)
            except PermissionError:
                self._remember(key, {"kind": "project_history_coverage", "available": False, "entries": [],
                                   "notice": "Project-history access is unavailable; no words from this source are included."})
                return copy.deepcopy(self.cache[key])
            version = self.history.version()
            coverage = self.history.status(owner)
            brief = {k:coverage[k] for k in ("project_id","known_threads","discovery_complete","all_known_history_ends_reached",
                     "truncated_messages","withheld_messages","coverage_complete","last_successful_sync","refresh_requested")}
            selected = self.history.search(user_turn["text"], limit=4,
                include_latest_report=self.history.policy.value["source_kind"]=="codex_project")
            linked = None
            if self.development_handoffs and user_turn.get("conversation_id"):
                linked = self.development_handoffs.report_for_conversation(self.history, user_turn["conversation_id"])
                if linked:
                    selected = [linked, *[item for item in selected if (item["thread_id"],item["item_id"]) != (linked["thread_id"],linked["item_id"]) ]][:4]
            self.history.require(owner)
            if self.history.version()!=version:
                raise BlockingIOError("History changed during retrieval; prepare again using the saved message.")
            if not selected:
                # Even an empty result carries coverage/unknowns, never an
                # implication that there is no relevant history in Gita.
                self._remember(key, {"kind": "project_history_coverage", "entries": [], "sha256": digest({"version": version, "turn": key}),
                        "coverage": brief, "missing_connections": ["No matching excerpts in the current imported history; coverage may be incomplete."],
                        "as_of": user_turn["created_at"], "_version": version})
                return copy.deepcopy({k:v for k,v in self.cache[key].items() if not k.startswith("_")})
            policy = self.history.policy.value
            checked = stamp()
            source = {"id": policy["source_id"], "kind": "chatgpt_history" if policy["source_kind"] == "chatgpt_project" else "codex_history", "origin_owner": owner.id,
                "authorization_revision": policy["authorization_revision"], "purpose": "today_project_context",
                "checked_at": checked, "max_age_seconds": 86400, "historical_only": True}
            records = []
            for item in selected:
                record_id = digest({"thread": item["thread_id"], "item": item["item_id"], "sha256": item["text_sha256"],
                                    "start": item["text_start"], "end": item["text_end"]})
                records.append({"id": ("gita:" if policy["source_kind"]=="chatgpt_project" else "codex:") + record_id, "source_id": source["id"], "authorization_revision": source["authorization_revision"],
                    "kind": "chatgpt_message" if policy["source_kind"] == "chatgpt_project" else "codex_message", "observed_at": item["source_created_at"] or item["captured_at"], "captured_at": item["captured_at"],
                    "text": item["text"], "data": {"speaker": item["speaker"], "verification": "source_transcript",
                        "capture_mode":item.get("capture_mode","bounded_tool_view"),
                        **({"development_handoff":item["development_handoff"]} if "development_handoff" in item else {}),
                        "source_created_at": item["source_created_at"], "excerpt": item["excerpt"], "source_truncated": item["truncated"],
                        "source_time_basis": item["source_time_basis"],
                        "text_start": item["text_start"], "text_end": item["text_end"]},
                    "origin": {"record_id": record_id, "source_project_id": policy["source_project_id"], "thread_id": item["thread_id"],
                        "turn_id": item["turn_id"], "item_id": item["item_id"], "message_sha256": item["text_sha256"],
                        "page_sha256": item["page_sha256"], "membership": "supported-tool-publisher-reported" if policy["source_kind"]=="chatgpt_project" else "worktree-bound-publisher-reported"}})
            value = {"version": 1, "owner": owner.id, "manifest_sha256": self.manifest_sha256,
                     "project_owner": policy["project_owner"], "project_id": policy["project_id"], "sources": [source], "records": records,
                     "unknowns": ["Project transcripts are historical statements and assistant suggestions, not verified product completion or business outcomes.",
                         "Authorized history is searched automatically; bounded excerpts are sent, not every conversation in each request.",
                         "Coverage: " + str(coverage["known_threads"]) + " known chats; complete=" + str(coverage["coverage_complete"]) +
                         "; last successful source delivery=" + str(coverage["last_successful_sync"]["created_at"] if coverage["last_successful_sync"] else "not verified") + ".",
                         "Attachments, deleted chats, alternate branches and undiscovered archives are not attested."]}
            if policy["source_kind"]=="codex_project":
                value["unknowns"].append("Codex text is bound to the registered integrated worktree. A source delivery does not prove a live hook subscription or that a chat is assigned to the saved project.")
                value["unknowns"].append("The newest delivered final report is included when available, even without keyword overlap. Its capture date is delivery time, not independent verification of its claims.")
            def check_source(binding):
                self.history.require(owner)
                if linked and not self.development_handoffs.validate_binding(linked["development_handoff"]):
                    return False
                return binding["id"] == source["id"] and binding["consumer_owner"] == owner.id and self.history.version() == version
            expected = {r["id"]: copy.deepcopy(r) for r in records}
            while True:
                try:
                    envelope = ProjectContextEnvelope(value, check_source=check_source,
                        check_record=lambda record, binding: check_source(binding) and record == expected.get(record["id"]))
                    break
                except ContextBudgetExceeded:
                    if len(value['records'])==1:raise
                    value['records'].pop()
                    notice="Lower-priority excerpts omitted to fit the existing context byte limit; retained source history is unchanged."
                    if notice not in value['unknowns']:value['unknowns'].append(notice)
            self._remember(key, envelope)
            return envelope.selected(owner, envelope.sha256)
