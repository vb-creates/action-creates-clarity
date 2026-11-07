"""Provider-capable Newsletter stages. Constructor is unarmed; no credentials read here."""
import hashlib
import json
from dataclasses import dataclass

from .writing_evaluation import Policy, EvaluationGeneration, MODEL, PRICE_DATE, INPUT_FRAMING_ALLOWANCE, CACHE_WRITE_RATE, OUTPUT_RATE
from .writing_native import canonical
from .newsletter import PROMPT, PROMPT_VERSION, schema, validate


@dataclass(frozen=True)
class NewsletterPolicy(Policy):
    stage: str = "draft"
    max_input_bytes: int = 31904
    max_output_tokens: int = 6000

    def __post_init__(self):
        if (self.stage not in ("topics","draft") or self.model!=MODEL or type(self.max_attempts) is not int or self.max_attempts!=1
                or type(self.max_input_bytes) is not int or self.max_input_bytes!=31904 or type(self.max_output_tokens) is not int
                or self.max_output_tokens!=(1800 if self.stage=="topics" else 6000) or self.pricing_date!=PRICE_DATE):
            raise ValueError("Unsupported Newsletter model, stage or request bounds.")

    def terms(self):
        return {**super().terms(),"stage":self.stage,"prompt_version":PROMPT_VERSION,"format":"newsletter",
                "scope":"One topic attempt and one separately consented drafting attempt; no automatic retries."}


def payload(context,policy):
    exposure={"sources":[{"conversation_id":s["conversation_id"],"selected_user_messages":[
        {key:t[key] for key in ("id","sequence","created_at","input_method","start","end","quote")} for t in s["selections"]]}
        for s in context["sources"]],"writing_guidance":context["guidance"],"stage":context["stage"],"selected_topic":context["selected_topic"]}
    request={"model":policy.model,"store":False,"max_output_tokens":policy.max_output_tokens,"reasoning":{"effort":"low"},
        "service_tier":"default","truncation":"disabled","input":[{"role":"system","content":PROMPT},{"role":"user","content":canonical(exposure)}],
        "text":{"format":{"type":"json_schema","name":"newsletter_"+context["stage"],"strict":True,"schema":schema(context["stage"])}}}
    wire=canonical(request).encode("utf8")
    if len(wire)>policy.max_input_bytes: raise ValueError("Selected sources, guidance and topic exceed the bounded request byte ceiling. Select smaller source spans.")
    return wire


class NewsletterEvaluation:
    model=MODEL

    def __init__(self,db,ledgers,*,armed=False,credentials=None,connection_factory=None):
        if set(ledgers)!={"topics","draft"} or ledgers["topics"].path==ledgers["draft"].path:
            raise ValueError("Separate persistent one-attempt Newsletter ledgers are required.")
        self.stages={}
        for stage,ledger in ledgers.items():
            policy=NewsletterPolicy(stage=stage,max_output_tokens=1800 if stage=="topics" else 6000)
            self.stages[stage]=EvaluationGeneration(db,ledger,policy=policy,armed=armed,credentials=credentials,connection_factory=connection_factory)

    def availability(self):
        stages={stage:c.availability() for stage,c in self.stages.items()}
        return {"provider":"ai","available":any(c["available"] for c in stages.values()),"stages":stages,
                "notice":"Paid Newsletter generation stays disabled until separate authorization. Writing-quality evaluation is deferred."}

    def disclosure(self,context):
        policy=self.stages[context["stage"]].policy
        wire=payload(context,policy)
        estimate=round(((len(wire)+INPUT_FRAMING_ALLOWANCE)*CACHE_WRITE_RATE+policy.max_output_tokens*OUTPUT_RATE)/1_000_000,6)
        return {**policy.terms(),"request_sha256":hashlib.sha256(wire).hexdigest(),"input_bytes":len(wire),
                "estimated_input_token_ceiling":len(wire)+INPUT_FRAMING_ALLOWANCE,
                "request_estimate_ceiling_usd":estimate,"maximum_estimate_usd":policy.maximum_estimate(),"provider_request":json.loads(wire)}

    def call(self,identifier,context,recheck):
        controller=self.stages[context["stage"]]
        return controller.perform(identifier,context,recheck,payload(context,controller.policy),lambda result:validate(result,context))

    def evidence(self,batch):
        controller=self.stages[batch["stage"]]
        record=controller.ledger.get(batch["id"])
        return {**record,"policy":controller.policy.terms(),"batch_status":batch["status"]} if record else None
