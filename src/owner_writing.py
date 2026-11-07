"""Owner-scoped wiring for the existing real Short Posts evaluator. Unarmed by default."""
import json
from datetime import datetime, timezone, timedelta
from pathlib import Path
from .owner_config import digest
from .native_ai import path_only, credential_reader
from .posts import exact_fields
from .writing_generation import WritingGeneration
from .writing_evaluation import EvaluationGeneration, Policy, AttemptLedger
from .writing_native import digest as context_digest


class PostsActivation:
    def __init__(self,value,manifest_sha256):
        exact_fields(value,{'version','owner','manifest_sha256','expires_at','ledger','key_file','policy'})
        if type(value['version']) is not int or value['version']!=1 or value['owner']!='native-later' or value['manifest_sha256']!=manifest_sha256:
            raise ValueError('Bind this POSTS allowance to native-later and its exact reviewed owner manifest.')
        self.policy=Policy()
        if value['policy']!=self.policy.terms():raise ValueError('Use the existing one-attempt POSTS policy without substitution or quota expansion.')
        self.expiry=datetime.fromisoformat(value['expires_at'])
        now=datetime.now(timezone.utc)
        if self.expiry.tzinfo is None or not now<self.expiry<=now+timedelta(hours=24):raise ValueError('POSTS approval must expire within 24 hours.')
        self.ledger=path_only(value['ledger']);self.key_file=path_only(value['key_file'])
        if self.ledger.suffix!='.sqlite3' or self.ledger==self.key_file:raise ValueError('Keep metadata allowance storage separate from credentials.')
        self.value=dict(value)
        self.active()

    def active(self):
        if datetime.now(timezone.utc)>=self.expiry or not self.policy.is_current():raise PermissionError('POSTS allowance/model/pricing expired; no transmission.')

    def terms(self):return {**self.value,'scope':'one-authorized-Brain-Dump-Short-Posts-batch','automatic_retries':0,'maximum_estimate_usd':self.policy.maximum_estimate()}


class OwnerEvaluation(EvaluationGeneration):
    def __init__(self,db,ledger,activation,*,credentials=None,connection_factory=None):
        self.activation=activation
        super().__init__(db,ledger,policy=activation.policy,armed=True,
            credentials=credentials or (lambda:credential_reader(activation.key_file)),connection_factory=connection_factory)

    def availability(self):
        result=super().availability()
        try:self.activation.active()
        except PermissionError:result.update(available=False,notice='The owner-bound POSTS allowance expired. Nothing will be sent.')
        return result

    def native_context(self,source,guidance):
        self.activation.active()
        result=super().native_context(source,guidance)
        result['owner_activation']=self.activation.terms()
        result['context_sha256']=context_digest(result)
        return result


class OwnerShortPosts:
    def __init__(self,registry,mock_provider=None,evaluations=None):
        evaluations={} if evaluations is None else evaluations
        if not isinstance(evaluations,dict) or not set(evaluations)<=set(registry.owners):raise ValueError('Declare known writing owners only.')
        if evaluations and mock_provider is not None:raise ValueError('Never mix mock and real writing providers.')
        self.registry=registry;self.services={};paths=set()
        sources={o.db.path.resolve() for o in registry.owners.values()}
        for identity,owner in registry.owners.items():
            evaluation=evaluations.get(identity)
            if evaluation is not None:
                if not isinstance(evaluation,EvaluationGeneration) or evaluation.db is not owner.db:
                    raise ValueError('The evaluator must use the exact selected owner database object.')
                if isinstance(evaluation,OwnerEvaluation) and (evaluation.activation.value['owner']!=identity or
                    evaluation.activation.value['manifest_sha256']!=digest(registry.manifest)):
                    raise PermissionError('The writing activation does not authorize this exact owner/manifest.')
                if owner.role!='native' or not owner.capabilities()['writing_write'] or owner.capabilities()['writing_workspace']!='full':
                    raise PermissionError('This native owner lacks approved complete writing storage/scope.')
                path=evaluation.ledger.path.resolve()
                if path in sources or path in paths:raise ValueError('Evaluation ledger must remain separate from owner data and other allowances.')
                paths.add(path)
            self.services[identity]=evaluation or WritingGeneration(owner.db,mock_provider=mock_provider)

    @property
    def real_evaluation(self):
        current=self.services[self.registry.require().id]
        return isinstance(current,EvaluationGeneration) and current.armed

    def __getattr__(self,name):return getattr(self.services[self.registry.require().id],name)


def scoped_connection_factory(network_scope):
    import http.client
    class Connection:
        def __init__(self):self.connection=http.client.HTTPSConnection('api.openai.com',443,timeout=60);self.scope=None
        def connect(self):
            self.scope=network_scope();self.scope.__enter__();self.connection.connect()
        def request(self,*args,**kwargs):return self.connection.request(*args,**kwargs)
        def getresponse(self):return self.connection.getresponse()
        def close(self):
            try:self.connection.close()
            finally:
                if self.scope:self.scope.__exit__(None,None,None);self.scope=None
    return Connection
