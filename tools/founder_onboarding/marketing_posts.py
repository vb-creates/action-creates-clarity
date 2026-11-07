"""Explicit local TODAY -> existing POSTS storage, without a second writer UI/schema."""
import hashlib
import json

from src.native_ai import canonical, MODEL, stamp
from src.owner_config import digest
from src.posts import WritingStore, exact_fields, valid_id, valid_revision, validate_body
from src.writing_native import insert_draft
from .growth import Context


class MarketingPosts:
    def __init__(self, owner):
        self.owner = owner

    def require_owner(self, owner):
        if (owner is not self.owner or owner.role != 'native'
                or not {'native_write', 'writing_write', 'project_context_write'} <= set(owner.permissions)):
            raise PermissionError('Use this selected owner and its existing writing/context permissions.')

    def list(self, owner, cid):
        self.require_owner(owner)
        owner.native.get_brain_dump_thread(cid)
        return [d for d in WritingStore(owner.db).all() if d.get('conversation_id') == cid and d['format'] in {'x', 'long_post'}]

    def context(self, draft):
        approvals = [e['payload'] for e in Context(self.owner).events() if e['kind'] == 'marketing_draft_approval'
            and e['payload'].get('draft_id') == draft['id']]
        approved = bool(approvals and approvals[-1]['revision'] == draft['revision']
            and approvals[-1]['text_sha256'] == hashlib.sha256(draft['text'].encode()).hexdigest())
        return {'draft_id': draft['id'], 'conversation_id': draft['conversation_id'], 'text': draft['text'],
            'revision': draft['revision'], 'status': 'approved_draft' if approved else 'saved_draft',
            'published': False, 'publication_evidence': 'Not recorded by this workflow.',
            'updated_at': draft['updated_at'], 'source': draft['source_snapshot']}

    def save(self, owner, data):
        self.require_owner(owner)
        exact_fields(data, {'request_id', 'conversation_id', 'assistant_turn_id', 'assistant_sha256',
            'user_turn_id', 'text', 'confirmed'})
        if data['confirmed'] is not True:
            raise PermissionError('Review the exact draft and selected personal material before saving to POSTS.')
        for field in ('request_id', 'conversation_id', 'assistant_turn_id', 'user_turn_id'):
            valid_id(data[field])
        cid = data['conversation_id']
        view = owner.native.get_brain_dump_thread(cid)
        turns = {t['id']: t for t in view['turns']}
        assistant, user = turns.get(data['assistant_turn_id']), turns.get(data['user_turn_id'])
        if (not assistant or assistant['speaker'] != 'assistant' or not (assistant.get('model') or '').startswith(MODEL)
                or not user or user['speaker'] != 'user' or user['input_method'] not in {'text', 'voice'}
                or user['sequence'] >= assistant['sequence'] or len(user['text'].encode()) > 12000
                or hashlib.sha256(assistant['text'].encode()).hexdigest() != data['assistant_sha256']):
            raise PermissionError('Review a genuine saved model reply and its preceding user material in this conversation.')
        report = (assistant.get('response_diagnostic') or {}).get('send_report') or {}
        if report.get('outcome') != 'response_saved':
            raise PermissionError('Only successfully saved model responses can be handed to POSTS.')
        workflow = (assistant.get('response_diagnostic') or {}).get('writing_workflow')
        if workflow is not None and (workflow.get('step') != 'draft' or not workflow.get('choice')):
            raise PermissionError('Choose a topic and obtain a saved draft before handing it to POSTS.')
        format_name = 'long_post' if workflow and workflow['current_slot']['format'] == 'long_x' else 'x'
        text = validate_body(data['text'], format_name)
        batch_id = 'today-' + digest({'owner': owner.id, 'request_id': data['request_id']})[:40]
        request_hash = digest(data)
        diagnostic = assistant.get('response_diagnostic') or {}
        source = {'type': 'brain_dump_conversation', 'conversation_id': cid, 'quote': user['text'],
            'post_evidence': [{'id': user['id'], 'sequence': user['sequence'], 'created_at': user['created_at'],
                'input_method': user['input_method'], 'start': 0, 'end': len(user['text']), 'quote': user['text']}],
            'assistant_turn_id': assistant['id'], 'assistant_sha256': data['assistant_sha256'],
            'request_sha256': diagnostic.get('request_sha256'), 'source_context': diagnostic.get('source_context'),
            'intelligence_context': diagnostic.get('intelligence_context'),
            'writing_workflow': workflow,
            'consent': 'User reviewed this exact draft and selected user message for local POSTS retention only.',
            'state': 'saved_draft_not_approved_or_published'}
        now = stamp().isoformat()
        if format_name == 'long_post':
            return self.save_long(owner, data, source, assistant, user, batch_id, request_hash, text, now)
        with owner.db.connect() as con:
            con.execute('BEGIN IMMEDIATE')
            prior = con.execute('SELECT request_hash FROM conversation_writing_batches WHERE id=?', (batch_id,)).fetchone()
            if prior:
                if prior['request_hash'] != request_hash:
                    raise BlockingIOError('Save identity belongs to different words; keep your edits and review again.')
                row = con.execute('SELECT draft_id FROM conversation_writing_items WHERE batch_id=?', (batch_id,)).fetchone()
                if not row:
                    raise BlockingIOError('Incomplete saved handoff; no duplicate was created.')
                return WritingStore._read_draft(con, row['draft_id'])
            con.execute('''INSERT INTO conversation_writing_batches
                (id,conversation_id,request_hash,source_json,guidance,authorized_external,provider,model,prompt_version,status,notice,created_at,completed_at)
                VALUES(?,?,?,?,?,1,'ai',?,?,'complete',?,?,?)''',
                (batch_id, cid, request_hash, canonical(source), 'Explicitly reviewed TODAY draft handoff; no new inference.',
                 assistant['model'], 'today-marketing-handoff-v1', 'Saved draft only. Not approved or published.', now, now))
            con.execute('INSERT INTO conversation_writing_selections VALUES(?,?,?,?,?,?)',
                (batch_id, user['id'], 0, len(user['text']), user['text'], hashlib.sha256(user['text'].encode()).hexdigest()))
            draft = insert_draft(con, {'conversation_id': cid, 'batch_id': batch_id, 'format': format_name,
                'text': text, 'source_kind': 'user_messages', 'source_quote': user['text'], 'source_snapshot': source,
                'candidate_text': assistant['text'], 'candidate_mode': 'ai',
                'candidate_rationale': 'User-selected and edited from a saved conversation reply; review facts and voice.',
                'origin': 'candidate', 'duplicated_from': None, 'duplicated_revision': None})
            con.execute('INSERT INTO conversation_writing_items VALUES(?,?,?)', (batch_id, 0, draft['id']))
            return draft

    def save_long(self, owner, data, source, assistant, user, batch_id, request_hash, text, now):
        """Reuse existing long-post tables and source/topic lineage triggers."""
        from src.writing_long import insert_draft as insert_long
        topic_id = batch_id + '-topic'
        selected = source['writing_workflow']['choice']
        with owner.db.connect() as con:
            con.execute('BEGIN IMMEDIATE')
            tables = {r[0] for r in con.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            if not {'long_post_batches', 'long_post_drafts', 'long_post_selections'} <= tables:
                raise PermissionError('Existing long-post storage is unavailable; no schema changes or short-post substitution.')
            prior = con.execute('SELECT request_hash FROM long_post_batches WHERE id=?', (batch_id,)).fetchone()
            if prior:
                if prior['request_hash'] != request_hash: raise BlockingIOError('Save identity belongs to different words.')
                row = con.execute('SELECT id FROM long_post_drafts WHERE batch_id=?', (batch_id,)).fetchone()
                if not row: raise BlockingIOError('Incomplete long-post handoff; no duplicate created.')
                return WritingStore._read_draft(con, row['id'])
            for identifier, stage, parent, choice in ((topic_id, 'topics', None, None), (batch_id, 'draft', topic_id, canonical(selected))):
                con.execute('''INSERT INTO long_post_batches
                    (id,conversation_id,stage,request_hash,request_json,source_json,guidance,topic_batch_id,
                     selected_topic_json,authorized_external,provider,model,prompt_version,status,notice,output_json,created_at,completed_at)
                    VALUES(?,?,?,?,?,?,?,?,?,1,'ai',?,?,'complete',?,?,?,?)''',
                    (identifier, data['conversation_id'], stage, request_hash, canonical(data), canonical(source),
                     'Explicit TODAY handoff; no new inference.', parent, choice, assistant['model'],
                     'today-marketing-long-handoff-v1', 'Saved only; not published.',
                     canonical({'selected_topic': selected, 'state': 'founder_selected'}), now, now))
                con.execute('INSERT INTO long_post_selections VALUES(?,?,?,?,?,?)',
                    (identifier, user['id'], 0, len(user['text']), user['text'], hashlib.sha256(user['text'].encode()).hexdigest()))
            return insert_long(con, {'conversation_id': data['conversation_id'], 'batch_id': batch_id,
                'format': 'long_post', 'text': text, 'source_kind': 'user_messages', 'source_quote': user['text'],
                'source_snapshot': source, 'candidate_text': assistant['text'], 'candidate_mode': 'ai',
                'candidate_rationale': 'User-reviewed saved TODAY long draft and explicit topic choice.',
                'origin': 'candidate', 'duplicated_from': None, 'duplicated_revision': None})

    def approve(self, owner, data):
        self.require_owner(owner)
        exact_fields(data, {'draft_id', 'revision', 'text_sha256', 'confirmed', 'request_id'})
        valid_id(data['draft_id']); valid_id(data['request_id']); valid_revision(data['revision'])
        if data['confirmed'] is not True:
            raise PermissionError('Approval needs explicit review of this exact saved revision.')
        def guard(con):
            draft = WritingStore._read_draft(con, data['draft_id'])
            if (draft.get('source_type') != 'brain_dump_conversation'
                    or draft['revision'] != data['revision']
                    or hashlib.sha256(draft['text'].encode()).hexdigest() != data['text_sha256']):
                raise BlockingIOError('Draft changed; review its current saved revision.')
        # Existing contribution creation time is the durable receipt timestamp.
        # Keep payload deterministic so a lost acknowledgement can be retried.
        Context(owner).append('marketing_draft_approval', data,
            data['request_id'], check=guard)
        return self.context(WritingStore(owner.db).get(data['draft_id']))


def native_posts_script(body):
    anchor = '      const actions=view.business_actions;'
    if body.count(anchor) != 1:
        raise RuntimeError('Existing conversation render seam changed; no alternate writer served.')
    return body.replace(anchor, '''      root.ACCMarketingPosts?.attach({host,view,request,isBusy:()=>busy||leaving});
''' + anchor)
