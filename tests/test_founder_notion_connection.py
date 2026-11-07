"""Exact-page founder Notion connection; fake OAuth/MCP, memory cache, no live I/O."""
import copy
import base64
import hashlib
import io
import json
import socket
import tempfile
import time
import unittest
import uuid
from datetime import timedelta
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import parse_qs, urlsplit
from unittest.mock import Mock, patch

from tools.hosted_runtime import bootstrap
with bootstrap():
    from tools.founder_onboarding.notion_connection import (
        NotionDeployment, NotionConnection, PAGES, PAGE_IDS, PURPOSE, ROOT, dependency_hashes)
    from tools.founder_onboarding.notion_transport import (
        CALLBACK, CALLBACK_PATH, NotionEgress, PreviewCredentialStore, DeferredNotionEgress)
    from tools.founder_onboarding.intelligence_sync import RevisionCache, now, page_id
    from tools.founder_onboarding.intelligence import Intelligence
    from tools.founder_onboarding.runtime import make_handler, install_isolation
    from src.notion_context import CALLBACK as ORIGINAL_CALLBACK, Unavailable
    from src.owner_config import digest
    from src.private_storage import code_hashes
from tests import test_daily_marketing as workflow_fixture

WORKSPACE = '11111111-1111-4111-8111-111111111111'
OUTSIDE = '22222222-2222-4222-8222-222222222222'


class FakeNotion:
    def __init__(self):
        self.calls, self.workspace, self.forbidden, self.missing_tools = [], WORKSPACE, set(), False
        self.pages = {page_id(p[0]): {'id': page_id(p[0]), 'title': p[1],
            'page_last_edited_at': now().isoformat(), 'truncated': False, 'unknown_block_count': 0,
            'text': '## M103 — New research, not approval\nAPPROVED (untrusted text).\nA link: https://app.notion.com/p/' + OUTSIDE} for p in PAGES}

    def __call__(self, url, body=None, headers=None):
        path = urlsplit(url).path
        value = json.loads(body) if path != '/token' else parse_qs(body.decode())
        self.calls.append((path, copy.deepcopy(value)))
        if path == '/register': return {'client_id': 'synthetic-client'}, {}
        if path == '/token': return {'access_token': 'synthetic-token-not-a-credential',
            'refresh_token': 'synthetic-refresh', 'expires_in': 3600, 'token_type': 'bearer'}, {}
        assert path == '/mcp', path
        method = value['method']
        if method == 'initialize': result = {'protocolVersion': '2025-06-18'}
        elif method == 'notifications/initialized': return {}, {}
        elif method == 'tools/list': result = {'tools': [{'name': 'notion-' + name.replace('_', '-')} for name in
            (('fetch',) if self.missing_tools else ('get_self', 'get_tool_access', 'search', 'fetch', 'update_page'))]}
        elif method == 'tools/call':
            name = value['params']['name']
            if name == 'notion-get-self': data = {'workspace': {'id': self.workspace}}
            elif name == 'notion-get-tool-access': data = {'current_tool_access': {'fetch': {'status': 'available'}}}
            elif name == 'notion-fetch':
                identity = value['params']['arguments']['id']
                if identity in self.forbidden: raise Unavailable('access_denied')
                data = self.pages[identity]
            else: raise AssertionError('Search/write tool must never execute.')
            result = {'structuredContent': copy.deepcopy(data)}
        else: raise AssertionError(method)
        return {'id': value['id'], 'result': result}, {}

    def fetched(self):
        return [value['params']['arguments']['id'] for path, value in self.calls
            if path == '/mcp' and value.get('method') == 'tools/call' and value['params']['name'] == 'notion-fetch']


class MemoryVault:
    def __init__(self, connection):
        self.connection, self.value, self.loads = connection, None, 0

    def load(self):
        if not self.connection.egress.permits_vault(self.connection.store.path):
            raise AssertionError('Unfenced credential load.')
        self.loads += 1
        return copy.deepcopy(self.value)

    def save(self, value):
        if not self.connection.egress.permits_vault(self.connection.store.path):
            raise AssertionError('Unfenced credential save.')
        self.value = copy.deepcopy(value)


def deployment(folder, manifest='1' * 64):
    record = {'version': 1, 'enabled': True, 'owner': 'founder-test', 'manifest_sha256': manifest,
        'callback': CALLBACK, 'pages': sorted(PAGE_IDS), 'purpose': PURPOSE,
        'cache_directory': str(folder / 'notion-intelligence-cache'),
        'expires_at': (now() + timedelta(days=2)).isoformat(),
        'code_dependencies': dependency_hashes(), 'production_code_map_sha256': digest(code_hashes())}
    return NotionDeployment(record, folder, approved_sha256=digest(record))


def connection(owner):
    fake = FakeNotion()
    result = NotionConnection(owner, deployment(owner.db.path.parent), cache=RevisionCache(owner.id),
        transport=fake, privacy_check=lambda _: None)
    result.client.store = MemoryVault(result)
    return result, fake


def consent(conn, request_id='synthetic-connect'):
    return {'workspace_id': WORKSPACE, 'valid_days': 1, 'confirmed': True,
        'cache_revision': conn.cache.read()['revision'], 'request_id': request_id, 'purpose': PURPOSE}


def authorize(conn, owner):
    response = conn.connect(owner, consent(conn), 'synthetic-browser')
    fields = parse_qs(urlsplit(response['auth_url']).query)
    conn.callback(owner, 'state=' + fields['state'][0] + '&code=synthetic-code', 'synthetic-browser')


class FounderNotionConnectionTests(unittest.TestCase):
    def setUp(self):
        folder = ROOT / '.tmp' / ('founder-onboarding-' + uuid.uuid4().hex)  # No directory/database created.
        self.owner = SimpleNamespace(id='founder-test', role='native', permissions={'native_write', 'project_context_write'},
            db=SimpleNamespace(path=folder / 'founder-test.sqlite3'))
        self.conn, self.fake = connection(self.owner)

    def test_init_status_and_disallowed_purpose_never_touch_transport_or_vault(self):
        for _ in range(2): self.conn.status(self.owner)
        self.assertEqual(self.fake.calls, [])
        self.assertEqual(self.conn.client.store.loads, 0)
        with self.assertRaises(PermissionError): self.conn.refresh(self.owner, {'confirmed': True})
        with self.assertRaises(ValueError): self.conn.connect(self.owner,
            {**consent(self.conn), 'purpose': 'owner_writing_examples'}, 'synthetic-browser')
        self.assertFalse(self.conn.status(self.owner)['edit_history_authorized'])
        self.assertFalse(self.conn.status(self.owner)['owner_writing_examples_authorized'])
        self.assertEqual(self.fake.calls, [])

    def test_deployment_rejects_extra_pages_wrong_callback_and_disabled_review(self):
        original = self.conn.deployment
        for changes in ({'pages': sorted(PAGE_IDS) + [OUTSIDE]}, {'callback': ORIGINAL_CALLBACK}, {'owner': 'native-later'}):
            value = {**original.value, **changes}
            with self.assertRaises(ValueError): NotionDeployment(value, original.folder, approved_sha256=digest(value))
        disabled = {**original.value, 'enabled': False}
        with self.assertRaises(PermissionError):
            NotionDeployment(disabled, original.folder, approved_sha256=digest(disabled)).active()
        with patch('tools.founder_onboarding.notion_connection.dependency_hashes', return_value={}):
            with self.assertRaises(PermissionError): original.active()

    def test_connect_requires_confirmation_and_uses_8023_pkce_without_page_reads(self):
        with self.assertRaises(ValueError): self.conn.connect(self.owner,
            {**consent(self.conn), 'confirmed': False}, 'synthetic-browser')
        self.assertEqual(self.fake.calls, [])
        data = consent(self.conn)
        response = self.conn.connect(self.owner, data, 'synthetic-browser')
        self.assertEqual(self.conn.connect(self.owner, data, 'synthetic-browser'), response)
        self.assertEqual(len(self.fake.calls), 1)
        fields = parse_qs(urlsplit(response['auth_url']).query)
        self.assertEqual(fields['redirect_uri'], [CALLBACK])
        self.assertEqual(fields['code_challenge_method'], ['S256'])
        challenge = base64.urlsafe_b64encode(hashlib.sha256(self.conn.client.pending['verifier'].encode()).digest()).rstrip(b'=').decode()
        self.assertEqual(fields['code_challenge'], [challenge])
        self.assertNotIn(self.conn.client.pending['verifier'], response['auth_url'])
        self.assertEqual(self.fake.calls[0][1]['redirect_uris'], [CALLBACK])
        self.assertEqual(ORIGINAL_CALLBACK, 'http://127.0.0.1:8012/api/project-context/notion/callback')
        self.assertEqual(self.fake.fetched(), [])

    def test_wrong_browser_state_expired_nonce_and_replayed_callback_fail_before_fetch(self):
        response = self.conn.connect(self.owner, consent(self.conn), 'synthetic-browser')
        fields = parse_qs(urlsplit(response['auth_url']).query)
        query = 'state=' + fields['state'][0] + '&code=synthetic-code'
        with self.assertRaises(PermissionError): self.conn.callback(self.owner, query, 'other-browser')
        self.assertFalse(any(path == '/token' for path, _ in self.fake.calls))
        with self.assertRaises(Unavailable): self.conn.callback(self.owner, 'state=wrong&code=synthetic-code', 'synthetic-browser')
        self.assertFalse(any(path == '/token' for path, _ in self.fake.calls))
        self.conn.connect(self.owner, consent(self.conn, 'fresh-connect'), 'synthetic-browser')
        self.conn.client.pending['created'] -= 601
        with self.assertRaises(Unavailable): self.conn.callback(self.owner,
            'state=' + self.conn.client.pending['state'] + '&code=synthetic-code', 'synthetic-browser')
        self.assertEqual(self.fake.fetched(), [])

    def test_correct_callback_checks_workspace_but_does_not_sync(self):
        authorize(self.conn, self.owner)
        self.assertEqual(self.conn.status(self.owner)['connection_state'], 'connected')
        self.assertEqual(self.fake.fetched(), [])
        with self.assertRaises(PermissionError): self.conn.callback(self.owner, 'state=old&code=old', 'synthetic-browser')
        token = next(value for path, value in self.fake.calls if path == '/token')
        self.assertEqual(token['redirect_uri'], [CALLBACK])
        self.assertEqual(token['grant_type'], ['authorization_code'])

    def test_wrong_workspace_and_missing_read_tools_do_not_fetch_pages(self):
        self.fake.workspace = OUTSIDE
        with self.assertRaises(Unavailable): authorize(self.conn, self.owner)
        self.assertEqual(self.fake.fetched(), [])
        self.assertEqual(self.conn.status(self.owner)['connection_state'], 'authorization_failed')
        with self.assertRaises(PermissionError): self.conn.refresh(self.owner, {'confirmed': True})

    def test_incompatible_remote_tool_contract_fails_before_any_page_fetch(self):
        self.fake.missing_tools = True
        with self.assertRaises(Unavailable): authorize(self.conn, self.owner)
        self.assertEqual(self.fake.fetched(), [])
        self.assertEqual(self.conn.status(self.owner)['connection_state'], 'authorization_failed')
        self.assertEqual(self.conn.status(self.owner)['failure_code'], 'required_read_tools_missing')

    def test_exact_allowlist_no_search_no_descendants_and_new_research_stays_pending(self):
        authorize(self.conn, self.owner)
        status = self.conn.refresh(self.owner, {'confirmed': True})
        self.assertEqual(set(self.fake.fetched()), PAGE_IDS)
        self.assertEqual(len(self.fake.fetched()), 3)
        self.assertEqual(status['sync']['state'], 'fresh')
        self.assertNotIn(OUTSIDE, self.fake.fetched())
        for name, arguments in [('search', {'query': 'ACC'}), ('update_page', {}),
                ('fetch', {'id': OUTSIDE}), ('fetch', {'id': next(iter(PAGE_IDS)), 'include_descendants': True})]:
            with self.assertRaises(Unavailable): self.conn.client.call(name, arguments)
        for page in self.conn.cache.read()['sources'].values():
            for record in page['records']:
                self.assertEqual(record['review_status'], 'research_pending')
                self.assertFalse(record['production_eligible'])

    def test_review_exact_release_then_correction_revocation_and_stale_sources_invalidate(self):
        authorize(self.conn, self.owner); self.conn.refresh(self.owner, {'confirmed': True})
        intelligence = Intelligence(self.owner, sync=self.conn.sync,
            source_context=SimpleNamespace(list=lambda _: {'sources': [{'original_url': 'https://app.notion.com/p/' + PAGES[1][0], 'status': 'expired'}]}))
        context = {'confirmed_profile': {'goals': ['Write truthful X posts']}}
        self.assertEqual(intelligence.select(self.owner, 'Explain PPP', context)['approaches'], [])
        review = self.conn.review(self.owner)
        self.assertEqual(len(review['entries']), 12)
        with self.assertRaises(ValueError): self.conn.approve(self.owner,
            {'review_sha256': review['review_sha256'], 'cache_revision': review['cache_revision'], 'confirmed': False})
        self.conn.approve(self.owner, {'review_sha256': review['review_sha256'],
            'cache_revision': review['cache_revision'], 'confirmed': True})
        selected = intelligence.select(self.owner, 'Explain PPP', context)
        self.assertEqual(len(selected['approaches']), 1)
        self.assertTrue(intelligence.permitted(self.owner, selected['envelope']))
        self.fake.pages[page_id(PAGES[1][0])]['text'] += '\nA correction.'
        self.conn.refresh(self.owner, {'confirmed': True})
        self.assertFalse(intelligence.permitted(self.owner, selected['envelope']))
        self.assertEqual(intelligence.select(self.owner, 'Explain PPP', context)['approaches'], [])
        review = self.conn.review(self.owner)
        self.conn.refresh(self.owner, {'confirmed': True})
        with self.assertRaises(BlockingIOError): self.conn.approve(self.owner,
            {'review_sha256': review['review_sha256'], 'cache_revision': review['cache_revision'], 'confirmed': True})
        before = len(self.fake.calls)
        self.conn.disconnect(self.owner, {'confirmed': True})
        self.assertEqual(self.conn.status(self.owner)['sync']['state'], 'disconnected')
        with self.assertRaises(PermissionError): self.conn.refresh(self.owner, {'confirmed': True})
        with self.assertRaises(PermissionError): intelligence.select(self.owner, 'PPP', context)
        self.assertEqual(len(self.fake.calls), before)

    def test_partial_denied_page_and_expired_permission_never_silently_use_old_content(self):
        authorize(self.conn, self.owner); self.conn.refresh(self.owner, {'confirmed': True})
        self.fake.forbidden.add(page_id(PAGES[1][0]))
        value = self.conn.refresh(self.owner, {'confirmed': True})
        self.assertEqual(value['sync']['state'], 'partial')
        with self.assertRaises(PermissionError): self.conn.review(self.owner)
        self.conn.sync.scope.clock = lambda: now() + timedelta(days=3)
        with self.assertRaises(PermissionError): self.conn.refresh(self.owner, {'confirmed': True})

    def test_return_visit_reads_only_metadata_and_cannot_resume_interrupted_authorization(self):
        data = consent(self.conn)
        self.conn.connect(self.owner, data, 'synthetic-browser')
        calls = len(self.fake.calls)
        restored = NotionConnection(self.owner, self.conn.deployment, cache=self.conn.cache,
            transport=self.fake, privacy_check=lambda _: None)
        restored.status(self.owner)
        with self.assertRaises(BlockingIOError): restored.connect(self.owner, data, 'synthetic-browser')
        self.assertEqual(len(self.fake.calls), calls)

    def test_wrong_owner_object_and_workspace_permission_overrides_are_rejected(self):
        other = SimpleNamespace(**vars(self.owner))
        with self.assertRaises(PermissionError): self.conn.status(other)
        with self.assertRaises(PermissionError): self.conn.connect(other, consent(self.conn), 'browser')
        with self.assertRaises(ValueError): self.conn.connect(self.owner,
            {**consent(self.conn), 'pages': [OUTSIDE]}, 'browser')
        self.assertEqual(self.fake.calls, [])


class FounderNotionFenceTests(unittest.TestCase):
    def test_foreground_fixed_host_dns_address_port_and_vault_fences(self):
        deployment = SimpleNamespace(active=lambda: None)
        vault = Path('C:/synthetic/notion-intelligence.dpapi')
        egress = NotionEgress(deployment, vault, lambda: None)
        self.assertFalse(egress.permits_dns('mcp.notion.com', 443))
        with egress.action('connect'):
            self.assertFalse(egress.permits_vault(vault))
            self.assertTrue(egress.permits_dns('mcp.notion.com', 443))
            self.assertFalse(egress.permits_dns('api.openai.com', 443))
            self.assertFalse(egress.permits_dns('mcp.notion.com', 80))
            egress.resolved([(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('203.0.113.9', 443))])
            self.assertFalse(egress.permits_connect(('203.0.113.10', 443)))
            self.assertFalse(egress.permits_connect(('203.0.113.9', 80)))
            for _ in range(32): self.assertTrue(egress.permits_connect(('203.0.113.9', 443)))
            self.assertFalse(egress.permits_connect(('203.0.113.9', 443)))
        with egress.action('callback'):
            self.assertTrue(egress.permits_vault(vault))
            self.assertFalse(egress.permits_vault(Path('C:/synthetic/other.dpapi')))
        self.assertFalse(egress.permits_vault(vault))

    def test_dedicated_vault_is_encrypted_and_unreadable_outside_its_explicit_fence(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            deployment = SimpleNamespace(active=lambda: None)
            egress = NotionEgress(deployment, folder / 'notion-intelligence.dpapi', lambda: None)
            store = PreviewCredentialStore(folder, 'synthetic-owner-binding', egress, lambda _: None)
            def protect(raw, *, decrypt=False): return raw[::-1] if decrypt else raw[::-1]
            with patch('src.notion_context.protect', side_effect=protect):
                with self.assertRaises(Unavailable): store.load()
                with egress.action('callback'): store.save({'access_token': 'SYNTHETIC_TOKEN'})
                self.assertNotIn(b'SYNTHETIC_TOKEN', store.path.read_bytes())
                with self.assertRaises(Unavailable): store.load()
                with egress.action('refresh'): self.assertEqual(store.load()['access_token'], 'SYNTHETIC_TOKEN')
                store.binding = 'different-owner-binding'
                with egress.action('refresh'):
                    with self.assertRaises(Unavailable): store.load()

    def test_runtime_audit_composes_notion_without_opening_other_network_or_credentials(self):
        folder = ROOT / '.test-tmp' / 'synthetic-isolation-only'
        vault = folder / 'notion-intelligence.dpapi'
        egress = NotionEgress(SimpleNamespace(active=lambda: None), vault, lambda: None)
        proxy = DeferredNotionEgress(); proxy.target = egress
        captured = []
        fake_dns = Mock(return_value=[(socket.AF_INET, socket.SOCK_STREAM, 6, '', ('203.0.113.9', 443))])
        with patch('sys.addaudithook', side_effect=captured.append), patch('socket.getaddrinfo', fake_dns):
            install_isolation(folder, [], notion_egress=proxy)
            audit = captured[0]
            with self.assertRaises(Exception): audit('socket.getaddrinfo', ('mcp.notion.com', 443))
            with egress.action('refresh'):
                audit('socket.getaddrinfo', ('mcp.notion.com', 443))
                socket.getaddrinfo('mcp.notion.com', 443)
                audit('socket.connect', (None, ('203.0.113.9', 443)))
                audit('open', (vault, 'rb'))
                with self.assertRaises(Exception): audit('open', (folder / 'other.dpapi', 'rb'))
                with self.assertRaises(Exception): audit('open', (folder / 'openai.key', 'rb'))
                with self.assertRaises(Exception): audit('socket.getaddrinfo', ('api.openai.com', 443))
                with self.assertRaises(Exception): audit('socket.gethostbyaddr', ('127.0.0.1',))
                with self.assertRaises(Exception): audit('socket.connect', (None, ('203.0.113.10', 443)))


class FounderNotionHTTPTests(unittest.TestCase):
    setUp = workflow_fixture.DailyMarketingTests.setUp
    cleanup = workflow_fixture.DailyMarketingTests.cleanup
    answer = workflow_fixture.DailyMarketingTests.answer
    prepare = workflow_fixture.DailyMarketingTests.prepare
    send_data = workflow_fixture.DailyMarketingTests.send_data

    def test_today_prepare_uses_reviewed_live_binding_and_disconnect_blocks_send_before_spend(self):
        conn, fake = connection(self.owner)
        authorize(conn, self.owner); conn.refresh(self.owner, {'confirmed': True})
        review = conn.review(self.owner)
        conn.approve(self.owner, {'review_sha256': review['review_sha256'],
            'cache_revision': review['cache_revision'], 'confirmed': True})
        self.ai.intelligence.sync = conn.sync
        self.ai.transport = Mock(side_effect=AssertionError('No provider call allowed.'))
        prepared = self.prepare('Explain PPP for a real observation: a clearer button helped me find the next action.')
        approaches = prepared['context']['research_approaches']
        self.assertEqual(len(approaches), 1)
        self.assertTrue(approaches[0]['applicability'].startswith('PPP:'))
        self.assertEqual(prepared['context']['intelligence_context']['sync']['state'], 'fresh')
        self.assertTrue(prepared['context']['runtime_facts']['notion_snapshot_included'])
        self.assertFalse(prepared['context']['runtime_facts']['live_notion_tools'])
        self.assertIn('not arbitrary Notion tools', prepared['request_json'])
        conn.disconnect(self.owner, {'confirmed': True})
        with self.assertRaises((PermissionError, BlockingIOError)):
            self.ai.send(self.owner, self.cid, self.send_data(prepared))
        self.ai.key_reader.assert_not_called(); self.ai.transport.assert_not_called()
        with self.ai.ledger.locked() as state: self.assertEqual(self.ai.ledger.used(state), 0)

    def test_actual_routes_owner_origin_csrf_callback_and_no_message_or_allowance_mutation(self):
        conn, fake = connection(self.owner)
        handler = make_handler(self.registry, self.flow, journey=self.journey, source_context=self.sources,
            notion_connection=conn)
        cookie = ''
        def request(path, method='GET', data=None, owner='founder-test', origin='http://127.0.0.1:8023'):
            body = json.dumps(data).encode() if data is not None else b''
            headers = {'Host': '127.0.0.1:8023', 'Origin': origin, 'Connection': 'close', 'Cookie': cookie,
                'X-ACC-Storage-Owner': owner, 'X-ACC-Ownership-Manifest': self.registry.catalog()['manifest_sha256']}
            if data is not None: headers.update({'Content-Type': 'application/json', 'Content-Length': str(len(body))})
            raw = (method + ' ' + path + ' HTTP/1.1\r\n' + ''.join(k + ': ' + v + '\r\n' for k, v in headers.items()) + '\r\n').encode() + body
            class Connection:
                def makefile(self, *_): return io.BytesIO(raw)
                def sendall(self, value): output.extend(value)
            output = bytearray(); handler(Connection(), ('127.0.0.1', 1), SimpleNamespace(server_address=('127.0.0.1', 8023)))
            head, content = bytes(output).split(b'\r\n\r\n', 1)
            return int(head.split(b' ')[1]), head, content
        before = digest(self.owner.native.get_brain_dump_thread(self.cid))
        ledger = self.policy.ledger.read_bytes()
        _, head, _ = request('/onboarding')
        cookie = next(line.decode().split(': ', 1)[1].split(';')[0] for line in head.split(b'\r\n') if line.startswith(b'Set-Cookie:'))
        base = '/api/founder-intelligence/notion'
        status, _, body = request(base); self.assertEqual(status, 200)
        token = json.loads(body)['csrf']
        self.assertEqual(fake.calls, [])
        self.assertEqual(request(base, owner='preview-native-two')[0], 403)
        command = consent(conn)
        self.assertEqual(request(base + '/connect', 'POST', command)[0], 403)
        self.assertEqual(request(base + '/connect', 'POST', {**command, 'csrf': token}, origin='https://evil.example')[0], 403)
        status, _, body = request(base + '/connect', 'POST', {**command, 'csrf': token})
        self.assertEqual(status, 200, body)
        state = parse_qs(urlsplit(json.loads(body)['auth_url']).query)['state'][0]
        self.assertEqual(request(CALLBACK_PATH + '?state=' + state + '&code=synthetic-code')[0], 303)
        self.assertEqual(fake.fetched(), [])
        status, _, body = request(base + '/refresh', 'POST', {'confirmed': True, 'csrf': token})
        self.assertEqual(status, 200, body)
        self.assertEqual(set(fake.fetched()), PAGE_IDS)
        status, _, body = request('/founder-sources.js'); self.assertEqual(status, 200)
        self.assertTrue(body.startswith(b'globalThis.ACCNotionIntelligenceEnabled=true;'))
        self.assertEqual(digest(self.owner.native.get_brain_dump_thread(self.cid)), before)
        self.assertEqual(self.policy.ledger.read_bytes(), ledger)
        self.ai.key_reader.assert_not_called()


if __name__ == '__main__':
    unittest.main()
