"""New intelligence integration only; disposable owners, no live service or providers."""
import copy
import json
import unittest
from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tools.hosted_runtime import bootstrap
with bootstrap():
    from tools.founder_onboarding.intelligence import Intelligence, MAPPING, read_catalog
    from tools.founder_onboarding.intelligence_sync import now, checksum
    from src.owner_config import digest
from tests import test_daily_marketing as workflow_fixture


def reseal(value):
    value.pop('binding_sha256', None)
    value['binding_sha256'] = digest(value)


class DailyIntelligenceTests(unittest.TestCase):
    # Reuse fixture setup, not the previously accepted workflow test suite.
    setUp = workflow_fixture.DailyMarketingTests.setUp
    cleanup = workflow_fixture.DailyMarketingTests.cleanup
    answer = workflow_fixture.DailyMarketingTests.answer
    prepare = workflow_fixture.DailyMarketingTests.prepare
    send_data = workflow_fixture.DailyMarketingTests.send_data
    send = workflow_fixture.DailyMarketingTests.send
    handoff = workflow_fixture.DailyMarketingTests.handoff

    def mutable_mapping(self):
        self.mapping = json.loads(MAPPING.read_text(encoding='utf8'))
        self.mapping_file = self.folder / 'synthetic-approval-map.json'
        self.write_mapping()
        self.ai.intelligence = Intelligence(self.owner, mapping_path=self.mapping_file, source_context=self.sources)

    def write_mapping(self):
        self.mapping.pop('mapping_sha256', None)
        self.mapping['mapping_sha256'] = digest(self.mapping)
        self.mapping_file.write_text(json.dumps(self.mapping), encoding='utf8')

    def select(self, question):
        return self.ai.intelligence.select(self.owner, question, {'confirmed_profile': {'goals': ['Write authentic X posts']}})

    def test_actual_prepare_selects_ppp_and_preserves_exact_consent_and_provenance(self):
        prepared = self.prepare('Use PPP for my real observation: changing one button made the next action clearer.')
        context = prepared['context']
        self.assertEqual(len(context['research_approaches']), 1)
        self.assertIn('punchline', context['research_approaches'][0]['application'])
        self.assertIn('unresolved', context['research_approaches'][0]['limitations'][0])
        self.assertTrue(context['approved_product_decisions'])
        self.assertEqual(context['intelligence_context']['sync']['state'], 'disconnected')
        self.assertNotIn('APAG or other unimported frameworks are available', prepared['request_json'])
        self.assertIn('framework is optional', prepared['request_json'])
        self.assertNotIn('research-evaluation proposals, not approved production policy', prepared['request_json'])
        self.assertEqual(self.ai._trace.get()['approved_applications'][-1]['method_id'], 'M33')
        self.assertTrue(all(not m['production_eligible'] and m['review_status'] == 'research_pending' for m in read_catalog()['methods']))
        with self.assertRaises(PermissionError):
            self.ai.send(self.owner, self.cid, {**self.send_data(prepared), 'consent': False})
        self.ai.key_reader.assert_not_called()

    def test_no_framework_and_unrelated_question_do_not_force_method(self):
        generic = self.select('Help me write an X post.')
        self.assertEqual(generic['approaches'], [])
        self.assertTrue(any('topic' in d['text'].lower() for d in generic['decisions']))
        irrelevant = self.select('Explain photosynthesis.')
        self.assertEqual(irrelevant['approaches'], [])
        self.assertEqual(irrelevant['decisions'], [])
        unsupported = self.select('Use PASTOR for this draft.')
        self.assertEqual(unsupported['approaches'], [])
        self.assertNotIn('PASTOR', unsupported['availability'])
        self.assertEqual(self.select('Write my real observation without a framework.')['approaches'], [])
        self.assertEqual(self.select('Do not use PPP for this observation.')['approaches'], [])

    def test_all_six_applications_and_calendar_are_narrowly_mapped(self):
        for alias in ('PPP', 'PP', 'PAS', 'Pyramid', 'APAG', 'BPAS'):
            value = self.select('Explain ' + alias + ' for my writing.')
            self.assertEqual(len(value['approaches']), 1, alias)
            self.assertIn(alias, value['approaches'][0]['applicability'])
        value = self.select('Explain my content calendar, weekly schedule and newsletter.')
        text = ' '.join(d['text'] for d in value['decisions'])
        for expected in ('four planned X posts', 'fifth is optional', 'Three long', 'Tuesday', 'Sunday', 'separate', 'founder chooses', 'exact draft wording'):
            self.assertIn(expected.lower(), text.lower())
        self.assertIn('long explanation/BPAS', text)

    def test_wrong_owner_object_permissions_and_client_methods_are_refused(self):
        other = self.registry.owners['preview-native-two']
        with self.assertRaises(PermissionError): self.ai.intelligence.status(other)
        forged = SimpleNamespace(id=self.owner.id, role='native', permissions=self.owner.permissions)
        with self.assertRaises(PermissionError): self.ai.intelligence.status(forged)
        with self.assertRaises(PermissionError):
            self.ai.prepare(self.owner, self.cid, {'text': 'PPP', 'client_request_id': 'bad',
                'input_method': 'text', 'research_selection': {'method_ids': ['M90']}})

    def test_tampered_mapping_unknown_card_expiry_and_unverified_evidence_fail_closed(self):
        self.mutable_mapping()
        self.mapping['applications'][0]['text'] = 'Unexpected replacement'
        self.mapping_file.write_text(json.dumps(self.mapping), encoding='utf8')
        with self.assertRaises(PermissionError): self.select('PPP')
        app = self.mapping['applications'][0]
        app['card_sha256'] = '0' * 64
        reseal(app); self.write_mapping()
        self.assertEqual(self.select('PPP')['approaches'], [])
        app['card_sha256'] = next(m for m in read_catalog()['methods'] if m['id'] == 'M33')['card_sha256']
        app['expires_at'] = (now() - timedelta(seconds=1)).isoformat()
        reseal(app); self.write_mapping()
        self.assertEqual(self.select('PPP')['approaches'], [])
        original = json.loads(MAPPING.read_text(encoding='utf8'))['applications'][0]
        knowledge = read_catalog()
        next(m for m in knowledge['methods'] if m['id'] == 'M33')['source_supported_preview'] = False
        self.assertFalse(self.ai.intelligence.eligible(self.owner, original, knowledge, []))

    def test_approval_correction_invalidates_prepared_request_before_spend(self):
        self.mutable_mapping()
        prepared = self.prepare('Use PPP to develop my observation about clearer buttons.')
        app = self.mapping['applications'][0]
        app['status'] = 'revoked'; reseal(app); self.write_mapping()
        with self.assertRaises(BlockingIOError): self.ai.send(self.owner, self.cid, self.send_data(prepared))
        self.ai.key_reader.assert_not_called()
        with self.ai.ledger.locked() as state: self.assertEqual(self.ai.ledger.used(state), 0)

    def test_owner_source_withdrawal_cannot_be_bypassed_by_approved_mapping(self):
        review = self.sources.review(self.owner, {'filename': 'synthetic-writing.md',
            'text': '## Writing\nReal material before framework.\n', 'kind': 'notion_export',
            'original_url': 'https://app.notion.com/p/4108dd86df1b81a9afaad3a0046f36c4',
            'source_id': None, 'expected_revision': 0})
        self.sources.approve(self.owner, {'review_token': review['review_token'], 'sections': [
            {'id': review['sections'][0]['id'], 'role': 'approved_decision'}],
            'valid_days': 1, 'confirmed': True, 'request_id': 'synthetic-authority'})
        self.assertTrue(self.select('PPP')['approaches'])
        with patch('tools.founder_onboarding.source_context.now', return_value=now() + timedelta(days=2)):
            self.assertEqual(self.select('PPP')['approaches'], [])
        source = next(s for s in self.sources.list(self.owner)['sources'] if s['original_url'])
        self.sources.withdraw(self.owner, {'source_id': source['source_id'], 'expected_revision': 1,
            'status': 'revoked', 'confirmed': True, 'request_id': 'withdraw-authority'})
        self.assertEqual(self.select('PPP')['approaches'], [])

    def test_mocked_send_saves_trace_posts_and_transitive_revocation_excludes_history(self):
        self.mutable_mapping()
        prepared = self.prepare('Use PPP for my observation: a confusing button taught me to ask what people need.')
        self.answer('One confusing button reminded me to ask what people need before adding features.')
        self.payload['output'][0]['content'][0]['text'] = json.dumps({
            **json.loads(self.payload['output'][0]['content'][0]['text']),
            'used_approaches': [prepared['context']['research_approaches'][0]['ref']]})
        result = self.send(prepared)
        diagnostic = result['conversation']['turns'][-1]['response_diagnostic']
        self.assertTrue(diagnostic['intelligence_context']['entries'])
        draft = self.posts.save(self.owner, self.handoff(result))
        self.assertEqual(draft['source_snapshot']['intelligence_context'], diagnostic['intelligence_context'])
        following = self.prepare('What next?')
        self.assertTrue(following['context']['intelligence_context']['history_dependencies'])
        self.answer('Choose the next observation yourself before we write.')
        second = self.send(following)
        self.mapping['applications'][0]['status'] = 'revoked'
        reseal(self.mapping['applications'][0]); self.write_mapping()
        after = self.prepare('What next for my marketing?')
        self.assertEqual(after['context']['saved_x_drafts'], [])
        recent = [t['turn_id'] for t in after['context']['recent_turns']]
        self.assertNotIn(result['conversation']['turns'][-1]['id'], recent)
        self.assertNotIn(second['conversation']['turns'][-1]['id'], recent)
        self.assertEqual(sum(t['text'] == prepared['conversation']['turns'][-1]['text']
            for t in self.owner.native.get_brain_dump_thread(self.cid)['turns'] if t['speaker'] == 'user'), 1)

    def test_model_can_decline_selected_framework_without_fake_use(self):
        prepared = self.prepare('Explain PPP, but ask for my real material before drafting.')
        self.answer('We can choose a structure after you share the real material.')
        result = self.send(prepared)
        self.assertEqual(result['conversation']['turns'][-1]['response_diagnostic']['used_approaches'], [])

    def test_daily_prepare_accepts_manifest_growth_without_activating_new_research(self):
        self.mutable_mapping()
        knowledge = read_catalog()
        extra = copy.deepcopy(knowledge['methods'][0]); extra['id'] = 'M103'
        knowledge['methods'].append(extra)
        knowledge['counts'] = {'sources': 81, 'methods': 103}
        knowledge.pop('catalog_sha256')
        knowledge['catalog_sha256'] = checksum(json.dumps(knowledge, sort_keys=True, ensure_ascii=False, separators=(',', ':')))
        path = self.folder / 'synthetic-grown-catalog.json'
        path.write_text(json.dumps(knowledge), encoding='utf8')
        self.mapping['research_catalog_sha256'] = knowledge['catalog_sha256']; self.write_mapping()
        self.ai.intelligence.catalog_path = path
        prepared = self.prepare('Explain PPP for a true observation about clearer instructions.')
        self.assertEqual(prepared['context']['intelligence_context']['catalog_sha256'], knowledge['catalog_sha256'])
        self.assertEqual(self.ai.intelligence.status(self.owner)['research_cards'], 103)
        self.assertEqual(len(prepared['context']['research_approaches']), 1)
        self.assertEqual(self.ai._trace.get()['approved_applications'][-1]['method_id'], 'M33')


if __name__ == '__main__':
    unittest.main()
