"""Owner-local marketing opening and user-confirmed progress. No DDL/providers."""
import json
import re
from datetime import date
from .owner_config import digest
from .project_contributions import ProjectContributions, stamp
from .today_actions import available


def sprint_objective(users):
    """Conservative explicit user choices, followed by later corrections."""
    objective = None
    for user in reversed(users):
        text = user['text'].strip().replace('’', "'").replace('–', '-').replace('—', '-')
        if text.endswith('?') or re.search(r'\b(?:maybe|hypothetically|if i|someone said)\b', text, re.I):
            continue
        relevant = bool(re.search(r'\b(?:marketing|sprint|goal|objective)\b', text, re.I))
        correction = bool(re.search(r"\b(?:actually|instead|switch|change|make it|correction|i choose|let's)\b", text, re.I))
        if relevant and re.search(r'\b(?:cancel|drop|no longer want|withdraw)\b', text, re.I):
            objective = None
            continue
        if not relevant and not (objective and correction):
            continue
        if re.search(r"\b(?:don't|do not)\s+(?:want|choose|use)\b", text, re.I) and not correction:
            continue
        cleaned = re.sub(r'\b(?:not|instead of)\s+(?:a\s+)?(?:60|90)(?:[ -]days?)?', '', text, flags=re.I)
        choices = re.findall(r'\b(60|90)(?:[ -]days?|\s+days?\b)', cleaned, re.I)
        days = int(choices[-1]) if choices else (objective or {}).get('days')
        goal = re.search(r"(?:(?:goal|objective)\s*(?:is|:|to)|(?:goal|objective)\s+for\s+(?:the\s+)?next\s+(?:60|90)[ -]days?\s+is|(?:days?|sprint)\s*[,.:]?\s*(?:i want to|to))\s+(.+)", text, re.I)
        choice = re.search(r"\b(?:choose|use|set|commit|let's|switch|make it|plan|want|my|our)\b", text, re.I)
        if goal or (choices and (correction or choice)):
            objective = {'days': days, 'text': goal[1].strip() if goal else (objective or {}).get('text', ''),
                         'turn_id': user['id'], 'conversation_id': user['conversation_id']}
    return objective if objective and objective['days'] in (60,90) and objective['text'] else None


def authorized_decisions(owner, bridge):
    if bridge is None or bridge.owner is not owner:
        return {'records': [], 'omitted': 0, 'notice': 'No reviewed business source is bound to this owner.'}
    try:
        bridge.require_owner(owner)
        bridge.policy.check()
        sources = {key:value for key,value in bridge.policy.sources.items() if 'read_reviewed_context' in value['scopes']}
        result = bridge.store.context(sources, bridge.policy.value['max_context_records'])
        bridge.policy.check()
        return result
    except PermissionError:
        return {'records': [], 'omitted': 0, 'notice': 'Reviewed business source authorization is unavailable; no stale records substituted.'}


def conversation_briefing(view):
    """Presentation of existing eligible tasks only; never create a new task/state."""
    headings = {'reviewed': 'Put your direction into practice', 'approved-task': 'Pick up your open task',
                'draft': 'Spend a moment with your writing', 'objective': 'Bring your goal a little closer',
                'turn': 'Start with your own words', 'followup': 'Learn from what you did'}
    grounded = [p for p in view['priorities'] if p['source'].split(':')[0] in headings]
    chosen = grounded[:3] or [p for p in view['priorities'] if p['source'] != 'missing-marketing-objective'][:1]
    cards = []
    for p in chosen:
        kind = p['source'].split(':')[0]
        lead = {'approved-task': 'This is still open; you haven’t confirmed it finished.',
                'draft': 'We can look at this together. Saving a draft doesn’t mean it was published.',
                'reviewed': 'We can turn your reviewed direction into one practical next step.',
                'objective': 'This is a small step toward the goal you chose.',
                'turn': 'You shared this earlier. Would you like to explore it for your writing?',
                'followup': 'You confirmed the work. What did you learn from it?'}.get(kind,
                    'What’s one thing you’ve been working on that you’d like to share with others?')
        cards.append({'task_id': p['id'], 'heading': headings.get(kind, 'Start with something real'),
                      'lead': lead, 'task': p['text']})
    intro = ('Let’s build on the progress you’ve recorded.' if view['completed'] else
             'Let’s pick up from the work you’ve saved.' if grounded else
             'Let’s start with something real. I don’t have enough context yet to suggest personalized priorities.')
    if view['completed']:
        intro += ' You marked this done: ' + view['completed'][0]['task']
    closing = ('Which would you like to work through together?' if grounded else
               'Tell me a little about it, and we’ll find one useful next step together.')
    if not view['objective']:
        closing += ' If it helps, we can also choose what you’d like your marketing to achieve over 60 or 90 days.'
    return {'intro': intro, 'cards': cards, 'closing': closing}


class TodayMarketing:
    def __init__(self, owner, bridge=None):
        if not available(owner) or 'native_write' not in owner.permissions:
            raise PermissionError('TODAY marketing needs existing native and project-context write scopes.')
        self.owner = owner
        self.bridge = bridge
        self.store = ProjectContributions(owner, 'today-marketing-' + owner.id)

    def view(self, connection=None):
        if connection is None:
            with self.owner.db.connect(readonly=True) as con:
                con.execute('BEGIN')
                return self.view(con)
        con = connection
        # Complete ledger scan: completion suppression must never depend on a
        # bounded display listing, another conversation, or today's date.
        completed, corrections = [], []
        for row in con.execute('SELECT id FROM project_contributions WHERE project_id=? ORDER BY received_at DESC,id', (self.store.project_id,)):
            record = self.store.get_in(con, row['id'])
            entry = json.loads(record['wording'])
            if record['status'] == 'accepted':
                completed.append({**entry, 'receipt_id': record['id'], 'revision': record['revision']})
            for review in record['reviews']:
                if review['action'] == 'revoke':
                    corrections.append({**json.loads(review['wording']), 'receipt_id': record['id'], 'revision': review['revision']})
        done = {entry['task_id'] for entry in completed}
        users = [dict(r) for r in con.execute("SELECT t.id,t.conversation_id,t.text,t.created_at FROM conversation_turns t JOIN brain_dump_threads b ON b.conversation_id=t.conversation_id WHERE b.version=2 AND t.speaker='user' AND t.input_method IN ('text','voice') ORDER BY t.created_at DESC,t.rowid DESC LIMIT 100")]
        objective = sprint_objective(users)
        business = authorized_decisions(self.owner, self.bridge)
        candidates = []
        def add(text, source, reason):
            task_id = 'marketing-' + digest([self.owner.id, source, text])[:32]
            if task_id not in done and all(p['id'] != task_id for p in candidates):
                candidates.append({'id': task_id, 'text': text, 'source': source, 'reason': reason})
        if objective is None:
            add('Tell ACC your 60- or 90-day marketing objective.', 'missing-marketing-objective', 'No explicit sprint choice and objective were found in the latest 100 user messages.')
        for record in business['records']:
            if record['kind'] in {'decision','task','business_stage'}:
                add('Plan one concrete step for your reviewed business direction: “' + record['wording'][:240] + '”',
                    'reviewed:' + record['id'] + ':' + str(record['revision']),
                    'Accepted wording from the configured project/source; review revision ' + str(record['revision']) + '. No external completion is inferred.')
        accepted = con.execute("SELECT p.id,p.project_id FROM project_contributions p WHERE p.kind='task' AND p.project_id=? ORDER BY p.received_at DESC LIMIT 100", ('today-business-' + self.owner.id,))
        for row in accepted:
            record = ProjectContributions(self.owner, row['project_id']).get_in(con, row['id'])
            if record['status'] == 'accepted' and re.search(r'market|post|writ|content|customer|audience|interview|relationship|discuss', record['wording'], re.I):
                wording = record['wording'] if len(record['wording']) <= 500 else 'Review your accepted task: “' + record['wording'][:180] + '…”'
                add(wording, 'approved-task:' + record['id'], 'Your accepted task; acceptance alone did not complete it.')
        from .posts import WritingStore
        if self.owner.capabilities()['writing']:
            for draft in WritingStore(self.owner.db).all()[:3]:
                add('Review your saved draft: ' + draft['text'][:120], 'draft:' + draft['id'] + ':' + str(draft['revision']), 'A saved draft exists; its publication status is unknown.')
        if objective:
            add('Choose one lived example to explore toward your objective: “' + objective['text'][:200] + '”', 'objective:' + digest([objective['days'],objective['text']]), 'Grounded in your explicit ' + str(objective['days']) + '-day marketing objective.')
        if users:
            user = users[0]
            add('Discuss one useful content idea from your saved thought: “' + user['text'][:120] + '”', 'turn:' + user['id'], 'Your own words; decide whether they belong in public content.')
        for key, text in [
            ('experience', 'Describe one recent experience you would be comfortable discussing publicly.'),
            ('reader', 'Name one reader problem your lived experience could help explain.'),
            ('discussion', 'Bring one real public discussion link and explain what you could usefully contribute.'),
            ('outcome', 'Tell ACC what happened after your most recent marketing effort.')]:
            add(text, key, 'Starting step because verified marketing activity is limited; no external action is assumed.')
        for entry in completed:
            add('Discuss what you learned after: ' + entry['task'][:180], 'followup:' + entry['task_id'], 'Follow-up to your recorded completion, not a repeat of the completed task.')
        priorities = candidates[:3]
        result = {'owner': self.owner.id, 'objective': objective, 'priorities': priorities,
                  'reviewed_business_context': business, 'corrections': corrections[:20],
                  'completed': completed[:20], 'completed_omitted': max(0, len(completed)-20),
                  'limitations': ['X activity, published posts, replies and customer interest are unverified.',
                                   'Only this owner is read. Recent conversational goal lookup is bounded to 100 user messages.',
                                   'Completion means your confirmation, not independently verified external activity.']}
        result['context_sha256'] = digest(result)
        result['briefing'] = conversation_briefing(result)
        return result

    def complete(self, data):
        if (not isinstance(data, dict) or set(data) != {'task_id', 'task', 'context_sha256', 'confirmed'}
                or data['confirmed'] is not True):
            raise ValueError('Confirm the exact displayed task with Mark as done.')
        with self.owner.db.connect() as con:
            con.execute('BEGIN IMMEDIATE')
            identity = 'completed-' + data['task_id']
            old = con.execute('SELECT id FROM project_contributions WHERE id=? AND project_id=?', (identity, self.store.project_id)).fetchone()
            if old:
                receipt = self.store.get_in(con, identity)
                if json.loads(receipt['wording'])['task'] != data['task']:
                    raise BlockingIOError('Completion identity conflicts with different wording.')
                if receipt['status'] == 'accepted':
                    return self.view(con)
            view = self.view(con)
            priority = next((p for p in view['priorities'] if p['id'] == data['task_id'] and p['text'] == data['task']), None)
            if view['context_sha256'] != data['context_sha256'] or priority is None:
                raise BlockingIOError('Priorities changed. Reload and confirm the current wording.')
            now = stamp()
            wording = json.dumps({'task_id': priority['id'], 'task': priority['text'], 'confirmed': True,
                'confirmed_at': now, 'owner': self.owner.id, 'source': priority['source'],
                'evidence': 'user_reported_completion'}, ensure_ascii=False)
            packet = {'id': identity, 'kind': 'progress', 'title': 'User confirmed a TODAY priority complete',
                'text': wording, 'reported_at': now, 'source_record': {'thread_id': None, 'turn_id': None, 'item_id': priority['id']}}
            record = receipt if old else self.store.submit({'id': 'today-marketing', 'kind': 'acc_today', 'project_id': self.store.project_id,
                'authorization_revision': 1}, packet, now=now, connection=con)
            self.store.review(identity, {'revision': record['revision'], 'payload_sha256': record['payload_sha256'],
                'action': 'edit' if old else 'accept', 'wording': wording}, now=now, connection=con)
            return self.view(con)

    def undo(self, data):
        if (not isinstance(data,dict) or set(data) != {'receipt_id','revision','reason','confirmed'}
                or data['confirmed'] is not True or type(data['revision']) is not int
                or not isinstance(data['reason'],str) or not 1 <= len(data['reason'].strip()) <= 500):
            raise ValueError('Confirm the exact completion revision and a correction reason.')
        with self.owner.db.connect() as con:
            con.execute('BEGIN IMMEDIATE')
            record = self.store.get_in(con, data['receipt_id'])
            entry = json.loads(record['wording'])
            if record['status'] == 'revoked' and record['revision'] == data['revision']+1 and entry.get('correction_reason') == data['reason'].strip():
                return self.view(con)
            if record['status'] != 'accepted' or record['revision'] != data['revision']:
                raise BlockingIOError('Completion review changed; reload before correcting it.')
            wording = json.dumps({**entry, 'confirmed':False, 'correction_reason':data['reason'].strip(),
                'corrected_at':stamp(), 'evidence':'user_corrected_completion'},ensure_ascii=False)
            self.store.review(record['id'], {'revision':record['revision'], 'payload_sha256':record['payload_sha256'],
                'action':'revoke','wording':wording}, connection=con)
            return self.view(con)

    def start(self, data):
        if data != {'start': True}:
            raise ValueError('Explicit conversation activation is required.')
        recent = self.owner.native.list_brain_dump_threads(limit=1)['threads']
        cid = recent[0]['id'] if recent else 'marketing-' + digest(self.owner.id)[:32]
        if not recent:
            self.owner.native.create_brain_dump_thread({'id': cid, 'date': date.today().isoformat(), 'title': 'Marketing conversation'})
        with self.owner.db.connect() as con:
            con.execute('BEGIN IMMEDIATE')
            paused = con.execute('SELECT paused_at FROM brain_dump_threads WHERE conversation_id=?',(cid,)).fetchone()
            if paused and paused['paused_at']:
                raise BlockingIOError('This conversation is paused. Open the saved conversation in History and use the existing Continue writing control first.')
            session = con.execute('SELECT status FROM conversation_sessions WHERE id=?', (cid,)).fetchone()
            if session['status'] in {'thinking','response_failed','finalizing','finalized'}:
                raise BlockingIOError('Finish or recover the saved conversation before starting a new opening.')
            view = self.view(con)
            briefing = view['briefing']
            text = '\n\n'.join([briefing['intro'], *[p['lead'] + '\n' + p['task'] for p in briefing['cards']], briefing['closing']])
            old = con.execute("SELECT id FROM conversation_turns WHERE conversation_id=? AND json_extract(response_diagnostic,'$.marketing_context_sha256')=?", (cid, view['context_sha256'])).fetchone()
            if not old:
                sequence = con.execute('SELECT COALESCE(MAX(sequence),0)+1 FROM conversation_turns WHERE conversation_id=?', (cid,)).fetchone()[0]
                now = stamp()
                con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at,response_diagnostic) VALUES(?,?,?,'assistant',?,'system',?,?)",
                    ('opening-' + digest([cid, view['context_sha256']])[:32], cid, sequence, text, now,
                     json.dumps({'kind': 'local_marketing_opening', 'marketing_context_sha256': view['context_sha256']})))
                con.execute('UPDATE conversation_sessions SET updated_at=? WHERE id=?', (now,cid))
        return {'conversation': self.owner.native.get_brain_dump_thread(cid), 'opening': text, 'context': view,
                'mode': 'local_contextual_opening', 'provider_called': False}
