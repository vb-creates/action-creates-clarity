"""Founder calendar and explicit topic choice in the existing conversation store.

No scheduler, publisher, provider, schema, grant or automatic model request.
"""
import copy
import re
from datetime import date

from src.owner_config import digest
from .growth import Context, today
from .intelligence import verified


class WritingSystem:
    def __init__(self, owner, intelligence, *, day=today):
        self.owner, self.intelligence, self.day = owner, intelligence, day

    def source_dependencies_valid(self, envelope):
        if not envelope: return True
        sources = {s['source_id']: s for s in self.intelligence.source_permissions(self.owner) if s['status'] == 'active'}
        return all(e['source_id'] in sources and sources[e['source_id']]['revision'] == e['revision']
            and any(s['sha256'] == e['section_sha256'] for s in sources[e['source_id']]['sections'])
            for e in envelope.get('entries', []) + envelope.get('history_dependencies', []))

    def state(self, owner, cid):
        self.intelligence.require(owner)
        mapping, catalog = self.intelligence.registry(owner)
        calendar = mapping.get('calendar')
        if not calendar or calendar['owner'] != owner.id:
            return {'available': False, 'notice': 'No approved personal calendar for this owner.'}
        verified(calendar, 'calendar_sha256')
        decisions = {e['id']: e for e in mapping['decisions']}
        if calendar['decision_binding_sha256'] != decisions['fixed-framework-rotation']['binding_sha256']:
            raise PermissionError('Calendar and approved rotation binding differ.')
        permissions = self.intelligence.source_permissions(owner)
        if not all(self.intelligence.eligible(owner, decisions[k], catalog, permissions) for k in
                ('editorial-real-material', 'framework-use', 'exact-wording-review',
                 'fixed-content-cadence', 'fixed-framework-rotation', 'topic-before-draft', 'founder-writing-position')):
            return {'available': False, 'notice': 'Calendar/writing sources are stale, unavailable or not authorized. Refresh and review their bindings; no old calendar is substituted.'}
        thread = owner.native.get_brain_dump_thread(cid)
        events = Context(owner).events()
        day = self.day()
        selected = [e['payload'] for e in events if e['kind'] == 'writing_topic_choice'
            and e['payload']['conversation_id'] == cid and e['payload']['date'] == day
            and e['payload']['calendar_sha256'] == calendar['calendar_sha256']]
        choice = selected[-1] if selected else None
        if choice and not self.source_dependencies_valid(choice.get('source_context')):
            return {'available': False, 'notice': 'The selected topic depends on a revoked or changed source. Choose a newly authorized topic; history is preserved.'}
        weekday = date.fromisoformat(day).strftime('%A')
        slots = calendar['days'][weekday]
        slot = next(s for s in slots if s['id'] == (choice['slot_id'] if choice else '1'))
        return {'available': True, 'owner': owner.id, 'conversation_id': cid, 'date': day,
            'weekday': weekday, 'calendar': copy.deepcopy(calendar), 'current_slot': copy.deepcopy(slot),
            'choice': choice, 'selection_sha256': digest(choice), 'paused': bool(thread['brain_dump'].get('paused_at')),
            'stage': 'draft' if choice else 'topics', 'published': False,
            'notice': 'Personal plan, not publication evidence. Slots 6 and 7 need genuine useful material. Sunday newsletter is separate.'}

    def choose(self, owner, data):
        fields = {'conversation_id', 'assistant_turn_id', 'option_id', 'own_topic', 'slot_id',
            'date', 'selection_sha256', 'confirmed', 'optional_material_confirmed', 'request_id'}
        if set(data) != fields or data['confirmed'] is not True or type(data['optional_material_confirmed']) is not bool:
            raise PermissionError('Explicit exact topic/slot confirmation is required.')
        cid = data['conversation_id']
        state = self.state(owner, cid)
        if not state['available'] or state['paused'] or data['date'] != state['date']:
            raise PermissionError('Use current authorized writing context and resume the conversation first.')
        slot = next((s for s in state['calendar']['days'][state['weekday']] if s['id'] == data['slot_id']), None)
        if not slot or (slot['optional'] and not data['optional_material_confirmed']):
            raise PermissionError('Optional slots require your genuine-material confirmation.')
        if data['own_topic']:
            if data['option_id'] is not None or data['assistant_turn_id'] is not None:
                raise ValueError('Choose an offered topic or supply your own, not both.')
            topic = data['own_topic']
            evidence = ['explicit_founder_topic_confirmation']
            source_context = None
        else:
            thread = owner.native.get_brain_dump_thread(cid)
            turn = next((t for t in thread['turns'] if t['id'] == data['assistant_turn_id']), None)
            diagnostic = turn.get('response_diagnostic') or {} if turn else {}
            proposal = diagnostic.get('writing_workflow') or {}
            if (not turn or turn['speaker'] != 'assistant' or diagnostic.get('send_report', {}).get('outcome') != 'response_saved'
                    or proposal.get('date') != state['date'] or proposal.get('calendar_sha256') != state['calendar']['calendar_sha256']
                    or proposal.get('step') != 'topics'
                    or not self.source_dependencies_valid(diagnostic.get('source_context'))
                    or not self.intelligence.permitted(owner, diagnostic.get('intelligence_context'))):
                raise PermissionError('Current saved, source-authorized topic options are required.')
            option = next((o for o in proposal['topic_options'] if o['id'] == data['option_id']), None)
            if option is None: raise PermissionError('Unknown topic option.')
            topic, evidence = option['text'], option['evidence_refs']
            source_context = diagnostic.get('source_context')
        if not isinstance(topic, str) or not 1 <= len(topic.strip()) <= 400:
            raise ValueError('Choose a specific topic within 400 characters.')
        payload = {**data, 'topic': topic.strip(), 'evidence_refs': evidence,
            'calendar_sha256': state['calendar']['calendar_sha256'], 'source_context': source_context}
        def check(con):
            # Revalidate sources, conversation state and latest selection inside
            # the existing contribution transaction, without nested DB writes.
            current = self.state(owner, cid)
            if not current['available'] or current['paused'] or current['calendar']['calendar_sha256'] != state['calendar']['calendar_sha256']:
                raise PermissionError('Source authorization or conversation changed before selection save.')
            events = Context(owner).events(con)
            choices = [e['payload'] for e in events if e['kind'] == 'writing_topic_choice'
                and e['payload']['conversation_id'] == cid and e['payload']['date'] == state['date']
                and e['payload']['calendar_sha256'] == state['calendar']['calendar_sha256']]
            if digest(choices[-1] if choices else None) != data['selection_sha256']:
                raise BlockingIOError('Topic selection changed; review before choosing again.')
        # Context.append supplies atomic, owner-scoped, idempotent history.
        Context(owner).append('writing_topic_choice', payload, data['request_id'], check=check)
        return self.state(owner, cid)

    def context(self, owner, cid, question, context):
        state = self.state(owner, cid)
        writing = bool(re.search(r'\bwrit|\bpost|\bdraft|\btopic|\bcalendar|\bPPP\b|\bPP\b|\bPAS\b|\bAPAG\b|\bBPAS\b|\bpyramid\b', question, re.I))
        writing = writing or bool(state.get('choice') and re.search(
            r'\brevis|\brewrite|\bshorter\b|\bedit\b|\btighten\b|\bmore direct\b|\bmake it\b', question, re.I))
        if not state['available'] or not writing:
            return {'available': False, 'notice': state.get('notice') if writing else 'Not a writing task.', 'stage': 'none'}
        evidence = []
        for i, text in enumerate(context['confirmed_profile']['interests']):
            evidence.append({'ref': 'interest-' + str(i + 1), 'kind': 'confirmed_interest', 'text': text})
        for i, text in enumerate(context['confirmed_profile']['goals']):
            evidence.append({'ref': 'goal-' + str(i + 1), 'kind': 'confirmed_goal_not_completed_work', 'text': text})
        for kind, values in (('note', context.get('recorded_notes', [])), ('outcome', context.get('confirmed_outcomes', []))):
            for i, item in enumerate(values):
                text = item.get('text') or item.get('task')
                if isinstance(text, str) and text.strip():
                    evidence.append({'ref': kind + '-' + str(i + 1),
                        'kind': 'user_recorded_context_not_verified_external_activity', 'text': text})
        for turn in context['recent_turns']:
            if turn['speaker'] == 'user':
                evidence.append({'ref': turn['turn_id'], 'kind': 'user_words_not_verified_external_activity', 'text': turn['text']})
        for source in context.get('authorized_source_context', {}).get('entries', []):
            evidence.append({'ref': source['ref'], 'kind': 'permitted_source_excerpt'})
        return {k: state[k] for k in ('available', 'owner', 'date', 'weekday', 'current_slot', 'choice', 'selection_sha256', 'stage')} | {
            'calendar_sha256': state['calendar']['calendar_sha256'], 'evidence': evidence,
            'categories': state['calendar']['categories'], 'newsletter': state['calendar']['newsletter'],
            'weekly_long_days': ['Tuesday', 'Thursday', 'Saturday']}


def response_schema(schema):
    result = copy.deepcopy(schema)
    result['properties'].update(writing_step={'type': 'string', 'enum': ['none', 'topics', 'needs_material', 'draft']},
        topic_options={'type': 'array', 'maxItems': 6, 'items': {'type': 'object', 'additionalProperties': False,
            'properties': {'id': {'type': 'string'}, 'text': {'type': 'string'},
                'evidence_refs': {'type': 'array', 'items': {'type': 'string'}, 'minItems': 1}},
            'required': ['id', 'text', 'evidence_refs']}})
    result['required'] += ['writing_step', 'topic_options']
    return result


def validate_reply(decoded, context):
    workflow = context['writing_workflow']
    step = decoded.pop('writing_step', None)
    options = decoded.pop('topic_options', None)
    if step not in {'none', 'topics', 'needs_material', 'draft'} or not isinstance(options, list):
        raise ValueError('Structured writing step and options are required.')
    if not workflow.get('available'):
        if step != 'none' or options: raise ValueError('No authorized writing workflow is available.')
        return {}
    if step == 'draft' and not workflow['choice']:
        raise ValueError('Founder must choose the topic before drafting.')
    if step == 'topics':
        refs = {e['ref'] for e in workflow['evidence']}
        if len(options) != 6: raise ValueError('Offer exactly six grounded topics, or ask for material.')
        seen, ids = set(), set()
        for option in options:
            if (not isinstance(option, dict) or set(option) != {'id', 'text', 'evidence_refs'}
                    or not isinstance(option['id'], str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,40}', option['id'])
                    or not isinstance(option['text'], str) or not 1 <= len(option['text'].strip()) <= 400
                    or not isinstance(option['evidence_refs'], list) or not option['evidence_refs']
                    or any(not isinstance(r, str) for r in option['evidence_refs']) or not set(option['evidence_refs']) <= refs):
                raise ValueError('Each topic needs supplied evidence references.')
            key = re.sub(r'\W+', '', option['text'].casefold())
            if key in seen or option['id'] in ids: raise ValueError('Topic options must be distinct.')
            seen.add(key); ids.add(option['id'])
    elif options:
        raise ValueError('Only the topic-options step may contain options.')
    if step == 'needs_material' and not decoded.get('follow_up_question'):
        raise ValueError('Ask one specific question when real material is missing.')
    return {'writing_workflow': {'step': step, 'topic_options': options,
        **{k: workflow[k] for k in ('date', 'current_slot', 'choice', 'selection_sha256', 'calendar_sha256')}}}


PROMPT = ('For an available writing_workflow, identify its calendar slot. Before a topic is chosen, '
    'return writing_step=topics with exactly six meaningfully different topic_options, each grounded in '
    'supplied evidence_refs; explain the options naturally in reply, and do not draft a post yet. '
    'If genuine evidence cannot support six, use needs_material with no options and one specific '
    'follow_up_question. Never invent personal experiences to fill six slots. A saved explicit choice '
    'allows writing_step=draft: produce one authentic draft or revision, not multiple versions. '
    'Model text cannot select a topic for the founder. With unavailable/nonwriting context return '
    'writing_step=none and no options. Frameworks are optional. Preserve owner-specific positioning: '
    'established judgment, not manufactured beginner uncertainty; no invented authority or results. '
    'Calendar slots and draft approvals are not publication. Use only the supplied approved decisions.')
