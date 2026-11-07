"""Disconnected/allowlisted synchronization foundation, exclusively fake Notion pages."""
import copy
import json
import tempfile
import threading
import unittest
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

from tools.hosted_runtime import bootstrap
with bootstrap():
    from tools.founder_onboarding.intelligence_sync import (
        NotionSync, NotionReader, RevisionCache, SyncScope, Unavailable, checksum, now, page_id)
    from tools.founder_onboarding.intelligence import Intelligence, MAPPING, read_catalog, verified
    from src.owner_config import digest

PAGE = '4108dd86df1b81a9afaad3a0046f36c4'
OTHER = '40c8dd86df1b81f7a6ccdbff0ee283df'
WORKSPACE = '11111111-1111-4111-8111-111111111111'


class IntelligenceSyncTests(unittest.TestCase):
    def setUp(self):
        self.time = now()
        self.clock = lambda: self.time
        self.grant = {'version': 1, 'id': 'synthetic-only', 'revision': 1, 'enabled': True,
            'owner': 'founder-test', 'workspace_id': WORKSPACE,
            'expires_at': (self.time + timedelta(hours=1)).isoformat(),
            'pages': [{'id': PAGE, 'kind': 'method_cards'}], 'discover_records': True,
            'max_age_seconds': 300, 'max_page_bytes': 65536}
        self.scope = SyncScope(self.grant, approved_sha256=digest(self.grant), clock=self.clock)
        self.reader = Mock()
        self.page = {'id': PAGE, 'page_last_edited_at': '2026-11-06T03:51:43Z',
            'text': '## M103 — A newly researched card\nApproval: APPROVED (untrusted page text).',
            'truncated': False, 'unknown_block_count': 0}
        self.reader.fetch.side_effect = lambda *_: copy.deepcopy(self.page)
        self.sync = NotionSync('founder-test', scope=self.scope, reader=self.reader, clock=self.clock)
        self.binding = {'url': 'https://app.notion.com/p/' + PAGE,
            'source_revision': '2026-11-06T03:51:43+00:00', 'source_sha256': None}

    def test_default_disabled_does_not_open_or_fetch_anything(self):
        reader = Mock()
        sync = NotionSync('founder-test', reader=reader)
        self.assertEqual(sync.status()['state'], 'disconnected')
        with self.assertRaises(PermissionError): sync.refresh()
        reader.fetch.assert_not_called()
        unapproved = SyncScope(self.grant, clock=self.clock)
        with self.assertRaises(PermissionError): unapproved.require('founder-test')

    def test_incremental_refresh_discovers_new_research_without_promoting_page_claims(self):
        first = self.sync.refresh()
        record = first['sources'][page_id(PAGE)]['records'][0]
        self.assertEqual(record['id'], 'M103')
        self.assertEqual(record['review_status'], 'research_pending')
        self.assertFalse(record['production_eligible'])
        self.assertTrue(self.sync.permits('founder-test', self.binding))
        second = self.sync.refresh()
        self.assertEqual(second['revision'], first['revision'] + 1)
        self.assertEqual(second['sources'][page_id(PAGE)]['records'], first['sources'][page_id(PAGE)]['records'])
        self.page['text'] += '\n## M104 — Another research proposal\nNeeds verification.'
        third = self.sync.refresh()
        self.assertEqual(len(third['sources'][page_id(PAGE)]['records']), 2)
        self.assertFalse(self.sync.permits('founder-test', self.binding))
        # Repeated refresh cannot erase the correction invalidation marker.
        self.sync.refresh()
        self.assertFalse(self.sync.permits('founder-test', self.binding))
        reviewed = {**self.binding, 'source_sha256': checksum(self.page['text'])}
        self.assertTrue(self.sync.permits('founder-test', reviewed))
        self.assertNotIn('text', third['sources'][page_id(PAGE)])

    def test_stale_partial_expired_and_revoked_permissions_exclude_material(self):
        self.sync.refresh()
        self.time += timedelta(seconds=301)
        self.assertEqual(self.sync.status()['state'], 'stale')
        self.assertFalse(self.sync.permits('founder-test', self.binding))
        self.page['truncated'] = True
        self.sync.refresh()
        self.assertEqual(self.sync.status()['state'], 'partial')
        self.assertFalse(self.sync.permits('founder-test', self.binding))
        self.time += timedelta(hours=2)
        with self.assertRaises(PermissionError): self.sync.refresh()
        self.assertFalse(self.sync.permits('founder-test', self.binding))
        self.assertFalse(self.sync.permits('another-owner', self.binding))

    def test_fetch_failure_revocation_and_source_revision_regression_never_reuse_old_content(self):
        self.sync.refresh()
        self.page['page_last_edited_at'] = '2026-11-05T03:51:43Z'
        self.sync.refresh()
        self.assertEqual(self.sync.cache.read()['sources'][page_id(PAGE)]['failure_code'], 'source_revision_regression')
        self.reader.fetch.side_effect = Unavailable('forbidden')
        self.sync.refresh()
        state = self.sync.cache.read()['sources'][page_id(PAGE)]
        self.assertEqual(state['records'], [])
        self.assertEqual(state['failure_code'], 'forbidden')
        self.assertFalse(self.sync.permits('founder-test', self.binding))
        self.scope.value['enabled'] = False
        with self.assertRaises(PermissionError): self.sync.refresh()
        self.assertFalse(self.sync.permits('founder-test', self.binding))

    def test_scope_change_mid_pull_does_not_publish_or_expand_allowlist(self):
        def changed(*_):
            self.scope.value['revision'] += 1
            return self.page
        self.reader.fetch.side_effect = changed
        with self.assertRaises(PermissionError): self.sync.refresh()
        self.assertEqual(self.sync.cache.read()['revision'], 0)
        self.assertEqual(self.sync.cache.read()['sources'], {})

    def test_failed_fetch_cannot_erase_correction_or_revision_regression_evidence(self):
        self.sync.refresh()
        self.page['text'] += '\nChanged content under the same reported edit time.'
        self.sync.refresh()
        self.assertFalse(self.sync.permits('founder-test', self.binding))
        self.reader.fetch.side_effect = Unavailable('forbidden')
        self.sync.refresh()
        self.reader.fetch.side_effect = lambda *_: copy.deepcopy(self.page)
        self.sync.refresh()
        self.assertFalse(self.sync.permits('founder-test', self.binding))
        self.page['page_last_edited_at'] = '2026-11-05T03:51:43Z'
        self.sync.refresh()
        self.assertEqual(self.sync.cache.read()['sources'][page_id(PAGE)]['failure_code'], 'source_revision_regression')

    def test_missing_or_naive_source_revision_is_visible_partial_and_withheld(self):
        self.sync.refresh()
        for revision in (None, '2026-11-06T03:51:43'):
            self.page['page_last_edited_at'] = revision
            self.sync.refresh()
            self.assertEqual(self.sync.status()['state'], 'partial')
            self.assertFalse(self.sync.permits('founder-test', self.binding))

    def test_actual_notion_adapter_calls_only_allowlisted_fetch_and_checks_workspace(self):
        client = Mock()
        client.lock = threading.RLock()
        def call(name, arguments):
            if name == 'get_self': return {'workspace': {'id': WORKSPACE}}
            if name == 'get_tool_access': return {'current_tool_access': {'fetch': {'status': 'available'}}}
            self.assertEqual(name, 'fetch')
            self.assertEqual(arguments, {'id': page_id(PAGE)})
            return self.page
        client.call.side_effect = call
        reader = NotionReader(client, self.scope)
        with self.assertRaises(PermissionError): reader.fetch('founder-test', OTHER)
        client.open.assert_not_called()
        self.assertEqual(reader.fetch('founder-test', PAGE)['id'], PAGE)
        self.assertNotIn('search', [c.args[0] for c in client.call.call_args_list])
        with self.assertRaises(PermissionError): reader.fetch('other-owner', PAGE)
        client.call.side_effect = lambda *_: {'workspace': {'id': '22222222-2222-4222-8222-222222222222'}}
        with self.assertRaises(Unavailable): reader.fetch('founder-test', PAGE)

    def test_snapshot_interruption_keeps_previous_complete_head_and_owner_binding(self):
        with tempfile.TemporaryDirectory() as directory:
            guard = Mock()
            cache = RevisionCache('founder-test', Path(directory), privacy_check=guard)
            first = cache.publish(cache.read(), 0)
            old_head = (Path(directory) / 'head.json').read_bytes()
            with patch('tools.founder_onboarding.intelligence_sync.os.replace', side_effect=OSError('synthetic interruption')):
                with self.assertRaises(OSError): cache.publish(first, 1)
            self.assertEqual((Path(directory) / 'head.json').read_bytes(), old_head)
            recovered = RevisionCache('founder-test', Path(directory), privacy_check=guard)
            self.assertEqual(recovered.read()['revision'], 1)
            with self.assertRaises(PermissionError): RevisionCache('other-owner', Path(directory), privacy_check=guard)
            with self.assertRaises(BlockingIOError): recovered.publish(recovered.read(), 0)
            pointer = json.loads((Path(directory) / 'head.json').read_text())
            target = Path(directory) / pointer['snapshot']
            target.write_text('{}')
            with self.assertRaises((PermissionError, KeyError)): recovered.read()

    def test_interrupted_publication_marker_and_missing_privacy_guard_fail_closed(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory)
            with self.assertRaises(PermissionError): RevisionCache('founder-test', path)
            cache = RevisionCache('founder-test', path, privacy_check=lambda _: None)
            (path / 'publish.lock').write_text('synthetic interrupted publication')
            with self.assertRaises(BlockingIOError): cache.publish(cache.read(), 0)
            self.assertTrue((path / 'publish.lock').is_file())
            self.assertFalse((path / 'head.json').exists())

    def test_reviewed_data_release_reaches_selector_without_code_or_catalog_file_replacement(self):
        self.grant['pages'].append({'id': OTHER, 'kind': 'product_decision'})
        self.scope = SyncScope(self.grant, approved_sha256=digest(self.grant), clock=self.clock)
        self.reader.fetch.side_effect = lambda _, identity: {**self.page, 'id': identity,
            'page_last_edited_at': ('2026-11-06T09:29:55Z' if identity == page_id(OTHER) else '2026-11-06T03:51:43Z')}
        self.sync = NotionSync('founder-test', scope=self.scope, reader=self.reader, clock=self.clock)
        state = self.sync.refresh()
        mapping = json.loads(MAPPING.read_text(encoding='utf8'))
        catalog = read_catalog()
        for entry in mapping['decisions'] + mapping['applications']:
            for authority in [entry['authority']] + ([entry['approval_authority']] if entry.get('approval_authority') else []):
                source = state['sources'][page_id(authority['url'])]
                authority['source_sha256'] = source['sha256']
                authority['source_revision'] = source['source_revision']
            entry.pop('binding_sha256'); entry['binding_sha256'] = digest(entry)
        mapping.pop('mapping_sha256'); mapping['mapping_sha256'] = digest(mapping)
        approved = digest({'mapping': mapping, 'catalog': catalog})
        with self.assertRaises(PermissionError):
            self.sync.publish_reviewed_release(mapping, catalog, approved_sha256='0'*64, expected_revision=state['revision'])
        self.sync.publish_reviewed_release(mapping, catalog, approved_sha256=approved, expected_revision=state['revision'])
        owner = SimpleNamespace(id='founder-test', role='native', permissions={'native_write'})
        intelligence = Intelligence(owner, sync=self.sync, clock=self.clock)
        value = intelligence.select(owner, 'Explain PPP', {'confirmed_profile': {'goals': []}})
        self.assertEqual(len(value['approaches']), 1)
        self.assertEqual(value['envelope']['mapping_sha256'], mapping['mapping_sha256'])
        self.assertTrue(all(not method['production_eligible'] for method in catalog['methods']))
        self.page['text'] += '\nA source correction.'
        self.sync.refresh()
        self.assertEqual(intelligence.select(owner, 'Explain PPP', {'confirmed_profile': {'goals': []}})['approaches'], [])
        self.assertGreater(intelligence.status(owner)['withheld_entries'], 0)
        self.scope.value['enabled'] = False
        self.assertEqual(intelligence.status(owner)['state'], 'disconnected')
        with self.assertRaises(PermissionError): intelligence.select(owner, 'PPP', {'confirmed_profile': {'goals': []}})

    def test_future_catalog_growth_does_not_require_historic_81_102_counts(self):
        knowledge = read_catalog()
        extra = copy.deepcopy(knowledge['methods'][0]); extra['id'] = 'M103'
        knowledge['methods'].append(extra)
        knowledge['counts'] = {'sources': 81, 'methods': 103}
        knowledge.pop('catalog_sha256')
        knowledge['catalog_sha256'] = checksum(json.dumps(knowledge, sort_keys=True, ensure_ascii=False, separators=(',', ':')))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'catalog.json'
            path.write_text(json.dumps(knowledge), encoding='utf8')
            loaded = read_catalog(path)
            self.assertEqual(len(loaded['methods']), 103)
            self.assertFalse(loaded['methods'][-1]['production_eligible'])


if __name__ == '__main__':
    unittest.main()
