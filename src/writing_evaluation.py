"""Bounded real writing provider. No credentials/probes; disabled until armed."""
import hashlib
import http.client
import json
import re
import sqlite3
from contextlib import closing
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from difflib import SequenceMatcher
from pathlib import Path

from .writing_generation import WritingGeneration, PROMPT, OUTPUT_SCHEMA, validate_output
from .writing_native import canonical, digest
from .writing_dispatch import authorization_fence

ENDPOINT = "https://api.openai.com/v1/responses"
MODEL = "gpt-6.1-sol"
PRICE_DATE = "2026-10-25"
PRICE_VALID_UNTIL = "2026-11-01"
MAX_INPUT_BYTES = 15904
INPUT_FRAMING_ALLOWANCE = 4096
MAX_OUTPUT_TOKENS = 2400
INPUT_RATE = 2.0
CACHED_RATE = 0.1
CACHE_WRITE_RATE = 5.0
OUTPUT_RATE = 10.0
MAX_ATTEMPTS = 1
EVALUATION_PROMPT_VERSION = "short-posts-evaluation-v1"

LEDGER_SCHEMA = """
CREATE TABLE IF NOT EXISTS evaluation_policy(id INTEGER PRIMARY KEY CHECK(id=1),policy_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS provider_attempts(
    batch_id TEXT PRIMARY KEY,request_sha256 TEXT NOT NULL,context_sha256 TEXT NOT NULL,
    model TEXT NOT NULL,estimate_usd REAL NOT NULL,status TEXT NOT NULL,
    created_at TEXT NOT NULL,completed_at TEXT,returned_model TEXT,usage_json TEXT,
    http_status INTEGER,error_kind TEXT);
"""


def now():
    return datetime.now(timezone.utc).isoformat()


@dataclass(frozen=True)
class Policy:
    model: str = MODEL
    max_attempts: int = MAX_ATTEMPTS
    max_input_bytes: int = MAX_INPUT_BYTES
    max_output_tokens: int = MAX_OUTPUT_TOKENS
    pricing_date: str = PRICE_DATE

    def __post_init__(self):
        if (self.model != MODEL or type(self.max_attempts) is not int or self.max_attempts != 1
                or type(self.max_input_bytes) is not int or not 1024 <= self.max_input_bytes <= MAX_INPUT_BYTES
                or type(self.max_output_tokens) is not int or not 512 <= self.max_output_tokens <= MAX_OUTPUT_TOKENS
                or self.pricing_date != PRICE_DATE):
            raise ValueError("Unsupported writing evaluation model, policy or limits.")

    def terms(self):
        return {**asdict(self), "endpoint": ENDPOINT, "prompt_version": EVALUATION_PROMPT_VERSION, "reasoning": "low", "service_tier": "default",
                "input_token_bound": self.max_input_bytes + INPUT_FRAMING_ALLOWANCE,
                "pricing_valid_until": PRICE_VALID_UNTIL, "input_rate_per_million": INPUT_RATE,
                "cached_rate_per_million": CACHED_RATE, "cache_write_ceiling_per_million": CACHE_WRITE_RATE,
                "output_rate_per_million": OUTPUT_RATE, "store": False, "automatic_retries": 0}

    def is_current(self):
        return datetime.now(timezone.utc).date().isoformat() <= PRICE_VALID_UNTIL

    def maximum_estimate(self):
        return round(((self.max_input_bytes + INPUT_FRAMING_ALLOWANCE) * CACHE_WRITE_RATE
                      + self.max_output_tokens * OUTPUT_RATE) / 1_000_000, 6)


class AttemptLedger:
    def __init__(self, path, policy=Policy()):
        self.path, self.policy = Path(path).absolute(), policy
        if self.path.is_symlink() or self.path.is_junction() or self.path.resolve() != self.path:
            raise ValueError("Redirected evaluation ledger refused.")
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self.path, timeout=15)) as con, con:
            con.executescript(LEDGER_SCHEMA)
            con.execute("BEGIN IMMEDIATE")
            expected = canonical(policy.terms())
            old = con.execute("SELECT policy_json FROM evaluation_policy WHERE id=1").fetchone()
            if old and old[0] != expected:
                raise RuntimeError("Existing evaluation policy differs; limits cannot silently reset or expand.")
            con.execute("INSERT OR IGNORE INTO evaluation_policy VALUES(1,?)", (expected,))

    def reserve(self, batch_id, context, estimate):
        with closing(sqlite3.connect(self.path, timeout=15)) as con, con:
            con.execute("BEGIN IMMEDIATE")
            if con.execute("SELECT 1 FROM provider_attempts WHERE batch_id=?", (batch_id,)).fetchone():
                raise RuntimeError("This attempt is already spent; no resend or automatic retry.")
            if con.execute("SELECT COUNT(*) FROM provider_attempts").fetchone()[0] >= self.policy.max_attempts:
                raise RuntimeError("The single provider-attempt budget is exhausted.")
            con.execute("INSERT INTO provider_attempts(batch_id,request_sha256,context_sha256,model,estimate_usd,status,created_at) "
                        "VALUES(?,?,?,?,?,'reserved',?)", (batch_id, context["evaluation"]["request_sha256"],
                        context["context_sha256"], self.policy.model, estimate, now()))

    def update(self, batch_id, status, *, returned_model=None, usage=None, http_status=None, error_kind=None):
        with closing(sqlite3.connect(self.path, timeout=15)) as con, con:
            con.execute("UPDATE provider_attempts SET status=?,completed_at=?,returned_model=COALESCE(?,returned_model),"
                        "usage_json=COALESCE(?,usage_json),http_status=COALESCE(?,http_status),error_kind=? WHERE batch_id=?",
                        (status, now(), returned_model, canonical(usage) if usage is not None else None,
                         http_status, error_kind, batch_id))

    def get(self, batch_id):
        with closing(sqlite3.connect(self.path, timeout=15)) as con:
            con.row_factory = sqlite3.Row
            row = con.execute("SELECT * FROM provider_attempts WHERE batch_id=?", (batch_id,)).fetchone()
            if not row:
                return None
            result = dict(row)
            raw = result.pop("usage_json")
            result["usage"] = json.loads(raw) if raw else None
            return result

    def used(self):
        with closing(sqlite3.connect(self.path, timeout=15)) as con:
            return con.execute("SELECT COUNT(*) FROM provider_attempts").fetchone()[0]


def payload(source, guidance, policy):
    from .processing import X_LENGTH_CONTRACT
    selected = [{"message_id": t["id"], "sequence": t["sequence"], "created_at": t["created_at"],
                 "input_method": t["input_method"], "start": t["start"], "end": t["end"], "quote": t["quote"]}
                for t in source["selections"]]
    exposure = {"conversation_id": source["conversation_id"], "selected_user_messages": selected, "writing_guidance": guidance}
    request = {"model": policy.model, "store": False, "max_output_tokens": policy.max_output_tokens,
               "reasoning": {"effort": "low"}, "service_tier": "default", "truncation": "disabled",
               "input": [{"role": "system", "content": PROMPT + "\n" + X_LENGTH_CONTRACT
                         + "\nUse a different exact source passage for each genuinely different idea. If three supported ideas are absent, return insufficient."},
                         {"role": "user", "content": canonical(exposure)}],
               "text": {"format": {"type": "json_schema", "name": "short_posts", "strict": True, "schema": OUTPUT_SCHEMA}}}
    wire = canonical(request).encode("utf8")
    if len(wire) > policy.max_input_bytes:
        raise ValueError("Selected words/guidance exceed this evaluation's input limit. Select less material and review again.")
    return wire


def usage_record(data, policy):
    raw = data.get("usage")
    def number(value):
        return value if type(value) is int and value >= 0 else None
    if not isinstance(raw, dict):
        return {"input_tokens": None, "output_tokens": None, "total_tokens": None,
                "estimated_cost_usd": None, "notice": "Provider usage unavailable; attempt remains spent."}
    details = raw.get("input_tokens_details") if isinstance(raw.get("input_tokens_details"), dict) else {}
    output = raw.get("output_tokens_details") if isinstance(raw.get("output_tokens_details"), dict) else {}
    counts = {key: number(raw.get(key)) for key in ("input_tokens", "output_tokens", "total_tokens")}
    counts.update(cached_input_tokens=number(details.get("cached_tokens")),
                  cache_write_tokens=number(details.get("cache_write_tokens")), reasoning_tokens=number(output.get("reasoning_tokens")))
    inputs, outputs = counts["input_tokens"], counts["output_tokens"]
    counts["estimated_cost_usd"] = None
    if inputs is not None and outputs is not None:
        cached = min(counts["cached_input_tokens"] or 0, inputs)
        writes = min(counts["cache_write_tokens"] or 0, inputs - cached)
        standard_rate = INPUT_RATE if counts["cache_write_tokens"] is not None else CACHE_WRITE_RATE
        counts["estimated_cost_usd"] = round(((inputs - cached - writes) * standard_rate + cached * CACHED_RATE
                                            + writes * CACHE_WRITE_RATE + outputs * OUTPUT_RATE) / 1_000_000, 6)
    return counts


def validate_ideas(result, source):
    validate_output(result, source)
    quotes = []
    for post in result["posts"]:
        quote = re.sub(r"\W+", " ", post["source_quote"].casefold()).strip()
        if any(quote == prior or SequenceMatcher(None, quote, prior).ratio() > .88 for prior in quotes):
            raise ValueError("Different posts need different supported source passages, not repeated paraphrases.")
        quotes.append(quote)


class EvaluationGeneration(WritingGeneration):
    def __init__(self, db, ledger, *, policy=Policy(), armed=False, credentials=None, connection_factory=None):
        super().__init__(db)
        if ledger.policy != policy:
            raise ValueError("Ledger and request policy must match.")
        self.ledger, self.policy, self.armed = ledger, policy, armed
        self.credentials = credentials
        self.connection_factory = connection_factory or (lambda: http.client.HTTPSConnection("api.openai.com", 443, timeout=60))

    def availability(self):
        used = self.ledger.used()
        current = self.policy.is_current()
        enabled = self.armed and current and self.credentials is not None and used < self.policy.max_attempts
        notice = ("Real writing evaluation is DISABLED; no credentials or provider calls." if not self.armed
                  else "Evaluation model/pricing policy expired; no provider calls." if not current
                  else "The single provider attempt is spent; no automatic retry." if used >= self.policy.max_attempts
                  else "Explicit evaluation credentials are unavailable." if self.credentials is None
                  else "One exact-request consent is required; failures and timeouts consume the attempt.")
        return {"provider": "ai", "available": enabled, "evaluation": self.policy.terms(),
                "attempts_used": used, "attempts_remaining": max(0, self.policy.max_attempts - used), "notice": notice}

    def native_model(self):
        return self.policy.model

    def native_prompt_version(self):
        return EVALUATION_PROMPT_VERSION

    def native_context(self, source, guidance):
        wire = payload(source, guidance, self.policy)
        evaluation = {**self.policy.terms(), "request_sha256": hashlib.sha256(wire).hexdigest(),
                      "input_bytes": len(wire), "estimated_input_token_ceiling": len(wire) + INPUT_FRAMING_ALLOWANCE,
                      "maximum_estimate_usd": self.policy.maximum_estimate(),
                      "request_estimate_ceiling_usd": round(((len(wire) + INPUT_FRAMING_ALLOWANCE) * CACHE_WRITE_RATE
                                                          + self.policy.max_output_tokens * OUTPUT_RATE) / 1_000_000, 6)}
        evaluation["provider_request"] = json.loads(wire)
        context = {"source": source, "guidance": guidance, "evaluation": evaluation}
        context["context_sha256"] = digest(context)
        return context

    def prepare_native(self, data):
        from .writing_conversations import _metadata
        reviewed = super().prepare_native(data)
        with self.db.connect() as con:
            if _metadata(con, reviewed["source"]["conversation_id"])["kind"] != "brain_dump_v2":
                raise ValueError("This evaluation requires a saved independent Brain Dump V2 source.")
        return reviewed

    def generate(self, data):
        if not isinstance(data, dict) or not isinstance(data.get("source"), dict) or data["source"].get("type") != "brain_dump_conversation":
            raise ValueError("Select a saved Brain Dump conversation for this evaluation.")
        return super().generate(data)

    def native_evidence(self, batch):
        evidence = self.ledger.get(batch["id"])
        if evidence:
            batch["evaluation"] = {**evidence, "policy": self.policy.terms(), "batch_status": batch["status"]}
        return batch

    def call_native(self, batch_id, context, data):
        return self.perform(batch_id, context,
            lambda: self.prepare_native({"source": data["source"], "guidance": data["guidance"]}),
            payload(context["source"], context["guidance"], self.policy),
            lambda result: validate_ideas(result, context["source"]))

    def perform(self, batch_id, context, recheck, wire, validator):
        if not self.armed or self.credentials is None:
            raise RuntimeError("Paid writing evaluation is disabled.")
        if not self.policy.is_current():
            raise RuntimeError("Evaluation pricing/model policy expired; review it before transmission.")
        if recheck() != context:
            raise BlockingIOError("The exact reviewed request changed before admission.")
        self.ledger.reserve(batch_id, context, context["evaluation"]["request_estimate_ceiling_usd"])
        connection = None
        try:
            connection = self.connection_factory()
            connection.connect()
            with authorization_fence(self.db.path):
                if recheck() != context:
                    raise BlockingIOError("Writing authorization changed before transmission.")
                key = self.credentials()
                if not isinstance(key, str) or not key.strip() or len(key) > 512 or any(c in key for c in "\r\n"):
                    raise RuntimeError("Explicit evaluation credential unavailable.")
                self.ledger.update(batch_id, "transmission_started")
                connection.request("POST", "/v1/responses", body=wire,
                                   headers={"Content-Type": "application/json", "Authorization": "Bearer " + key.strip()})
                key = None
            response = connection.getresponse()
            status = response.status
            self.ledger.update(batch_id, "response_received", http_status=status)
            body = response.read(262145)
            if len(body) > 262144:
                raise RuntimeError("Provider response exceeds the bounded response size.")
            from .posts import strict_json
            returned = strict_json(body)
            if not isinstance(returned, dict):
                raise ValueError("Invalid provider response shape.")
            recorded = usage_record(returned, self.policy)
            model = returned.get("model") if isinstance(returned.get("model"), str) and len(returned["model"]) <= 100 else None
            self.ledger.update(batch_id, "response_received", returned_model=model, usage=recorded, http_status=status)
            if status != 200:
                raise RuntimeError("Provider request rejected; no automatic retry.")
            if not model or not re.fullmatch(r"gpt-6\.1-sol(?:-\d{4}-\d{2}-\d{2})?", model):
                raise ValueError("Provider returned an unexpected model; no substitution accepted.")
            if returned.get("status") != "completed":
                raise ValueError("Provider response incomplete; no partial posts or fallback accepted.")
            if recorded["output_tokens"] is not None and recorded["output_tokens"] > self.policy.max_output_tokens:
                raise ValueError("Provider exceeded the configured output-token limit.")
            if recorded["input_tokens"] is not None and recorded["input_tokens"] > self.policy.max_input_bytes + INPUT_FRAMING_ALLOWANCE:
                raise ValueError("Provider input usage exceeded the conservative bound.")
            text = "".join(part.get("text", "") for item in returned.get("output", []) if item.get("type") == "message"
                           for part in item.get("content", []) if part.get("type") == "output_text")
            result = strict_json(text)
            validator(result)
            self.ledger.update(batch_id, "validated_response")
            return result
        except Exception as exc:
            self.ledger.update(batch_id, "failed", error_kind="authorization_changed" if isinstance(exc, BlockingIOError)
                               else "response_or_transport_failure")
            raise RuntimeError("Writing evaluation failed or permission changed. Attempt remains spent; no automatic retry.") from None
        finally:
            if connection is not None:
                connection.close()
