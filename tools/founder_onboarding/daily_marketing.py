"""Repeatable, per-request-consented marketing conversations. Inert at import.

Uses a NEW finite session budget, never either frozen evaluation allowance.
The runtime only opens an existing separately approved ledger; no auto-renewal.
"""
import copy
import hashlib
import json
import re
from datetime import datetime
from pathlib import Path

from src.native_ai import Policy, AllowanceLedger, canonical, stamp, path_only, MODEL
from src.owner_config import digest, load_json
from src.private_storage import code_hashes
from src.posts import WritingStore
from .conversation_ai import ResearchConversationAI, serialize_context
from .growth import Context, JourneyMarketing
from .source_context import SourceContext
from .intelligence import Intelligence, DAILY_BOUNDARY
from . import real_evaluation as security
from .advisory_transport import provider_transport

ROOT = Path(__file__).resolve().parents[2]
EXTRA_PINS = ('tools/founder_onboarding/daily_marketing.py',
    'tools/founder_onboarding/marketing_posts.py',
    'tools/founder_onboarding/static/marketing-posts.js',
    'src/posts.py', 'src/writing_native.py', 'src/static/posts.js',
    'tools/founder_onboarding/intelligence.py', 'tools/founder_onboarding/intelligence_sync.py',
    'tools/founder_onboarding/knowledge/approved-applications-2026-11-06.json',
    'tools/founder_onboarding/knowledge/approved-applications-2026-11-07.json',
    'tools/founder_onboarding/writing_system.py',
    'tools/founder_onboarding/static/writing-system.js',
    'tools/founder_onboarding/knowledge/catalog-2026-11-05.json',
    'tools/founder_onboarding/notion_connection.py', 'tools/founder_onboarding/notion_transport.py',
    'tools/founder_onboarding/static/notion-intelligence.js')


def dependency_hashes():
    return {name: hashlib.sha256((ROOT / name).read_bytes()).hexdigest()
        for name in (*security.DEPENDENCIES, *EXTRA_PINS)}


class DailyPolicy(Policy):
    def __init__(self, record, folder, *, approval_sha256=None):
        fields = {'version', 'mode', 'enabled', 'policy', 'pricing_valid_until', 'key_metadata',
            'source_identity', 'receipt_file_sha256', 'code_dependencies', 'production_code_map_sha256'}
        if (not isinstance(record, dict) or set(record) != fields or type(record['version']) is not int or record['version'] != 1
                or record['mode'] != 'founder-daily-marketing' or type(record['enabled']) is not bool):
            raise ValueError('Use the separate daily-marketing session review contract.')
        self.record = copy.deepcopy(record)
        self.folder = path_only(str(folder))
        if self.folder.parent != ROOT / '.tmp' or not re.fullmatch(r'founder-onboarding-[0-9a-f]{32}', self.folder.name):
            raise PermissionError('Use the existing isolated founder-preview directory.')
        self.review_sha256 = digest(record)
        self.disabled_startup = None
        self.armed = approval_sha256 is not None
        if self.armed and (not record['enabled'] or approval_sha256 != self.review_sha256):
            raise PermissionError('Explicit approval of this enabled session review is required.')
        self.pricing_expiry = datetime.fromisoformat(record['pricing_valid_until'])
        super().__init__(record['policy'])
        if (self.value['owners'] != ['founder-test'] or self.value['max_request_bytes'] > 32000
                or self.value['max_output_tokens'] > 1200 or self.value['max_attempts'] > 4
                or self.pricing_expiry.tzinfo is None or self.expiry > self.pricing_expiry
                or self.key_file != self.folder / security.FILENAME
                or not re.fullmatch(r'daily-marketing-[a-zA-Z0-9_-]+\.allowance\.json', self.ledger.name)
                or self.ledger.parent != self.folder
                or not self.value['allowance_id'].startswith('daily-marketing-')):
            raise PermissionError('Separate bounded daily budget and dedicated evaluation credential required.')

    def active(self):
        if self.disabled_startup is not None or not self.armed or stamp() >= min(self.expiry, self.pricing_expiry):
            raise PermissionError('Daily AI is disabled/expired; no renewal, fallback or retry.')

    def terms(self):
        return {**super().terms(), 'scope': 'founder-daily-marketing-per-turn-consent',
            'review_sha256': self.review_sha256, 'pricing_valid_until': self.pricing_expiry.isoformat()}

    def bindings(self, owner=None):
        self.active()
        self.startup_bindings(owner)

    def startup_bindings(self, owner=None):
        # A separately pinned disabled-startup review authorizes only local UI
        # restoration. It never changes the original policy/ledger terms.
        if self.disabled_startup is None:
            self.active()
        pins = self.disabled_startup or self.record
        if dependency_hashes() != pins['code_dependencies'] or digest(code_hashes()) != self.record['production_code_map_sha256']:
            raise PermissionError('Reviewed code changed; fresh review required.')
        if hashlib.sha256((self.folder / 'founder-test-access.json').read_bytes()).hexdigest() != self.record['receipt_file_sha256']:
            raise PermissionError('Owner receipt changed.')
        if security.key_metadata(self.folder) != self.record['key_metadata']:
            raise PermissionError('Dedicated credential metadata/privacy changed.')
        if owner is not None and (owner.id != 'founder-test' or owner.role != 'native'
                or 'native_write' not in owner.permissions or owner.db.path != self.folder / 'founder-test.sqlite3'
                or list(owner.db._identity) != list(self.record['source_identity'])):
            raise PermissionError('Wrong isolated owner database identity.')

    def wire(self, wire):
        # Exact bytes/hash are ticket-bound by NativeAI.matches and SendTrace.
        value = json.loads(wire)
        expected = {'model', 'store', 'max_output_tokens', 'reasoning', 'service_tier', 'truncation', 'input', 'text'}
        if (len(wire) > self.value['max_request_bytes'] or set(value) != expected
                or value['model'] != MODEL or value['store'] is not False
                or value['max_output_tokens'] != self.value['max_output_tokens']
                or value['reasoning'] != {'effort': 'low'} or value['service_tier'] != 'default'
                or value['truncation'] != 'disabled'):
            raise PermissionError('Unsupported provider request; tools/actions/retries are excluded.')


class DailyMarketingAI(ResearchConversationAI):
    """Same Send/persistence/error path, fresh consent for every genuine question."""
    daily_marketing = True
    response_kind = 'authorized_daily_marketing'
    def __init__(self, *args, intelligence=None, **kwargs):
        super().__init__(*args, **kwargs)
        self.intelligence = intelligence or Intelligence(self.journey.owner, source_context=self.source_context)
        from .writing_system import WritingSystem
        self.writing = WritingSystem(self.journey.owner, self.intelligence)

    def validate_model_reply(self, decoded, context):
        from .writing_system import validate_reply
        return validate_reply(decoded, context)

    def require_owner(self, owner):
        super().require_owner(owner)

    def knowledge_catalog(self):
        return self.intelligence.registry(self.journey.owner)[1]

    def prepare(self, owner, cid, data):
        self.require_owner(owner)
        self.policy.bindings(owner)
        if 'research_selection' in data:
            raise PermissionError('Daily intelligence is selected and authorized on the server, not by client method IDs.')
        view = owner.native.get_brain_dump_thread(cid) if data.get('retry') else None
        question = view['turns'][-1]['text'] if view else data.get('text')
        if not isinstance(question, str):
            raise ValueError('Submit your own question through the existing conversation.')
        choice = {'catalog_sha256': self.knowledge_catalog()['catalog_sha256'], 'method_ids': [],
            'question_sha256': hashlib.sha256(question.encode()).hexdigest()}
        return super().prepare(owner, cid, {**data, 'research_selection': choice})

    def status(self, owner, conversation_id=None):
        value = super().status(owner, conversation_id)
        try:
            self.policy.bindings(owner)
        except PermissionError:
            value['available'] = False
        value.update(billing='founder_daily_marketing', research_evaluation=False,
            scope='Your saved conversation, confirmed goals, permitted excerpts, approved writing applications and saved X drafts. No live Notion/X.',
            terms=self.policy.terms())
        value['intelligence'] = self.intelligence.status(owner)
        if value['intelligence']['state'] == 'fresh':
            value['scope'] = 'Your saved conversation, confirmed goals, permitted excerpts, reviewed synchronized Notion snapshots and saved X drafts. No live X or model-driven Notion tools.'
        return value

    def snapshot(self, owner, cid, project_evidence_sha256=None, **options):
        self.policy.bindings(owner)
        view, context, _ = super().snapshot(owner, cid, project_evidence_sha256, **options)
        # Parent research selection must stay empty: daily mode selects only the
        # separately approved application text, never whole pending cards.
        if context['research_approaches']:
            raise PermissionError('Unreviewed research selection is not a daily application approval.')
        question = view['turns'][-1]['text']
        if re.search(r'\b(revise|draft|shorter|rewrite|more direct)\b', question, re.I):
            previous = [t['text'] for t in view['turns'][:-1] if t['speaker'] == 'user'][-1:]
            # An explicit revision can refer to the immediately preceding task.
            # Retrieval still uses current permissions and exact excerpt limits.
            context['authorized_source_context'] = self.source_context.for_question(owner,
                question + '\n' + '\n'.join(t[:1000] for t in previous))
        active = {s['source_id']: s for s in self.source_context.list(owner)['sources'] if s['status'] == 'active'}
        def permitted(envelope):
            return all(e['source_id'] in active and active[e['source_id']]['revision'] == e['revision']
                and any(s['sha256'] == e['section_sha256'] for s in active[e['source_id']]['sections'])
                for e in [*(envelope or {}).get('entries', []), *(envelope or {}).get('history_dependencies', [])])
        dependencies, intelligence_dependencies = {}, {}
        def retain_dependencies(envelope):
            for entry in [*(envelope or {}).get('entries', []), *(envelope or {}).get('history_dependencies', [])]:
                dependency = {k: entry[k] for k in ('source_id', 'revision', 'section_sha256')}
                dependencies[digest(dependency)] = dependency
        def permitted_intelligence(envelope):
            return self.intelligence.permitted(owner, envelope)
        def retain_intelligence(envelope):
            for entry in (envelope or {}).get('entries', []) + (envelope or {}).get('history_dependencies', []):
                dependency = {k: entry[k] for k in ('id', 'binding_sha256')}
                intelligence_dependencies[digest(dependency)] = dependency
        by_id = {t['id']: t for t in view['turns']}
        recent, omitted = [], 0
        for item in context['recent_turns']:
            turn = by_id[item['turn_id']]
            diagnostic = turn.get('response_diagnostic') or {}
            if not permitted(diagnostic.get('source_context')) or not permitted_intelligence(diagnostic.get('intelligence_context')):
                omitted += 1
                continue
            retain_dependencies(diagnostic.get('source_context'))
            retain_intelligence(diagnostic.get('intelligence_context'))
            kind = ('user_statement' if turn['speaker'] == 'user' else
                'model_advice_not_confirmed_fact' if (turn.get('model') or '').startswith(MODEL) else
                'historical_offline_or_synthetic_reply_not_evidence')
            recent.append({**item, 'evidence_kind': kind})
        context['recent_turns'] = recent
        context['context_limits']['source_restricted_history_omitted'] = omitted
        from .marketing_posts import MarketingPosts
        posts = MarketingPosts(owner)
        drafts = [d for d in posts.list(owner, cid)
            if permitted(d.get('source_snapshot', {}).get('source_context'))
            and permitted_intelligence(d.get('source_snapshot', {}).get('intelligence_context'))][-3:]
        for draft in drafts:
            retain_dependencies(draft.get('source_snapshot', {}).get('source_context'))
            retain_intelligence(draft.get('source_snapshot', {}).get('intelligence_context'))
        context['saved_x_drafts'] = [posts.context(d) for d in drafts]
        # Carry transitive permission dependencies without copying older excerpts.
        # Otherwise an answer to a follow-up could launder a revoked source back
        # into later context through an apparently source-free assistant turn.
        envelope = context['authorized_source_context']
        envelope['history_dependencies'] = list(dependencies.values())
        envelope['selection_sha256'] = digest({k: v for k, v in envelope.items() if k != 'selection_sha256'})
        self.writing.intelligence = self.intelligence
        context['writing_workflow'] = self.writing.context(owner, cid, question, context)
        selection_question = question + (' writing draft revision' if context['writing_workflow'].get('available') and context['writing_workflow'].get('choice') else '')
        selection = self.intelligence.select(owner, selection_question, context)
        intelligence_envelope = selection['envelope']
        intelligence_envelope['history_dependencies'] = list(intelligence_dependencies.values())
        intelligence_envelope['selection_sha256'] = digest({k: v for k, v in intelligence_envelope.items() if k != 'selection_sha256'})
        context['intelligence_context'] = intelligence_envelope
        context['approved_product_decisions'] = selection['decisions']
        context['research_approaches'] = selection['approaches']
        context['available_writing_applications'] = selection['availability']
        # The same permissioned registry supplies the stable personal calendar;
        # a topic choice is an owner event, never an inferred model decision.
        from .writing_system import response_schema, PROMPT as WRITING_PROMPT
        context['research_status'] = 'Only bounded approved applications supplied; research-pending cards remain excluded.'
        trace = self._trace.get()
        self._trace.set({**trace, 'approved_applications': selection['trace'],
            'intelligence_selection_sha256': intelligence_envelope['selection_sha256']})
        notion_snapshot = any(e['authority'].get('kind') == 'notion_live_exact_page' for e in intelligence_envelope['entries'])
        context['runtime_facts'].update(marketing_partner=True, automatic_publication=False,
            notion_snapshot_included=notion_snapshot, notion_sync_state=intelligence_envelope['sync']['state'],
            external_context=notion_snapshot, live_notion_tools=False, live_x=False)
        wire = serialize_context(context, self.policy.value['max_output_tokens'])
        payload = json.loads(wire)
        payload['text']['format']['schema'] = response_schema(payload['text']['format']['schema'])
        payload['input'][0]['content'] += '\n' + WRITING_PROMPT
        payload['input'][0]['content'] += ('\nHelp with business marketing: understand the actual goal and bottleneck before suggesting '
            'content, audience, distribution, relationships or market learning. Help execute one feasible action. '
            'For an X draft, start with the user\'s real material, distinguish draft wording from facts, preserve '
            'their own vocabulary where supported, and revise when asked. Do not assume writing samples '
            'or frameworks beyond the supplied authorized material. Saved drafts are unpublished; approval is revision-specific. '
            'You cannot save a post yourself: the user reviews a short draft and chooses Save in POSTS. '
            'Never treat old offline/synthetic replies as personal evidence. Ask one specific question if needed.\n' + DAILY_BOUNDARY)
        wire = canonical(payload).encode()
        if len(wire) > self.policy.value['max_request_bytes']:
            raise ValueError('Approved intelligence and saved context exceed the reviewed byte limit; prepare a narrower request.')
        self.policy.wire(wire)
        return view, context, wire


def load_review(folder, path, approval_sha256, *, disabled_startup_path=None, disabled_startup_sha256=None):
    path = path_only(str(path))
    if path.parent != folder or not re.fullmatch(r'daily-marketing-[a-zA-Z0-9_-]+\.review\.json', path.name):
        raise PermissionError('Use a new daily-marketing review; frozen evaluations stay unchanged.')
    policy = DailyPolicy(load_json(path), folder, approval_sha256=approval_sha256)
    if bool(disabled_startup_path) != bool(disabled_startup_sha256):
        raise PermissionError('Both disabled-startup review and explicit digest are required.')
    if disabled_startup_path:
        startup_path = path_only(str(disabled_startup_path))
        if startup_path.parent != folder or not re.fullmatch(r'paid-ai-disabled-[A-Za-z0-9_-]+\.review\.json', startup_path.name):
            raise PermissionError('Use an explicit versioned disabled-startup review.')
        startup = load_json(startup_path)
        if (set(startup) != {'version', 'mode', 'daily_review_sha256', 'code_dependencies'}
                or type(startup['version']) is not int or startup['version'] != 1
                or startup['mode'] != 'preview-startup-paid-ai-disabled'
                or startup['daily_review_sha256'] != policy.review_sha256
                or digest(startup) != disabled_startup_sha256):
            raise PermissionError('Disabled-startup authorization does not match the original review.')
        policy.disabled_startup = startup
    policy.startup_bindings()
    return policy


def controller_for(registry, policy, egress):
    if registry.catalog()['manifest_sha256'] != policy.value['manifest_sha256']:
        raise PermissionError('Ownership manifest changed.')
    owner = registry.owners['founder-test']
    policy.startup_bindings(owner)
    disabled = policy.disabled_startup is not None
    return DailyMarketingAI(policy, AllowanceLedger(policy), journey=JourneyMarketing(owner, Context(owner)),
        real_armed=not disabled, source_context=SourceContext(owner),
        transport=paid_ai_disabled if disabled else provider_transport,
        key_reader=paid_ai_disabled if disabled else egress.read_key,
        network_scope=paid_ai_disabled if disabled else egress.scope)


def paid_ai_disabled(*args, **kwargs):
    raise PermissionError('Paid AI is disabled for this preview startup; no credential access or provider call.')
