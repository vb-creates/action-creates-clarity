"""Manual founder journey using existing owner-scoped ACC records and TODAY.

No DDL, credential reads, X requests, providers, or new completion mechanism.
"""
import copy
import json
import re
import threading
from contextlib import nullcontext
from datetime import datetime, timedelta, timezone

from src.owner_config import digest
from src.project_contributions import ProjectContributions, stamp
from src.today_marketing import TodayMarketing
from .oauth import Refused, require

GOALS = [
    'I want to figure out what to work on by exploring ideas and people on X.',
    'I want to turn my interests or skills into a one-person business.',
    'I want to build or launch a product or service and find customers on X.',
    'I want to grow my existing product, service, or business through X.',
    'I want to grow my personal brand and build an audience on X.',
    'I want to meet like-minded people and build genuine relationships on X.',
    'I want to understand potential customers and discover business opportunities through conversations on X.']
NICHES = ['Build in Public', 'Indie Hacking', 'Entrepreneurship & Startups', 'SaaS', 'AI',
    'Software & Dev', 'Design & UX', 'Marketing & Growth', 'X Growth', 'Creator Economy',
    'Crypto & Finance', 'Self-improvement']
PACES = {'Light': {'posts': [3, 5], 'dms': [5, 5], 'business_minutes': 30},
    'Modest': {'posts': [3, 5], 'dms': [10, 10], 'business_minutes': 45},
    'Hardcore': {'posts': [3, 5], 'dms': [15, 20], 'business_minutes': 90}}
# Editorial examples only. No scraped bios, images, follower counts or claimed
# following relationships. Tags explain local matching, not live X discovery.
CREATORS = [
    {'name': 'Pieter Levels', 'handle': 'levelsio', 'tags': ['Build in Public', 'Indie Hacking', 'SaaS', 'AI', 'Software & Dev'], 'goals': [0, 2], 'reference': 'https://levels.io/'},
    {'name': 'Arvid Kahl', 'handle': 'arvidkahl', 'tags': ['SaaS', 'Entrepreneurship & Startups', 'Indie Hacking'], 'goals': [2, 3, 6], 'reference': 'https://thebootstrappedfounder.com/'},
    {'name': 'Dan Koe', 'handle': 'thedankoe', 'tags': ['Creator Economy', 'Self-improvement'], 'goals': [1, 4], 'reference': 'https://thedankoe.com/'},
    {'name': 'Justin Welsh', 'handle': 'thejustinwelsh', 'tags': ['Marketing & Growth', 'X Growth', 'Creator Economy'], 'goals': [1, 4], 'reference': 'https://www.justinwelsh.me/'},
    {'name': 'James Clear', 'handle': 'JamesClear', 'tags': ['Self-improvement'], 'goals': [], 'reference': 'https://jamesclear.com/'},
    {'name': 'Austin Kleon', 'handle': 'austinkleon', 'tags': ['Design & UX', 'Build in Public', 'Creator Economy'], 'goals': [0, 5], 'reference': 'https://austinkleon.com/'}]


def today():
    return datetime.now(timezone(timedelta(minutes=330))).date().isoformat()


def empty_answers():
    return {'name': '', 'goals': [], 'purpose_detail': '', 'interests': [], 'inspirations': [], 'resources': [],
        'growth': {'days': None, 'pace': None, 'targets': copy.deepcopy(PACES['Modest'])}}


def validate(answers, *, confirming=False):
    require(isinstance(answers, dict) and set(answers) == set(empty_answers()), 'Use the current onboarding fields.')
    for key, limit in (('name', 100), ('purpose_detail', 1500)):
        require(isinstance(answers[key], str) and len(answers[key]) <= limit, 'An answer exceeds its limit.')
    for key, count, length in (('goals', 7, 250), ('interests', 3, 100), ('inspirations', 8, 15), ('resources', 8, 1000)):
        values = answers[key]
        require(isinstance(values, list) and len(values) <= count and all(isinstance(v, str) and v.strip() and len(v) <= length for v in values), 'Choose up to three interests and keep answers within their limits.')
        require(len({v.casefold() for v in values}) == len(values), 'Remove duplicate selections.')
    require(all(v in GOALS for v in answers['goals']), 'A selected goal is unknown; reload your choices.')
    require(all(re.fullmatch(r'[A-Za-z0-9_]{1,15}', v) for v in answers['inspirations']), 'Use valid X handles only.')
    plan = answers['growth']
    require(isinstance(plan, dict) and set(plan) == {'days', 'pace', 'targets'} and plan['days'] in (None, 60, 90)
        and plan['pace'] in (None, *PACES), 'Choose a 60- or 90-day journey and a pace.')
    target = plan['targets']
    require(isinstance(target, dict) and set(target) == {'posts', 'dms', 'business_minutes'}, 'Use the current target fields.')
    for key in ('posts', 'dms'):
        require(isinstance(target[key], list) and len(target[key]) == 2 and all(type(x) is int for x in target[key])
            and 0 <= target[key][0] <= target[key][1] <= 20, 'Choose an ordered target range between zero and twenty.')
    require(type(target['business_minutes']) is int and 1 <= target['business_minutes'] <= 480, 'Daily business development needs at least one minute; this is not total daily time.')
    if confirming:
        require(answers['name'].strip() and (answers['goals'] or answers['purpose_detail'].strip())
            and plan['days'] in (60, 90) and plan['pace'] in PACES, 'Confirm your name, direction, journey duration and pace.')


def recommendations(answers):
    chosen = {GOALS.index(g) for g in answers['goals']}
    text = (answers['purpose_detail'] + ' ' + ' '.join(answers['resources'])).casefold()
    result = []
    for item in CREATORS:
        matches = [tag for tag in item['tags'] if tag in answers['interests']]
        goals = sorted(chosen & set(item['goals']))
        words = [tag for tag in item['tags'] if tag.casefold() in text]
        score = 4 * len(matches) + 2 * len(goals) + len(words)
        if score:
            reason = 'Matches ' + ', '.join(matches or words) if matches or words else 'A local example for your selected ' + ('relationship' if 5 in goals else 'business or audience') + ' direction'
            result.append({**item, 'reason': reason + '.', 'score': score,
                'provenance': 'Curated local example; not X-discovered. Profile not fetched or verified in this test.'})
    return sorted(result, key=lambda v: (-v['score'], v['handle']))[:4]


class Context:
    def __init__(self, owner):
        self.owner = owner
        self.records = ProjectContributions(owner, 'founder-journey-' + owner.id)

    def events(self, con=None):
        with (self.owner.db.connect(readonly=True) if con is None else nullcontext(con)) as connection:
            self.records.require(connection)
            rows = connection.execute('SELECT text FROM project_contributions WHERE project_id=? ORDER BY rowid', (self.records.project_id,))
            return [json.loads(row[0]) for row in rows]

    def snapshot(self, con=None):
        events = self.events(con)
        profiles = [e for e in events if e['kind'] == 'profile']
        drafts = [e for e in events if e['kind'] in {'profile', 'draft'}]
        return {'events': events, 'revision': len(drafts), 'profile_revision': len(profiles),
            'answers': copy.deepcopy(drafts[-1]['payload']['answers'] if drafts else empty_answers()),
            'confirmed': copy.deepcopy(profiles[-1]['payload'] if profiles else None)}

    def append(self, kind, payload, request_id, *, expected=None, check=None):
        require(isinstance(request_id, str) and re.fullmatch(r'[A-Za-z0-9_-]{1,100}', request_id), 'A stable request identity is required.')
        event = {'version': 1, 'owner': self.owner.id, 'kind': kind, 'payload': payload}
        identity = 'journey-' + digest([self.owner.id, kind, request_id])[:40]
        with self.owner.db.connect() as con:
            con.execute('BEGIN IMMEDIATE')
            self.records.require(con, write=True)
            old = con.execute('SELECT text FROM project_contributions WHERE id=? AND project_id=?', (identity, self.records.project_id)).fetchone()
            if old:
                if kind == 'note':
                    event['payload']['at'] = json.loads(old[0])['payload']['at']
                require(json.loads(old[0]) == event, 'That request belongs to different saved wording.')
                return
            if expected is not None:
                require(type(expected) is int and self.snapshot(con)['revision'] == expected, 'Your saved context changed. Reload before saving; your draft is kept.')
            if check is not None:
                check(con)  # Optional source revision fence inside the existing writer transaction.
            now = stamp()
            self.records.submit({'id': 'founder-manual', 'kind': 'acc_preview_context', 'project_id': self.records.project_id, 'authorization_revision': 1},
                {'id': identity, 'kind': 'progress', 'title': 'Isolated founder context: ' + kind, 'text': json.dumps(event, ensure_ascii=False),
                 'source_record': {'thread_id': None, 'turn_id': None, 'item_id': request_id}, 'reported_at': now}, now=now, connection=con)

    def confirm(self, answers, revision, request_id):
        validate(answers, confirming=True)
        state = self.snapshot()
        existing = next((e for e in state['events'] if e['kind'] == 'profile' and e['payload']['request_id'] == request_id), None)
        if existing:
            require(existing['payload']['answers'] == answers, 'Confirmation identity conflicts with different answers.')
            return
        if state['confirmed'] and state['confirmed']['answers'] == answers:
            return
        require(state['revision'] == revision, 'Your context changed; review it again before confirming.')
        payload = {'answers': copy.deepcopy(answers), 'request_id': request_id, 'confirmed_at': stamp(),
            'start_date': state['confirmed']['start_date'] if state['confirmed'] else today(),
            'evidence': 'user_confirmed_plan', 'external_activity_verified': False}
        # Save the user's actual confirmation through the existing native path.
        cid = 'founder-onboarding-confirmation'
        marker = digest([answers, state['profile_revision'] + 1])
        target = answers['growth']['targets']
        text = 'Here is the starting context I confirm. Call me ' + answers['name'] + '.\n'
        text += 'My ' + str(answers['growth']['days']) + '-day marketing objective is to build a personal brand that can become a business.\n'
        text += 'My directions:\n' + '\n'.join(answers['goals']) + '\n' + answers['purpose_detail']
        text += '\nMy interests: ' + ', '.join(answers['interests'])
        text += '\nMy inspiration anchors, not following claims: ' + ', '.join('@' + v for v in answers['inspirations'])
        text += '\nMy ' + answers['growth']['pace'] + ' draft targets: ' + str(target['posts'][0]) + '–' + str(target['posts'][1]) + ' useful posts/day; '
        text += str(target['dms'][0]) + '–' + str(target['dms'][1]) + ' appropriate DM aspirations/day, never a quota; '
        text += str(target['business_minutes']) + ' business-development minutes/day, not total daily commitment.'
        text += '\nContext I supplied, not fetched: ' + ' · '.join(answers['resources'])
        try:
            view = self.owner.native.get_brain_dump_thread(cid)
        except KeyError:
            view = self.owner.native.create_brain_dump_thread({'id': cid, 'date': today(), 'title': 'My confirmed onboarding context'})
        with self.owner.db.connect(readonly=True) as con:
            saved = con.execute("SELECT 1 FROM conversation_turns WHERE conversation_id=? AND json_extract(response_diagnostic,'$.founder_plan_marker')=?", (cid, marker)).fetchone()
        if not saved:
            if not (view['status'] == 'thinking' and view['turns'] and view['turns'][-1]['speaker'] == 'user' and view['turns'][-1]['text'] == text):
                view = self.owner.native.start_conversation_turn(cid, text, 'text')  # Respects pause/resume.
            self.owner.native.save_conversation_assistant_turn(cid, 'Your chosen direction and pace are saved. We can take one useful business-building step today.', model='offline',
                response_diagnostic={'kind': 'offline_user_plan_confirmation', 'founder_plan_marker': marker})
        self.append('profile', payload, request_id, expected=revision)


class ManualFlow:
    """No token vault is read or overwritten; original OAuth Flow stays intact."""
    def __init__(self, context):
        self.context, self.lock = context, threading.RLock()
        self.sync()

    def sync(self):
        state = self.context.snapshot()
        self.data = {'answers': state['answers'], 'confirmed': state['confirmed']}
        return state

    def public(self):
        with self.lock:
            state = self.sync()
            return {**state, 'events': None, 'manual_allowed': True, 'x_deferred': True, 'authorized': False,
                'identity_verified': False, 'configured': False, 'profile': None, 'suggested_interests': [],
                'goals': GOALS, 'niches': NICHES, 'paces': PACES, 'creators': recommendations(state['answers']),
                'source_notice': 'Manual founder test. X data and live AI are unavailable; prior token files were not read.'}

    def update(self, value):
        with self.lock:
            require(isinstance(value, dict) and set(value) == {'answers', 'revision', 'request_id'}, 'Save the exact reviewed context revision.')
            validate(value['answers'])
            self.context.append('draft', {'answers': value['answers']}, value['request_id'], expected=value['revision'])
            self.sync()

    def confirm(self, value):
        with self.lock:
            require(isinstance(value, dict) and set(value) == {'confirmed', 'revision', 'request_id'} and value['confirmed'] is True, 'Confirm the displayed plan explicitly.')
            self.context.confirm(self.sync()['answers'], value['revision'], value['request_id'])
            self.sync()

    def deferred(self, *args):
        raise Refused('X authorization and reads are deferred in this manual test. No request was sent.')
    configure = begin = callback = read_profile = disconnect = deferred


class JourneyMarketing(TodayMarketing):
    def __init__(self, owner, context, *, day=today):
        super().__init__(owner)
        require(context.owner is owner, 'Journey context must belong to the selected owner.')
        self.context, self.day = context, day

    def tasks(self, profile, key):
        a = profile['answers']
        plan = a['growth']
        topic = ', '.join(a['interests']) or 'an interest or strength you want to explore'
        goals = [GOALS.index(v) for v in a['goals']]
        action = ('clarify one customer problem and a small test for your product or service' if 2 in goals else
            'choose one evidence-based improvement to your existing offer' if 3 in goals else
            'study one potential customer problem using a real conversation or note you supply' if 6 in goals else
            'list one strength and one problem it could help solve; choose a question to explore')
        specs = [('business', 'BUILD · One useful business step', f"Spend {plan['targets']['business_minutes']} minutes on {topic}: {action}.",
            'You chose daily business development. Research and clarification count even before you have a business idea.'),
            ('content', 'POSTS · Start with something worth sharing', f'Draft one useful post idea from a real experience or question about {topic}. Improve it before deciding whether to publish.',
            'Your content target is a draft intention, not a quota or evidence of published posts.'),
            ('people', 'PEOPLE · Learn through a real conversation', f'Choose a genuine public discussion about {topic} to learn from. Bring a link or your own notes, and decide whether you can help.',
            'Public conversations come first. Private outreach is optional and needs a suitable reciprocal relationship; never message strangers to hit a number.')]
        return [{'id': 'marketing-' + digest([self.owner.id, key, category, text])[:32], 'text': text, 'title': title,
            'category': category, 'source': 'growth:' + key + ':' + category, 'reason': reason,
            'planned_for': key, 'state': 'planned', 'external_verification': 'unknown'} for category, title, text, reason in specs]

    def ensure_day(self):
        state = self.context.snapshot()
        require(state['confirmed'], 'Confirm your plan before opening TODAY.')
        key = self.day()
        if not any(e['kind'] == 'day' and e['payload']['date'] == key for e in state['events']):
            self.context.append('day', {'date': key, 'profile_revision': state['profile_revision'],
                'tasks': self.tasks(state['confirmed'], key)}, 'day-' + key)

    def view(self, connection=None):
        if connection is None:
            with self.owner.db.connect(readonly=True) as con:
                con.execute('BEGIN')
                return self.view(con)
        base = super().view(connection)
        state = self.context.snapshot(connection)
        if not state['confirmed']:
            return base
        profile, key = state['confirmed'], self.day()
        days = [e['payload'] for e in state['events'] if e['kind'] == 'day']
        current = next((d for d in days if d['date'] == key), {'date': key, 'tasks': self.tasks(profile, key), 'profile_revision': state['profile_revision']})
        receipts = {}
        for row in connection.execute('SELECT id FROM project_contributions WHERE project_id=?', (self.store.project_id,)):
            record = self.store.get_in(connection, row['id'])
            entry = json.loads(record['wording'])
            if record['status'] == 'accepted':
                receipts[entry['task_id']] = entry
        all_tasks = {t['id']: t for day in [*days, current] for t in day['tasks']}
        priorities = [t for t in current['tasks'] if t['id'] not in receipts]
        carry = [t for t in all_tasks.values() if t['planned_for'] < key and t['id'] not in receipts]
        if len(priorities) < 3:
            priorities += sorted(carry, key=lambda t: (t['planned_for'], t['id']))[:3-len(priorities)]
        a = profile['answers']
        notes = [e['payload'] for e in state['events'] if e['kind'] == 'note']
        elapsed = (datetime.fromisoformat(key).date() - datetime.fromisoformat(profile['start_date']).date()).days + 1
        intro = f"{a['name']}, let’s take your {a['growth']['days']}-day {a['growth']['pace'].lower()} journey one useful step at a time."
        if a['purpose_detail'].strip():
            intro += ' You said: “' + a['purpose_detail'][:180] + '”'
        if base['completed']:
            intro += ' You confirmed: ' + base['completed'][0]['task']
        if carry:
            intro += f' You also have {len(carry)} earlier activities without completion confirmation; we can revisit them.'
        if notes:
            intro += ' Your latest recorded ' + notes[-1]['kind'] + ': “' + notes[-1]['text'][:180] + '”'
        latest = connection.execute("SELECT t.text FROM conversation_turns t JOIN brain_dump_threads b ON b.conversation_id=t.conversation_id WHERE b.version=2 AND t.speaker='user' AND t.input_method IN ('text','voice') ORDER BY t.created_at DESC,t.rowid DESC LIMIT 1").fetchone()
        if latest and not latest['text'].startswith(('Here is the starting context I confirm.', 'My confirmed growth plan ')):
            intro += ' Your latest saved thought was: “' + latest['text'][:180] + '”'
        objective = base['objective'] or {'days': a['growth']['days'], 'text': 'Build a personal brand that can become a business.'}
        different_duration = objective['days'] != a['growth']['days']
        if different_duration:
            intro += f" Your latest conversation chooses {objective['days']} days; your saved pace plan is still {a['growth']['days']} days until you review it."
        cards = [{'task_id': p['id'], 'heading': p['title'], 'lead': p['reason'], 'task': p['text']} for p in priorities[:3]]
        base.update(priorities=priorities[:3], objective=objective,
            briefing={'intro': intro, 'cards': cards, 'closing': 'Which would you like to talk through? These suggestions come from your confirmed plan. Connected X activity is unavailable.' if cards else 'Your planned work is confirmed. What did you learn, and what would help you move forward?'},
            journey={'day': max(1, elapsed), 'week': max(1, (elapsed-1)//7+1), 'date': key, 'start_date': profile['start_date'],
                'plan': a['growth'], 'profile_revision': state['profile_revision'], 'task_plan_revision': current['profile_revision'],
                'goals': a['goals'], 'interests': a['interests'], 'inspirations': a['inspirations'], 'notes': notes[-10:],
                'activities': [{**t, 'state': 'user_confirmed' if t['id'] in receipts else 'unconfirmed',
                    'confirmed_at': receipts.get(t['id'], {}).get('confirmed_at')} for t in all_tasks.values()],
                'business_sessions_confirmed': sum(1 for t in all_tasks.values() if t['category'] == 'business' and t['id'] in receipts),
                'name': a['name'], 'recorded_sessions': len(days),
                'has_conversation_history': bool(latest and not latest['text'].startswith(('Here is the starting context I confirm.', 'My confirmed growth plan '))),
                'baseline_confirmed_at': next(e['payload']['confirmed_at'] for e in state['events'] if e['kind'] == 'profile'),
                'baseline_plan': next(e['payload']['answers']['growth'] for e in state['events'] if e['kind'] == 'profile'),
                'unknown': ['X activity', 'Publication and sent DMs', 'Customer demand and revenue', 'Live AI'],
                'context_revisions': state['profile_revision']} )
        base['journey']['conversation_objective_differs'] = different_duration
        base['briefing']['closing'] = 'Before we follow the plan, what’s on your mind? We can begin there.'
        base['context_sha256'] = digest({k: v for k, v in base.items() if k != 'context_sha256'})
        return base

    def start(self, data):
        require(data == {'start': True}, 'Start the briefing explicitly.')
        self.ensure_day()
        return super().start(data)

    def note(self, data):
        require(isinstance(data, dict) and set(data) == {'kind', 'text', 'request_id'} and data['kind'] in {'note', 'decision'}
            and isinstance(data['text'], str) and 1 <= len(data['text'].strip()) <= 2000, 'Write a short note or your own decision.')
        require(self.context.snapshot()['confirmed'], 'Confirm your plan first.')
        self.context.append('note', {'kind': data['kind'], 'text': data['text'].strip(), 'at': stamp(),
            'evidence': 'user_recorded_context', 'external_verified': False}, data['request_id'])
        return self.view()
