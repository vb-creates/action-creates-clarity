"""First-party TODAY actions using existing contribution/review storage. No DDL."""
import json
from .owner_config import digest
from .project_contributions import ProjectContributions, identifier
from .brain_dump_discoveries import validate_sources


def available(owner):
    return owner.role == 'native' and 'project_context_write' in owner.permissions and bool(getattr(owner.db, 'project_context_storage', False))


class TodayActions:
    def __init__(self, owner):
        if not available(owner):
            raise PermissionError('TODAY action storage is unavailable for this owner.')
        self.owner = owner
        self.store = ProjectContributions(owner, 'today-business-' + owner.id)

    def current(self, con=None):
        if con is None:
            with self.owner.db.connect(readonly=True) as connection:
                return self.current(connection)
        rows = con.execute("SELECT p.id FROM project_contributions p JOIN project_contribution_reviews r ON r.contribution_id=p.id WHERE p.project_id=? AND p.source_id='today' AND p.source_kind='acc_today' GROUP BY p.id ORDER BY MAX(r.rowid) DESC", (self.store.project_id,))
        for row in rows:
            record = self.store.get_in(con, row[0])
            if record['status'] == 'accepted':
                return {k: record[k] for k in ('id', 'revision', 'wording', 'reviewed_at', 'source_record', 'payload_sha256', 'execution_authorized')}
        return None

    def _proposal(self, con, cid, turn):
        row = con.execute("SELECT t.id,t.created_at,t.response_diagnostic FROM conversation_turns t JOIN brain_dump_threads b ON b.conversation_id=t.conversation_id JOIN conversation_sessions c ON c.id=b.conversation_id WHERE c.purpose='daily_brain_dump' AND c.project_id IS NULL AND c.final_session_id IS NULL AND t.id=? AND t.conversation_id=? AND t.speaker='assistant' AND b.version=2", (identifier(turn), identifier(cid))).fetchone()
        proposal = json.loads(row['response_diagnostic'] or '{}').get('business_action') if row else None
        if not proposal:
            raise KeyError('No saved action proposal in this conversation.')
        validate_sources(con, proposal['sources'])
        return row, proposal, digest({'owner': self.owner.id, 'conversation_id': cid, 'turn_id': turn, 'proposal': proposal})

    def view(self, cid):
        with self.owner.db.connect(readonly=True) as con:
            found = con.execute("SELECT t.id FROM conversation_turns t JOIN brain_dump_threads b ON b.conversation_id=t.conversation_id WHERE t.conversation_id=? AND b.version=2 AND t.speaker='assistant' AND json_extract(t.response_diagnostic,'$.business_action') IS NOT NULL ORDER BY t.sequence DESC LIMIT 1", (identifier(cid),)).fetchone()
            result = {'current': self.current(con), 'proposal': None}
            if found:
                row, proposal, checksum = self._proposal(con, cid, found[0])
                identity = 'today-action-' + digest([self.owner.id, cid, found[0]])[:32]
                saved = con.execute('SELECT id FROM project_contributions WHERE id=? AND project_id=?', (identity, self.store.project_id)).fetchone()
                record = self.store.get_in(con, identity) if saved else None
                result['proposal'] = {**proposal, 'turn_id': found[0], 'proposal_sha256': checksum,
                                      'revision': record['revision'] if record else 0, 'status': record['status'] if record else 'unsaved'}
            return result

    def review(self, cid, turn, data):
        if (not isinstance(data, dict) or set(data) != {'proposal_sha256', 'revision', 'action', 'wording'}
                or not isinstance(data['wording'], str) or not 1 <= len(data['wording'].strip()) <= 500
                or type(data['revision']) is not int or data['action'] not in {'approve', 'dismiss'}):
            raise ValueError('Review the exact saved action.')
        with self.owner.db.connect() as con:
            con.execute('BEGIN IMMEDIATE')
            row, proposal, checksum = self._proposal(con, cid, turn)
            if data['proposal_sha256'] != checksum:
                raise BlockingIOError('Action proposal changed; review it again.')
            identity = 'today-action-' + digest([self.owner.id, cid, turn])[:32]
            source = {'id': 'today', 'kind': 'acc_today', 'project_id': cid, 'authorization_revision': 1}
            packet = {'id': identity, 'kind': 'task', 'title': proposal['action'][:160], 'text': proposal['action'],
                      'source_record': {'thread_id': cid, 'turn_id': turn, 'item_id': row['id']}, 'reported_at': row['created_at']}
            record = self.store.submit(source, packet, connection=con)
            action = 'reject' if data['action'] == 'dismiss' else 'accept' if data['wording'] == record['wording'] else 'edit'
            if (record['revision'] == data['revision'] + 1 and record['wording'] == data['wording']
                    and record['reviews'][-1]['action'] in ({'reject'} if data['action'] == 'dismiss' else {'accept', 'edit'})):
                action = record['reviews'][-1]['action']
            self.store.review(identity, {'revision': data['revision'], 'payload_sha256': record['payload_sha256'],
                                        'action': action, 'wording': data['wording']}, connection=con)
        return self.view(cid)
