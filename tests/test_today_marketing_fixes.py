"""Only the readiness-review corrections; disposable owners, no model calls."""
import json
import subprocess
import sys
import unittest
from unittest.mock import patch

import test_today_marketing as fixture
from src.today_marketing import TodayMarketing, authorized_decisions, sprint_objective


class MarketingFixTests(unittest.TestCase):
    setUp = fixture.TodayMarketingTests.setUp

    def complete_first(self):
        view = self.service.view()
        task = view['priorities'][0]
        packet = {'task_id': task['id'], 'task': task['text'], 'context_sha256': view['context_sha256'], 'confirmed': True}
        saved = self.service.complete(packet)
        return saved['completed'][0], packet

    def undo_packet(self, receipt):
        return {'receipt_id': receipt['receipt_id'], 'revision': receipt['revision'],
                'reason': 'Clicked the wrong task; it is still unfinished.', 'confirmed': True}

    def test_undo_retains_original_and_all_reviews_and_allows_fresh_recompletion(self):
        receipt, old_packet = self.complete_first()
        original = self.service.store.get(receipt['receipt_id'])['text']
        packet = self.undo_packet(receipt)
        corrected = self.service.undo(packet)
        self.assertEqual(corrected, self.service.undo(packet))
        self.assertEqual(corrected['completed'], [])
        self.assertEqual(corrected['corrections'][0]['confirmed_at'], receipt['confirmed_at'])
        self.assertFalse(corrected['corrections'][0]['confirmed'])
        self.assertIn(receipt['task_id'], [p['id'] for p in corrected['priorities']])
        with self.assertRaises(BlockingIOError):
            self.service.complete(old_packet)
        new_packet = {**old_packet, 'context_sha256': corrected['context_sha256']}
        restored = self.service.complete(new_packet)
        self.assertEqual(len(restored['completed']), 1)
        self.assertEqual(len(restored['corrections']), 1)
        record = self.service.store.get(receipt['receipt_id'])
        self.assertEqual(record['text'], original)
        self.assertEqual([r['action'] for r in record['reviews']], ['accept', 'revoke', 'edit'])
        self.assertEqual(record['revision'], 3)
        with self.assertRaises(BlockingIOError):
            self.service.undo(packet)  # delayed old undo cannot revoke a newer completion

    def test_undo_rejects_wrong_owner_stale_revision_and_missing_confirmation(self):
        receipt, _ = self.complete_first()
        packet = self.undo_packet(receipt)
        for changes in ({'confirmed': False}, {'reason': ''}, {'revision': True}):
            with self.assertRaises(ValueError):
                self.service.undo({**packet, **changes})
        with self.assertRaises(BlockingIOError):
            self.service.undo({**packet, 'revision': 0})
        with self.assertRaises(KeyError):
            TodayMarketing(self.registry.owners['sample-native-two']).undo(packet)
        self.assertEqual(self.service.store.get(receipt['receipt_id'])['revision'], 1)

    def test_correction_is_readable_by_fresh_process(self):
        receipt, _ = self.complete_first()
        corrected = self.service.undo(self.undo_packet(receipt))
        path = self.owner.db.path.parent / 'synthetic-owners.json'
        path.write_text(json.dumps(self.registry.manifest), encoding='utf8')
        code = """from tools.hosted_runtime import bootstrap
with bootstrap():
 import json,sys
 from src.storage_owners import OwnerRegistry
 from src.today_marketing import TodayMarketing
 r=OwnerRegistry.open_approved(json.load(open(sys.argv[1])))
 v=TodayMarketing(r.owners['sample-native']).view()
 print(json.dumps({'completed':v['completed'],'corrections':v['corrections']}))
 r.owners['sample-history'].db._readonly_pin.close()
"""
        result = subprocess.run([sys.executable, '-c', code, str(path)], cwd=fixture.ROOT,
                                text=True, capture_output=True, check=True, timeout=20)
        self.assertEqual(json.loads(result.stdout), {k: corrected[k] for k in ('completed', 'corrections')})

    def test_paused_opening_changes_nothing_until_existing_resume(self):
        native = self.owner.native
        native.set_brain_dump_paused('sample-conversation', True)
        before = native.get_brain_dump_thread('sample-conversation')
        with self.assertRaisesRegex(BlockingIOError, 'Continue writing'):
            self.service.start({'start': True})
        self.assertEqual(native.get_brain_dump_thread('sample-conversation'), before)
        native.set_brain_dump_paused('sample-conversation', False)
        opened = self.service.start({'start': True})
        self.assertEqual(opened['conversation']['id'], 'sample-conversation')
        self.assertEqual(len(opened['conversation']['turns']), len(before['turns']) + 1)
        self.assertFalse(opened['provider_called'])

    def test_sprint_paraphrases_and_ordered_corrections_ignore_speculation(self):
        def turn(text, i):
            return {'text': text, 'id': str(i), 'conversation_id': 'synthetic'}
        for wording in ('My 60-day marketing goal is help local makers explain their work.',
                        "Let's use a 60 day marketing sprint to help local makers explain their work.",
                        'My goal for the next 60 days is help local makers explain their work.'):
            with self.subTest(wording=wording):
                goal = sprint_objective([turn(wording, 1)])
                self.assertEqual(goal['days'], 60)
                self.assertIn('help local makers', goal['text'])
        history = [turn('My 60-day marketing goal is understand reader problems.', 1),
                   turn('Actually, make it 90 days instead of 60 days.', 2),
                   turn('Change my goal to learn from five maker conversations.', 3),
                   turn('Maybe I should switch to a 60-day marketing sprint?', 4),
                   turn("I don't want a 60-day marketing sprint.", 5)]
        goal = sprint_objective(history[::-1])
        self.assertEqual(goal['days'], 90)
        self.assertEqual(goal['text'], 'learn from five maker conversations.')
        self.assertEqual(goal['turn_id'], '3')
        self.assertIsNone(sprint_objective([turn('Cancel my marketing sprint.', 6)] + history[::-1]))
        self.assertIsNone(sprint_objective([turn('Could a 90-day marketing sprint work?', 1)]))

    def accept_decision(self):
        record = self.bridge.store.get('synthetic-decision')
        return self.bridge.store.review(record['id'], {'revision': record['revision'],
            'payload_sha256': record['payload_sha256'], 'action': 'accept', 'wording': record['wording']})

    def test_saved_sprint_corrections_are_owner_local_and_repeated_goal_does_not_reset_task(self):
        def save(i, text, speaker='user'):
            with self.owner.db.connect() as con:
                con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,created_at) VALUES(?,'sample-conversation',?,?,?,'text',?)",
                            ('goal-' + str(i), i, speaker, text, '2026-11-02T00:00:0' + str(i) + 'Z'))
        save(1, "Let's use a 60-day marketing sprint to understand reader problems.")
        first = self.service.view()
        task = next(p for p in first['priorities'] if p['source'].startswith('objective:'))
        self.service.complete({'task_id': task['id'], 'task': task['text'], 'confirmed': True, 'context_sha256': first['context_sha256']})
        save(2, "Let's use a 60-day marketing sprint to understand reader problems.")
        self.assertNotIn(task['id'], [p['id'] for p in self.service.view()['priorities']])
        save(3, 'Actually, make it 90 days instead.')
        save(4, 'Change my goal to learn from five maker conversations.')
        save(5, 'My 60-day marketing goal is publish imaginary outcomes.', 'assistant')
        goal = self.service.view()['objective']
        self.assertEqual(goal['days'], 90)
        self.assertEqual(goal['text'], 'learn from five maker conversations.')
        self.assertIsNone(TodayMarketing(self.registry.owners['sample-native-two']).view()['objective'])

    def test_reviewed_direction_uses_bound_read_sources_only_without_writes(self):
        service = TodayMarketing(self.owner, self.bridge)
        self.assertEqual(service.view()['reviewed_business_context']['records'], [])
        self.accept_decision()
        before = self.bridge.store.listing()
        view = service.view()
        self.assertEqual(view['priorities'][1]['source'], 'reviewed:synthetic-decision:1')
        self.assertIn('compare two experiment ideas', view['priorities'][1]['text'])
        self.assertEqual(TodayMarketing(self.registry.owners['sample-native-two'], self.bridge).view()['reviewed_business_context']['records'], [])
        source = self.bridge.policy.sources['synthetic-codex']
        for change in ({'scopes': ['submit_proposals']}, {'authorization_revision': 2}, {'project_id': 'other-project'}):
            with patch.dict(source, change):
                self.assertEqual(service.view()['reviewed_business_context']['records'], [])
        with patch.object(self.bridge.policy, 'clock', return_value=self.bridge.policy.expiry):
            self.assertEqual(service.view()['reviewed_business_context']['records'], [])
        with patch.object(self.bridge.policy, 'check', side_effect=[None, PermissionError('revoked during read')]):
            self.assertEqual(authorized_decisions(self.owner, self.bridge)['records'], [])
        self.assertEqual(before, self.bridge.store.listing())
        record = self.bridge.store.get('synthetic-decision')
        self.bridge.store.review(record['id'], {'revision': record['revision'],
            'payload_sha256': record['payload_sha256'], 'action': 'revoke', 'wording': record['wording']})
        self.assertEqual(service.view()['reviewed_business_context']['records'], [])
        self.assertFalse(any(p['source'].startswith('reviewed:') for p in service.view()['priorities']))

    def test_corrected_completion_and_reviewed_direction_share_real_snapshot(self):
        from types import SimpleNamespace
        from src.native_ai import NativeAI
        receipt, _ = self.complete_first()
        self.service.undo(self.undo_packet(receipt))
        self.accept_decision()
        self.owner.native.start_conversation_turn('sample-conversation', 'What is still unfinished?', 'text')
        ai = NativeAI.__new__(NativeAI)
        ai.require_owner = lambda owner: None
        ai.policy = SimpleNamespace(value={'remember_native_history': True, 'max_request_bytes': 40000}, active=lambda: None)
        ai.today_marketing = True
        ai.today_marketing_bridge = self.bridge
        for name in ('project_history', 'codex_history', 'notion_context', 'workspace_context', 'project_evidence'):
            setattr(ai, name, None)
        ai.request_payload = lambda exposure: exposure
        _, context, _ = ai.snapshot(self.owner, 'sample-conversation')
        marketing = context['today_marketing']
        self.assertEqual(marketing['completed'], [])
        self.assertEqual(marketing['corrections'][0]['task'], receipt['task'])
        self.assertEqual(marketing['reviewed_business_context']['records'][0]['id'], 'synthetic-decision')

    def test_new_undo_route_is_gated_and_uses_selected_owner(self):
        import http.client
        import threading
        from http.server import ThreadingHTTPServer
        from src.owner_routes import make_owner_handler
        from src.owner_config import digest
        receipt, _ = self.complete_first()
        self.accept_decision()
        server = ThreadingHTTPServer(('127.0.0.1', 0), make_owner_handler(self.registry))
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        def call(path, owner='sample-native', data=None, origin=None):
            headers = {'Content-Type': 'application/json', 'X-ACC-Storage-Owner': owner,
                       'X-ACC-Ownership-Manifest': digest(self.registry.manifest)}
            if origin:
                headers['Origin'] = origin
            connection = http.client.HTTPConnection('127.0.0.1', server.server_port, timeout=5)
            connection.request('POST' if data else 'GET', path, body=json.dumps(data) if data else None, headers=headers)
            response = connection.getresponse()
            status, body = response.status, json.loads(response.read())
            connection.close()
            return status, body
        packet = self.undo_packet(receipt)
        self.assertEqual(call('/api/today/marketing/undo', data=packet)[0], 403)
        server.RequestHandlerClass = make_owner_handler(self.registry, project_bridge=self.bridge, today_marketing=True)
        self.assertEqual(call('/api/today/marketing')[1]['reviewed_business_context']['records'][0]['id'], 'synthetic-decision')
        self.assertEqual(call('/api/today/marketing/undo', data=packet, origin='https://wrong.invalid')[0], 403)
        self.assertEqual(call('/api/today/marketing/undo', owner='sample-native-two', data=packet)[0], 404)
        status, saved = call('/api/today/marketing/undo', data=packet)
        self.assertEqual(status, 200)
        self.assertEqual(saved['completed'], [])
        self.assertEqual(saved['corrections'][0]['task'], receipt['task'])
