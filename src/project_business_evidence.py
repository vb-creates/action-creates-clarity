"""Reviewed Gita/Codex proposals use TODAY's existing typed envelope and consent flow."""
import copy
import threading
from datetime import datetime, timezone

from .owner_config import digest
from .today_project_context import ProjectContextEnvelope, TodayContextSelection


class ProjectBusinessEvidence:
    def __init__(self, bridge, *, base=None, clock=None):
        policy = bridge.policy.value
        if base is not None:
            if (not isinstance(base, TodayContextSelection) or base.owner != bridge.owner.id
                    or any(base._value[k] != policy[k] for k in ("manifest_sha256", "project_owner", "project_id"))):
                raise PermissionError("Combine business context only with a matching typed TODAY source plan.")
        self.bridge, self.base, self.owner = bridge, base, bridge.owner.id
        self._value = {"manifest_sha256": policy["manifest_sha256"]}
        self.sha256 = digest({"bridge": bridge.policy.sha256, "base": base.sha256 if base else None})
        self.clock = clock or (lambda: datetime.now(timezone.utc))
        self._envelopes, self._lock = {}, threading.RLock()

    def validate_selection(self, owner, checksum):
        if owner.id != self.owner or checksum != self.sha256:
            raise PermissionError("Select this exact owner-bound business context plan.")
        self.bridge.policy.check()
        if self.base:
            self.base.validate_selection(owner, self.base.sha256)

    def option(self, owner):
        if owner.id != self.owner:
            return None
        try:
            self.validate_selection(owner, self.sha256)
        except PermissionError:
            return None
        return {"kind": "today_context_selection", "plan_sha256": self.sha256,
                "git": bool(self.base and self.base.grant),
                "documents": [d["id"] for d in self.base._value["documents"]] if self.base else [],
                "business_sources": [s["id"] for s in self.bridge.policy.sources.values()],
                "expires_at": min([self.bridge.policy.expiry] + ([self.base.expiry] if self.base else [])).isoformat(),
                "max_age_seconds": self.base._value["max_age_seconds"] if self.base else 300}

    def _record(self, value):
        review = value.get("review") or value["reviews"][-1]
        record_id = "review:" + digest({"id": value["id"], "revision": review["revision"], "payload": value["payload_sha256"]})
        kind = "founder_decision" if value["kind"] in {"decision", "business_stage"} else "reviewed_task" if value["kind"] == "task" else "external_report"
        data = {"execution_authorized": False} if kind == "reviewed_task" else {"verification": "reported", "source_kind": value["source_kind"]}
        result = {"id": "contribution:" + digest({"id": value["id"], "revision": review["revision"]}),
            "source_id": "contribution:" + value["source_id"], "authorization_revision": value["source_revision"],
            "kind": kind, "observed_at": value["reported_at"], "captured_at": review["created_at"],
            "text": value["wording"], "data": data,
            "origin": {"record_id": record_id, "contribution_id": value["id"], "payload_sha256": value["payload_sha256"],
                       "review_revision": review["revision"], "source_project_id": value["source_project_id"],
                       "source_record": copy.deepcopy(value["source_record"]), "source_membership": "connector_reported"}}
        if kind == "founder_decision":
            result["confirmation"] = {"actor": "user", "source_record_id": record_id, "confirmed_at": review["created_at"],
                                      "scope": "business-decision:" + self.bridge.store.project_id}
        return result

    def capture_selection(self, owner, checksum):
        self.validate_selection(owner, checksum)
        with self._lock:
            snapshot = self.bridge.context()
            records = [self._record(v) for v in snapshot["records"]]
            base_envelope, base_digest = None, None
            if self.base:
                base_digest = self.base.capture_selection(owner, self.base.sha256)
                base_envelope = self.base._cached(owner, base_digest)
                value = copy.deepcopy(base_envelope._value)
            else:
                policy = self.bridge.policy.value
                value = {"version": 1, "owner": self.owner, "manifest_sha256": policy["manifest_sha256"],
                         "project_owner": policy["project_owner"], "project_id": policy["project_id"],
                         "sources": [], "records": [], "unknowns": []}
            checked = self.clock().isoformat()
            for identity in dict.fromkeys(r["source_id"] for r in records):
                source = self.bridge.policy.sources[identity.removeprefix("contribution:")]
                value["sources"].append({"id": identity, "kind": "reviewed_contribution", "origin_owner": self.owner,
                    "authorization_revision": source["authorization_revision"], "purpose": "today_project_context",
                    "checked_at": checked, "max_age_seconds": 86400, "historical_only": True})
            value["records"].extend(records)
            value["unknowns"] = value["unknowns"] + [
                "Only reviewed business contributions are included; proposals do not prove outcomes or authorize execution.",
                f"The bounded business selection omits {snapshot['omitted']} older records; other chats, raw Brain Dumps and business accounts are not imported."]
            snapshot_checksum = digest(snapshot)
            expected_sources = {s["id"]: {**s, "project_owner": value["project_owner"], "project_id": value["project_id"],
                "consumer_owner": self.owner, "manifest_sha256": value["manifest_sha256"]} for s in value["sources"]}
            expected_records = {r["id"]: copy.deepcopy(r) for r in records}
            def check_source(binding):
                self.bridge.policy.check()
                if binding != expected_sources.get(binding.get("id")):
                    return False
                if binding["kind"] == "reviewed_contribution":
                    return digest(self.bridge.context()) == snapshot_checksum
                return base_envelope.check_source(binding)
            def check_record(record, binding):
                if not check_source(binding):
                    return False
                if record["id"] not in expected_records:
                    return base_envelope is not None and base_envelope.check_record(record, binding)
                current = self.bridge.store.get(record["origin"]["contribution_id"])
                return current["status"] == "accepted" and self._record(current) == expected_records[record["id"]]
            envelope = ProjectContextEnvelope(value, check_source=check_source, check_record=check_record, clock=self.clock)
            if len(self._envelopes) >= 16:
                self._envelopes.pop(next(iter(self._envelopes)))
            self._envelopes[envelope.sha256] = (envelope, base_digest)
            return envelope.sha256

    def _cached(self, owner, checksum):
        if owner.id != self.owner:
            raise PermissionError("Business evidence belongs to another owner.")
        with self._lock:
            value = self._envelopes.get(checksum)
        if value is None:
            raise BlockingIOError("Business context is no longer available; review again without resending your saved words.")
        return value

    def selected(self, owner, checksum):
        envelope, _ = self._cached(owner, checksum)
        try:
            return envelope.selected(owner, checksum)
        except (PermissionError, BlockingIOError):
            with self._lock:
                self._envelopes.pop(checksum, None)
            raise

    def review_copy(self, owner, checksum):
        envelope, base_digest = self._cached(owner, checksum)
        self.validate_selection(owner, self.sha256)
        if self.base:
            self.base.review_copy(owner, base_digest)
        return envelope.review_copy(owner, checksum)
