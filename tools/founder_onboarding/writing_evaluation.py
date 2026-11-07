"""Disabled-by-default source-aware writing evaluation, separate from r2."""
from datetime import datetime, timezone
from src.native_ai import canonical
from . import real_evaluation as real
from .r2_evaluation import R2EvaluationPolicy, R2Evaluation
from .source_context import SourceContext
from .conversation_ai import serialize_context

PREFIX='source-writing-evaluation-20261106-r1'
REQUEST_SHA256='6079d88e2874f5b6b0ec58e2696ff87c6fc5e13fe57d2b2ca087d3a5d698cf4e'
REQUEST_BYTES=10317
REQUEST_NAME=PREFIX+'.request.json'
REVIEW_NAME=PREFIX+'.runtime-review.json'
LEDGER_NAME=PREFIX+'.allowance.json'
PRICING_REVISION='2026-11-06.source-writing-r1'
PRICING_EXPIRY=datetime(2026,11,6,18,29,tzinfo=timezone.utc)
SOURCE_ID='source-34ffeeda668a603bef25e15e'
EXCERPT_SHA256='77c942856fa98e85359aceb9d25d587b0f11a84b94e94492d7fbf39f71913ae1'


class WritingEvaluationPolicy(R2EvaluationPolicy):
    def contract(self):
        return {'version':3,'request_sha256':REQUEST_SHA256,'request_bytes':REQUEST_BYTES,
            'request_name':REQUEST_NAME,'ledger_name':LEDGER_NAME,'pricing_revision':PRICING_REVISION,'pricing_expiry':PRICING_EXPIRY}

    def __init__(self,record,folder,*,approval_sha256=None):
        super().__init__(record,folder,approval_sha256=approval_sha256)
        entries=self.context['authorized_source_context']['entries']
        if (len(entries)!=1 or entries[0]['source_id']!=SOURCE_ID or entries[0]['revision']!=1
                or entries[0]['section_sha256']!=EXCERPT_SHA256 or entries[0]['role']!='approved_decision'
                or entries[0]['line_start']!=16 or entries[0]['line_end']!=22
                or self.context['research_approaches'] or self.choice['method_ids']):
            raise PermissionError('Only the one reviewed approved writing excerpt is eligible; no shared method expansion.')
        self.source_expiry=datetime.fromisoformat(entries[0]['expires_at'])
        if self.expiry>self.source_expiry:
            raise PermissionError('Evaluation cannot outlive its source permission.')

    def active(self):
        super().active()
        if real.stamp()>=self.source_expiry:
            raise PermissionError('Writing source expired; no automatic renewal.')


class WritingEvaluation(R2Evaluation):
    def __init__(self,policy,ledger,*,journey,**kwargs):
        super().__init__(policy,ledger,journey=journey,**kwargs)
        self.source_context=SourceContext(journey.owner)

    def check_sources(self,owner):
        current=self.source_context.for_question(owner,self.policy.question)
        if current!=self.policy.context['authorized_source_context']:
            raise BlockingIOError('Approved source, revision, permission, expiry or selected text changed; review a fresh request.')

    def check_personal_projection(self,state):
        # Whole baseline state is still compared by the inherited guard. The
        # writing request deliberately omits old notes/unconfirmed activities.
        for key in ('confirmed_profile','effective_objective','personal_discoveries','confirmed_outcomes','completion_corrections'):
            if state[key]!=self.policy.context[key]:
                raise PermissionError('Reviewed confirmed personal context changed.')

    def check_payload(self,payload):
        wire=serialize_context(self.policy.context,self.policy.value['max_output_tokens'])
        self.policy.wire(wire)
        if canonical(payload).encode()!=wire:
            raise PermissionError('The existing source-aware serializer no longer produces the exact reviewed request.')
