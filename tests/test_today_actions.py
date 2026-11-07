"""Only synthetic storage and fake model transport; no genuine data or providers."""
import copy
import json
import unittest
from unittest.mock import patch
from src.today_actions import TodayActions
from src.project_contributions import install_schema
from src import brain_dump_conversation
import test_project_bridge as fixtures


class TodayActionTests(unittest.TestCase):
    def setUp(self):
        self.base = fixtures.ProjectBridgeTests()
        self.base.setUp()
        self.addCleanup(self.base.doCleanups)
        self.f = self.base.f
        self.actions = TodayActions(self.f.owner)
        self.preview = self.f.prepare()
        user = self.preview['context']['recent_turns'][-1]
        self.action = {'action': 'Interview one potential customer.', 'reason': 'Learn what they need before offering ACC.',
                       'sources': [{'conversation_id': 'one', 'turn_id': user['turn_id'], 'quote': user['text']}]}
        raw = self.f.raw()
        raw['output'][0]['content'][0]['text'] = json.dumps({'reply': 'Start with one customer interview.',
            'follow_up_question': None, 'insight_proposal': None, 'business_action': self.action})
        with patch.object(self.f, 'raw', return_value=raw):
            self.saved = self.f.send(self.preview)['conversation']
        self.proposal = self.saved['business_actions']['proposal']

    def review(self, **extra):
        data = {'proposal_sha256': self.proposal['proposal_sha256'], 'revision': 0, 'action': 'approve', 'wording': self.action['action']}
        return self.actions.review('one', self.proposal['turn_id'], {**data, **extra})

    def test_edit_approve_reopen_and_short_followup_recall(self):
        self.assertIsNone(self.actions.current())
        original = self.f.native.get_conversation('one')['turns']
        approved = self.review(wording='Interview two local shop owners.')
        self.assertEqual(approved['current']['wording'], 'Interview two local shop owners.')
        self.assertFalse(approved['current']['execution_authorized'])
        reopened = self.f.native.get_conversation('one')
        self.assertEqual(reopened['business_actions']['current'], approved['current'])
        self.assertEqual(reopened['turns'], original)
        fresh = self.f.service.prepare(self.f.owner, 'other', {'client_request_id': 'continue-action', 'text': 'What next?', 'input_method': 'text'})
        self.assertEqual(fresh['context']['approved_business_action']['wording'], 'Interview two local shop owners.')
        self.assertEqual(self.review(wording='Interview two local shop owners.')['current']['revision'], 1)

    def test_dismiss_does_not_promote_action(self):
        self.assertIsNone(self.review(action='dismiss')['current'])
        self.assertIsNone(self.actions.current())
        self.assertEqual(self.review(action='dismiss')['proposal']['revision'], 1)

    def test_stale_digest_other_conversation_and_owner_refused(self):
        with self.assertRaises(BlockingIOError): self.review(proposal_sha256='0'*64)
        with self.assertRaises(KeyError): self.actions.review('other', self.proposal['turn_id'], {'proposal_sha256': self.proposal['proposal_sha256'], 'revision': 0, 'action': 'approve', 'wording': self.action['action']})
        denied = copy.copy(self.f.owner);denied.role = 'history'
        with self.assertRaises(PermissionError): TodayActions(denied)

    def test_invalid_review_rolls_back_proposal_and_stale_revision_is_rejected(self):
        with self.assertRaises(ValueError): self.review(wording='')
        with self.f.db.connect(readonly=True) as con:
            self.assertEqual(con.execute("SELECT COUNT(*) FROM project_contributions WHERE source_id='today'").fetchone()[0], 0)
        self.review()
        with self.assertRaises(BlockingIOError): self.review(wording='A conflicting stale edit.')

    def test_approval_during_generation_invalidates_prepared_context(self):
        pending = self.f.service.prepare(self.f.owner, 'other', {'client_request_id': 'pending', 'text': 'What next?', 'input_method': 'text'})
        self.review()
        with self.assertRaises(BlockingIOError): self.f.service.preview(self.f.owner, pending['ticket'])

    def test_grounding_rejects_invented_user_sources(self):
        invalid = copy.deepcopy(self.action);invalid['sources'][0]['quote'] = 'Not present in the supplied words.'
        with self.assertRaises(brain_dump_conversation.ResponseContractError):
            brain_dump_conversation.ground_business_action(invalid, self.preview['context'])


class TodayActionHTTPTests(unittest.TestCase):
    def test_real_owner_route_approval_denials_and_reopen(self):
        import test_owner_routing as routing
        from src.owner_config import digest
        fixture = routing.OwnerRoutingTests()
        fixture.setUp()
        self.addCleanup(fixture.doCleanups)
        owner = fixture.registry.owners['later']
        cid = 'shared-native-id'
        with fixture.databases['later'].connect() as con:
            install_schema(con)
            user = con.execute("SELECT id,text FROM conversation_turns WHERE conversation_id=? AND speaker='user' ORDER BY sequence LIMIT 1", (cid,)).fetchone()
            proposal = {'action': 'Speak with one customer.', 'reason': 'Learn before expanding.', 'sources': [
                {'conversation_id': cid, 'turn_id': user['id'], 'quote': user['text'], 'text_start': 0, 'text_end': len(user['text'])}]}
            con.execute("INSERT INTO conversation_turns(id,conversation_id,sequence,speaker,text,input_method,response_diagnostic,created_at) VALUES(?,?,99,'assistant','One proposed action.','system',?,'2026-11-01T00:00:00+00:00')", ('action-response', cid, json.dumps({'business_action': proposal})))
        owner.db.permissions = owner.db.permissions | {'project_context_write'}
        owner.db.project_context_storage = True
        service = TodayActions(owner)
        preview = service.view(cid)['proposal']
        data = {'proposal_sha256': preview['proposal_sha256'], 'revision': 0, 'action': 'approve', 'wording': 'Interview one shop owner.'}
        path = '/api/brain-dump/threads/'+cid+'/business-actions/action-response/review'
        self.assertEqual(fixture.request(path, 'early', 'POST', data)[0], 403)
        self.assertEqual(fixture.request(path, 'later', 'POST', data, stamp='0'*64)[0], 403)
        self.assertEqual(fixture.request(path, 'later', 'POST', data, origin='https://example.invalid')[0], 403)
        self.assertEqual(fixture.request(path, 'later', 'POST', {**data, 'proposal_sha256': '0'*64})[0], 409)
        self.assertEqual(fixture.request(path, 'later', 'POST', data)[0], 200)
        self.assertEqual(fixture.request(path, 'later', 'POST', data)[0], 200)
        status, view, _ = fixture.request('/api/brain-dump/threads/'+cid, 'later')
        self.assertEqual(status, 200)
        self.assertEqual(view['business_actions']['current']['wording'], data['wording'])
