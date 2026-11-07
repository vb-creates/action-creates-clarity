"""Disabled-by-default two-stage bounded Long Post evaluation using the accepted transport."""
import hashlib
import json
from dataclasses import dataclass

from .writing_evaluation import (
    Policy, EvaluationGeneration, MODEL, PRICE_DATE, MAX_INPUT_BYTES, INPUT_FRAMING_ALLOWANCE,
    CACHE_WRITE_RATE, OUTPUT_RATE,
)
from .writing_native import canonical
from .writing_long import PROMPT, PROMPT_VERSION, schema, validate


@dataclass(frozen=True)
class LongPolicy(Policy):
    stage: str = "draft"
    max_output_tokens: int = 4000

    def __post_init__(self):
        if (self.stage not in ("topics", "draft") or self.model != MODEL or self.max_attempts != 1
                or type(self.max_attempts) is not int or self.max_input_bytes != MAX_INPUT_BYTES
                or type(self.max_input_bytes) is not int or type(self.max_output_tokens) is not int
                or self.max_output_tokens != (1200 if self.stage == "topics" else 4000)
                or self.pricing_date != PRICE_DATE):
            raise ValueError("Unsupported Long Post model, stage or evaluation limit.")

    def terms(self):
        return {**super().terms(), "stage": self.stage, "prompt_version": PROMPT_VERSION,
                "scope": "One attempt for this stage; topics and drafting require separate consent."}


def payload(context, policy):
    source = context["source"]
    exposure = {"conversation_id": source["conversation_id"],
        "selected_user_messages": [{key: t[key] for key in ("id", "sequence", "created_at", "input_method", "start", "end", "quote")}
                                   for t in source["selections"]],
        "writing_guidance": context["guidance"], "stage": context["stage"],
        "selected_topic": context["selected_topic"]}
    request = {"model": policy.model, "store": False, "max_output_tokens": policy.max_output_tokens,
        "reasoning": {"effort": "low"}, "service_tier": "default", "truncation": "disabled",
        "input": [{"role": "system", "content": PROMPT},
                  {"role": "user", "content": canonical(exposure)}],
        "text": {"format": {"type": "json_schema", "name": "long_post_" + context["stage"],
                            "strict": True, "schema": schema(context["stage"])}}}
    wire = canonical(request).encode("utf8")
    if len(wire) > policy.max_input_bytes:
        raise ValueError("Selected words, guidance and topic exceed this evaluation input cap. Select less and review again.")
    return wire


class LongEvaluation:
    """Caller must supply two persistent policy-pinned ledgers. No key/environment access."""
    model = MODEL

    def __init__(self, db, ledgers, *, armed=False, credentials=None, connection_factory=None):
        if set(ledgers) != {"topics", "draft"} or ledgers["topics"].path == ledgers["draft"].path:
            raise ValueError("Separate persistent one-attempt ledgers are required for topics and drafting.")
        self.stages = {}
        for stage, ledger in ledgers.items():
            policy = LongPolicy(stage=stage, max_output_tokens=1200 if stage == "topics" else 4000)
            self.stages[stage] = EvaluationGeneration(db, ledger, policy=policy, armed=armed,
                                                    credentials=credentials, connection_factory=connection_factory)

    def availability(self):
        stages = {stage: controller.availability() for stage, controller in self.stages.items()}
        return {"provider": "ai", "available": any(s["available"] for s in stages.values()), "stages": stages,
                "notice": "Bounded Long Post evaluation: separate topic and draft consent; one attempt each, no automatic retries."}

    def disclosure(self, context):
        controller = self.stages[context["stage"]]
        policy = controller.policy
        wire = payload(context, policy)
        return {**policy.terms(), "request_sha256": hashlib.sha256(wire).hexdigest(), "input_bytes": len(wire),
                "estimated_input_token_ceiling": len(wire) + INPUT_FRAMING_ALLOWANCE,
                "request_estimate_ceiling_usd": round(((len(wire) + INPUT_FRAMING_ALLOWANCE) * CACHE_WRITE_RATE
                                                     + policy.max_output_tokens * OUTPUT_RATE) / 1_000_000, 6),
                "maximum_estimate_usd": policy.maximum_estimate(), "provider_request": json.loads(wire)}

    def call(self, identifier, context, recheck):
        controller = self.stages[context["stage"]]
        return controller.perform(identifier, context, recheck, payload(context, controller.policy),
                                  lambda result: validate(result, context))

    def evidence(self, batch):
        controller = self.stages[batch["stage"]]
        record = controller.ledger.get(batch["id"])
        return {**record, "policy": controller.policy.terms(), "batch_status": batch["status"]} if record else None
