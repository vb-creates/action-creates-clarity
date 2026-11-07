"""Versioned founder r2 request binding; no record/allowance is installed on import."""
import copy
import hashlib
import json
import re
from datetime import datetime, timezone

from src.native_ai import Policy, canonical, path_only
from src.owner_config import digest
from . import real_evaluation as real
from .conversation_ai import ResearchConversationAI, catalog, public_text, PROMPT, SCHEMA

REQUEST_SHA256 = '482486052c3389bc5bca7c9ca7811856bf697c8989e318a66ad1411fbbf58a9b'
REQUEST_BYTES = 14575
REQUEST_NAME = 'real-advisory-20261106-r2.request.json'
REVIEW_NAME = 'real-advisory-20261106-r2.runtime-review.json'
LEDGER_NAME = 'real-advisory-20261106-r2.allowance.json'
PRICING_REVISION = '2026-11-06.r2'
PRICING_EXPIRY = datetime(2026, 11, 6, 18, 29, tzinfo=timezone.utc)
CID = 'founder-onboarding-confirmation'


def personal_state(journey, native):
    """The reviewed projection: no ephemeral daily suggestions or latest greeting."""
    source = journey.context.snapshot()
    state = journey.view()
    j = state['journey']
    dates = {e['payload']['date'] for e in source['events'] if e['kind'] == 'day'}
    return {'confirmed_profile': {'goals': j['goals'], 'interests': j['interests'],
            'saved_plan_baseline': j['plan'], 'confirmed_at': j['baseline_confirmed_at']},
        'effective_objective': state['objective'], 'recorded_notes': j['notes'][-4:],
        'pending_activities': [t for t in j['activities'] if t['planned_for'] in dates and t['state'] == 'unconfirmed'][:6],
        'confirmed_outcomes': state['completed'][:4], 'completion_corrections': state['corrections'][:3],
        'personal_discoveries': native.get('personal_discoveries', []),
        'review_epoch': native['context_limits']['discovery_review_epoch'],
        # Detect changes beyond the transmitted bounded tails as well.
        'all_journey_events_sha256': digest(source), 'all_completions_sha256': digest(state['completed']),
        'all_corrections_sha256': digest(state['corrections'])}


def capture_baseline(owner, journey, cid):
    """Read-only preparation helper; caller supplies the approved immutable boundary."""
    view = owner.native.get_brain_dump_thread(cid)
    if view['status'] != 'active' or view['brain_dump'].get('paused_at'):
        raise BlockingIOError('The reviewed baseline must be active and unpaused; do not create or resume a turn.')
    native = owner.native.brain_dump_context(cid, current_thread_only=True, recall_recent=False)
    return {'conversation_id': cid, 'turn_count': len(view['turns']), 'turns_sha256': digest(view['turns']),
        'metadata_sha256': digest({k: view.get(k) for k in ('id', 'date', 'title', 'purpose', 'project_id', 'final_session_id')}),
        'personal_state': personal_state(journey, native)}


class R2EvaluationPolicy(real.EvaluationPolicy):
    def contract(self):
        return {'version':2,'request_sha256':REQUEST_SHA256,'request_bytes':REQUEST_BYTES,
            'request_name':REQUEST_NAME,'ledger_name':LEDGER_NAME,'pricing_revision':PRICING_REVISION,'pricing_expiry':PRICING_EXPIRY}

    def __init__(self, record, folder, *, approval_sha256=None):
        contract=self.contract()
        expected = {'version', 'enabled', 'pricing_revision', 'policy', 'request_sha256', 'request_bytes',
            'ticket', 'key_metadata', 'source_identity', 'receipt_file_sha256', 'code_dependencies',
            'production_code_map_sha256', 'baseline', 'research_trace'}
        if (not isinstance(record, dict) or set(record) != expected or type(record['version']) is not int
                or record['version'] != contract['version'] or type(record['enabled']) is not bool or record['ticket'] is not None):
            raise ValueError('Use the exact r2 review without a fabricated pending ticket.')
        self.record = copy.deepcopy(record)
        self.folder = path_only(str(folder))
        if self.folder.parent != real.ROOT / '.tmp' or not re.fullmatch(r'founder-onboarding-[0-9a-f]{32}', self.folder.name):
            raise PermissionError('Use the existing isolated founder-preview directory.')
        self.review_sha256 = digest(record)
        self.armed = approval_sha256 is not None
        if self.armed and (approval_sha256 != self.review_sha256 or not record['enabled']):
            raise PermissionError('Separate approval of an enabled r2 digest is required.')
        if (record['request_sha256'] != contract['request_sha256'] or record['request_bytes'] != contract['request_bytes']
                or record['pricing_revision'] != contract['pricing_revision']):
            raise PermissionError('Only the reviewed r2 request and pricing are permitted.')
        Policy.__init__(self, record['policy'])
        limits = {'owners': ['founder-test'], 'max_attempts': 1, 'max_request_bytes': 32000,
            'max_output_tokens': 1200, 'max_total_estimate_usd': .20}
        if any(self.value[k] != v for k, v in limits.items()) or self.expiry > contract['pricing_expiry']:
            raise PermissionError('The one-attempt limit and r2 expiry cannot be broadened.')
        if self.key_file != self.folder / real.FILENAME or self.ledger != self.folder / contract['ledger_name']:
            raise PermissionError('Old keys or allowances cannot be reused.')
        baseline = record['baseline']
        if (set(baseline) != {'conversation_id', 'turn_count', 'turns_sha256', 'metadata_sha256', 'personal_state'}
                or baseline['conversation_id'] != CID or type(baseline['turn_count']) is not int or baseline['turn_count'] < 1):
            raise PermissionError('A genuine existing founder conversation baseline is required.')
        self.request_name, self.pricing_expiry = contract['request_name'], contract['pricing_expiry']
        wire = (self.folder / self.request_name).read_bytes()
        self.wire(wire)
        self.context = json.loads(json.loads(wire)['input'][1]['content'])
        self.question = self.context['evaluation_question']['text']
        self.choice = {'catalog_sha256': record['research_trace']['catalog_sha256'],
            'method_ids': [m['method_id'] for m in record['research_trace']['methods']],
            'question_sha256': hashlib.sha256(self.question.encode()).hexdigest()}
        if not self.question.strip() or len(self.choice['method_ids']) != len(set(self.choice['method_ids'])):
            raise PermissionError('Exact question and distinct reviewed approaches required.')


class R2Evaluation(real.FrozenEvaluation):
    """Existing prepare/send/persistence flow, with one reviewed snapshot projection."""
    def check_sources(self, owner):
        pass  # Source-free r2. Source-aware contracts must override this guard.

    def check_payload(self, payload):
        if payload['input'][0]['content'] != PROMPT or payload['text']['format']['schema'] != SCHEMA:
            raise PermissionError('Reviewed prompt or response schema changed.')

    def check_personal_projection(self, state):
        for k, value in state.items():
            if k in self.policy.context and self.policy.context[k] != value:
                raise PermissionError('The request does not match its reviewed personal evidence.')

    def check_context(self, owner, cid, *, pending):
        self.require_owner(owner)
        self.policy.bindings(owner)
        b = self.policy.record['baseline']
        if cid != b['conversation_id']:
            raise PermissionError('This evaluation belongs to a different conversation.')
        view = owner.native.get_brain_dump_thread(cid)
        turns, n = view['turns'], b['turn_count']
        if view['brain_dump'].get('paused_at') or view['status'] != ('thinking' if pending else 'active'):
            raise BlockingIOError('Use the existing resume process; an active/pending genuine turn is required.')
        if (len(turns) != n + int(pending) or digest(turns[:n]) != b['turns_sha256']
                or digest({k: view.get(k) for k in ('id', 'date', 'title', 'purpose', 'project_id', 'final_session_id')}) != b['metadata_sha256']):
            raise BlockingIOError('Conversation history changed; fresh founder review is required.')
        if pending and (not view.get('response_attempt_id') or turns[-1]['speaker'] != 'user'
                or turns[-1]['text'] != self.policy.question or turns[-1]['input_method'] != 'text'):
            raise BlockingIOError('Only the genuine founder-submitted exact reviewed question may be bound.')
        native = owner.native.brain_dump_context(cid, current_thread_only=True, recall_recent=False)
        state = personal_state(self.journey, native)
        if state != b['personal_state']:
            raise BlockingIOError('Goals, context, tasks, corrections or discovery review changed; review again.')
        self.check_personal_projection(state)
        if self.policy.context['context_limits']['discovery_review_epoch'] != state['review_epoch']:
            raise PermissionError('The reviewed discovery epoch changed.')
        knowledge = catalog()
        trace = self.policy.record['research_trace']
        if knowledge['catalog_sha256'] != trace['catalog_sha256']:
            raise PermissionError('The reviewed research snapshot changed.')
        methods = {m['id']: m for m in knowledge['methods']}
        sources = {s['id']: s for s in knowledge['sources']}
        approaches = []
        for entry in trace['methods']:
            m = methods[entry['method_id']]
            if (m['card_sha256'] != entry['card_sha256'] or m['review_status'] != entry['review_status']
                    or m['review_status'] not in {'research_pending', 'approved'} or not m['source_supported_preview']):
                raise PermissionError('Research evidence or review status changed.')
            supported = [sources[s] for s in m['source_ids'] if sources[s]['evidence']['usable_for_preview']]
            actual_refs = [{'id': s['id'], 'url': s['notion_url'], 'attribution': s['attribution'],
                'metadata_sha256': s['metadata_sha256'], 'evidence': s['evidence']} for s in supported]
            if not supported or entry['sources'] != actual_refs:
                raise PermissionError('Selected source evidence changed.')
            approaches.append({'ref':entry['ref'], 'principle':public_text(m['principle'],550),
                'application':public_text(m['acc_adaptation'],550), 'applicability':public_text(m['applicability'],300),
                'limitations':[public_text(v,250) for v in m['limitations'][:2]],
                'evidence_quality':[s['evidence']['basis'] for s in supported],
                'status':'research evaluation proposal, not authoritative production policy'})
        if approaches != self.policy.context['research_approaches']:
            raise PermissionError('Reviewed source excerpts changed.')
        self.check_sources(owner)
        wire = (self.policy.folder / self.policy.request_name).read_bytes()
        self.policy.wire(wire)
        payload = json.loads(wire)
        self.check_payload(payload)
        return view, copy.deepcopy(self.policy.context), wire

    def snapshot(self, owner, cid, project_evidence_sha256=None, **options):
        if project_evidence_sha256 or options.get('online_research'):
            raise PermissionError('No external sources or tools are authorized.')
        result = self.check_context(owner, cid, pending=True)
        self._trace.set({**self.policy.record['research_trace'], 'fixture':False,
            'user_turn_id':result[0]['turns'][-1]['id'], 'conversation_id':cid,
            'response_attempt_id':result[0]['response_attempt_id'],
            'frozen_context_is_review_snapshot':True})
        return result

    def matches(self, ticket, owner, cid, *, review_only=False):
        if ticket.get('owner') != owner.id or ticket.get('conversation_id') != cid or ticket.get('research_selection') != self.policy.choice:
            raise PermissionError('Ticket owner, conversation or research does not match r2.')
        return ResearchConversationAI.matches(self, ticket, owner, cid, review_only=review_only)

    def prepare(self, owner, cid, data):
        self.require_owner(owner)
        if (not isinstance(data, dict) or set(data) != {'client_request_id','text','input_method','research_selection'}
                or data['text'] != self.policy.question or data['input_method'] != 'text'
                or data['research_selection'] != self.policy.choice):
            raise PermissionError('Submit the exact reviewed question and research; no retry, attachments or substitution.')
        with self._prepare_lock:
            with self.ledger.locked() as state:
                self.ledger.check(state)
                if state['tickets'] and set(state['tickets']) != {data['client_request_id']}:
                    raise BlockingIOError('The single preparation identity is already reserved; do not submit again.')
                old = state['tickets'].get(data['client_request_id'])
                if old and (old.get('status') != 'prepared' or old.get('spent')):
                    raise BlockingIOError('This preparation was interrupted, revoked or spent; no automatic retry.')
            if not old:
                self.check_context(owner, cid, pending=False)
            # Parent creates a user turn ONLY in response to this submitted action,
            # then freezes one ticket; reopened preparations never append a duplicate.
            return ResearchConversationAI.prepare(self, owner, cid, data)

    def client_binding(self):
        return {'owner':'founder-test', 'conversation_id':CID, 'question':self.policy.question,
            'research_selection':copy.deepcopy(self.policy.choice)}
