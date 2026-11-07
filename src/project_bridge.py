"""Explicit Gita/Codex connector policy and narrow MCP tool dispatcher. No transport starts."""
import copy
import json
import re
from datetime import datetime, timezone

from .owner_config import digest
from .project_contributions import ProjectContributions, date, identifier

SCOPES = {"read_reviewed_context", "submit_proposals"}
PROTOCOLS = {"2025-03-26", "2025-06-18"}


class BridgePolicy:
    def __init__(self, value, approved_sha256, manifest_sha256, *, reader, clock=None):
        fields = {"version", "owner", "manifest_sha256", "project_owner", "project_id", "expires_at", "sources", "max_context_records"}
        if (not isinstance(value, dict) or set(value) != fields or type(value["version"]) is not int or value["version"] != 1
                or digest(value) != approved_sha256 or value["manifest_sha256"] != manifest_sha256):
            raise PermissionError("Approve the exact project connector plan and ownership manifest.")
        if not isinstance(manifest_sha256, str) or not re.fullmatch(r"[0-9a-f]{64}", manifest_sha256):
            raise ValueError("Pin an exact ownership manifest digest.")
        for name in ("owner", "project_owner", "project_id"):
            identifier(value[name])
        if type(value["max_context_records"]) is not int or not 1 <= value["max_context_records"] <= 6:
            raise ValueError("Select at most six reviewed business records per request.")
        if not isinstance(value["sources"], list) or not 1 <= len(value["sources"]) <= 2:
            raise ValueError("Select explicit Gita/Codex connector identities.")
        if not callable(reader):
            raise ValueError("A trusted approval reader is required.")
        self.sources = {}
        for source in value["sources"]:
            if not isinstance(source, dict) or set(source) != {"id", "kind", "project_id", "authorization_revision", "scopes"}:
                raise ValueError("Bind each connector to its source project and scopes.")
            identifier(source["id"]); identifier(source["project_id"])
            if source["kind"] not in {"chatgpt_project", "codex_project"} or source["id"] in self.sources:
                raise ValueError("Unknown or duplicate connector.")
            if (type(source["authorization_revision"]) is not int or source["authorization_revision"] < 1
                    or not isinstance(source["scopes"], list) or len(source["scopes"]) != len(set(source["scopes"]))
                    or not set(source["scopes"]) <= SCOPES):
                raise ValueError("Use explicit connector revisions and narrow scopes.")
            self.sources[source["id"]] = copy.deepcopy(source)
        self.value = copy.deepcopy(value)
        self.sha256, self.reader = approved_sha256, reader
        self.clock = clock or (lambda: datetime.now(timezone.utc))
        self.expiry = date(value["expires_at"])
        # An expired connector must not prevent the founder reopening retained
        # local reviews after a restart. Source operations still call check().
        self._check_binding()

    def _check_binding(self):
        try:
            current = self.reader()
        except (OSError, ValueError, RuntimeError):
            raise PermissionError("Project connector approval is unavailable.") from None
        if digest(current) != self.sha256:
            raise PermissionError("Project connector permission expired or changed.")

    def check(self):
        self._check_binding()
        if self.clock() >= self.expiry:
            raise PermissionError("Project connector permission expired or changed.")

    def source(self, identity, scope):
        self.check()
        source = self.sources.get(identity)
        if source is None or scope not in source["scopes"]:
            raise PermissionError("The selected connector does not have this scope.")
        return copy.deepcopy(source)


class ProjectBridge:
    def __init__(self, owner, policy):
        if (owner.id != policy.value["owner"] or owner.role != "native"
                or "project_context_write" not in owner.permissions):
            raise PermissionError("Project proposals require the exact native owner and separate write scope.")
        self.owner, self.policy = owner, policy
        self.store = ProjectContributions(owner, policy.value["project_id"])
        with owner.db.connect(readonly=True) as con:
            self.store.require(con)

    def require_owner(self, owner):
        if owner is not self.owner:
            raise PermissionError("Business context belongs to another selected owner.")

    def tools(self, source_id):
        self.policy.check()
        source = self.policy.sources[source_id]
        empty = {"type": "object", "properties": {}, "additionalProperties": False}
        tools = []
        if "read_reviewed_context" in source["scopes"]:
            tools.append({"name": "acc_read_business_context", "description": "Read only reviewed ACC business context. Excludes raw Brain Dumps, BUILD history, drafts and other owners.",
                          "inputSchema": empty, "annotations": {"readOnlyHint": True, "destructiveHint": False}})
        if "submit_proposals" in source["scopes"]:
            tools.append({"name": "acc_propose_business_update", "description": "Save a decision, task, business stage/fact or progress report for the founder to review in ACC. Never accepts decisions or executes work. Reuse the same id for delivery retries.",
                "inputSchema": {"type": "object", "additionalProperties": False,
                    "required": ["id", "kind", "title", "text", "source_record", "reported_at"],
                    "properties": {"id": {"type": "string", "maxLength": 80},
                        "kind": {"type": "string", "enum": ["decision", "task", "progress", "business_stage", "business_fact"]},
                        "title": {"type": "string", "maxLength": 160}, "text": {"type": "string", "maxLength": 4000},
                        "reported_at": {"type": "string"},
                        "source_record": {"type": "object", "additionalProperties": False,
                            "required": ["thread_id", "turn_id", "item_id"],
                            "properties": {key: {"type": ["string", "null"], "maxLength": 80} for key in ("thread_id", "turn_id", "item_id")}}}},
                "annotations": {"readOnlyHint": False, "destructiveHint": False, "idempotentHint": True}})
        return tools

    def context(self):
        self.policy.check()
        return self.store.context(self.policy.sources, self.policy.value["max_context_records"])

    def call(self, source_id, name, arguments):
        if name == "acc_read_business_context":
            self.policy.source(source_id, "read_reviewed_context")
            if arguments != {}:
                raise ValueError("This tool reads only the configured project; no source paths or owners are accepted.")
            return self.context()
        if name == "acc_propose_business_update":
            source = self.policy.source(source_id, "submit_proposals")
            return self.store.submit(source, arguments, check_authorization=lambda: self.policy.source(source_id, "submit_proposals"))
        raise PermissionError("The connector cannot approve, execute or access another feature.")

    def rpc(self, source_id, request):
        """Stateless MCP JSON-RPC, for an explicitly bound stdio/tunnel process."""
        self.policy.check()
        if source_id not in self.policy.sources:
            raise PermissionError("Unknown connector identity.")
        if not isinstance(request, dict) or request.get("jsonrpc") != "2.0" or not isinstance(request.get("method"), str):
            return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid request"}}
        identity, method, params = request.get("id"), request["method"], request.get("params", {})
        if identity is None:
            if method in {"notifications/initialized", "notifications/cancelled"}:
                return None
            return None
        if (isinstance(identity, bool) or not isinstance(identity, (int, str)) or not isinstance(params, dict)
                or isinstance(identity, str) and len(identity) > 100 or isinstance(identity, int) and abs(identity) > 2147483647):
            return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid request"}}
        result = None
        if method == "initialize":
            version = params.get("protocolVersion")
            if not isinstance(version, str) or len(version) > 32:
                return {"jsonrpc": "2.0", "id": identity, "error": {"code": -32602, "message": "Unsupported MCP version"}}
            result = {"protocolVersion": version if version in PROTOCOLS else max(PROTOCOLS), "capabilities": {"tools": {}}, "serverInfo": {"name": "ACC reviewed business context", "version": "1.0"},
                      "instructions": "Only submit proposals and read reviewed context. Source membership and outcomes remain reported, not independently verified. Never invent missing chat/message identifiers."}
        elif method == "ping":
            result = {}
        elif method == "tools/list":
            result = {"tools": self.tools(source_id)}
        elif method == "tools/call":
            try:
                if set(params) not in ({"name", "arguments"}, {"name", "arguments", "_meta"}) or ("_meta" in params and not isinstance(params["_meta"], dict)):
                    raise ValueError("Use exact tool arguments.")
                value = self.call(source_id, params["name"], params["arguments"])
                text = json.dumps(value, ensure_ascii=False)
                if len(text.encode("utf8")) > 64000:
                    raise ValueError("Context exceeds its response bound.")
                result = {"content": [{"type": "text", "text": text}], "isError": False}
            except (ValueError, TypeError, KeyError, PermissionError, BlockingIOError):
                result = {"content": [{"type": "text", "text": "The scoped operation was refused. Check the exact proposal, current permissions and review revision."}], "isError": True}
        else:
            return {"jsonrpc": "2.0", "id": identity, "error": {"code": -32601, "message": "Method not available"}}
        self.policy.check()
        return {"jsonrpc": "2.0", "id": identity, "result": result}
