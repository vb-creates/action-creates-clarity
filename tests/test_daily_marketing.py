"""Bounded new workflow only. Disposable stores, mocked DNS/TLS/provider/key."""
import copy
import hashlib
import io
import json
import shutil
import subprocess
import unittest
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tools.hosted_runtime import bootstrap
with bootstrap():
    from tools.founder_onboarding import daily_marketing as daily, real_evaluation as security
    from tools.founder_onboarding.runtime import ROOT, create_owners, private_directory, make_handler
    from tools.founder_onboarding.growth import Context, ManualFlow, JourneyMarketing, GOALS, PACES
    from tools.founder_onboarding.source_context import SourceContext, now
    from tools.founder_onboarding.marketing_posts import MarketingPosts
    from src.native_ai import stamp, AllowanceLedger
    from src.owner_config import digest
    from src.private_storage import code_hashes
    from src.posts import WritingStore
from tests.test_advisory_send_path import FakeNetwork


class DailyMarketingTests(unittest.TestCase):
    def setUp(self):
        scope = bootstrap(); scope.__enter__(); self.addCleanup(scope.__exit__, None, None, None)
        self.folder = private_directory(ROOT / '.tmp'); self.addCleanup(self.cleanup)
        self.registry = create_owners(self.folder); self.owner = self.registry.owners['founder-test']
        self.flow = ManualFlow(Context(self.owner)); answers = self.flow.public()['answers']
        answers.update(name='Synthetic tester', goals=[GOALS[4]], interests=['Design', 'Learning'])
        answers['growth'] = {'days': 90, 'pace': 'Modest', 'targets': copy.deepcopy(PACES['Modest'])}
        self.flow.update({'answers': answers, 'revision': 0, 'request_id': 'profile'})
        self.flow.confirm({'confirmed': True, 'revision': 1, 'request_id': 'confirm'})
        self.journey = JourneyMarketing(self.owner, Context(self.owner)); self.journey.start({'start': True})
        self.cid = 'founder-onboarding-confirmation'
        self.sources = SourceContext(self.owner)
        reviewed = self.sources.review(self.owner, {'filename': 'synthetic.md',
            'text': '## Authentic writing\nUse real writing material before a framework. Never invent events.\n',
            'kind': 'project_file', 'original_url': '', 'source_id': None, 'expected_revision': 0})
        self.sources.approve(self.owner, {'review_token': reviewed['review_token'],
            'sections': [{'id': reviewed['sections'][0]['id'], 'role': 'approved_decision'}],
            'valid_days': 1, 'confirmed': True, 'request_id': 'source'})
        self.entry = self.sources.list(self.owner)['sources'][0]
        metadata = {'identity': ['synthetic', 'only'], 'mtime_ns': 1, 'size': 80}
        p = patch.object(security, 'key_metadata', return_value=metadata); p.start(); self.addCleanup(p.stop)
        self.record = {'version': 1, 'mode': 'founder-daily-marketing', 'enabled': True,
            'pricing_valid_until': (stamp() + timedelta(hours=2)).isoformat(),
            'policy': {'version': 1, 'allowance_id': 'daily-marketing-synthetic',
                'manifest_sha256': self.registry.catalog()['manifest_sha256'], 'owners': ['founder-test'],
                'model': 'gpt-6.1-sol', 'max_attempts': 4, 'max_request_bytes': 32000,
                'max_output_tokens': 1200, 'max_total_estimate_usd': .80,
                'expires_at': (stamp() + timedelta(hours=1)).isoformat(),
                'ledger': str(self.folder / 'daily-marketing-synthetic.allowance.json'),
                'key_file': str(self.folder / security.FILENAME)},
            'key_metadata': metadata, 'source_identity': list(self.owner.db._identity),
            'receipt_file_sha256': hashlib.sha256((self.folder / 'founder-test-access.json').read_bytes()).hexdigest(),
            'code_dependencies': daily.dependency_hashes(), 'production_code_map_sha256': digest(code_hashes())}
        self.policy = daily.DailyPolicy(self.record, self.folder, approval_sha256=digest(self.record))
        AllowanceLedger.create(self.policy)  # Synthetic directory only.
        self.egress = security.EvaluationEgress(self.policy)
        self.ai = daily.controller_for(self.registry, self.policy, self.egress)
        self.ai.key_reader = Mock(return_value='sk-SYNTHETIC-NOT-A-CREDENTIAL')
        self.posts = MarketingPosts(self.owner); self.counter = 0
        self.payload = {'id': 'resp_synthetic', 'status': 'completed', 'model': 'gpt-6.1-sol',
            'usage': {'input_tokens': 100, 'output_tokens': 40},
            'output': [{'content': [{'type': 'output_text', 'text': ''}]}]}
        self.answer('A confusing button taught me to ask what someone needs before adding features.')

    def cleanup(self):
        for owner in getattr(self, 'registry', SimpleNamespace(owners={})).owners.values():
            pin = getattr(owner.db, '_readonly_pin', None)
            if pin: pin.close()
        target = self.folder.resolve()
        assert target.parent == (ROOT / '.tmp').resolve() and target.name.startswith('founder-onboarding-')
        shutil.rmtree(target)

    def answer(self, text, refs=None):
        response = {'reply': text, 'follow_up_question': None, 'insight_proposal': None,
            'business_action': None, 'used_approaches': [], 'used_sources': refs or []}
        self.payload['output'][0]['content'][0]['text'] = json.dumps(response)

    def prepare(self, text):
        self.counter += 1
        return self.ai.prepare(self.owner, self.cid, {'client_request_id': 'question-' + str(self.counter),
            'text': text, 'input_method': 'text'})

    def send_data(self, preview):
        return {'ticket_id': preview['ticket']['id'], 'request_sha256': preview['ticket']['request_sha256'], 'consent': True}

    def send(self, preview, **network_options):
        with FakeNetwork(self.egress, self.payload, **network_options) as network:
            result = self.ai.send(self.owner, self.cid, self.send_data(preview))
        self.assertEqual(len(network.targets), 1)
        return result

    def handoff(self, result):
        turns = result['conversation']['turns']; assistant = turns[-1]; user = turns[-2]
        return {'request_id': 'save-draft', 'conversation_id': self.cid, 'assistant_turn_id': assistant['id'],
            'assistant_sha256': hashlib.sha256(assistant['text'].encode()).hexdigest(), 'user_turn_id': user['id'],
            'text': assistant['text'], 'confirmed': True}

    def test_two_genuine_questions_source_draft_revision_approval_and_return(self):
        question = 'Help me write a real X post: I fixed a confusing button and learned to ask what people need.'
        first = self.prepare(question)
        entries = first['context']['authorized_source_context']['entries']; self.assertEqual(len(entries), 1)
        self.assertEqual(first['context']['research_approaches'], [])
        self.answer('A confusing button taught me to ask what someone needs before adding features.', [entries[0]['ref']])
        result = self.send(first)
        self.assertEqual(result['conversation']['turns'][-1]['response_diagnostic']['kind'], 'authorized_daily_marketing')
        draft = self.posts.save(self.owner, self.handoff(result))
        self.assertEqual(self.posts.save(self.owner, self.handoff(result))['id'], draft['id'])
        self.assertEqual(len(WritingStore(self.owner.db).all()), 1)
        self.assertEqual(self.posts.context(draft)['status'], 'saved_draft')
        approval = {'draft_id': draft['id'], 'revision': 1, 'text_sha256': hashlib.sha256(draft['text'].encode()).hexdigest(),
            'confirmed': True, 'request_id': 'approve-draft'}
        self.assertEqual(self.posts.approve(self.owner, approval)['status'], 'approved_draft')
        self.posts.approve(self.owner, approval)  # Lost acknowledgement is idempotent.
        store = WritingStore(self.owner.db)
        updated = store.save(draft['id'], {'text': 'I fixed a confusing button. Next time, I will ask what people need first.', 'revision': 1})
        self.assertEqual(self.posts.context(updated)['status'], 'saved_draft')
        with self.assertRaises(BlockingIOError): self.posts.approve(self.owner, {**approval, 'request_id': 'stale-approval'})
        # New controller/ledger handle simulates a return visit; same thread/draft.
        self.ai = daily.controller_for(self.registry, self.policy, self.egress)
        self.ai.key_reader = Mock(return_value='sk-SYNTHETIC-NOT-A-CREDENTIAL')
        second = self.prepare('Make my saved X draft more direct without inventing how I felt.')
        self.assertEqual(second['context']['saved_x_drafts'][0]['text'], updated['text'])
        self.assertEqual(second['context']['saved_x_drafts'][0]['revision'], 2)
        self.assertFalse(second['context']['saved_x_drafts'][0]['published'])
        self.assertIn(question, [t['text'] for t in second['context']['recent_turns']])
        self.assertIn(result['conversation']['turns'][-1]['text'], [t['text'] for t in second['context']['recent_turns']])
        self.answer('Fixing one button reminded me to ask what people need first.')
        self.send(second)
        users = [t['text'] for t in self.owner.native.get_brain_dump_thread(self.cid)['turns'] if t['speaker'] == 'user']
        self.assertEqual(users.count(question), 1)
        self.assertEqual(users.count('Make my saved X draft more direct without inventing how I felt.'), 1)
        with self.assertRaises(BlockingIOError): self.ai.send(self.owner, self.cid, self.send_data(second))

    def test_consent_changed_context_revocation_and_owner_fail_before_dispatch(self):
        prepared = self.prepare('Help me write a post from my real experience.')
        with self.assertRaises(PermissionError): self.ai.send(self.owner, self.cid, {**self.send_data(prepared), 'consent': False})
        with self.assertRaises(PermissionError): self.ai.prepare(self.registry.owners['preview-native-two'], self.cid,
            {'text': 'Wrong owner', 'client_request_id': 'wrong', 'input_method': 'text'})
        self.sources.withdraw(self.owner, {'source_id': self.entry['source_id'], 'expected_revision': 1,
            'status': 'revoked', 'confirmed': True, 'request_id': 'revoke-source'})
        with self.assertRaises(BlockingIOError): self.ai.send(self.owner, self.cid, self.send_data(prepared))
        with self.ai.ledger.locked() as state: self.assertEqual(self.ai.ledger.used(state), 0)
        self.ai.key_reader.assert_not_called()

    def test_revoked_source_is_not_resent_via_assistant_history_or_saved_draft(self):
        prepared = self.prepare('Help me write an authentic post from a real observation.')
        ref = prepared['context']['authorized_source_context']['entries'][0]['ref']
        self.answer('Ask what people need before adding features.', [ref])
        result = self.send(prepared); self.posts.save(self.owner, self.handoff(result))
        followup = self.prepare('What should my next step be?')
        self.assertTrue(followup['context']['authorized_source_context']['history_dependencies'])
        self.answer('Bring one concrete observation before choosing a structure.')
        followup_result = self.send(followup)
        self.sources.withdraw(self.owner, {'source_id': self.entry['source_id'], 'expected_revision': 1,
            'status': 'revoked', 'confirmed': True, 'request_id': 'withdraw'})
        next_turn = self.prepare('What next for marketing?')
        self.assertEqual(next_turn['context']['authorized_source_context']['entries'], [])
        self.assertEqual(next_turn['context']['saved_x_drafts'], [])
        self.assertGreater(next_turn['context']['context_limits']['source_restricted_history_omitted'], 0)
        self.assertNotIn(followup_result['conversation']['turns'][-1]['text'],
            [t['text'] for t in next_turn['context']['recent_turns']])

    def test_failure_spends_once_retains_user_and_never_substitutes_offline_reply(self):
        prepared = self.prepare('Help me write from one real observation.')
        before = self.owner.native.get_brain_dump_thread(self.cid)['turns']
        with self.assertRaises(RuntimeError): self.send(prepared, status=429)
        self.assertEqual(self.owner.native.get_brain_dump_thread(self.cid)['turns'], before)
        with self.assertRaises(BlockingIOError): self.ai.send(self.owner, self.cid, self.send_data(prepared))
        status = self.ai.status(self.owner, self.cid)
        self.assertEqual(status['last_attempt']['outcome'], 'provider_error')
        self.assertEqual(status['remaining'], 3)

    def test_disabled_expired_wrong_binding_and_research_selection_are_rejected(self):
        disabled = copy.deepcopy(self.record); disabled['enabled'] = False
        policy = daily.DailyPolicy(disabled, self.folder)
        with self.assertRaises(PermissionError): policy.active()
        with self.assertRaises(PermissionError): daily.DailyPolicy(disabled, self.folder, approval_sha256=digest(disabled))
        with self.assertRaises(PermissionError): self.ai.prepare(self.owner, self.cid,
            {'text': 'Question', 'research_selection': {}, 'client_request_id': 'bad', 'input_method': 'text'})
        with patch.object(daily, 'dependency_hashes', return_value={}):
            with self.assertRaises(PermissionError): self.prepare('Changed code')
        with patch.object(daily, 'stamp', return_value=stamp() + timedelta(days=1)):
            with self.assertRaises(PermissionError): self.prepare('Expired')
            self.assertFalse(self.ai.status(self.owner, self.cid)['available'])
        self.ai.key_reader.assert_not_called()

    def test_source_expiry_and_changed_draft_invalidate_exact_consent_before_spend(self):
        result = self.send(self.prepare('Help me write an authentic X post from a real observation.'))
        draft = self.posts.save(self.owner, self.handoff(result))
        prepared = self.prepare('Help me revise my saved draft.')
        WritingStore(self.owner.db).save(draft['id'], {'text': 'A newer saved revision.', 'revision': 1})
        with self.assertRaises(BlockingIOError): self.ai.send(self.owner, self.cid, self.send_data(prepared))
        with patch('tools.founder_onboarding.source_context.now', return_value=now() + timedelta(days=2)):
            with self.assertRaises(BlockingIOError): self.ai.send(self.owner, self.cid, self.send_data(prepared))
        with self.ai.ledger.locked() as state: self.assertEqual(self.ai.ledger.used(state), 1)

    def test_finite_session_exhaustion_cannot_save_new_question_or_retry_automatically(self):
        for index in range(4): self.send(self.prepare('Genuine marketing question number ' + str(index)))
        before = self.owner.native.get_brain_dump_thread(self.cid)['turns']
        self.assertFalse(self.ai.status(self.owner, self.cid)['available'])
        with self.assertRaises(PermissionError): self.prepare('Fifth question requires separate budget approval.')
        self.assertEqual(self.owner.native.get_brain_dump_thread(self.cid)['turns'], before)
        with self.ai.ledger.locked() as state: self.assertEqual(self.ai.ledger.used(state), 4)

    def test_handoff_requires_review_genuine_model_and_correct_exact_source(self):
        result = self.send(self.prepare('A real button fix. Help with an X post.'))
        data = self.handoff(result)
        for change in ({'confirmed': False}, {'assistant_sha256': '0'*64}, {'user_turn_id': data['assistant_turn_id']}, {'text': 'x'*281}):
            with self.assertRaises((PermissionError, ValueError)):
                self.posts.save(self.owner, {**data, **change})
        with self.assertRaises(PermissionError): self.posts.save(self.registry.owners['preview-native-two'], data)
        draft = self.posts.save(self.owner, data)
        with self.assertRaises(BlockingIOError): self.posts.save(self.owner, {**data, 'text': 'Changed request'})
        self.assertEqual(WritingStore(self.owner.db).get(draft['id'])['text'], data['text'])

    def test_actual_http_routes_prepare_send_handoff_existing_posts_and_browser_gate(self):
        handler = make_handler(self.registry, self.flow, journey=self.journey, conversation_ai=self.ai,
            source_context=self.sources, marketing_posts=self.posts)
        cookie = ''
        def request(path, method='GET', data=None, origin='http://127.0.0.1:8023', owner='founder-test'):
            body = json.dumps(data).encode() if data is not None else b''
            headers = {'Host': '127.0.0.1:8023', 'Origin': origin, 'Connection': 'close', 'Cookie': cookie,
                'X-ACC-Storage-Owner': owner, 'X-ACC-Ownership-Manifest': self.registry.catalog()['manifest_sha256']}
            if data is not None: headers.update({'Content-Type': 'application/json', 'Content-Length': str(len(body))})
            raw = (method+' '+path+' HTTP/1.1\r\n'+''.join(k+': '+v+'\r\n' for k,v in headers.items())+'\r\n').encode()+body
            class Connection:
                def makefile(self, *args): return io.BytesIO(raw)
                def sendall(self, value): output.extend(value)
            output = bytearray(); handler(Connection(), ('127.0.0.1', 1), SimpleNamespace(server_address=('127.0.0.1', 8023)))
            head, content = bytes(output).split(b'\r\n\r\n', 1)
            return int(head.split(b' ')[1]), head, content
        status, head, _ = request('/onboarding'); self.assertEqual(status, 200)
        cookie = next(line.decode().split(': ', 1)[1].split(';')[0] for line in head.split(b'\r\n') if line.startswith(b'Set-Cookie:'))
        for path in ('/workspace', '/native-brain-dump.js', '/marketing-posts.js', '/research-conversation.js'):
            status, _, body = request(path); self.assertEqual(status, 200)
            if path == '/native-brain-dump.js':
                self.assertIn(b'ACCMarketingPosts?.attach', body)
                self.assertIn(b'founder_daily_marketing', body)
                subprocess.run(['node', '--check', '-'], input=body, check=True, capture_output=True)
        base = '/api/brain-dump/threads/' + self.cid + '/ai'
        status, _, body = request(base+'/prepare', 'POST', {'text': 'I fixed a button. Help me draft an X post.',
            'input_method': 'text', 'client_request_id': 'http-question'})
        self.assertEqual(status, 200, body); preview = json.loads(body)
        with FakeNetwork(self.egress, self.payload):
            status, _, body = request(base+'/send', 'POST', self.send_data(preview))
        self.assertEqual(status, 200, body); result = json.loads(body)
        status, _, body = request('/api/founder-posts/save', 'POST', self.handoff(result))
        self.assertEqual(status, 200, body); draft = json.loads(body)
        status, _, body = request('/api/writing/'+draft['id']); self.assertEqual(status, 200, body)
        self.assertEqual(json.loads(body)['text'], draft['text'])
        self.assertEqual(request('/api/founder-posts/save', 'POST', self.handoff(result), origin='https://evil.example')[0], 403)
        self.assertEqual(request('/api/founder-posts/state?draft_id='+draft['id'], owner='preview-native-two')[0], 403)


if __name__ == '__main__': unittest.main()
