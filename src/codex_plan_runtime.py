"""Lazy, isolated stdio client for the official local Codex app-server.

No model calls on initialization, connection, sign-in, catalog or quota refresh.
Only infer(), behind the existing exact-input consent fence, can start a turn.
"""
import hashlib
import json
import os
import queue
import subprocess
import tempfile
import threading
import time
import uuid
from collections import deque
from pathlib import Path
from urllib.parse import urlsplit

from .native_ai import MODEL, canonical, path_only, stamp
from .owner_config import digest
from .subscription_ai import USAGE_URL, quota_view

# Activation must create this exact configuration in a NEW private runtime home.
# Never use the desktop/CLI user's existing home, settings, journals or sessions.
PERMISSION_PROFILE = "acc-reviewed-input"
CONFIG = {
    "forced_login_method": "chatgpt", "model_provider": "openai", "model": MODEL,
    "approval_policy": "never", "default_permissions": PERMISSION_PROFILE, "web_search": "disabled",
    "project_doc_max_bytes": 0, "check_for_update_on_startup": False,
    "cli_auth_credentials_store": "file", "history.persistence": "none",
    "features.shell_tool": False, "features.shell_snapshot": False,
    "features.apps": False, "features.multi_agent": False,
    "features.hooks": False,
    "features.browser_use": False, "features.browser_use_external": False,
    "feedback.enabled": False, "mcp_servers": {}, "plugins": {},
    "permissions": {PERMISSION_PROFILE: {"filesystem": {":root": "deny", ":workspace_roots": "read",
                                                       ":tmpdir": "deny", ":slash_tmp": "deny"},
                                         "network": {"enabled": False}}},
}
CONFIG_TEXT = ("".join(key + " = " + canonical(value) + "\n" for key, value in CONFIG.items() if key != "permissions") +
    "\n[permissions." + PERMISSION_PROFILE + ".filesystem]\n" +
    "".join(canonical(key) + " = " + canonical(value) + "\n"
            for key, value in CONFIG["permissions"][PERMISSION_PROFILE]["filesystem"].items()) +
    "\n[permissions." + PERMISSION_PROFILE + ".network]\nenabled = false\n")
CALLS = frozenset({"initialize", "config/read", "account/read", "account/login/start",
                   "account/login/cancel", "account/rateLimits/read", "model/list", "thread/start", "turn/start"})
MAX_LINE = 1_048_576


def partial_reply(text):
    """Parse top-level schema keys; reveal only a complete/partial reply string."""
    decoder=json.JSONDecoder()
    source=text.lstrip()
    if not source.startswith('{'):
        return ''
    source=source[1:]
    while True:
        source=source.lstrip()
        try:
            key,end=decoder.raw_decode(source)
        except ValueError:
            return ''
        source=source[end:].lstrip()
        if not source.startswith(':'):
            return ''
        source=source[1:].lstrip()
        if key=='reply':
            if not source.startswith('"'):
                return ''
            try:
                value,_=decoder.raw_decode(source)
                return value if isinstance(value,str) else ''
            except ValueError:
                for trim in range(min(7,len(source))):
                    candidate=source if trim==0 else source[:-trim]
                    try:
                        value=json.loads(candidate+'"')
                        return value if isinstance(value,str) else ''
                    except ValueError:
                        continue
                return ''
        if key not in {'follow_up_question','insight_proposal'}:
            return ''
        try:
            _,end=decoder.raw_decode(source)
        except ValueError:
            return ''
        source=source[end:].lstrip()
        if not source.startswith(','):
            return ''
        source=source[1:]


class PlanLimitError(RuntimeError):
    pass


class CodexOperationError(RuntimeError):
    """Allowlisted operation/numeric code only; never retain the raw RPC error."""
    def __init__(self, method, code):
        self.method = method if method in CALLS else "unknown"
        self.rpc_code = code if type(code) is int and -32768 <= code <= 32767 else None
        super().__init__("Codex rejected " + self.method +
                         (" (JSON-RPC " + str(self.rpc_code) + ")" if self.rpc_code is not None else "") + ".")


class CodexProtocolError(RuntimeError):
    def __init__(self):
        super().__init__("Installed Codex protocol cannot verify ACC's restricted file-read scope; no turn was started.")


def check_inference_protocol(executable, *, runner=subprocess.run):
    """Offline inspection in a disposable empty home, never the signed-in runtime.

    Unknown fields can be ignored by older clients. Require their advertised
    named-profile inputs and profile provenance, not an unrecognized `access`.
    """
    with tempfile.TemporaryDirectory(prefix="acc-protocol-") as temporary:
        folder = Path(temporary)
        home, output = folder / "home", folder / "schema"
        home.mkdir()
        environment = {k: os.environ[k] for k in ("SystemRoot", "WINDIR", "TEMP", "TMP") if k in os.environ}
        environment["CODEX_HOME"] = str(home)
        try:
            result = runner([str(executable), "app-server", "generate-json-schema", "--experimental", "--out", str(output)],
                cwd=str(home), env=environment, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL, timeout=20, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            if result.returncode != 0:
                raise CodexProtocolError()
            def schema(name):
                path = output / "v2" / (name + ".json")
                if path.stat().st_size > 4 * MAX_LINE:
                    raise CodexProtocolError()
                return json.loads(path.read_text(encoding="utf8"))
            for name in ("ThreadStartParams", "TurnStartParams"):
                if "string" not in schema(name)["properties"]["permissions"]["type"]:
                    raise CodexProtocolError()
            response = schema("ThreadStartResponse")
            if "activePermissionProfile" not in response["properties"] or "id" not in response["definitions"]["ActivePermissionProfile"]["required"]:
                raise CodexProtocolError()
        except (OSError, ValueError, KeyError, TypeError, StopIteration, subprocess.SubprocessError):
            raise CodexProtocolError() from None


def config_value(config, dotted):
    if dotted in config:
        value = config[dotted]
    else:
        value = config
        for key in dotted.split("."):
            if not isinstance(value, dict) or key not in value:
                return None
            value = value[key]
    if dotted == "permissions":
        # The installed client serializes unset optional profile fields as null.
        # Retain every non-null entry so extra roots/grants still fail equality.
        def configured(item):
            return {k: configured(v) for k, v in item.items() if v is not None} if isinstance(item, dict) else item
        value = configured(value)
    return value


class StdioRPC:
    def __init__(self, policy, *, process_factory=subprocess.Popen):
        value = policy.value
        executable, home = policy.executable, policy.runtime_home
        policy.active()
        for p in (executable, home, home / "config.toml", home / "workspace"):
            path_only(str(p))
        if not executable.is_file():
            raise PermissionError("ACC's verified AI runtime is missing. Your words are kept; repair the connection before sending.")
        if (not home.is_dir() or not (home / "workspace").is_dir() or any((home / "workspace").iterdir())
                or hashlib.sha256(executable.read_bytes()).hexdigest() != value["executable_sha256"]
                or hashlib.sha256((home / "config.toml").read_bytes()).hexdigest() != value["runtime_config_sha256"]
                or (home / "config.toml").read_bytes() != CONFIG_TEXT.encode("utf8")):
            raise PermissionError("Reviewed Codex binary/private runtime configuration differs; nothing started.")
        # Fixed executable, no shell, no inherited provider credentials or proxy settings.
        environment = {k: os.environ[k] for k in ("SystemRoot", "WINDIR", "COMSPEC", "TEMP", "TMP") if k in os.environ}
        environment["CODEX_HOME"] = str(home)
        command = [str(executable), "app-server", "--listen", "stdio://", "-c",
                   "forced_chatgpt_workspace_id=" + canonical(value["workspace"])]
        self.process = process_factory(command, cwd=str(home / "workspace"), env=environment,
                                       stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                       creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        self.messages = queue.Queue(maxsize=256)
        self.serial = 0
        self.closed = False
        self.policy = policy
        self.protocol_verified = False
        self.reader = threading.Thread(target=self._read, daemon=True)
        self.reader.start()
        try:
            self.request("initialize", {"clientInfo": {"name": "acc_personal", "title": "Action Creates Clarity", "version": "1"},
                                        "capabilities": {"experimentalApi": True}})
            self.notify("initialized")
            actual = self.request("config/read", {"includeLayers": False}).get("config", {})
            changed = [key for key, expected in CONFIG.items() if config_value(actual, key) != expected]
            if actual.get("forced_chatgpt_workspace_id") != value["workspace"]:
                changed.append("forced_chatgpt_workspace_id")
            if actual.get("sandbox_mode") is not None or actual.get("sandbox_workspace_write") is not None:
                changed.append("legacy_sandbox_override")
            if changed:
                raise PermissionError("Effective Codex configuration differs (" + ", ".join(changed) + "); inference remains disabled.")
        except Exception:
            self.close()
            raise

    def _read(self):
        try:
            while not self.closed:
                line = self.process.stdout.readline(MAX_LINE + 1)
                if not line or len(line) > MAX_LINE:
                    raise RuntimeError("Codex stream ended or exceeded its bound.")
                value = json.loads(line.decode("utf8"))
                if not isinstance(value, dict):
                    raise ValueError("Invalid Codex protocol message.")
                self.messages.put_nowait(value)
        except Exception:
            try:
                self.messages.put_nowait({"_closed": True})
            except queue.Full:
                pass

    def notify(self, method):
        if method != "initialized":
            raise PermissionError("Unsupported Codex notification.")
        self._write({"method": method})

    def _write(self, value):
        if self.closed or self.process.poll() is not None:
            raise RuntimeError("The private Codex connection is unavailable; no retry.")
        self.process.stdin.write((canonical(value) + "\n").encode("utf8"))
        self.process.stdin.flush()

    def receive(self, timeout=20):
        try:
            value = self.messages.get(timeout=max(.001, timeout))
        except queue.Empty:
            raise RuntimeError("Codex timed out; nothing was retried.") from None
        if value.get("_closed"):
            raise RuntimeError("The private Codex connection closed.")
        if "method" in value and "id" in value:
            # No approval, tool execution, token export, or credential-refresh RPCs.
            self.close()
            raise PermissionError("Codex requested an unsupported client action; connection stopped.")
        return value

    def request(self, method, params=None, *, on_event=None):
        if method not in CALLS:
            raise PermissionError("This Codex method is outside ACC's subscription scope.")
        self.serial += 1
        identity = self.serial
        self._write({"id": identity, "method": method, "params": params or {}})
        deadline = time.monotonic() + 20
        for _ in range(256):
            value = self.receive(deadline - time.monotonic())
            if value.get("id") == identity:
                if "error" in value:
                    # Do not expose raw errors, environment or provider diagnostics.
                    error = value["error"]
                    if isinstance(error, dict) and error.get("code") in ("usageLimitExceeded", "subscription_sharing_usage_limit_exceeded"):
                        raise PlanLimitError("ChatGPT usage limit reached. Open Manage usage.")
                    raise CodexOperationError(method, error.get("code") if isinstance(error, dict) else None)
                result = value.get("result")
                if not isinstance(result, dict):
                    raise RuntimeError("Codex returned an invalid protocol result.")
                return result
            if on_event:
                on_event(value)
        raise RuntimeError("Codex metadata stream exceeded its bound.")

    def verify_inference_protocol(self):
        if not self.protocol_verified:
            self.policy.active()
            if hashlib.sha256(self.policy.executable.read_bytes()).hexdigest() != self.policy.value["executable_sha256"]:
                raise CodexProtocolError()
            check_inference_protocol(self.policy.executable)
            self.protocol_verified = True

    def close(self):
        self.closed = True
        if self.process.poll() is None:
            self.process.terminate()  # Only this object's separately started child.
        for pipe in (self.process.stdin, self.process.stdout):
            try:
                pipe.close()
            except OSError:
                pass


class CodexPlanRuntime:
    def __init__(self, policy, *, rpc_factory=StdioRPC):
        self.policy, self.factory = policy, rpc_factory
        self.rpc = None
        self.lock = threading.RLock()
        self.generation = uuid.uuid4().hex
        self.account = None
        self.models = []
        self.quota = None
        self.observed_at = None
        self.login = None
        self.limit_latched = False
        self.progress = None
        self.research = []
        self.turn_events = deque()
        self.failure = None
        self.protocol_blocked = False
        self.notice = "Connect your ChatGPT subscription. No API key is used."

    def status(self):
        quota = self._quota_view()
        fresh = quota["state"] not in {"stale", "unavailable"}
        ready = bool(self.rpc and self.account and MODEL in self.models and not self.limit_latched and not self.protocol_blocked
                     and self._included_usage_allowed())
        return {"connected": bool(self.rpc and self.account), "ready": ready,
                "account": self.account, "quota": quota, "quota_fresh": fresh,
                "limit_reached": self.limit_latched, "notice": self.notice,
                "failure": self.failure,
                "manage_url": USAGE_URL, "login_url": self.login.get("authUrl") if self.login else None}

    def _record_failure(self, stage, error):
        labels = {"protocol": "protocol compatibility checking", "thread_start": "thread creation",
                  "thread_validation": "thread validation", "turn_start": "turn submission",
                  "stream": "reply delivery", "completion": "reply completion"}
        self.failure = {"stage": stage, "kind": "protocol_incompatible" if isinstance(error, CodexProtocolError)
                        else "rpc_rejected" if isinstance(error, CodexOperationError) else "runtime_failure"}
        if isinstance(error, CodexOperationError):
            self.failure.update(operation=error.method, rpc_code=error.rpc_code)
        self.notice = (str(error) if isinstance(error, CodexProtocolError) else
                       "Codex failed during " + labels[stage] +
                       (" (JSON-RPC " + str(error.rpc_code) + ")" if isinstance(error, CodexOperationError) and error.rpc_code is not None else "") + ".")

    def verify_inference_protocol(self):
        with self.lock:
            if not self.rpc:
                raise PermissionError("Connect the private ChatGPT-plan runtime first.")
            try:
                self.rpc.verify_inference_protocol()
                self.protocol_blocked = False
            except Exception as error:
                self.protocol_blocked = True
                self._record_failure("protocol", error)
                raise RuntimeError(self.notice) from None

    def _included_usage_allowed(self):
        return (isinstance(self.quota, dict)
                and self.quota.get("accountId") == self.policy.value["workspace"]
                and self.quota.get("ordinaryUsageAllowed") is True
                and self._quota_view()["state"] in {"available", "warning", "critical"})

    def _quota_view(self):
        raw = self.quota if isinstance(self.quota, dict) else {}
        selected = self.policy.value["quota_limit_id"]
        buckets = raw.get("rateLimitsByLimitId")
        bucket = buckets.get(selected) if isinstance(buckets, dict) else None
        if bucket is None and isinstance(raw.get("rateLimits"), dict) and raw["rateLimits"].get("limitId") == selected:
            bucket = raw["rateLimits"]
        return quota_view({"rateLimitsByLimitId": {selected: bucket}}, observed_at=self.observed_at)

    def _event(self, value):
        method, params = value.get("method"), value.get("params", {})
        if method == "account/updated":
            self.account = None
            self.generation = uuid.uuid4().hex
        if method == "account/rateLimits/updated":
            self.quota, self.observed_at = params, stamp().isoformat()
            if self._quota_view()["state"] == "limit_reached":
                self.limit_latched = True

    def _call(self, method, params=None):
        if not self.rpc:
            raise PermissionError("Connect the private ChatGPT-plan runtime first.")
        def handle(event):
            self._event(event)
            if method == "turn/start" and event.get("params", {}).get("threadId") == params["threadId"]:
                self.turn_events.append(event)
        return self.rpc.request(method, params, on_event=handle)

    def connect(self):
        with self.lock:
            self.policy.active()
            if self.status()['ready']:
                # Foreground preparation may reuse cached metadata. before_send
                # still refreshes the account and quota immediately before inference.
                return self.status()
            if not self.rpc:
                self.rpc = self.factory(self.policy)
            return self.refresh()

    def login_start(self):
        with self.lock:
            self.policy.active()
            if not self.rpc:
                self.rpc = self.factory(self.policy)
            if self.login:
                return self.status()
            result = self._call("account/login/start", {"type": "chatgpt"})
            url = result.get("authUrl", "")
            parsed = urlsplit(url)
            if (result.get("type") != "chatgpt" or parsed.scheme != "https"
                    or parsed.hostname != "auth.openai.com" or parsed.username or parsed.password
                    or parsed.port not in (None, 443) or not isinstance(result.get("loginId"), str)):
                raise PermissionError("Codex did not supply the expected ChatGPT sign-in flow.")
            self.account = None
            self.generation = uuid.uuid4().hex
            self.login = {"authUrl": url, "loginId": result["loginId"]}
            self.notice = "Continue with ChatGPT, then refresh connection and usage. Signing in sends no conversation."
            return self.status()

    def refresh(self):
        with self.lock:
            self.policy.active()
            self.account = None
            account = self._call("account/read", {"refreshToken": False}).get("account")
            if account is None:
                self.models, self.quota, self.observed_at = [], None, None
                self.notice = "Continue with ChatGPT to use your subscription."
                return self.status()
            if (not isinstance(account, dict) or account.get("type") != "chatgpt"
                    or account.get("email", "").casefold() != self.policy.value["expected_email"].casefold()):
                self.models, self.quota, self.observed_at = [], None, None
                self.notice = "The selected account or billing mode differs from its approval."
                raise PermissionError(self.notice)
            self.account = {"email": account["email"], "plan": account.get("planType"),
                            "workspace": self.policy.value["workspace"]}
            self.login = None
            self.models = []
            catalog = self._call("model/list", {"limit": 100})
            self.models = [m["model"] for m in catalog.get("data", []) if isinstance(m, dict) and isinstance(m.get("model"), str)]
            self.quota, self.observed_at = None, None
            try:
                self.quota = self._call("account/rateLimits/read")
                self.observed_at = stamp().isoformat()
            except RuntimeError:
                pass  # Unknown is disclosed; a previously reached limit stays latched.
            quota = self._quota_view()
            if isinstance(self.quota, dict) and self.quota.get("accountId") not in (None, self.policy.value["workspace"]):
                self.account = None
                raise PermissionError("Usage metadata belongs to another workspace; inference remains disabled.")
            if quota["state"] == "limit_reached" or isinstance(self.quota, dict) and self.quota.get("ordinaryUsageAllowed") is False:
                self.limit_latched = True
            elif self._included_usage_allowed():
                self.limit_latched = False
            self.notice = ("Usage limit reached. Review ChatGPT usage settings." if self.limit_latched else
                           "The reviewed model is unavailable in this connection's catalog." if MODEL not in self.models else
                           "Using ChatGPT plan. Catalog access does not prove successful inference.")
            return self.status()

    def identity(self):
        self.policy.active()
        # Identity remains valid when this request consumes the last allowance.
        # A completed reply must still be saved; only new inference is blocked.
        if not self.rpc or not self.account or MODEL not in self.models:
            raise PermissionError(self.notice)
        return digest({"account": self.account, "generation": self.generation})

    def require_ready(self):
        self.identity()
        if self.protocol_blocked:
            raise PermissionError(self.notice)
        if self.limit_latched:
            raise PermissionError("ChatGPT usage limit reached. Review Manage usage; no fallback is available.")
        if not self._included_usage_allowed():
            raise PermissionError("Fresh included-usage permission for the approved workspace is unavailable; no credit or API fallback.")

    def infer(self, wire, fence):
        with self.lock:
            self.verify_inference_protocol()
            payload = json.loads(wire)
            if payload.get("images"):
                from .chat_images import validate_images
                if not self.policy.value.get("allow_image_attachments"):raise PermissionError("Image transmission is not authorized.")
                validate_images(payload["images"])
            self.progress={"conversation_id":payload["context"]["conversation_id"],"request_sha256":hashlib.sha256(wire).hexdigest(),"text":"","started":time.monotonic()}
            streamed=""
            with fence() as identity:
                self.require_ready()
                if identity != payload["connection_sha256"] or identity != self.identity():
                    raise PermissionError("Account changed; review a fresh request.")
            web = payload["web_search"]
            if web and not self.policy.value["allow_web_search"]:
                raise PermissionError("Online research is not authorized.")
            self.research = []
            self.turn_events.clear()
            self.failure = None
            self.notice = "Codex did not complete this reply."
            stage = "thread_start"
            try:
                started = self._call("thread/start", {"model": MODEL, "modelProvider": "openai", "ephemeral": True,
                    "cwd": str(self.policy.runtime_home / "workspace"), "approvalPolicy": "never", "permissions": PERMISSION_PROFILE,
                    "baseInstructions": payload["instructions"],
                    "config": {"web_search": "live" if web else "disabled"}})
                thread = started.get("thread", {})
                stage = "thread_validation"
                profile = started.get("activePermissionProfile")
                if (started.get("model") != MODEL or started.get("modelProvider") != "openai"
                        or thread.get("ephemeral") is not True or not isinstance(thread.get("id"), str)
                        or started.get("instructionSources") or not isinstance(profile, dict)
                        or profile.get("id") != PERMISSION_PROFILE or profile.get("extends") is not None
                        or started.get("cwd") != str(self.policy.runtime_home / "workspace")
                        or started.get("approvalPolicy") != "never"):
                    raise PermissionError("Codex thread identity or instruction scope differs; no turn was started.")
                # Recheck revocation/context/account after thread creation and directly
                # before the only inference-starting RPC. No persistent thread resume.
                with fence() as current:
                    self.require_ready()
                    if current != identity or current != self.identity():
                        raise PermissionError("Account or request changed before inference.")
                    stage = "turn_start"
                    turn = self._call("turn/start", {"threadId": thread["id"], "model": MODEL, "effort": "low",
                        "approvalPolicy": "never", "permissions": PERMISSION_PROFILE,
                        "input": [{"type": "text", "text": canonical(payload["context"])}] +
                            [{"type":"image","url":image["data_url"]} for image in payload.get("images",[])],
                        "outputSchema": payload["output_schema"]})
                turn_id = turn.get("turn", {}).get("id")
                if not isinstance(turn_id, str):
                    raise RuntimeError("Codex returned no turn identity.")
                deadline, texts, usage, total = time.monotonic() + 180, {}, {}, 0
                stage = "stream"
                for _ in range(4096):
                    event = self.turn_events.popleft() if self.turn_events else self.rpc.receive(deadline - time.monotonic())
                    total += len(canonical(event).encode("utf8"))
                    if total > 4 * MAX_LINE or time.monotonic() >= deadline:
                        raise RuntimeError("Codex response exceeded its local delivery bound.")
                    self._event(event)
                    params, method = event.get("params", {}), event.get("method")
                    if method == "account/updated":
                        raise PermissionError("Account changed during inference.")
                    if params.get("threadId") != thread["id"]:
                        continue
                    if params.get("turnId", turn_id) != turn_id:
                        raise PermissionError("Codex returned an unrelated turn.")
                    if method == "item/agentMessage/delta":
                        delta=params.get("delta")
                        if isinstance(delta,str):
                            streamed+=delta
                            if len(streamed)>MAX_LINE:raise RuntimeError("Reply preview exceeded its bound.")
                            self.progress={**self.progress,"text":partial_reply(streamed)}
                    if method == "thread/tokenUsage/updated":
                        reported=params.get("tokenUsage")
                        last=reported.get("last",{}) if isinstance(reported,dict) else {}
                        fields={"input_tokens":"inputTokens","output_tokens":"outputTokens","total_tokens":"totalTokens"}
                        if isinstance(last,dict) and all(type(last.get(key)) is int and 0<=last[key]<=2**53-1 for key in fields.values()):
                            usage={key:last[field] for key,field in fields.items()}
                    if method == "item/completed":
                        item = params.get("item", {})
                        kind = item.get("type")
                        if kind == "agentMessage":
                            texts[item["id"]] = (item.get("phase"), item.get("text", ""))
                        elif kind == "webSearch" and web:
                            self.research.append({"type": "web_search", "status": "completed"})
                        elif kind not in {"userMessage", "reasoning"}:
                            raise PermissionError("An unapproved tool was used; reply rejected.")
                    if method == "turn/completed":
                        stage = "completion"
                        completed = params.get("turn", {})
                        if completed.get("id") != turn_id or completed.get("status") != "completed":
                            error = completed.get("error") or {}
                            code = error.get("codexErrorInfo") or error.get("code")
                            if code in ("usageLimitExceeded", "subscription_sharing_usage_limit_exceeded"):
                                self.limit_latched = True
                                self.notice = "ChatGPT usage limit reached. Open Manage usage."
                            raise RuntimeError("Codex did not complete inference.")
                        final = [text for phase, text in texts.values() if phase == "final_answer"]
                        text = final[-1] if final else list(texts.values())[-1][1] if texts else ""
                        if not text.strip() or len(text.encode("utf8")) > 131072:
                            raise RuntimeError("Codex returned empty or oversized completed text.")
                        self.progress=None
                        self.notice = "Reply completed using your ChatGPT plan."
                        return {"model": started["model"], "status": "completed", "usage": usage,
                                "generation_seconds":round(time.monotonic()-(deadline-180),3),
                                "output": [{"type": "message", "content": [{"type": "output_text", "text": text}]}]}
                raise RuntimeError("Codex response did not finish within its event bound.")
            except PlanLimitError:
                self.progress=None
                self.limit_latched = True
                self.notice = "ChatGPT usage limit reached. Open Manage usage."
                self.close()
                raise
            except Exception as error:
                self.progress=None
                if not self.limit_latched:
                    self._record_failure(stage, error)
                self.close()
                raise

    def close(self):
        with self.lock:
            if self.rpc:
                self.rpc.close()
            self.rpc, self.account, self.login = None, None, None
            self.generation = uuid.uuid4().hex
